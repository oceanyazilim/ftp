/**
 * Isolated in-process SFTP test server (ssh2). Used instead of the partner
 * server: tests never need real partner credentials and never touch
 * sftp.zvonkodigital.ru. Supports fault injection (connection drop after N
 * bytes, permission denied, disk full).
 */
import { mkdirSync, closeSync, existsSync, fstatSync, openSync, readdirSync, readSync, renameSync, statSync, writeSync, constants as fsc } from "node:fs";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import ssh2, { type Connection } from "ssh2";
const { Server, utils } = ssh2;
import { fingerprintOf } from "@ocean/delivery";

const { STATUS_CODE, OPEN_MODE } = utils.sftp;

export interface TestSftpOptions {
  root: string;
  username: string;
  password?: string;
  publicKey?: string;
  /** Drop the connection once this many bytes have been written in total (once). */
  dropAfterBytes?: number;
  denyWrites?: boolean;
  diskFullAfterBytes?: number;
}

export interface TestSftpServer {
  port: number;
  hostKey: { algorithm: string; fingerprint: string };
  hostKeyPrivate: string;
  writtenBytes: () => number;
  close: () => Promise<void>;
  options: TestSftpOptions;
}

export async function startTestSftp(options: TestSftpOptions, existingHostKey?: string): Promise<TestSftpServer> {
  const hostKeyPrivate = existingHostKey ?? utils.generateKeyPairSync("ed25519").private;
  const parsed = utils.parseKey(hostKeyPrivate);
  if (parsed instanceof Error) throw parsed;
  const hk = Array.isArray(parsed) ? parsed[0]! : parsed;
  const hostKey = fingerprintOf(hk.getPublicSSH());
  let written = 0;
  let dropped = false;
  const allowedPub = options.publicKey ? utils.parseKey(options.publicKey) : null;
  const allowed = allowedPub && !(allowedPub instanceof Error) ? (Array.isArray(allowedPub) ? allowedPub[0]! : allowedPub) : null;
  const conns = new Set<Connection>();

  const local = (p: string) => {
    const norm = path.posix.normalize(p.startsWith("/") ? p : `/${p}`);
    const full = path.join(options.root, ...norm.split("/").filter(Boolean));
    if (!full.startsWith(path.resolve(options.root))) throw new Error("escape");
    return full;
  };

  const server = new Server({ hostKeys: [hostKeyPrivate] }, (client) => {
    conns.add(client);
    client.on("close", () => conns.delete(client));
    client.on("error", () => undefined);
    client.on("authentication", (ctx) => {
      const userOk = ctx.username === options.username;
      if (ctx.method === "password" && options.password && userOk) {
        const a = Buffer.from(ctx.password), b = Buffer.from(options.password);
        return a.length === b.length && timingSafeEqual(a, b) ? ctx.accept() : ctx.reject();
      }
      if (ctx.method === "publickey" && allowed && userOk && ctx.key.algo === allowed.type && ctx.key.data.equals(allowed.getPublicSSH())) {
        if (!ctx.signature) return ctx.accept();
        return allowed.verify(ctx.blob!, ctx.signature, ctx.hashAlgo) === true ? ctx.accept() : ctx.reject();
      }
      ctx.reject(["password", "publickey"]);
    });
    client.on("ready", () => {
      client.on("session", (accept) => {
        const session = accept();
        session.on("sftp", (acceptSftp) => {
          const sftp = acceptSftp();
          const handles = new Map<number, { fd: number | null; dir?: string; listed?: boolean }>();
          let next = 1;
          const mkHandle = (v: { fd: number | null; dir?: string }) => {
            const id = next++;
            handles.set(id, v);
            const b = Buffer.alloc(4);
            b.writeUInt32BE(id);
            return b;
          };
          const getHandle = (b: Buffer) => handles.get(b.readUInt32BE(0));
          const attrsOf = (p: string) => {
            const st = statSync(p);
            return { mode: st.mode, uid: 0, gid: 0, size: st.size, atime: Math.floor(st.atimeMs / 1000), mtime: Math.floor(st.mtimeMs / 1000) };
          };

          sftp.on("OPEN", (reqid, filename, flags) => {
            try {
              const p = local(filename);
              if (options.denyWrites && flags & OPEN_MODE.WRITE) return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED);
              let f = 0;
              if (flags & OPEN_MODE.READ && flags & OPEN_MODE.WRITE) f = fsc.O_RDWR;
              else if (flags & OPEN_MODE.WRITE) f = fsc.O_WRONLY;
              else f = fsc.O_RDONLY;
              if (flags & OPEN_MODE.CREAT) f |= fsc.O_CREAT;
              if (flags & OPEN_MODE.TRUNC) f |= fsc.O_TRUNC;
              if (flags & OPEN_MODE.EXCL) f |= fsc.O_EXCL;
              if (flags & OPEN_MODE.APPEND) f |= fsc.O_APPEND;
              const fd = openSync(p, f, 0o644);
              sftp.handle(reqid, mkHandle({ fd }));
            } catch (e) {
              const code = (e as NodeJS.ErrnoException).code;
              sftp.status(reqid, code === "ENOENT" ? STATUS_CODE.NO_SUCH_FILE : code === "EEXIST" ? STATUS_CODE.FAILURE : STATUS_CODE.FAILURE, code === "EEXIST" ? "File exists" : undefined);
            }
          });
          sftp.on("WRITE", (reqid, handle, offset, data) => {
            const h = getHandle(handle);
            if (!h || h.fd === null) return sftp.status(reqid, STATUS_CODE.FAILURE);
            if (options.diskFullAfterBytes !== undefined && written + data.length > options.diskFullAfterBytes) {
              return sftp.status(reqid, STATUS_CODE.FAILURE, "No space left on device");
            }
            if (options.dropAfterBytes !== undefined && !dropped && written + data.length > options.dropAfterBytes) {
              dropped = true;
              client.end();
              return;
            }
            writeSync(h.fd, data, 0, data.length, offset);
            written += data.length;
            sftp.status(reqid, STATUS_CODE.OK);
          });
          sftp.on("READ", (reqid, handle, offset, length) => {
            const h = getHandle(handle);
            if (!h || h.fd === null) return sftp.status(reqid, STATUS_CODE.FAILURE);
            const buf = Buffer.alloc(Math.min(length, 32768));
            const n = readSync(h.fd, buf, 0, buf.length, offset);
            if (n === 0) return sftp.status(reqid, STATUS_CODE.EOF);
            sftp.data(reqid, buf.subarray(0, n));
          });
          sftp.on("CLOSE", (reqid, handle) => {
            const h = getHandle(handle);
            if (h?.fd !== null && h?.fd !== undefined) closeSync(h.fd);
            handles.delete(handle.readUInt32BE(0));
            sftp.status(reqid, STATUS_CODE.OK);
          });
          const statH = (reqid: number, p: string) => {
            try {
              const lp = local(p);
              if (!existsSync(lp)) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
              sftp.attrs(reqid, attrsOf(lp));
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE);
            }
          };
          sftp.on("STAT", statH);
          sftp.on("LSTAT", statH);
          sftp.on("FSTAT", (reqid, handle) => {
            const h = getHandle(handle);
            if (!h || h.fd === null) return sftp.status(reqid, STATUS_CODE.FAILURE);
            const st = fstatSync(h.fd);
            sftp.attrs(reqid, { mode: st.mode, uid: 0, gid: 0, size: st.size, atime: 0, mtime: 0 });
          });
          sftp.on("MKDIR", (reqid, p) => {
            try {
              if (options.denyWrites) return sftp.status(reqid, STATUS_CODE.PERMISSION_DENIED);
              mkdirSync(local(p));
              sftp.status(reqid, STATUS_CODE.OK);
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE);
            }
          });
          sftp.on("RENAME", (reqid, from, to) => {
            try {
              if (existsSync(local(to))) return sftp.status(reqid, STATUS_CODE.FAILURE, "File exists");
              renameSync(local(from), local(to));
              sftp.status(reqid, STATUS_CODE.OK);
            } catch {
              sftp.status(reqid, STATUS_CODE.FAILURE);
            }
          });
          sftp.on("OPENDIR", (reqid, p) => {
            const lp = local(p);
            if (!existsSync(lp)) return sftp.status(reqid, STATUS_CODE.NO_SUCH_FILE);
            sftp.handle(reqid, mkHandle({ fd: null, dir: lp }));
          });
          sftp.on("READDIR", (reqid, handle) => {
            const h = getHandle(handle);
            if (!h?.dir) return sftp.status(reqid, STATUS_CODE.FAILURE);
            if (h.listed) return sftp.status(reqid, STATUS_CODE.EOF);
            h.listed = true;
            const names = readdirSync(h.dir).map((n) => ({ filename: n, longname: n, attrs: attrsOf(path.join(h.dir!, n)) }));
            if (names.length === 0) return sftp.status(reqid, STATUS_CODE.EOF);
            sftp.name(reqid, names);
          });
          sftp.on("REALPATH", (reqid, p) => sftp.name(reqid, [{ filename: path.posix.normalize(p.startsWith("/") ? p : `/${p}`), longname: "", attrs: {} as never }]));
        });
      });
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const port = (server.address() as { port: number }).port;
  return {
    port, hostKey, hostKeyPrivate, options,
    writtenBytes: () => written,
    close: () => new Promise((resolve) => {
      for (const c of conns) c.end();
      server.close(() => resolve());
    }),
  };
}
