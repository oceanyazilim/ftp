/**
 * Credential vault — AES-256-GCM authenticated encryption.
 *
 * - The master key comes from CREDENTIAL_ENCRYPTION_KEY (base64, 32 bytes) or a
 *   Docker secret file (CREDENTIAL_ENCRYPTION_KEY_FILE). It is never stored in
 *   the database.
 * - Key rotation: CREDENTIAL_ENCRYPTION_KEYS may list older keys as
 *   "1:base64,2:base64"; CREDENTIAL_ENCRYPTION_KEY_VERSION selects the active one.
 * - Every encryption uses a fresh random 96-bit nonce.
 * - The record id and field name are bound as additional authenticated data,
 *   so ciphertext cannot be swapped between records or fields.
 * - If no master key is configured, encryption FAILS. There is no plaintext fallback.
 *
 * Envelope format: "odv1:<keyVersion>:<nonce b64>:<tag b64>:<ciphertext b64>"
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { AppError } from "@ocean/shared";

interface Keyring {
  active: number;
  keys: Map<number, Buffer>;
}

let cached: Keyring | null = null;

function decodeKey(b64: string, label: string): Buffer {
  const k = Buffer.from(b64.trim(), "base64");
  if (k.length !== 32) throw new AppError("vault_misconfigured", `${label} must be 32 bytes encoded as base64.`, 500);
  return k;
}

export function loadKeyring(env: NodeJS.ProcessEnv = process.env): Keyring {
  const keys = new Map<number, Buffer>();
  const active = Number.parseInt(env.CREDENTIAL_ENCRYPTION_KEY_VERSION ?? "1", 10);
  let primary = env.CREDENTIAL_ENCRYPTION_KEY;
  if (!primary && env.CREDENTIAL_ENCRYPTION_KEY_FILE) {
    try {
      primary = readFileSync(env.CREDENTIAL_ENCRYPTION_KEY_FILE, "utf8");
    } catch {
      throw new AppError("vault_misconfigured", "CREDENTIAL_ENCRYPTION_KEY_FILE could not be read.", 500);
    }
  }
  if (primary) keys.set(active, decodeKey(primary, "CREDENTIAL_ENCRYPTION_KEY"));
  for (const part of (env.CREDENTIAL_ENCRYPTION_KEYS ?? "").split(",").map((s) => s.trim()).filter(Boolean)) {
    const [v, k] = part.split(":");
    const ver = Number.parseInt(v ?? "", 10);
    if (!Number.isFinite(ver) || !k) throw new AppError("vault_misconfigured", "CREDENTIAL_ENCRYPTION_KEYS must be 'version:base64' entries.", 500);
    if (!keys.has(ver)) keys.set(ver, decodeKey(k, `Key version ${ver}`));
  }
  return { active, keys };
}

function keyring(): Keyring {
  cached ??= loadKeyring();
  return cached;
}

/** For tests and key rotation tooling. */
export function resetKeyringCache(): void {
  cached = null;
}

export function vaultConfigured(): boolean {
  try {
    const k = keyring();
    return k.keys.has(k.active);
  } catch {
    return false;
  }
}

export function activeKeyVersion(): number {
  return keyring().active;
}

export function encryptSecret(plaintext: string, aad: string): string {
  const ring = keyring();
  const key = ring.keys.get(ring.active);
  if (!key) {
    throw new AppError("vault_not_configured", "Credential encryption key is not configured. Secrets cannot be stored.", 500);
  }
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(Buffer.from(aad, "utf8"));
  const ct = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ["odv1", String(ring.active), nonce.toString("base64"), tag.toString("base64"), ct.toString("base64")].join(":");
}

export function decryptSecret(envelope: string, aad: string): string {
  const parts = envelope.split(":");
  if (parts.length !== 5 || parts[0] !== "odv1") throw new AppError("vault_corrupt", "Stored credential has an unknown format.", 500);
  const ver = Number.parseInt(parts[1]!, 10);
  const key = keyring().keys.get(ver);
  if (!key) throw new AppError("vault_key_missing", `Encryption key version ${ver} is not available.`, 500);
  try {
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(parts[2]!, "base64"));
    decipher.setAAD(Buffer.from(aad, "utf8"));
    decipher.setAuthTag(Buffer.from(parts[3]!, "base64"));
    return Buffer.concat([decipher.update(Buffer.from(parts[4]!, "base64")), decipher.final()]).toString("utf8");
  } catch {
    throw new AppError("vault_auth_failed", "Stored credential could not be decrypted (wrong key or tampered data).", 500);
  }
}

export function envelopeKeyVersion(envelope: string | null | undefined): number | null {
  if (!envelope) return null;
  const v = Number.parseInt(envelope.split(":")[1] ?? "", 10);
  return Number.isFinite(v) ? v : null;
}

/** Re-encrypts with the active key (rotation). */
export function rotateSecret(envelope: string, aad: string): string {
  return encryptSecret(decryptSecret(envelope, aad), aad);
}

export function generateMasterKey(): string {
  return randomBytes(32).toString("base64");
}
