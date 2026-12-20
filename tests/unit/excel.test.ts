import { describe, expect, it } from "vitest";
import ExcelJS from "exceljs";
import {
  HEADERS, readCsv, readTabular, toCsv, verifyZvonkoXlsx, writeZvonkoXlsx, readZipEntry, inspectZip, type ExcelRow,
} from "@ocean/excel";

function row(over: Partial<ExcelRow> = {}): ExcelRow {
  return {
    upc: "0012345678905", isrc: "TRA1B2400001", releaseArtists: "Various Artists", releaseName: "Gece Yarısı / Полночь",
    trackArtists: "Test Sanatçı", trackName: "İlk Şarkı", composers: "Besteci Bir", lyricists: "Söz Yazarı", share: 1,
    countries: "TR;RU;AZ", position: 1, date: "2026-01-09",
    trackLink: "ftp://sftp.example.test/upload/0012345678905/track_001.wav",
    artworkLink: "ftp://sftp.example.test/upload/0012345678905/image.jpg", genre: "Electronic", label: "Örnek Label", catalog: "ÇĞ-0001",
    ...over,
  };
}

describe("Zvonko Excel writer (ported contract from excel.rs)", () => {
  const rows = [
    row(),
    row({
      isrc: "RUA1B2400002", position: 2, trackName: '=HYPERLINK("http://evil","x")', trackArtists: "Иван Петров;Ayşe Yılmaz",
      composers: "@SUM(1+1);+cmd", lyricists: "", trackLink: "ftp://sftp.example.test/upload/0012345678905/track_002.wav",
    }),
  ];

  it("round-trips the template contract", async () => {
    const buf = await writeZvonkoXlsx(rows);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf as unknown as ArrayBuffer);
    expect(wb.worksheets.map((w) => w.name)).toEqual(["Sheet1", "Лист1"]);
    const ws = wb.getWorksheet("Sheet1")!;
    HEADERS.forEach((h, i) => expect(ws.getRow(1).getCell(i + 1).value).toBe(h));
    expect(ws.actualRowCount).toBe(3);
    // UPC text with leading zeros
    expect(ws.getRow(2).getCell(1).value).toBe("0012345678905");
    expect(ws.getRow(2).getCell(1).numFmt).toBe("@");
    // 100% = numeric 1 with 0% format
    expect(ws.getRow(2).getCell(9).value).toBe(1);
    expect(ws.getRow(2).getCell(9).numFmt).toBe("0%");
    // order
    expect(ws.getRow(3).getCell(11).value).toBe(2);
    // Unicode + multi artist
    expect(ws.getRow(3).getCell(5).value).toBe("Иван Петров;Ayşe Yılmaz");
    expect(ws.getRow(2).getCell(4).value).toBe("Gece Yarısı / Полночь");
    expect(ws.getRow(2).getCell(17).value).toBe("ÇĞ-0001");
    // formula injection stays literal text
    expect(ws.getRow(3).getCell(6).value).toBe('=HYPERLINK("http://evil","x")');
    expect(ws.getRow(3).getCell(7).value).toBe("@SUM(1+1);+cmd");
    // instrumental lyricist empty
    expect(ws.getRow(3).getCell(8).value).toBeNull();
    // date: Excel date with yyyy-mm-dd format
    const d = ws.getRow(2).getCell(12);
    expect((d.value as Date).toISOString().slice(0, 10)).toBe("2026-01-09");
    // ExcelJS unescapes the code on read; the raw styles.xml check below verifies "yyyy\-mm\-dd".
    expect(d.numFmt.replace(/\\/g, "")).toBe("yyyy-mm-dd");

    const sheetXml = (await readZipEntry(buf, "xl/worksheets/sheet1.xml"))!;
    expect(sheetXml).not.toContain("<f>");
    expect(sheetXml).toMatch(/<pane[^>]*ySplit="1"/);
    // date serial 46031 = 2026-01-09
    expect(sheetXml).toContain("<v>46031</v>");
    const styles = (await readZipEntry(buf, "xl/styles.xml"))!;
    expect(styles).toContain("yyyy\\-mm\\-dd");
    expect(styles).toMatch(/numFmtId="9"/);
  });

  it("independent verification passes and reports every check", async () => {
    const buf = await writeZvonkoXlsx(rows);
    const v = await verifyZvonkoXlsx(buf, rows, { requireEmptyLyricistFor: new Set([2]) });
    expect(v.problems).toEqual([]);
    expect(v.ok).toBe(true);
    expect(v.checks.length).toBeGreaterThan(10);
    expect(v.preview.rows).toHaveLength(2);
  });

  it("verification detects a mismatch", async () => {
    const buf = await writeZvonkoXlsx(rows);
    const v = await verifyZvonkoXlsx(buf, [rows[0]!]);
    expect(v.ok).toBe(false);
    expect(v.problems.join(" ")).toContain("Row count");
  });

  it("refuses incomplete rows (unconfirmed media references)", async () => {
    await expect(writeZvonkoXlsx([row({ trackLink: null })])).rejects.toMatchObject({ code: "excel_incomplete" });
    await expect(writeZvonkoXlsx([])).rejects.toMatchObject({ code: "excel_empty" });
  });
});

describe("import reader", () => {
  it("never evaluates formulas", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("x");
    ws.addRow(["Title", "UPC"]);
    ws.addRow(["A", { formula: "1+1", result: 2 }]);
    ws.addRow(["Ç ünicode", "0012345678905"]);
    const buf = Buffer.from(await wb.xlsx.writeBuffer());
    const t = await readTabular(buf, "a.xlsx");
    expect(t.headers).toEqual(["Title", "UPC"]);
    expect(t.rows[0]!.values.UPC).toBe("");
    expect(t.rows[0]!.problems[0]).toContain("formula");
    expect(t.rows[1]!.values.UPC).toBe("0012345678905");
    expect(t.rows[1]!.values.Title).toBe("Ç ünicode");
  });
  it("parses CSV with quotes and semicolon delimiter", () => {
    const t = readCsv(Buffer.from('﻿Title;UPC\n"A; ""quoted""";0012345678905\r\nB;1\n'));
    expect(t.rows[0]!.values.Title).toBe('A; "quoted"');
    expect(t.rows[0]!.values.UPC).toBe("0012345678905");
    expect(t.rows).toHaveLength(2);
  });
  it("rejects legacy xls and fake xlsx", async () => {
    await expect(readTabular(Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0, 0]), "a.xls")).rejects.toMatchObject({ code: "format_unsupported" });
    await expect(readTabular(Buffer.from("hello"), "a.xlsx")).rejects.toMatchObject({ code: "xlsx_invalid" });
  });
  it("rejects zip bombs before parsing", async () => {
    // Build a zip with a highly compressible 30 MiB entry.
    const { deflateRawSync, crc32 } = await import("node:zlib");
    const data = Buffer.alloc(30 * 1024 * 1024, 0);
    const comp = deflateRawSync(data);
    const name = Buffer.from("xl/worksheets/sheet1.xml");
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(20, 4); local.writeUInt16LE(8, 8);
    local.writeUInt32LE(crc, 14); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(20, 4); central.writeUInt16LE(20, 6); central.writeUInt16LE(8, 10);
    central.writeUInt32LE(crc, 16); central.writeUInt32LE(comp.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(name.length, 28);
    const cdOffset = local.length + name.length + comp.length;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10);
    end.writeUInt32LE(central.length + name.length, 12); end.writeUInt32LE(cdOffset, 16);
    const zip = Buffer.concat([local, name, comp, central, name, end]);
    await expect(inspectZip(zip)).rejects.toMatchObject({ code: "xlsx_too_large" });
  });
  it("CSV export neutralizes formula prefixes", () => {
    expect(toCsv(["a"], [["=1+1"], ["+cmd"], ["ok"]])).toBe("a\r\n'=1+1\r\n'+cmd\r\nok\r\n");
  });
});
