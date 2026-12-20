import { afterEach, describe, expect, it } from "vitest";
import {
  decryptSecret, encryptSecret, generateMasterKey, hashPassword, isBlockedAddress, hostMatchesAllowlist, resolveAllowedTarget,
  resetKeyringCache, rotateSecret, verifyPassword, envelopeKeyVersion, makeSignedToken, readSignedToken,
} from "@ocean/security";
import { redact, registerSecret, sanitizeForAudit } from "@ocean/shared";
import { resolveScope, SYSTEM_ROLES } from "@ocean/auth";

const saved = { ...process.env };
afterEach(() => {
  process.env = { ...saved };
  resetKeyringCache();
});

describe("credential vault (AES-256-GCM)", () => {
  it("encrypts with a unique nonce and decrypts", () => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = generateMasterKey();
    resetKeyringCache();
    const a = encryptSecret("hunter2-secret", "conn1:password");
    const b = encryptSecret("hunter2-secret", "conn1:password");
    expect(a).not.toBe(b);
    expect(a).not.toContain("hunter2");
    expect(decryptSecret(a, "conn1:password")).toBe("hunter2-secret");
  });
  it("binds ciphertext to record and field (AAD)", () => {
    process.env.CREDENTIAL_ENCRYPTION_KEY = generateMasterKey();
    resetKeyringCache();
    const a = encryptSecret("x-secret", "conn1:password");
    expect(() => decryptSecret(a, "conn2:password")).toThrow(/decrypt/);
    const tampered = a.slice(0, -4) + (a.endsWith("AAAA") ? "BBBB" : "AAAA");
    expect(() => decryptSecret(tampered, "conn1:password")).toThrow();
  });
  it("refuses to store secrets without a master key (no plaintext fallback)", () => {
    delete process.env.CREDENTIAL_ENCRYPTION_KEY;
    delete process.env.CREDENTIAL_ENCRYPTION_KEY_FILE;
    resetKeyringCache();
    expect(() => encryptSecret("x", "a")).toThrow(/not configured/);
  });
  it("supports key rotation", () => {
    const k1 = generateMasterKey(), k2 = generateMasterKey();
    process.env.CREDENTIAL_ENCRYPTION_KEY = k1;
    process.env.CREDENTIAL_ENCRYPTION_KEY_VERSION = "1";
    resetKeyringCache();
    const old = encryptSecret("rotate-me", "c:pw");
    process.env.CREDENTIAL_ENCRYPTION_KEY = k2;
    process.env.CREDENTIAL_ENCRYPTION_KEY_VERSION = "2";
    process.env.CREDENTIAL_ENCRYPTION_KEYS = `1:${k1}`;
    resetKeyringCache();
    expect(decryptSecret(old, "c:pw")).toBe("rotate-me");
    const fresh = rotateSecret(old, "c:pw");
    expect(envelopeKeyVersion(fresh)).toBe(2);
    expect(decryptSecret(fresh, "c:pw")).toBe("rotate-me");
  });
});

describe("passwords (Argon2id)", () => {
  it("hashes and verifies", async () => {
    const h = await hashPassword("Correct-Horse-9");
    expect(h.startsWith("$argon2id$")).toBe(true);
    expect(await verifyPassword(h, "Correct-Horse-9")).toBe(true);
    expect(await verifyPassword(h, "wrong-Horse-9")).toBe(false);
  });
  it("enforces a password policy", async () => {
    await expect(hashPassword("short")).rejects.toMatchObject({ code: "weak_password" });
    await expect(hashPassword("alllowercaseletters")).rejects.toMatchObject({ code: "weak_password" });
  });
});

describe("SSRF restrictions", () => {
  it("blocks loopback, private, link-local and metadata addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fd00::1", "fe80::1", "::ffff:127.0.0.1"]) {
      expect(isBlockedAddress(ip), ip).toBe(true);
    }
    expect(isBlockedAddress("93.184.216.34")).toBe(false);
    expect(isBlockedAddress("172.20.0.5", ["172.20.0.0/16"])).toBe(false);
  });
  it("only allowlisted hosts", async () => {
    expect(hostMatchesAllowlist("sftp.zvonkodigital.ru", ["sftp.zvonkodigital.ru"])).toBe(true);
    expect(hostMatchesAllowlist("a.example.com", ["*.example.com"])).toBe(true);
    expect(hostMatchesAllowlist("example.com.evil.io", ["*.example.com"])).toBe(false);
    const policy = { allowedHosts: ["localhost"], allowedPorts: null, allowPrivateCidrs: [] };
    await expect(resolveAllowedTarget("evil.example", 22, policy)).rejects.toMatchObject({ code: "host_not_allowed" });
    await expect(resolveAllowedTarget("127.0.0.1", 22, { ...policy, allowedHosts: ["127.0.0.1"] })).rejects.toMatchObject({ code: "address_blocked" });
    await expect(resolveAllowedTarget("169.254.169.254", 80, { ...policy, allowedHosts: ["169.254.169.254"] })).rejects.toMatchObject({ code: "address_blocked" });
  });
});

describe("secret redaction", () => {
  it("masks registered secrets, URL credentials and key blocks", () => {
    registerSecret("TopSecret-Pass-123");
    expect(redact("auth failed with TopSecret-Pass-123")).not.toContain("TopSecret");
    expect(redact("sftp://lost:hunter22@host/upload")).toBe("sftp://***@host/upload");
    const r = redact("x -----BEGIN OPENSSH PRIVATE KEY-----\nAAAAB3Nza\n-----END OPENSSH PRIVATE KEY----- y");
    expect(r).not.toContain("AAAAB3Nza");
    expect(redact("-----BEGIN RSA PRIVATE KEY-----\ntruncated")).not.toContain("truncated");
  });
  it("audit sanitizer drops credential fields", () => {
    const s = sanitizeForAudit({ host: "h", encPassword: "odv1:...", password: "x", privateKey: "k", nested: { passphrase: "p" } }) as Record<string, unknown>;
    expect(s.host).toBe("h");
    expect(s.encPassword).toBe("[redacted]");
    expect(s.password).toBe("[redacted]");
    expect(JSON.stringify(s)).not.toContain('"k"');
    expect((s.nested as Record<string, unknown>).passphrase).toBe("[redacted]");
  });
});

describe("signed tokens", () => {
  it("expire and reject tampering", () => {
    const t = makeSignedToken({ k: "v" }, "s3cret", 60);
    expect(readSignedToken<{ k: string }>(t, "s3cret")?.k).toBe("v");
    expect(readSignedToken(t, "other")).toBeNull();
    expect(readSignedToken(makeSignedToken({ k: "v" }, "s3cret", -1), "s3cret")).toBeNull();
  });
});

describe("authorization scope", () => {
  const perms = (k: keyof typeof SYSTEM_ROLES) => SYSTEM_ROLES[k].permissions as string[];
  it("org grants do not leak to other organizations", () => {
    const s = resolveScope("u", "orgB", [{ roleKey: "ORG_ADMIN", permissions: perms("ORG_ADMIN"), organizationId: "orgA", labelId: null, artistId: null }]);
    expect(s.permissions.size).toBe(0);
    expect(s.labelIds).toEqual([]);
  });
  it("label-scoped grants restrict catalog to those labels", () => {
    const s = resolveScope("u", "orgA", [{ roleKey: "LABEL_MANAGER", permissions: perms("LABEL_MANAGER"), organizationId: "orgA", labelId: "L1", artistId: null }]);
    expect(s.labelIds).toEqual(["L1"]);
    expect(s.permissions.has("finance.read")).toBe(false);
    expect(s.permissions.has("delivery.send")).toBe(false);
  });
  it("super admin is global", () => {
    const s = resolveScope("u", "anyOrg", [{ roleKey: "SUPER_ADMIN", permissions: perms("SUPER_ADMIN"), organizationId: null, labelId: null, artistId: null }]);
    expect(s.isSuperAdmin).toBe(true);
    expect(s.labelIds).toBeNull();
  });
  it("artist role sees only assigned artists", () => {
    const s = resolveScope("u", "orgA", [{ roleKey: "ARTIST", permissions: perms("ARTIST"), organizationId: "orgA", labelId: null, artistId: "A1" }]);
    expect(s.artistIds).toEqual(["A1"]);
    expect(s.labelIds).toBeNull();
  });
});
