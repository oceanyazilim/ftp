import yauzl from "yauzl";
import { AppError } from "@ocean/shared";

export interface ZipLimits {
  maxEntries: number;
  maxTotalUncompressed: number;
  maxEntryUncompressed: number;
  maxCompressionRatio: number;
}

export const DEFAULT_XLSX_LIMITS: ZipLimits = {
  maxEntries: 2000,
  maxTotalUncompressed: 200 * 1024 * 1024,
  maxEntryUncompressed: 150 * 1024 * 1024,
  maxCompressionRatio: 120,
};

export interface ZipEntryInfo {
  name: string;
  compressed: number;
  uncompressed: number;
}

/**
 * Inspects an XLSX (zip) container from its central directory BEFORE any XML
 * is parsed: rejects zip bombs, absurd entry counts and path traversal names.
 */
export function inspectZip(buf: Buffer, limits: ZipLimits = DEFAULT_XLSX_LIMITS): Promise<ZipEntryInfo[]> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true, validateEntrySizes: true }, (err, zip) => {
      if (err || !zip) return reject(new AppError("xlsx_invalid", "The file is not a valid XLSX (zip) document."));
      const entries: ZipEntryInfo[] = [];
      let total = 0;
      zip.on("entry", (e: yauzl.Entry) => {
        if (entries.length >= limits.maxEntries) {
          zip.close();
          return reject(new AppError("xlsx_too_complex", "The workbook contains too many parts."));
        }
        if (e.fileName.includes("..") || e.fileName.startsWith("/") || e.fileName.includes("\\")) {
          zip.close();
          return reject(new AppError("xlsx_invalid", "The workbook contains an unsafe part name."));
        }
        total += e.uncompressedSize;
        const ratio = e.compressedSize > 0 ? e.uncompressedSize / e.compressedSize : e.uncompressedSize > 0 ? Infinity : 0;
        if (e.uncompressedSize > limits.maxEntryUncompressed || total > limits.maxTotalUncompressed || (e.uncompressedSize > 1024 * 1024 && ratio > limits.maxCompressionRatio)) {
          zip.close();
          return reject(new AppError("xlsx_too_large", "The workbook expands to an unsafe size (possible zip bomb)."));
        }
        entries.push({ name: e.fileName, compressed: e.compressedSize, uncompressed: e.uncompressedSize });
        zip.readEntry();
      });
      zip.on("end", () => resolve(entries));
      zip.on("error", () => reject(new AppError("xlsx_invalid", "The XLSX container could not be read.")));
      zip.readEntry();
    });
  });
}

/** Reads one zip entry as UTF-8 text (after inspectZip has bounded its size). */
export function readZipEntry(buf: Buffer, name: string): Promise<string | null> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(new AppError("xlsx_invalid", "Invalid XLSX container."));
      let found = false;
      zip.on("entry", (e: yauzl.Entry) => {
        if (e.fileName !== name) return zip.readEntry();
        found = true;
        zip.openReadStream(e, (e2, stream) => {
          if (e2 || !stream) return reject(new AppError("xlsx_invalid", "Invalid XLSX entry."));
          const chunks: Buffer[] = [];
          stream.on("data", (c: Buffer) => chunks.push(c));
          stream.on("end", () => {
            zip.close();
            resolve(Buffer.concat(chunks).toString("utf8"));
          });
          stream.on("error", reject);
        });
      });
      zip.on("end", () => {
        if (!found) resolve(null);
      });
      zip.readEntry();
    });
  });
}
