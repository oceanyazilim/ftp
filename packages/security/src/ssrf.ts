/**
 * SSRF protection for outbound SFTP connections.
 *
 * Partner hosts must be in an allowlist (SFTP_ALLOWED_HOSTS, comma-separated,
 * supports "*.example.com"). After DNS resolution every address is checked:
 * loopback, link-local (incl. cloud metadata 169.254.169.254), private,
 * CGNAT, multicast and reserved ranges are refused unless explicitly allowed
 * through SFTP_ALLOW_PRIVATE_NETWORKS (CIDR list — intended for the isolated
 * test SFTP container only).
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { AppError } from "@ocean/shared";

function ipv4ToInt(ip: string): number {
  return ip.split(".").reduce((acc, p) => (acc << 8) + Number(p), 0) >>> 0;
}

function inCidr4(ip: string, cidr: string): boolean {
  const [base, bitsStr] = cidr.split("/");
  const bits = Number(bitsStr);
  if (!base || isIP(base) !== 4 || !(bits >= 0 && bits <= 32)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

const BLOCKED_V4 = [
  "0.0.0.0/8", "10.0.0.0/8", "100.64.0.0/10", "127.0.0.0/8", "169.254.0.0/16", "172.16.0.0/12", "192.0.0.0/24",
  "192.0.2.0/24", "192.168.0.0/16", "198.18.0.0/15", "198.51.100.0/24", "203.0.113.0/24", "224.0.0.0/4", "240.0.0.0/4",
];

export function isBlockedAddress(ip: string, allowCidrs: string[] = []): boolean {
  const v = isIP(ip);
  if (v === 4) {
    if (allowCidrs.some((c) => inCidr4(ip, c))) return false;
    return BLOCKED_V4.some((c) => inCidr4(ip, c));
  }
  if (v === 6) {
    const l = ip.toLowerCase();
    const mapped = l.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isBlockedAddress(mapped[1]!, allowCidrs);
    if (allowCidrs.includes(l)) return false;
    return l === "::1" || l === "::" || l.startsWith("fe8") || l.startsWith("fe9") || l.startsWith("fea") || l.startsWith("feb") ||
      l.startsWith("fc") || l.startsWith("fd") || l.startsWith("ff") || l.startsWith("64:ff9b") || l.startsWith("2001:db8");
  }
  return true;
}

export function hostMatchesAllowlist(host: string, allowlist: string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, "");
  return allowlist.some((pattern) => {
    const p = pattern.trim().toLowerCase();
    if (!p) return false;
    if (p.startsWith("*.")) return h.endsWith(p.slice(1)) && h.length > p.length - 1;
    return h === p;
  });
}

export interface OutboundPolicy {
  allowedHosts: string[];
  allowedPorts: number[] | null;
  allowPrivateCidrs: string[];
}

export function outboundPolicyFromEnv(env: NodeJS.ProcessEnv = process.env): OutboundPolicy {
  const list = (s: string | undefined) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const ports = list(env.SFTP_ALLOWED_PORTS).map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 65536);
  return {
    allowedHosts: list(env.SFTP_ALLOWED_HOSTS ?? "sftp.zvonkodigital.ru"),
    allowedPorts: ports.length ? ports : null,
    allowPrivateCidrs: list(env.SFTP_ALLOW_PRIVATE_NETWORKS),
  };
}

/** Validates the host syntax only (no DNS). Used when saving connection settings. */
export function assertHostSyntax(host: string): void {
  if (!/^[A-Za-z0-9.-]{1,253}$/.test(host) || host.startsWith("-") || host.includes("..")) {
    throw new AppError("host_invalid", "Host must be a DNS name or IP address.", 422);
  }
}

/**
 * Resolves and checks the target. Returns the IP address to connect to, so
 * the connection uses exactly the checked address (no DNS rebinding window).
 */
export async function resolveAllowedTarget(host: string, port: number, policy: OutboundPolicy): Promise<string> {
  assertHostSyntax(host);
  if (!hostMatchesAllowlist(host, policy.allowedHosts)) {
    throw new AppError("host_not_allowed", `Host '${host}' is not in the allowed partner host list (SFTP_ALLOWED_HOSTS).`, 422);
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new AppError("port_invalid", "Port must be between 1 and 65535.", 422);
  if (policy.allowedPorts && !policy.allowedPorts.includes(port)) {
    throw new AppError("port_not_allowed", `Port ${port} is not in SFTP_ALLOWED_PORTS.`, 422);
  }
  let addrs: { address: string }[];
  if (isIP(host)) addrs = [{ address: host }];
  else {
    try {
      addrs = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new AppError("dns_failed", `Host '${host}' could not be resolved.`, 502);
    }
  }
  if (addrs.length === 0) throw new AppError("dns_failed", `Host '${host}' could not be resolved.`, 502);
  for (const a of addrs) {
    if (isBlockedAddress(a.address, policy.allowPrivateCidrs)) {
      throw new AppError("address_blocked", `Host '${host}' resolves to a private, loopback or reserved address; connection refused.`, 422);
    }
  }
  return addrs[0]!.address;
}
