import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, existsSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import ssh2 from "ssh2";
const { utils } = ssh2;
import {
  classify, checkPrivateKey, runTransfer, SftpConnection, testConnection, verifyLocalPackage, observeHostKey,
  type ConnParams, type TransferItem, type TransferStore,
} from "@ocean/delivery";
import { startTestSftp, type TestSftpServer } from "../support/sftp-server";

let srv: TestSftpServer;
let root: string;
const pw = "Test-Password-123";

function params(over: Partial<ConnParams> = {}): ConnParams {
  return {
    host: "test-sftp", address: "127.0.0.1", port: srv.port, username: "lost_label", auth: "PASSWORD", privateKey: null,
    passphrase: null, password: pw, connectTimeoutMs: 5000, trusted: srv.hostKey, ...over,
  };
}

beforeEach(async () => {
  root = mkdtempSync(path.join(tmpdir(), "ocean-sftp-"));
  mkdirSync(path.join(root, "upload"));
  srv = await startTestSftp({ root, username: "lost_label", password: pw });
});
afterEach(async () => {
  await srv.close();
});

function memStore(files: Record<string, Buffer>) {
  const events: string[] = [];
  const checkpoints: number[] = [];
  const store: TransferStore = {
    openLocal: async (it, start = 0) => Readable.from([files[it.deliveryName]!.subarray(start)]),
    markPartial: async (it) => { it.status = "PARTIAL"; },
    checkpoint: async (it, off) => { it.confirmedOffset = off; checkpoints.push(off); },
    markDone: async (it) => { it.status = "DONE"; },
    event: async (_l, m) => { events.push(m); },
    progress: () => undefined,
  };
  return { store, events, checkpoints };
}

function item(seq: number, name: string, data: Buffer, kind: TransferItem["kind"] = "AUDIO"): TransferItem {
  return {
    id: `i${seq}`, seq, kind, deliveryName: name, remotePath: `/upload/0012345678905/${name}`, sizeBytes: data.length,
    sha256: createHash("sha256").update(data).digest("hex"), status: "PENDING", confirmedOffset: 0,
  };
}

describe("host key verification (mandatory)", () => {
  it("unknown host key: refused before authentication, fingerprint reported", async () => {
    await expect(SftpConnection.connect(params({ trusted: null }))).rejects.toMatchObject({ code: "host_key_unknown", observed: srv.hostKey });
  });
  it("changed host key: connection stopped", async () => {
    await expect(SftpConnection.connect(params({ trusted: { algorithm: "ssh-ed25519", fingerprint: "SHA256:AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA" } })))
      .rejects.toMatchObject({ code: "host_key_changed" });
  });
  it("observeHostKey only reads the key", async () => {
    expect(await observeHostKey("127.0.0.1", srv.port, 5000)).toEqual(srv.hostKey);
  });
  it("auth failure is classified and not retryable", async () => {
    const e = await SftpConnection.connect(params({ password: "Wrong-Password-1" })).catch((x) => x);
    expect(e.code).toBe("auth_failed");
    expect(e.retryable).toBe(false);
  });
});

describe("private keys (content based, .dat supported)", () => {
  it("parses OpenSSH keys regardless of file name and detects passphrase issues", async () => {
    const kp = utils.generateKeyPairSync("ed25519", { passphrase: "key-pass-123", cipher: "aes256-ctr", rounds: 4 });
    const datPath = path.join(root, "lost_label.dat");
    writeFileSync(datPath, kp.private);
    const content = readFileSync(datPath, "utf8");
    expect(checkPrivateKey(content, null).code).toBe("key_passphrase_needed");
    expect(checkPrivateKey(content, "wrong-pass").code).toBe("key_passphrase_wrong");
    expect(checkPrivateKey(content, "key-pass-123")).toMatchObject({ ok: true, algorithm: "ssh-ed25519" });
    expect(checkPrivateKey("garbage", null).code).toBe("key_unsupported");

    await srv.close();
    srv = await startTestSftp({ root, username: "lost_label", publicKey: kp.public });
    const conn = await SftpConnection.connect(params({ auth: "KEY", privateKey: content, passphrase: "key-pass-123", password: null }));
    expect(conn.hostKey).toEqual(srv.hostKey);
    conn.close();
  });
});

describe("test connection", () => {
  it("never writes anything", async () => {
    const r = await testConnection(params(), "/upload");
    expect(r).toMatchObject({ authenticated: true, remoteRootExists: true, remoteRootListable: true, entryCount: 0 });
    expect(srv.writtenBytes()).toBe(0);
  });
});

describe("transfer engine", () => {
  const audio1 = randomBytes(20 * 1024 * 1024);
  const audio2 = randomBytes(300 * 1024);
  const art = randomBytes(50 * 1024);
  const xlsx = randomBytes(8 * 1024);
  const files = { "track_001.wav": audio1, "track_002.wav": audio2, "image.jpg": art, "0012345678905.xlsx": xlsx };
  const plan = () => [item(1, "track_001.wav", audio1), item(2, "track_002.wav", audio2), item(3, "image.jpg", art, "ARTWORK"), item(4, "0012345678905.xlsx", xlsx, "EXCEL")];

  it("uploads in order (WAV → artwork → Excel), verifies remote size, records 8 MiB checkpoints", async () => {
    const items = plan();
    const { store, events, checkpoints } = memStore(files);
    await verifyLocalPackage(items, store);
    const order: string[] = [];
    const s2: TransferStore = { ...store, markDone: async (it, v) => { order.push(it.deliveryName); await store.markDone(it, v); } };
    const conn = await SftpConnection.connect(params());
    await runTransfer(conn, items, { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, s2);
    conn.close();
    expect(order).toEqual(["track_001.wav", "track_002.wav", "image.jpg", "0012345678905.xlsx"]);
    expect(readFileSync(path.join(root, "upload", "0012345678905", "track_001.wav")).equals(audio1)).toBe(true);
    expect(checkpoints).toContain(8 * 1024 * 1024);
    expect(checkpoints).toContain(16 * 1024 * 1024);
    expect(events.join(" ")).toContain("size only");
  });

  it("detects package changes after preparation (hash mismatch)", async () => {
    const items = plan();
    items[1]!.sha256 = "0".repeat(64);
    await expect(verifyLocalPackage(items, memStore(files).store)).rejects.toMatchObject({ code: "package_hash_mismatch" });
  });

  it("never overwrites an existing remote file (remote collision)", async () => {
    mkdirSync(path.join(root, "upload", "0012345678905"));
    writeFileSync(path.join(root, "upload", "0012345678905", "track_001.wav"), "existing");
    const conn = await SftpConnection.connect(params());
    await expect(runTransfer(conn, plan(), { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, memStore(files).store))
      .rejects.toMatchObject({ code: "remote_conflict", retryable: false });
    conn.close();
    expect(readFileSync(path.join(root, "upload", "0012345678905", "track_001.wav"), "utf8")).toBe("existing");
  });

  it("interrupted upload resumes only from a confirmed checkpoint", async () => {
    await srv.close();
    srv = await startTestSftp({ root, username: "lost_label", password: pw, dropAfterBytes: 10 * 1024 * 1024 }, srv.hostKeyPrivate);
    const items = plan();
    const { store } = memStore(files);
    const conn = await SftpConnection.connect(params());
    const err = await runTransfer(conn, items, { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, store).catch((e) => e);
    conn.close();
    expect(err.code).toBe("network");
    expect(err.retryable).toBe(true);
    expect(items[0]!.status).toBe("PARTIAL");
    expect(items[0]!.confirmedOffset).toBe(8 * 1024 * 1024);

    const conn2 = await SftpConnection.connect(params());
    await runTransfer(conn2, items, { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, store);
    conn2.close();
    expect(readFileSync(path.join(root, "upload", "0012345678905", "track_001.wav")).equals(audio1)).toBe(true);
    expect(items.every((i) => i.status === "DONE")).toBe(true);
  });

  it("blocks resume when the remote file is shorter than the checkpoint", async () => {
    mkdirSync(path.join(root, "upload", "0012345678905"));
    writeFileSync(path.join(root, "upload", "0012345678905", "track_001.wav"), Buffer.alloc(1024));
    const items = plan();
    items[0]!.status = "PARTIAL";
    items[0]!.confirmedOffset = 8 * 1024 * 1024;
    const conn = await SftpConnection.connect(params());
    await expect(runTransfer(conn, items, { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, memStore(files).store))
      .rejects.toMatchObject({ code: "resume_unsafe" });
    conn.close();
  });

  it("permission denied is not retryable", async () => {
    await srv.close();
    srv = await startTestSftp({ root, username: "lost_label", password: pw, denyWrites: true }, srv.hostKeyPrivate);
    const conn = await SftpConnection.connect(params());
    const e = await runTransfer(conn, plan(), { remoteDir: "/upload/0012345678905", staging: { kind: "none" }, overwriteAllowed: false }, memStore(files).store).catch((x) => x);
    conn.close();
    expect(e.code).toBe("permission_denied");
    expect(e.retryable).toBe(false);
    expect(existsSync(path.join(root, "upload", "0012345678905"))).toBe(false);
  });

  it("staging with temp suffix renames after upload", async () => {
    const items = plan();
    const conn = await SftpConnection.connect(params());
    await runTransfer(conn, items, { remoteDir: "/upload/0012345678905", staging: { kind: "temp_suffix", ext: ".part" }, overwriteAllowed: false }, memStore(files).store);
    conn.close();
    expect(existsSync(path.join(root, "upload", "0012345678905", "image.jpg"))).toBe(true);
    expect(existsSync(path.join(root, "upload", "0012345678905", "image.jpg.part"))).toBe(false);
  });
});

it("distinguishes local connection denial from remote file permissions", () => {
  const error = classify(Object.assign(new Error("connect EACCES"), { code: "EACCES" }));
  expect(error.code).toBe("target_blocked");
  expect(error.retryable).toBe(false);
  expect(classify(Object.assign(new Error("denied"), { code: 3 })).code).toBe("permission_denied");
});
