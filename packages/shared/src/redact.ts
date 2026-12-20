/**
 * Secret redaction. Every string that is written to logs, delivery events,
 * audit records or error responses passes through `redact`.
 *
 * - Registered secret values (passwords, passphrases) are replaced with `***`.
 * - Credentials embedded in URLs (`scheme://user:pass@host`) are masked.
 * - Private key blocks are removed entirely.
 * - Server-side storage roots are shortened so internal paths are not leaked.
 */

const secrets = new Set<string>();
const pathRoots = new Set<string>();

const URL_CREDS = /\b([a-z][a-z0-9+.-]*:\/\/)[^/\s:@]+:[^/\s@]*@/gi;
const KEY_BLOCK = /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g;
const PUTTY_KEY = /PuTTY-User-Key-File-[\s\S]*?(Private-MAC:[^\n]*|$)/g;
const SENSITIVE_KEYS = /^(password|passphrase|privateKey|private_key|secret|token|accessKey|secretKey|apiKey|enc[A-Z]\w*|encrypted\w*|authorization|cookie|sessionToken|passwordHash|tokenHash|Password|Passphrase)$/;

/** Values shorter than 4 characters are ignored to avoid false positives. */
export function registerSecret(value: string | null | undefined): void {
  const v = value?.trim();
  if (!v || v.length < 4) return;
  secrets.add(v);
}

export function unregisterSecret(value: string): void {
  secrets.delete(value.trim());
}

export function registerPathRoot(root: string | null | undefined): void {
  if (root && root.length > 3) pathRoots.add(root);
}

export function redact(input: string): string {
  let out = input.replace(KEY_BLOCK, "[private key removed]").replace(PUTTY_KEY, "[private key removed]");
  out = out.replace(URL_CREDS, "$1***@");
  const sorted = [...secrets].sort((a, b) => b.length - a.length);
  for (const s of sorted) {
    if (out.includes(s)) out = out.split(s).join("***");
  }
  for (const root of pathRoots) {
    for (const variant of [root, root.replace(/\\/g, "/")]) {
      if (out.includes(variant)) out = out.split(variant).join("<storage>");
    }
  }
  return out;
}

/**
 * Deep-copies a value for audit/log storage, dropping any property whose key
 * looks like a credential and redacting every string.
 */
export function sanitizeForAudit(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[truncated]";
  if (value === null || value === undefined) return value ?? null;
  if (typeof value === "string") return redact(value).slice(0, 4000);
  if (typeof value === "bigint") return value.toString();
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) return value.slice(0, 200).map((v) => sanitizeForAudit(v, depth + 1));
  if (typeof value === "object") {
    // Decimal.js / Prisma.Decimal
    const maybeDecimal = value as { toFixed?: unknown; d?: unknown };
    if (typeof maybeDecimal.toFixed === "function" && "d" in maybeDecimal) return String(value);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.test(k)) {
        out[k] = v === null || v === undefined || v === "" ? null : "[redacted]";
        continue;
      }
      out[k] = sanitizeForAudit(v, depth + 1);
    }
    return out;
  }
  return String(value);
}

/** Display only the file name, never the full local path. */
export function fileNameOnly(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1] || "?";
}
