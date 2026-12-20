/**
 * Independent post-generation verification. The generated file is re-read from
 * bytes (not from the in-memory model) and compared against the template
 * contract and the expected rows.
 */
import ExcelJS from "exceljs";
import { COLUMNS, DATA_SHEET, EMPTY_SHEET, templateHeaders, RU_TEMPLATE_VERSION, ZVONKO_TEMPLATE_VERSION, type ExcelRow } from "./zvonko-template";
import { inspectZip, readZipEntry } from "./zip-guard";

export interface VerifyResult {
  ok: boolean;
  problems: string[];
  checks: { name: string; ok: boolean; detail?: string }[];
  preview: { headers: string[]; rows: (string | number | null)[][] };
}

function cellText(v: ExcelJS.CellValue): string | number | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.toISOString().slice(0, 10);
  if (typeof v === "object") {
    if ("formula" in v || "sharedFormula" in v) return "[formula]";
    if ("richText" in v) return v.richText.map((t) => t.text).join("");
    if ("text" in v) return String(v.text);
    return JSON.stringify(v);
  }
  return v as string | number;
}

export async function verifyZvonkoXlsx(buf: Buffer, expected: readonly ExcelRow[], opts: { templateVersion?: string; requireEmptyLyricistFor?: Set<number> } = {}): Promise<VerifyResult> {
  const checks: VerifyResult["checks"] = [];
  const check = (name: string, ok: boolean, detail?: string) => checks.push({ name, ok, detail });

  await inspectZip(buf);
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buf as unknown as ArrayBuffer);
  const names = wb.worksheets.map((w) => w.name);
  check("Worksheet structure", names.length === 2 && names[0] === DATA_SHEET && names[1] === EMPTY_SHEET, names.join(", "));
  const ws = wb.getWorksheet(DATA_SHEET);
  const HEADERS = templateHeaders(opts.templateVersion ?? ZVONKO_TEMPLATE_VERSION);
  const preview: VerifyResult["preview"] = { headers: [], rows: [] };
  if (ws) {
    const headers = HEADERS.map((_, i) => String(cellText(ws.getRow(1).getCell(i + 1).value) ?? ""));
    preview.headers = headers;
    const headersOk = headers.every((h, i) => h === HEADERS[i]) && ws.getRow(1).getCell(HEADERS.length + 1).value == null;
    check("Column names and order", headersOk);
    check("Row count", ws.actualRowCount === expected.length + 1, `${ws.actualRowCount - 1} data rows, expected ${expected.length}`);

    let orderOk = true, pctOk = true, idsOk = true, refsOk = true, unicodeOk = true, requiredOk = true, emptyOk = true, noFormula = true;
    expected.forEach((exp, i) => {
      const row = ws.getRow(i + 2);
      const values = COLUMNS.map((_, ci) => cellText(row.getCell(ci + 1).value));
      preview.rows.push(values);
      if (values.includes("[formula]")) noFormula = false;
      if (Number(row.getCell(11).value) !== exp.position) orderOk = false;
      const share = row.getCell(9);
      if (share.value !== 1 || share.numFmt !== "0%") pctOk = false;
      const upc = row.getCell(1), isrc = row.getCell(2);
      const numericUpc = opts.templateVersion === RU_TEMPLATE_VERSION && /^[1-9][0-9]{7,13}$/.test(exp.upc);
      if (upc.value !== (numericUpc ? Number(exp.upc) : exp.upc) || isrc.value !== exp.isrc || typeof isrc.value !== "string") idsOk = false;
      if (row.getCell(13).value !== exp.trackLink || row.getCell(14).value !== exp.artworkLink || !exp.trackLink || !exp.artworkLink) refsOk = false;
      for (const [ci, key] of [[4, "releaseName"], [6, "trackName"], [5, "trackArtists"], [3, "releaseArtists"], [7, "composers"], [16, "label"], [17, "catalog"]] as const) {
        const want = exp[key] as string;
        const got = row.getCell(ci).value;
        if ((want === "" ? null : want) !== (got ?? null)) unicodeOk = false;
      }
      for (const ci of [1, 2, 3, 4, 5, 6, 7, 10, 12, 15, 16, 17]) if (row.getCell(ci).value == null || row.getCell(ci).value === "") requiredOk = false;
      if (opts.requireEmptyLyricistFor?.has(exp.position) && row.getCell(8).value != null) emptyOk = false;
    });
    check("Track order", orderOk);
    check("Percentage format (numeric 1, 0%)", pctOk);
    check(opts.templateVersion === RU_TEMPLATE_VERSION ? "UPC and ISRC preserved" : "UPC/ISRC stored as text", idsOk);
    check("Audio and artwork file references", refsOk);
    check("Unicode metadata round-trip", unicodeOk);
    check("Required columns filled", requiredOk);
    check("Fields that must stay empty", emptyOk);
    check("No formula cells (model)", noFormula);
  } else {
    check("Data sheet present", false);
  }

  const sheetXml = (await readZipEntry(buf, "xl/worksheets/sheet1.xml")) ?? "";
  check("No formula cells (raw XML)", !sheetXml.includes("<f>") && !sheetXml.includes("<f "));
  check("Header row frozen", /<pane[^>]*ySplit="1"/.test(sheetXml));
  const styles = (await readZipEntry(buf, "xl/styles.xml")) ?? "";
  check("Date format yyyy-mm-dd", styles.includes("yyyy\\-mm\\-dd"));
  check("Percent format 0%", /numFmtId="9"/.test(styles));

  const problems = checks.filter((c) => !c.ok).map((c) => (c.detail ? `${c.name}: ${c.detail}` : c.name));
  return { ok: problems.length === 0, problems, checks, preview };
}
