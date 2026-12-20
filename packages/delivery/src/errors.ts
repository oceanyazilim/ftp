/**
 * Classified SFTP errors (ported from legacy sftp.rs). Only NETWORK errors are
 * retried automatically. Authentication, host key, permission, collision,
 * credential, rule and package-integrity errors are never retried.
 */
export type SftpErrorCode =
  | "host_key_unknown" | "host_key_changed" | "auth_failed" | "auth_unsupported" | "key_missing" | "key_passphrase_needed"
  | "key_passphrase_wrong" | "key_unsupported" | "password_missing" | "network" | "permission_denied" | "no_such_path"
  | "remote_disk_full" | "remote_conflict" | "size_mismatch" | "local_file" | "package_hash_mismatch" | "protocol"
  | "cancelled" | "rules_changed" | "rules_unconfirmed" | "target_blocked" | "resume_unsafe";

export class SftpError extends Error {
  constructor(readonly code: SftpErrorCode, message: string, readonly observed?: { algorithm: string; fingerprint: string }) {
    super(message);
    this.name = "SftpError";
  }
  get retryable(): boolean {
    return this.code === "network";
  }
}

export const isSftpError = (e: unknown): e is SftpError => e instanceof SftpError;

export function hostKeyUnknown(o: { algorithm: string; fingerprint: string }): SftpError {
  return new SftpError("host_key_unknown",
    `Server identity is not trusted yet. Fingerprint: ${o.fingerprint} (${o.algorithm}). Compare it with the fingerprint provided by the partner and verify it; no connection is made until then.`, o);
}

export function hostKeyChanged(expected: string, o: { algorithm: string; fingerprint: string }): SftpError {
  return new SftpError("host_key_changed",
    `WARNING: the server host key has changed! Verified: ${expected}, now: ${o.fingerprint} (${o.algorithm}). Connection stopped. Do not continue without confirming with the partner.`, o);
}

/** Maps ssh2 / SFTP status errors onto classified errors. */
export function classify(e: unknown, path = ""): SftpError {
  if (e instanceof SftpError) return e;
  const err = e as { code?: number | string; message?: string; level?: string };
  const msg = String(err?.message ?? e);
  const l = msg.toLowerCase();
  if (err?.code === "EACCES" || err?.code === "EPERM") {
    return new SftpError("target_blocked", "Local network policy denied the outbound connection.");
  }
  // SFTP status codes: 2 NO_SUCH_FILE, 3 PERMISSION_DENIED, 4 FAILURE, 6 NO_CONNECTION, 7 CONNECTION_LOST
  if (err?.code === 2) return new SftpError("no_such_path", `Remote path not found: ${path}`);
  if (err?.code === 3) return new SftpError("permission_denied", `The server refused permission: ${path}`);
  if (err?.code === 6 || err?.code === 7) return new SftpError("network", `Connection lost: ${msg}`);
  if (l.includes("space") || l.includes("quota") || l.includes("disk full")) return new SftpError("remote_disk_full", `Server out of space / quota exceeded: ${msg}`);
  if (l.includes("permission") || l.includes("denied")) return new SftpError("permission_denied", `The server refused permission: ${path}`);
  if (err?.level === "client-authentication" || l.includes("all configured authentication methods failed")) {
    return new SftpError("auth_failed", "Authentication failed (not retried). Check the username, key or password.");
  }
  if (err?.level === "client-timeout" || l.includes("timed out") || l.includes("timeout")) return new SftpError("network", "Connection timed out.");
  if (["ECONNRESET", "ECONNREFUSED", "EHOSTUNREACH", "ENETUNREACH", "ETIMEDOUT", "EPIPE", "EAI_AGAIN"].includes(String(err?.code))) {
    return new SftpError("network", `Network error: ${err.code}`);
  }
  if (l.includes("no matching") || l.includes("handshake failed")) return new SftpError("protocol", `SSH negotiation failed: ${msg}`);
  if (err?.level === "client-socket") return new SftpError("network", `Network error: ${msg}`);
  return new SftpError("protocol", `SFTP protocol error: ${msg}${path ? ` (${path})` : ""}`);
}
