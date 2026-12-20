/**
 * UPC/EAN and ISRC handling. Codes are always strings: leading zeros are kept
 * and nothing is ever converted to a number. The system never invents
 * official codes — they are entered by the user, allocated from an authorized
 * pool, or supplied by a verified partner.
 *
 * Ported from legacy/desktop/src-tauri/src/model.rs.
 */

/** Removes whitespace and dashes only. "0012-3456 7890 5" -> "0012345678905". */
export function normalizeUpc(s: string): string {
  return s.replace(/[\s-]/g, "");
}

/** Upper-case, removes dashes/spaces/dots. "tr-a1b-24-00001" -> "TRA1B2400001". */
export function normalizeIsrc(s: string): string {
  return s.replace(/[\s.-]/g, "").toUpperCase();
}

/** ISRC: 2 letters country, 3 alphanumerics registrant, 2 digits year, 5 digits designation. */
export function isValidIsrc(s: string): boolean {
  return /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(s);
}

/** GTIN-12 (UPC-A) and GTIN-13 (EAN-13) check digit validation. */
export function upcCheckDigitOk(s: string): boolean {
  if (!/^\d{12,13}$/.test(s)) return false;
  const digits = [...s].map(Number);
  const check = digits.pop()!;
  let sum = 0;
  for (let i = digits.length - 1, k = 0; i >= 0; i--, k++) sum += k % 2 === 0 ? digits[i]! * 3 : digits[i]!;
  return (10 - (sum % 10)) % 10 === check;
}

export type UpcProblem = "required" | "format" | "checksum" | null;

export function upcProblem(upc: string | null | undefined): UpcProblem {
  if (!upc) return "required";
  if (!/^\d{12,13}$/.test(upc)) return "format";
  return upcCheckDigitOk(upc) ? null : "checksum";
}

/** Cleans repeated name lists: trims, collapses whitespace, drops empties and duplicates. Unicode is preserved. */
export function cleanNames(v: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of v) {
    const t = s.normalize("NFC").split(/\s+/).filter(Boolean).join(" ");
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

/** Partner manual: several people are separated with a semicolon. */
export function joinNames(v: readonly string[]): string {
  return cleanNames(v).join(";");
}

export function normalizeTerritories(v: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of v) {
    for (const part of s.split(/[;, ]/)) {
      const t = part.trim().toUpperCase();
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}
