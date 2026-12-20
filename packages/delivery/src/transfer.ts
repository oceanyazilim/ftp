/**
 * Delivery transfer engine (ported from legacy transfer.rs `attempt_upload`).
 *
 * Order: audio files → artwork → Excel (if submitted via SFTP) → marker (if any).
 * Remote files are never deleted. Existing remote files are never overwritten
 * unless the redelivery policy is confirmed AND explicitly says "overwrite".
 * Remote verification is a SIZE comparison only — cryptographic verification
 * is never claimed (SFTP servers generally expose no hash).
 *
 * Resume uses only confirmed checkpoints recorded by this delivery. If the
 * remote file is shorter than the confirmed checkpoint, a safe resume is not
 * possible and the attempt is blocked with `resume_unsafe`.
 */
import { createHash } from "node:crypto";
import { PassThrough, type Readable } from "node:stream";
import { classify, SftpError } from "./errors";
import type { ConnParams, SftpConnection } from "./sftp";

export type Staging = { kind: "none" } | { kind: "temp_suffix"; ext: string };

export interface TransferItem {
  id: string;
  seq: number;
  kind: "AUDIO" | "ARTWORK" | "EXCEL" | "MARKER" | "METADATA" | "TEXT";
  deliveryName: string;
  remotePath: string;
  sizeBytes: number;
  sha256: string;
  /** PENDING | PARTIAL | DONE */
  status: "PENDING" | "PARTIAL" | "DONE" | "SKIPPED";
  /** Last confirmed checkpoint for this delivery (bytes). */
  confirmedOffset: number;
}

export interface TransferProgress {
  phase: "verifying_local" | "connecting" | "uploading" | "verifying_remote";
  itemSeq: number | null;
  fileName: string | null;
  fileSent: number;
  fileTotal: number;
  totalSent: number;
  totalBytes: number;
  speedBps: number | null;
  etaSeconds: number | null;
}

/** Persistence callbacks — implemented by the worker against PostgreSQL. */
export interface TransferStore {
  openLocal(item: TransferItem, start?: number): Promise<Readable>;
  markPartial(item: TransferItem): Promise<void>;
  checkpoint(item: TransferItem, offset: number): Promise<void>;
  markDone(item: TransferItem, verification: "SIZE"): Promise<void>;
  event(level: "info" | "warn" | "error", message: string): Promise<void>;
  progress(p: TransferProgress): void;
}

export interface TransferOptions {
  remoteDir: string;
  staging: Staging;
  overwriteAllowed: boolean;
  signal?: AbortSignal;
}

/** Re-hashes every pending package file; any change since preparation aborts the attempt. */
export async function verifyLocalPackage(items: TransferItem[], store: TransferStore, signal?: AbortSignal): Promise<void> {
  for (const it of items.filter((i) => i.status !== "DONE")) {
    if (signal?.aborted) throw new SftpError("cancelled", "The operation was stopped.");
    const h = createHash("sha256");
    let size = 0;
    for await (const c of await store.openLocal(it)) {
      const b = c as Buffer;
      size += b.length;
      h.update(b);
    }
    if (size !== it.sizeBytes || h.digest("hex") !== it.sha256) {
      throw new SftpError("package_hash_mismatch", `Package file '${it.deliveryName}' changed after it was prepared (SHA-256 mismatch). Prepare the package again.`);
    }
  }
}

export async function runTransfer(
  conn: SftpConnection, uploads: TransferItem[], opts: TransferOptions, store: TransferStore,
): Promise<void> {
  const totalBytes = uploads.reduce((s, i) => s + i.sizeBytes, 0);
  let doneBytes = uploads.filter((i) => i.status === "DONE").reduce((s, i) => s + i.sizeBytes, 0);
  const remoteRoot = opts.remoteDir.slice(0, opts.remoteDir.lastIndexOf("/")) || "/";
  if (!(await conn.isDir(remoteRoot))) throw new SftpError("no_such_path", `Remote path not found: ${remoteRoot}`);
  await conn.ensureDir(opts.remoteDir);

  for (const it of [...uploads].sort((a, b) => a.seq - b.seq)) {
    if (it.status === "DONE") continue;
    if (opts.signal?.aborted) throw new SftpError("cancelled", "The operation was stopped.");
    const parent = it.remotePath.slice(0, it.remotePath.lastIndexOf("/"));
    if (parent && parent !== opts.remoteDir) await conn.ensureDir(parent);

    const target = it.remotePath;
    const uploadPath = opts.staging.kind === "temp_suffix" ? `${target}${opts.staging.ext}` : target;
    const ours = it.status === "PARTIAL";
    const checkpoint = ours ? Math.min(it.confirmedOffset, it.sizeBytes) : 0;
    let offset = 0;

    const existingTarget = await conn.remoteSize(target);
    if (existingTarget !== null) {
      if (opts.staging.kind === "none" && ours) {
        if (existingTarget < checkpoint) {
          throw new SftpError("resume_unsafe", `${it.deliveryName}: remote file is shorter (${existingTarget} B) than the confirmed checkpoint (${checkpoint} B); a safe resume is not possible.`);
        }
        offset = checkpoint;
      } else if (opts.overwriteAllowed) {
        await store.event("warn", `Redelivery: ${it.deliveryName} will be overwritten (confirmed redelivery policy).`);
      } else {
        throw new SftpError("remote_conflict", `Remote file already exists and was not overwritten: ${target}`);
      }
    }
    if (opts.staging.kind === "temp_suffix") {
      const existingTmp = await conn.remoteSize(uploadPath);
      if (existingTmp !== null) {
        if (!ours) throw new SftpError("remote_conflict", `Remote file already exists and was not overwritten: ${uploadPath}`);
        if (existingTmp < checkpoint) throw new SftpError("resume_unsafe", `${it.deliveryName}: staged remote file is shorter than the confirmed checkpoint.`);
        offset = checkpoint;
      }
    }
    if (offset > 0) await store.event("info", `${it.deliveryName}: resuming from confirmed checkpoint at ${offset} bytes.`);
    await store.markPartial(it);

    const started = Date.now();
    let lastEmit = 0;
    const baseDone = doneBytes;
    const src = await store.openLocal(it, offset);
    const pass = new PassThrough({ highWaterMark: 1024 * 1024 });
    src.on("error", (e) => pass.destroy(e));
    src.pipe(pass);
    const pendingCheckpoints: Promise<void>[] = [];
    try {
      await conn.upload(pass, uploadPath, offset, it.sizeBytes, {
        exclusive: offset === 0 && !(existingTarget !== null && opts.overwriteAllowed),
        signal: opts.signal,
        onProgress: (sent, cp) => {
          const now = Date.now();
          if (now - lastEmit >= 250 || sent === it.sizeBytes) {
            lastEmit = now;
            const el = Math.max(0.001, (now - started) / 1000);
            const speed = (sent - offset) / el;
            const totalSent = baseDone + sent;
            store.progress({
              phase: "uploading", itemSeq: it.seq, fileName: it.deliveryName, fileSent: sent, fileTotal: it.sizeBytes,
              totalSent, totalBytes, speedBps: speed, etaSeconds: speed > 1 ? (totalBytes - totalSent) / speed : null,
            });
          }
          if (cp !== null) pendingCheckpoints.push(store.checkpoint(it, cp));
        },
      });
    } catch (e) {
      await Promise.allSettled(pendingCheckpoints);
      throw classify(e, uploadPath);
    }
    await Promise.all(pendingCheckpoints);

    if (opts.staging.kind === "temp_suffix") {
      if ((await conn.remoteSize(target)) !== null && !opts.overwriteAllowed) {
        throw new SftpError("remote_conflict", `Remote file already exists and was not overwritten: ${target}`);
      }
      await conn.rename(uploadPath, target);
    }
    store.progress({ phase: "verifying_remote", itemSeq: it.seq, fileName: it.deliveryName, fileSent: it.sizeBytes, fileTotal: it.sizeBytes, totalSent: baseDone + it.sizeBytes, totalBytes, speedBps: null, etaSeconds: null });
    const rsz = await conn.remoteSize(target);
    if (rsz !== it.sizeBytes) {
      throw new SftpError("size_mismatch", `${it.deliveryName}: local ${it.sizeBytes} bytes, remote ${rsz ?? "missing"}.`);
    }
    await store.markDone(it, "SIZE");
    doneBytes += it.sizeBytes;
    await store.event("info", `${it.deliveryName} uploaded (${it.sizeBytes} bytes, remote size matches). Verification: size only.`);
  }
}

export type { ConnParams };
