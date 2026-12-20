import { createReadStream, createWriteStream, constants as fsc } from "node:fs";
import { mkdir, open, readdir, rename, rm, stat, lstat, copyFile, realpath } from "node:fs/promises";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "node:stream";
import { AppError, isSafeStorageKey, registerPathRoot } from "@ocean/shared";
import type { StorageProvider, StoredObjectInfo } from "./provider";

/**
 * Persistent local storage (Docker volume). Defends against path traversal
 * (keys are validated and resolved under the root) and symlink abuse (every
 * path component is checked with lstat; files are opened with O_NOFOLLOW where
 * the platform supports it).
 */
export class LocalStorageProvider implements StorageProvider {
  readonly kind = "local" as const;
  private readonly root: string;
  private rootReal: string | null = null;

  constructor(root: string) {
    this.root = path.resolve(root);
    registerPathRoot(this.root);
  }

  private async resolve(key: string): Promise<string> {
    if (!isSafeStorageKey(key)) throw new AppError("unsafe_path", "Invalid storage key.", 400);
    this.rootReal ??= await realpath(this.root).catch(async () => {
      await mkdir(this.root, { recursive: true });
      return realpath(this.root);
    });
    const full = path.resolve(this.rootReal, ...key.split("/"));
    if (!full.startsWith(this.rootReal + path.sep)) throw new AppError("unsafe_path", "Storage key escapes the storage root.", 400);
    // Reject symlinks in any existing component.
    let cur = this.rootReal;
    for (const seg of key.split("/")) {
      cur = path.join(cur, seg);
      try {
        const st = await lstat(cur);
        if (st.isSymbolicLink()) throw new AppError("unsafe_path", "Symbolic links are not allowed in storage.", 400);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "ENOENT") break;
        throw e;
      }
    }
    return full;
  }

  private static readonly NOFOLLOW = (fsc as Record<string, number>).O_NOFOLLOW ?? 0;

  async put(key: string, body: Readable | Buffer): Promise<void> {
    const full = await this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    const tmp = `${full}.tmp-${process.pid}-${Date.now()}`;
    const src = Buffer.isBuffer(body) ? Readable.from([body]) : body;
    await pipeline(src, createWriteStream(tmp, { flags: "wx", mode: 0o640 }));
    await rename(tmp, full);
  }

  async append(key: string, body: Buffer, expectedOffset: number): Promise<number> {
    const full = await this.resolve(key);
    await mkdir(path.dirname(full), { recursive: true });
    const fh = await open(full, fsc.O_WRONLY | fsc.O_CREAT | LocalStorageProvider.NOFOLLOW, 0o640);
    try {
      const { size } = await fh.stat();
      if (size !== expectedOffset) throw new AppError("upload_offset_mismatch", `Upload offset mismatch (server has ${size} bytes).`, 409, { received: size });
      await fh.write(body, 0, body.length, size);
      return size + body.length;
    } finally {
      await fh.close();
    }
  }

  async get(key: string, range?: { start: number; end: number }): Promise<Readable> {
    const full = await this.resolve(key);
    const st = await lstat(full).catch(() => null);
    if (!st || !st.isFile()) throw AppError.notFound("File");
    // Open by path (not via a FileHandle fd, which may be closed by GC mid-stream); O_NOFOLLOW refuses symlinks.
    return createReadStream(full, { flags: (fsc.O_RDONLY | LocalStorageProvider.NOFOLLOW) as unknown as string /* numeric flags are accepted by fs.open */, start: range?.start, end: range?.end });
  }

  async read(key: string, start: number, length: number): Promise<Buffer> {
    const full = await this.resolve(key);
    const fh = await open(full, fsc.O_RDONLY | LocalStorageProvider.NOFOLLOW);
    try {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await fh.read(buf, 0, length, start);
      return buf.subarray(0, bytesRead);
    } finally {
      await fh.close();
    }
  }

  async stat(key: string): Promise<StoredObjectInfo | null> {
    const full = await this.resolve(key);
    try {
      const s = await stat(full);
      return s.isFile() ? { key, sizeBytes: s.size, modifiedAt: s.mtime } : null;
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await rm(await this.resolve(key), { force: true });
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    const from = await this.resolve(fromKey);
    const to = await this.resolve(toKey);
    await mkdir(path.dirname(to), { recursive: true });
    await copyFile(from, to, fsc.COPYFILE_EXCL);
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    const from = await this.resolve(fromKey);
    const to = await this.resolve(toKey);
    await mkdir(path.dirname(to), { recursive: true });
    await rename(from, to);
  }

  async list(prefix: string): Promise<StoredObjectInfo[]> {
    const out: StoredObjectInfo[] = [];
    const base = prefix ? await this.resolve(prefix.replace(/\/$/, "")) : (this.rootReal ?? this.root);
    const walk = async (dir: string, rel: string) => {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.isSymbolicLink()) continue;
        const r = rel ? `${rel}/${e.name}` : e.name;
        if (e.isDirectory()) await walk(path.join(dir, e.name), r);
        else if (e.isFile()) {
          const s = await stat(path.join(dir, e.name));
          out.push({ key: prefix ? `${prefix.replace(/\/$/, "")}/${r}` : r, sizeBytes: s.size, modifiedAt: s.mtime });
        }
      }
    };
    await walk(base, "");
    return out;
  }

  localPath(key: string): string | null {
    if (!isSafeStorageKey(key)) return null;
    return path.resolve(this.root, ...key.split("/"));
  }

  async usage(prefix: string): Promise<number> {
    return (await this.list(prefix)).reduce((s, o) => s + o.sizeBytes, 0);
  }
}
