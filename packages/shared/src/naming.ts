/**
 * Safe delivery/storage path segments.
 *
 * User text (release title, artist name, uploaded file names) never becomes a
 * storage or remote path directly. Path components are produced only from
 * templates + sanitized identifier fields (UPC, catalog number, ids) and every
 * component must pass `isSafeSegment`.
 *
 * Ported from the desktop implementation (legacy/desktop/src-tauri/src/naming.rs).
 */
import { AppError } from "./errors";

const RESERVED = new Set([
  "CON", "PRN", "AUX", "NUL",
  "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
  "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
]);

/** Only [A-Za-z0-9._-], no leading/trailing dot, no "..", not a reserved device name, 1..120 chars. */
export function isSafeSegment(s: string): boolean {
  if (!s || s.length > 120 || s.startsWith(".") || s.endsWith(".") || s.includes("..")) return false;
  if (!/^[A-Za-z0-9._-]+$/.test(s)) return false;
  const stem = (s.split(".")[0] ?? "").toUpperCase();
  return !RESERVED.has(stem);
}

const TRANSLIT: Record<string, string> = {
  ç: "c", Ç: "C", ğ: "g", Ğ: "G", ı: "i", İ: "I", ö: "o", Ö: "O", ş: "s", Ş: "S", ü: "u", Ü: "U",
};

/**
 * Reduces free text to a safe ASCII segment (e.g. catalog number "LL/001 ç" -> "LL_001_c").
 * Used ONLY for delivery file names; metadata itself is never transliterated.
 */
export function sanitizeSegment(input: string): string {
  let out = "";
  for (const ch of input.normalize("NFC")) {
    const mapped = TRANSLIT[ch] ?? (/^[A-Za-z0-9.-]$/.test(ch) ? ch : null);
    if (mapped !== null) out += mapped;
    else if (!out.endsWith("_")) out += "_";
  }
  let s = out.replace(/^[_.]+|[_.]+$/g, "");
  while (s.includes("..")) s = s.replace(/\.\./g, ".");
  if (s.length > 100) s = s.slice(0, 100);
  const stem = (s.split(".")[0] ?? "").toUpperCase();
  if (RESERVED.has(stem)) s = `_${s}`;
  return s;
}

/** Validates an absolute remote root made of safe segments. */
export function validateRemoteRoot(root: string): string {
  const r = root.trim();
  if (!r.startsWith("/")) throw new AppError("remote_root", "Remote directory must start with '/' (e.g. /upload).");
  const parts = r.split("/").filter(Boolean);
  for (const p of parts) {
    if (!isSafeSegment(p)) throw new AppError("remote_root", `Unsafe component in remote directory: '${p}'`);
  }
  return parts.length === 0 ? "/" : `/${parts.join("/")}`;
}

export function joinRemote(root: string, segments: string[]): string {
  let p = validateRemoteRoot(root);
  for (const s of segments) {
    if (!isSafeSegment(s)) throw new AppError("unsafe_path", `Unsafe remote path component: '${s}'`);
    if (!p.endsWith("/")) p += "/";
    p += s;
  }
  return p;
}

/** Ensures delivery names inside a package do not collide (case-insensitive). */
export function ensureUnique(names: string[]): void {
  const seen = new Set<string>();
  for (const n of names) {
    const k = n.toLowerCase();
    if (seen.has(k)) throw new AppError("name_conflict", `Conflicting file name in package: '${n}'`);
    seen.add(k);
  }
}

/** Storage keys: only built from ids and safe segments, '/'-separated, never absolute. */
export function storageKey(...segments: string[]): string {
  for (const s of segments) {
    if (!isSafeSegment(s)) throw new AppError("unsafe_path", `Unsafe storage key component: '${s}'`);
  }
  return segments.join("/");
}

export function isSafeStorageKey(key: string): boolean {
  if (!key || key.startsWith("/") || key.includes("\\")) return false;
  return key.split("/").every(isSafeSegment);
}
