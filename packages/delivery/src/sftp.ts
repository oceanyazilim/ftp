/**
 * SFTP client (SSH/SFTP only — never falls back to plain FTP).
 *
 * - Host key verification is mandatory and cannot be skipped. With no
 *   verified fingerprint the handshake is aborted BEFORE authentication and
 *   the observed fingerprint is reported for out-of-band comparison.
 * - Private keys are recognised from their content (OpenSSH, PEM, PuTTY .ppk,
 *   including keys stored in .dat files). Key material never reaches logs.
 */
import { createHash } from "node:crypto";
import type { Readable } from "node:stream";
// ssh2 is CommonJS: use the default import (named ESM imports of `utils` fail under native Node ESM).
import ssh2 from "ssh2";
import type { ConnectConfig, SFTPWrapper, Stats } from "ssh2";
const { Client, utils } = ssh2;
type Client = InstanceType<typeof ssh2.Client>;
import { registerSecret } from "@ocean/shared";
import { classify, hostKeyChanged, hostKeyUnknown, SftpError } from "./errors";

export type AuthMethod = "KEY" | "PASSWORD" | "KEY_PASSWORD";

export interface ConnParams {
  /** Host name shown to users and used for allowlisting. */
  host: string;
  /** Address actually dialled (resolved + SSRF-checked). */
  address: string;
  port: number;
  username: string;
  auth: AuthMethod;
  privateKey: string | null;
  passphrase: string | null;
  password: string | null;
  connectTimeoutMs: number;
  /** Verified host key; null => connection is refused after reporting the observed key. */
  trusted: { algorithm: string; fingerprint: string } | null;
}

export interface ObservedHostKey {
  algorithm: string;
  fingerprint: string;
}

export function fingerprintOf(keyBlob: Buffer): ObservedHostKey {
  const algLen = keyBlob.readUInt32BE(0);
  const algorithm = keyBlob.toString("latin1", 4, 4 + algLen);
  const fp = createHash("sha256").update(keyBlob).digest("base64").replace(/=+$/, "");
  return { algorithm, fingerprint: `SHA256:${fp}` };
}

export interface KeyCheck {
  ok: boolean;
  algorithm: string | null;
  code?: "key_passphrase_needed" | "key_passphrase_wrong" | "key_unsupported";
  message?: string;
}

/** Validates private key content server-side (format decided by content, not extension). */
export function checkPrivateKey(content: string, passphrase: string | null): KeyCheck {
  const trimmed = content.trim();
  if (!trimmed) return { ok: false, algorithm: null, code: "key_unsupported", message: "The key file is empty." };
  const parsed = utils.parseKey(trimmed, passphrase ?? undefined);
  if (parsed instanceof Error) {
    const m = parsed.message.toLowerCase();
    if (m.includes("encrypted") && !passphrase) {
      return { ok: false, algorithm: null, code: "key_passphrase_needed", message: "The private key is encrypted; enter its passphrase." };
    }
    if (m.includes("bad passphrase") || m.includes("decrypt") || (m.includes("encrypted") && passphrase)) {
      return { ok: false, algorithm: null, code: "key_passphrase_wrong", message: "The key passphrase is wrong (it may have been confused with the account password)." };
    }
    return { ok: false, algorithm: null, code: "key_unsupported", message: "The key format or cipher is not supported." };
  }
  const key = Array.isArray(parsed) ? parsed[0] : parsed;
  if (!key || !key.isPrivateKey()) return { ok: false, algorithm: null, code: "key_unsupported", message: "The file does not contain a private key." };
  return { ok: true, algorithm: key.type };
}

export class SftpConnection {
  /** Rejects when the SSH connection or SFTP channel closes; pending requests race against it. */
  private readonly closed: Promise<never>;
  private isClosed = false;

  private constructor(private readonly client: Client, readonly sftp: SFTPWrapper, readonly hostKey: ObservedHostKey) {
    this.closed = new Promise<never>((_, reject) => {
      const onClose = () => {
        this.isClosed = true;
        reject(new SftpError("network", "Connection lost during transfer."));
      };
      client.once("close", onClose);
      client.once("end", onClose);
      sftp.once("close", onClose);
    });
    this.closed.catch(() => undefined);
  }

  /** Races an SFTP request against connection loss (ssh2 may never call back pending requests). */
  private guard<T>(p: Promise<T>): Promise<T> {
    if (this.isClosed) return Promise.reject(new SftpError("network", "Connection lost during transfer."));
    return Promise.race([p, this.closed]);
  }

  static connect(p: ConnParams, signal?: AbortSignal): Promise<SftpConnection> {
    if (p.auth !== "PASSWORD") {
      if (!p.privateKey) return Promise.reject(new SftpError("key_missing", "No private key is configured."));
      const kc = checkPrivateKey(p.privateKey, p.passphrase);
      if (!kc.ok) return Promise.reject(new SftpError(kc.code!, kc.message!));
    }
    if (p.auth !== "KEY" && !p.password) return Promise.reject(new SftpError("password_missing", "The account password is not configured."));
    registerSecret(p.password);
    registerSecret(p.passphrase);

    return new Promise((resolve, reject) => {
      const client = new Client();
      let observed: ObservedHostKey | null = null;
      let settled = false;
      const fail = (e: unknown) => {
        if (settled) return;
        settled = true;
        client.end();
        if (observed && (!p.trusted || p.trusted.fingerprint !== observed.fingerprint || p.trusted.algorithm !== observed.algorithm)) {
          reject(p.trusted ? hostKeyChanged(`${p.trusted.fingerprint} (${p.trusted.algorithm})`, observed) : hostKeyUnknown(observed));
          return;
        }
        reject(classify(e));
      };
      const onAbort = () => fail(new SftpError("cancelled", "The operation was stopped."));
      signal?.addEventListener("abort", onAbort, { once: true });

      const cfg: ConnectConfig = {
        host: p.address,
        port: p.port,
        username: p.username,
        readyTimeout: p.connectTimeoutMs,
        keepaliveInterval: 20000,
        keepaliveCountMax: 3,
        hostVerifier: (key: Buffer) => {
          observed = fingerprintOf(key);
          return !!p.trusted && p.trusted.fingerprint === observed.fingerprint && p.trusted.algorithm === observed.algorithm;
        },
        tryKeyboard: false,
      };
      if (p.auth !== "PASSWORD") {
        cfg.privateKey = p.privateKey!;
        if (p.passphrase) cfg.passphrase = p.passphrase;
      }
      if (p.auth !== "KEY") cfg.password = p.password!;
      if (p.auth === "KEY_PASSWORD") {
        // Server may require publickey AND password (partial success).
        const methods: string[] = ["publickey", "password"];
        cfg.authHandler = methods as unknown as ConnectConfig["authHandler"];
      }

      client.once("ready", () => {
        client.sftp((err, sftp) => {
          signal?.removeEventListener("abort", onAbort);
          if (err) return fail(err);
          settled = true;
          resolve(new SftpConnection(client, sftp, observed!));
        });
      });
      client.once("error", fail);
      client.once("close", () => fail(new SftpError("network", "Connection closed by the server.")));
      try {
        client.connect(cfg);
      } catch (e) {
        fail(e);
      }
    });
  }

  close(): void {
    try {
      this.sftp.end();
    } catch { /* ignore */ }
    this.client.end();
  }

  stat(path: string): Promise<Stats | null> {
    return this.guard(new Promise((resolve, reject) => {
      this.sftp.stat(path, (err, st) => {
        if (!err) return resolve(st);
        const c = classify(err, path);
        if (c.code === "no_such_path") resolve(null);
        else reject(c);
      });
    }));
  }

  async remoteSize(path: string): Promise<number | null> {
    const st = await this.stat(path);
    return st ? st.size : null;
  }

  /** Reads a small remote file; null when it does not exist. Never reads more than maxBytes. */
  async readSmall(path: string, maxBytes = 64 * 1024): Promise<Buffer | null> {
    const size = await this.remoteSize(path);
    if (size === null) return null;
    const want = Math.min(size, maxBytes);
    if (want === 0) return Buffer.alloc(0);
    const handle = await this.guard(new Promise<Buffer>((resolve, reject) => this.sftp.open(path, "r", (err, h) => (err ? reject(classify(err, path)) : resolve(h)))));
    try {
      const out = Buffer.alloc(want);
      let pos = 0;
      while (pos < want) {
        const n = await this.guard(new Promise<number>((resolve, reject) => this.sftp.read(handle, out, pos, want - pos, pos, (err, bytes) => (err ? reject(classify(err, path)) : resolve(bytes)))));
        if (n === 0) break;
        pos += n;
      }
      return out.subarray(0, pos);
    } finally {
      if (!this.isClosed) await this.guard(new Promise<void>((resolve) => this.sftp.close(handle, () => resolve()))).catch(() => undefined);
    }
  }

  async isDir(path: string): Promise<boolean> {
    const st = await this.stat(path);
    return !!st && st.isDirectory();
  }

  async ensureDir(path: string): Promise<void> {
    if (await this.isDir(path)) return;
    await this.guard(new Promise<void>((resolve, reject) => this.sftp.mkdir(path, (err) => (err ? reject(classify(err, path)) : resolve()))));
  }

  listCount(path: string): Promise<number> {
    return this.guard(new Promise((resolve, reject) => this.sftp.readdir(path, (err, list) => (err ? reject(classify(err, path)) : resolve(list.length)))));
  }

  rename(from: string, to: string): Promise<void> {
    return this.guard(new Promise((resolve, reject) => this.sftp.rename(from, to, (err) => (err ? reject(classify(err, to)) : resolve()))));
  }

  /**
   * Streams `source` (positioned at `offset`) to `remote`.
   * Writes are pipelined; every CHECKPOINT bytes all outstanding writes are
   * awaited, so the remote file is guaranteed to contain a contiguous prefix
   * up to that point. Only these confirmed checkpoints are reported as safe
   * resume positions — the remote file size alone is not trusted.
   * `exclusive` creates the file with O_EXCL so an existing file is never overwritten.
   */
  async upload(
    source: Readable, remote: string, offset: number, total: number,
    opts: { exclusive: boolean; signal?: AbortSignal; onProgress: (sent: number, checkpoint: number | null) => void },
  ): Promise<number> {
    const CHECKPOINT = 8 * 1024 * 1024;
    const MAX_INFLIGHT = 16;
    const flags = offset > 0 ? "r+" : opts.exclusive ? "wx" : "w";
    const handle = await this.guard(new Promise<Buffer>((resolve, reject) =>
      this.sftp.open(remote, flags, 0o644, (err, h) => (err ? reject(classify(err, remote)) : resolve(h)))));
    let pos = offset;
    let nextCp = offset + CHECKPOINT;
    const inflight = new Set<Promise<void>>();
    let firstErr: unknown = null;
    const write = (buf: Buffer, at: number) => {
      const p = new Promise<void>((resolve) => {
        this.sftp.write(handle, buf, 0, buf.length, at, (err) => {
          if (err && !firstErr) firstErr = classify(err, remote);
          resolve();
        });
      });
      inflight.add(p);
      p.finally(() => inflight.delete(p));
    };
    const drain = async () => {
      await this.guard(Promise.all([...inflight]));
      if (firstErr) throw firstErr;
    };
    try {
      for await (const chunk of source) {
        if (opts.signal?.aborted) throw new SftpError("cancelled", "The operation was stopped.");
        let buf = Buffer.from(chunk as Uint8Array);
        while (buf.length > 0) {
          const piece = buf.subarray(0, 32 * 1024);
          buf = buf.subarray(piece.length);
          write(piece, pos);
          pos += piece.length;
          if (inflight.size >= MAX_INFLIGHT) await this.guard(Promise.race([...inflight]));
          if (firstErr) throw firstErr;
          if (pos >= nextCp) {
            await drain();
            nextCp = pos + CHECKPOINT;
            opts.onProgress(pos, pos);
          } else {
            opts.onProgress(pos, null);
          }
        }
      }
      await drain();
      if (pos !== total) throw new SftpError("local_file", `Local file size changed during upload (${pos} of ${total} bytes read).`);
      opts.onProgress(pos, pos);
      return pos;
    } finally {
      if (!this.isClosed) await this.guard(new Promise<void>((resolve) => this.sftp.close(handle, () => resolve()))).catch(() => undefined);
    }
  }
}

export interface TestReport {
  hostKey: ObservedHostKey;
  authenticated: boolean;
  remoteRootExists: boolean;
  remoteRootListable: boolean;
  entryCount: number | null;
  note: string;
}

/** "Test connection": connects, authenticates, checks the remote root. Never uploads, deletes or renames. */
export async function testConnection(p: ConnParams, root: string): Promise<TestReport> {
  const conn = await SftpConnection.connect(p);
  try {
    let exists = false, listable = false, count: number | null = null;
    try {
      exists = await conn.isDir(root);
      if (exists) {
        try {
          count = await conn.listCount(root);
          listable = true;
        } catch { /* listing not permitted */ }
      }
    } catch (e) {
      if (classify(e).code === "permission_denied") exists = true;
      else throw e;
    }
    return {
      hostKey: conn.hostKey, authenticated: true, remoteRootExists: exists, remoteRootListable: listable, entryCount: count,
      note: "Write permission is not verified by this test (no file is uploaded).",
    };
  } finally {
    conn.close();
  }
}

/**
 * Fetches only the host key of a server (handshake aborted before authentication).
 * Used by "Test connection" when no fingerprint is verified yet.
 */
export function observeHostKey(address: string, port: number, timeoutMs: number): Promise<ObservedHostKey> {
  return new Promise((resolve, reject) => {
    const client = new Client();
    let observed: ObservedHostKey | null = null;
    let finished = false;
    const done = (error?: Error) => {
      if (finished) return;
      finished = true;
      client.end();
      if (observed) resolve(observed);
      else if (error) reject(classify(error));
      else reject(new SftpError("network", "The server did not present a host key."));
    };
    client.on("error", done);
    client.on("close", () => done());
    client.connect({
      host: address, port, username: "ocean-hostkey-probe", readyTimeout: timeoutMs,
      hostVerifier: (key: Buffer) => {
        observed = fingerprintOf(key);
        return false;
      },
    });
  });
}
