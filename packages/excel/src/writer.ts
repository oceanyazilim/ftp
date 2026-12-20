import ExcelJS from "exceljs";
import { AppError, isIsoDate } from "@ocean/shared";
import {
  COLUMNS, COLUMN_WIDTHS, DATA_SHEET, EMPTY_SHEET, templateHeaders, ZVONKO_TEMPLATE_VERSION, RU_TEMPLATE_VERSION, rowsComplete, type ExcelRow,
} from "./zvonko-template";

const BORDER_GREY = { argb: "FFD5D5D5" };
const thin: Partial<ExcelJS.Border> = { style: "thin" };
const medium: Partial<ExcelJS.Border> = { style: "medium", color: BORDER_GREY };

/** ExcelJS date conversion is UTC based; build the date at UTC midnight. */
function excelDate(iso: string): Date {
  if (!isIsoDate(iso)) throw new AppError("date_format", `Date could not be read: ${iso}`);
  return new Date(`${iso}T00:00:00.000Z`);
}

/**
 * Writes the final partner Excel file into a Buffer. Rejects incomplete rows:
 * a file containing placeholders is never produced as a delivery file.
 */
export async function writeZvonkoXlsx(rows: readonly ExcelRow[], version = ZVONKO_TEMPLATE_VERSION): Promise<Buffer> {
  const headers = templateHeaders(version);
  if (rows.length === 0) throw new AppError("excel_empty", "At least one track is required for the Excel file.");
  if (!rowsComplete(rows)) {
    throw new AppError("excel_incomplete", "Media references are not confirmed, so the final Excel file cannot be generated.");
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = "Ocean Delivery";
  wb.created = new Date(0);
  wb.modified = new Date(0);
  const ws = wb.addWorksheet(DATA_SHEET, { views: [{ state: "frozen", ySplit: 1 }] });

  COLUMN_WIDTHS.forEach((w, i) => {
    ws.getColumn(i + 1).width = w;
  });

  const header = ws.getRow(1);
  header.height = 60;
  headers.forEach((h, i) => {
    const c = header.getCell(i + 1);
    c.value = h;
    c.font = { bold: true, size: 14 };
    c.alignment = { horizontal: "left", vertical: "top", wrapText: true };
    c.border = i === 0 ? { top: medium, left: medium, right: medium } : { top: medium, right: medium };
  });

  rows.forEach((r, ri) => {
    const row = ws.getRow(ri + 2);
    COLUMNS.forEach((col, ci) => {
      const cell = row.getCell(ci + 1);
      cell.font = { size: 14 };
      cell.alignment = { horizontal: "left", vertical: "top", wrapText: true };
      cell.border = { top: thin, left: thin, bottom: thin, right: thin };
      const v = r[col.key];
      switch (col.kind) {
        case "text": {
          // Match the supplied numeric UPC cell when it can round-trip without losing leading zeros.
          if (version === RU_TEMPLATE_VERSION && col.key === "upc" && /^[1-9][0-9]{7,13}$/.test(r.upc)) {
            cell.numFmt = "0";
            cell.value = Number(r.upc);
            break;
          }
          cell.numFmt = "@";
          const s = v === null || v === undefined ? "" : String(v);
          // Strings are written as shared strings, never as formulas
          // (`=`, `+`, `-`, `@` prefixes stay literal text).
          cell.value = s === "" ? null : s;
          break;
        }
        case "percent":
          cell.numFmt = "0%";
          cell.value = Number(v);
          break;
        case "int":
          cell.numFmt = "0";
          cell.value = Number(v);
          break;
        case "date":
          cell.numFmt = "yyyy\\-mm\\-dd";
          cell.value = excelDate(String(v));
          break;
      }
    });
    row.commit();
  });

  if (version !== RU_TEMPLATE_VERSION) ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: rows.length + 1, column: headers.length } };
  wb.addWorksheet(EMPTY_SHEET);

  const out = await wb.xlsx.writeBuffer();
  return Buffer.from(out as ArrayBuffer);
}
