/**
 * Safe reader for user-uploaded spreadsheets (bulk release import, financial
 * and analytics reports). Formulas are NEVER evaluated: a formula cell is
 * reported as a problem and its value is not trusted. Zip containers are
 * size-checked before parsing.
 */
import ExcelJS from "exceljs";
import { AppError } from "@ocean/shared";
import { inspectZip } from "./zip-guard";

export interface TabularSheet {
  headers: string[];
  rows: { rowNumber: number; values: Record<string, string>; problems: string[] }[];
  truncated: boolean;
}

export interface ReadOptions {
  maxRows?: number;
  maxColumns?: number;
  maxCellLength?: number;
}

const XLSX_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

export function detectTabularFormat(buf: Buffer, filename: string): "xlsx" | "csv" {
  if (buf.subarray(0, 4).equals(XLSX_MAGIC)) return "xlsx";
  // Legacy binary .xls (OLE2) is not supported — refuse instead of guessing.
  if (buf.subarray(0, 4).equals(Buffer.from([0xd0, 0xcf, 0x11, 0xe0]))) {
    throw new AppError("format_unsupported", "Legacy .xls files are not supported. Save the file as .xlsx or .csv.");
  }
  if (/\.(xlsx|xlsm)$/i.test(filename)) throw new AppError("xlsx_invalid", "The file has an .xlsx name but is not a valid workbook.");
  return "csv";
}

function cellString(v: ExcelJS.CellValue): { value: string; formula: boolean } {
  if (v === null || v === undefined) return { value: "", formula: false };
  if (v instanceof Date) return { value: v.toISOString().slice(0, 10), formula: false };
  if (typeof v === "object") {
    if ("formula" in v || "sharedFormula" in v) return { value: "", formula: true };
    if ("richText" in v) return { value: v.richText.map((t) => t.text).join(""), formula: false };
    if ("text" in v) return { value: String(v.text), formula: false };
    if ("error" in v) return { value: "", formula: false };
    return { value: "", formula: false };
  }
  return { value: String(v), formula: false };
}

export async function readXlsx(buf: Buffer, opts: ReadOptions = {}): Promise<TabularSheet> {
  const maxRows = opts.maxRows ?? 20000;
  const maxCols = opts.maxColumns ?? 120;
  const maxLen = opts.maxCellLength ?? 4000;
  await inspectZip(buf);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
  } catch {
    throw new AppError("xlsx_invalid", "The workbook could not be parsed.");
  }
  const ws = wb.worksheets[0];
  if (!ws) throw new AppError("xlsx_empty", "The workbook has no worksheets.");
  if (ws.columnCount > maxCols) throw new AppError("xlsx_too_wide", `The sheet has more than ${maxCols} columns.`);
  const headers: string[] = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (c, col) => {
    headers[col - 1] = cellString(c.value).value.trim();
  });
  const out: TabularSheet = { headers, rows: [], truncated: false };
  for (let r = 2; r <= ws.actualRowCount + 1 && r <= ws.rowCount; r++) {
    if (out.rows.length >= maxRows) {
      out.truncated = true;
      break;
    }
    const row = ws.getRow(r);
    const values: Record<string, string> = {};
    const problems: string[] = [];
    let any = false;
    headers.forEach((h, i) => {
      if (!h) return;
      const { value, formula } = cellString(row.getCell(i + 1).value);
      if (formula) problems.push(`Column "${h}" contains a formula; formulas are not evaluated.`);
      if (value.length > maxLen) problems.push(`Column "${h}" is longer than ${maxLen} characters.`);
      values[h] = value.slice(0, maxLen).trim();
      if (value.trim()) any = true;
    });
    if (any || problems.length) out.rows.push({ rowNumber: r, values, problems });
  }
  return out;
}

/** RFC 4180 CSV parser. Accepts ',' ';' or tab delimiters (auto-detected from the header). */
export function readCsv(buf: Buffer, opts: ReadOptions = {}): TabularSheet {
  const maxRows = opts.maxRows ?? 20000;
  const maxLen = opts.maxCellLength ?? 4000;
  let text = buf.toString("utf8");
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const firstLine = text.split(/\r?\n/, 1)[0] ?? "";
  const delim = [",", ";", "\t"].map((d) => [d, firstLine.split(d).length] as const).sort((a, b) => b[1] - a[1])[0]![0];
  const records: string[][] = [];
  let field = "", rec: string[] = [], inQ = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (inQ) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') inQ = true;
    else if (ch === delim) { rec.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      rec.push(field); records.push(rec); rec = []; field = "";
      if (records.length > maxRows + 1) break;
    } else field += ch;
  }
  if (field || rec.length) { rec.push(field); records.push(rec); }
  const headers = (records.shift() ?? []).map((h) => h.trim());
  const out: TabularSheet = { headers, rows: [], truncated: records.length > maxRows };
  records.slice(0, maxRows).forEach((cols, idx) => {
    if (cols.every((c) => !c.trim())) return;
    const values: Record<string, string> = {};
    const problems: string[] = [];
    headers.forEach((h, i) => {
      if (!h) return;
      const v = cols[i] ?? "";
      if (v.length > maxLen) problems.push(`Column "${h}" is longer than ${maxLen} characters.`);
      values[h] = v.slice(0, maxLen).trim();
    });
    out.rows.push({ rowNumber: idx + 2, values, problems });
  });
  return out;
}

export async function readTabular(buf: Buffer, filename: string, opts?: ReadOptions): Promise<TabularSheet> {
  return detectTabularFormat(buf, filename) === "xlsx" ? readXlsx(buf, opts) : readCsv(buf, opts);
}

/** Neutralizes spreadsheet formula prefixes for CSV EXPORTS opened in Excel. */
export function csvSafe(v: unknown): string {
  let s = v === null || v === undefined ? "" : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",;\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(headers: string[], rows: unknown[][]): string {
  return [headers.map(csvSafe).join(","), ...rows.map((r) => r.map(csvSafe).join(","))].join("\r\n") + "\r\n";
}
