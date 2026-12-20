/**
 * Media inspection. Source files are never modified; conversions are written
 * to separate derived objects.
 *
 * WAV parsing is ported from legacy/desktop/src-tauri/src/media.rs: the RIFF
 * chunk list is walked with random-access reads, the file is never loaded
 * into memory. ffprobe is used additionally when available (FFPROBE_PATH),
 * called with an argument list (never a shell string).
 */
import { execFile } from "node:child_process";
import sharp from "sharp";
import { AppError } from "@ocean/shared";

export type RangeReader = (offset: number, length: number) => Promise<Buffer>;

export interface WavInfo {
  container: "wav";
  rf64: boolean;
  sizeBytes: number;
  sampleRate: number;
  bitDepth: number;
  channels: number;
  /** 1 = PCM, 3 = IEEE float; extensible formats are resolved to their sub-format. */
  formatTag: number;
  codec: string;
  durationMs: number;
  dataBytes: number;
}

export async function probeWav(read: RangeReader, size: number): Promise<WavInfo> {
  if (size < 12) throw new AppError("wav_invalid", "The file is too short to be a WAV file.");
  const hdr = await read(0, 12);
  const id = hdr.toString("latin1", 0, 4);
  const rf64 = id === "RF64";
  if (!(id === "RIFF" || rf64) || hdr.toString("latin1", 8, 12) !== "WAVE") {
    throw new AppError("wav_invalid", "File header is not RIFF/WAVE; this is not a valid WAV file.");
  }
  let fmt: { tag: number; ch: number; rate: number; blockAlign: number; bits: number } | null = null;
  let ds64Data: bigint | null = null;
  let data: { off: number; len: number } | null = null;
  let pos = 12;
  let guard = 0;
  while (pos + 8 <= size && guard++ < 10000) {
    const ch = await read(pos, 8);
    if (ch.length < 8) break;
    const cid = ch.toString("latin1", 0, 4);
    let len = ch.readUInt32LE(4);
    const body = pos + 8;
    if (cid === "ds64" && rf64) {
      const b = await read(body, 28);
      if (b.length < 28) throw new AppError("wav_invalid", "RF64 ds64 chunk could not be read.");
      ds64Data = b.readBigUInt64LE(8);
    } else if (cid === "fmt ") {
      if (len < 16) throw new AppError("wav_invalid", "WAV 'fmt' chunk is corrupt.");
      const b = await read(body, Math.min(len, 40));
      let tag = b.readUInt16LE(0);
      if (tag === 0xfffe && b.length >= 26) tag = b.readUInt16LE(24);
      fmt = { tag, ch: b.readUInt16LE(2), rate: b.readUInt32LE(4), blockAlign: b.readUInt16LE(12), bits: b.readUInt16LE(14) };
    } else if (cid === "data") {
      if (rf64 && len === 0xffffffff) {
        if (ds64Data === null) throw new AppError("wav_invalid", "RF64 data size not found.");
        len = Number(ds64Data);
      }
      data = { off: body, len };
      if (fmt) break;
    }
    pos = body + len + (len & 1);
  }
  if (!fmt) throw new AppError("wav_invalid", "WAV 'fmt' chunk not found.");
  if (!data) throw new AppError("wav_invalid", "WAV 'data' chunk not found.");
  if (!fmt.ch || !fmt.rate || !fmt.bits || !fmt.blockAlign) {
    throw new AppError("wav_invalid", "WAV format fields are invalid (channels/sample rate/bit depth is zero).");
  }
  if (data.off + data.len > size) {
    throw new AppError("wav_truncated", `WAV file is truncated: header declares ${data.len} bytes of audio, file contains ${Math.max(0, size - data.off)}.`);
  }
  if (data.len === 0) throw new AppError("wav_invalid", "WAV file contains no audio data.");
  return {
    container: "wav", rf64, sizeBytes: size, sampleRate: fmt.rate, bitDepth: fmt.bits, channels: fmt.ch, formatTag: fmt.tag,
    codec: fmt.tag === 1 ? `PCM ${fmt.bits}-bit` : fmt.tag === 3 ? `IEEE float ${fmt.bits}-bit` : `Other/compressed (0x${fmt.tag.toString(16)})`,
    durationMs: Math.round((data.len / (fmt.blockAlign * fmt.rate)) * 1000),
    dataBytes: data.len,
  };
}

export interface FfprobeInfo {
  codec: string | null;
  container: string | null;
  durationMs: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  channels: number | null;
}

/** Optional cross-check with ffprobe. Returns null when ffprobe is not configured or fails. */
export function ffprobe(filePath: string, binary = process.env.FFPROBE_PATH): Promise<FfprobeInfo | null> {
  if (!binary) return Promise.resolve(null);
  return new Promise((resolve) => {
    execFile(
      binary,
      ["-v", "error", "-print_format", "json", "-show_format", "-show_streams", "-select_streams", "a:0", "--", filePath],
      { timeout: 30000, maxBuffer: 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) return resolve(null);
        try {
          const j = JSON.parse(stdout) as { streams?: Record<string, string | number>[]; format?: Record<string, string> };
          const s = j.streams?.[0];
          resolve({
            codec: s ? String(s.codec_name) : null,
            container: j.format?.format_name ?? null,
            durationMs: j.format?.duration ? Math.round(Number(j.format.duration) * 1000) : null,
            sampleRate: s?.sample_rate ? Number(s.sample_rate) : null,
            bitDepth: s?.bits_per_raw_sample ? Number(s.bits_per_raw_sample) : s?.bits_per_sample ? Number(s.bits_per_sample) : null,
            channels: s?.channels ? Number(s.channels) : null,
          });
        } catch {
          resolve(null);
        }
      },
    );
  });
}

export interface ArtworkInfo {
  format: string;
  width: number;
  height: number;
  sizeBytes: number;
  hasAlpha: boolean;
  orientation: number;
  isSquare: boolean;
  colorSpace: string | null;
}

/** Decode guard: refuse images with more pixels than this (decompression bombs). */
export const MAX_ARTWORK_PIXELS = 12000 * 12000;

/** Inspects artwork from its real content (signature + full decode), never trusting the extension. */
export async function probeArtwork(buf: Buffer): Promise<ArtworkInfo> {
  let meta: sharp.Metadata;
  try {
    meta = await sharp(buf, { limitInputPixels: MAX_ARTWORK_PIXELS, failOn: "error" }).metadata();
  } catch {
    throw new AppError("image_invalid", "The image could not be decoded (corrupt or unsupported format).");
  }
  if (!meta.format || !meta.width || !meta.height) throw new AppError("image_invalid", "The image format could not be recognised.");
  if (!["jpeg", "png", "webp", "tiff"].includes(meta.format)) {
    throw new AppError("image_format", `Image format '${meta.format}' is not accepted. Upload JPG or PNG.`);
  }
  try {
    // Full decode to catch truncated/corrupt data that metadata() does not detect.
    await sharp(buf, { limitInputPixels: MAX_ARTWORK_PIXELS, failOn: "error" }).stats();
  } catch {
    throw new AppError("image_invalid", "The image data is corrupt or truncated.");
  }
  return {
    format: meta.format, width: meta.width, height: meta.height, sizeBytes: buf.length, hasAlpha: !!meta.hasAlpha,
    orientation: meta.orientation ?? 1, isSquare: meta.width === meta.height, colorSpace: meta.space ?? null,
  };
}

/**
 * Creates a separate N×N JPG from a SQUARE source (only after explicit user
 * confirmation). Non-square images are refused — never cropped or stretched.
 * Metadata (EXIF/GPS) is stripped; EXIF orientation is applied.
 */
export async function convertArtwork(buf: Buffer, px: number, background?: string): Promise<Buffer> {
  const info = await probeArtwork(buf);
  const rotated = [5, 6, 7, 8].includes(info.orientation);
  const w = rotated ? info.height : info.width;
  const h = rotated ? info.width : info.height;
  if (w !== h) throw new AppError("artwork_not_square", "The image is not square; automatic cropping or stretching is not performed.");
  if (info.hasAlpha && !background) throw new AppError("artwork_bg_required", "The image has transparency; choose a background colour.");
  let img = sharp(buf, { limitInputPixels: MAX_ARTWORK_PIXELS }).rotate();
  if (info.hasAlpha) img = img.flatten({ background: background! });
  return img.resize(px, px, { fit: "fill", kernel: "lanczos3" }).jpeg({ quality: 92, chromaSubsampling: "4:4:4" }).toBuffer();
}

/** Copy of a JPEG without EXIF/XMP/IPTC/comments (no re-encode) — ported from strip_jpeg_metadata. */
export function stripJpegMetadata(data: Buffer): Buffer {
  const bad = () => new AppError("jpeg_invalid", "JPEG structure could not be read.");
  if (data.length < 4 || data[0] !== 0xff || data[1] !== 0xd8) throw bad();
  const parts: Buffer[] = [data.subarray(0, 2)];
  let i = 2;
  for (;;) {
    if (i + 4 > data.length || data[i] !== 0xff) throw bad();
    const marker = data[i + 1]!;
    if (marker === 0xff) { i++; continue; }
    if (marker === 0xda) { parts.push(data.subarray(i)); return Buffer.concat(parts); }
    const len = data.readUInt16BE(i + 2);
    if (len < 2 || i + 2 + len > data.length) throw bad();
    const drop = marker === 0xe1 || marker === 0xed || marker === 0xfe || (marker >= 0xe3 && marker <= 0xef && marker !== 0xee);
    if (!drop) parts.push(data.subarray(i, i + 2 + len));
    i += 2 + len;
  }
}

/** Resolution declared in the JFIF header, in dpi; null when the file declares none. */
export function jpegDpi(data: Buffer): number | null {
  if (data.length < 18 || data.readUInt16BE(2) !== 0xffe0 || data.toString("latin1", 6, 11) !== "JFIF\0") return null;
  const unit = data[13], density = Math.min(data.readUInt16BE(14), data.readUInt16BE(16));
  return unit === 1 ? density : unit === 2 ? Math.round(density * 2.54) : null;
}

/** File signature sniffing used for upload MIME validation. */
export function sniffType(head: Buffer): "wav" | "jpeg" | "png" | "webp" | "pdf" | "zip" | "mp4" | "unknown" {
  const s = (a: number, b: number) => head.toString("latin1", a, b);
  if ((s(0, 4) === "RIFF" || s(0, 4) === "RF64") && s(8, 12) === "WAVE") return "wav";
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return "jpeg";
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "png";
  if (s(0, 4) === "RIFF" && s(8, 12) === "WEBP") return "webp";
  if (s(0, 5) === "%PDF-") return "pdf";
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 0x03 && head[3] === 0x04) return "zip";
  if (s(4, 8) === "ftyp") return "mp4";
  return "unknown";
}
