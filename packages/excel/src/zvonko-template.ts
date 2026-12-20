/**
 * Zvonko Digital metadata template contract (v1).
 *
 * Derived from the partner's original Excel template ("excel_example_en") as
 * encoded and tested in the desktop implementation
 * (legacy/desktop/src-tauri/src/excel.rs):
 *
 * - Sheets: "Sheet1" (data) and an empty "Лист1".
 * - Row 1 headers, columns A..Q, top row frozen, autofilter A1:Q{n}.
 * - Column I: numeric 1 with "0%" format (= 100%). Never 100 (that would be 10000%).
 * - Column L: Excel date serial, format "yyyy\-mm\-dd".
 * - UPC and ISRC: text cells ("@") — leading zeros preserved.
 * - All user text is written as strings; nothing is ever written as a formula.
 *
 * If the partner supplies a new template version, add a new contract instead
 * of editing this one: prepared packages reference the template version.
 */

export const ZVONKO_TEMPLATE_VERSION = "zvonko-excel-v1";

export const HEADERS = [
  "UPC",
  "ISRC",
  "Release's artists",
  "Release's name",
  "Track's artists",
  "Track's name",
  "Track’s composers",
  "Track’s text author",
  "Share of Copyrights in Track (in %)",
  "Available countries",
  "Serial track’s number in the Release",
  "Original Release date",
  "Link to the Track’s file",
  "Link to the Artwork’s file",
  "Genre",
  "Label Name",
  "Internal catalogue code",
] as const;

/** Russian A:Q contract supplied with the account instructions. */
export const RU_TEMPLATE_VERSION = "zvonko-excel-ru-v2";
export const RU_HEADERS = [
  "UPC Альбома",
  "ISRC",
  "Исполнители Релиза",
  "Название релиза",
  "Исполнители Трека",
  "Название трека",
  "Композиторы Трека",
  "Авторы текста Трека",
  "Наличие авторских прав",
  "Доступные Территории",
  "Порядковый Номер в Релизе",
  "Дата Фактического релиза",
  "Файл трека/ссылка",
  "Файл Обложки/Ссылка",
  "Жанр",
  "Лейбл",
  "Внутренний код"
] as const;

export function templateHeaders(version: string) {
  if (version === RU_TEMPLATE_VERSION) return RU_HEADERS;
  if (version === ZVONKO_TEMPLATE_VERSION) return HEADERS;
  throw new Error("Unknown Excel template version");
}

export const COLUMN_WIDTHS = [
  17.33, 16.16, 18.0, 21.16, 19.83, 25.66, 23.16, 28.5, 28.5, 29.33, 19.16, 19.16, 28.0, 20.16, 14.0, 17.16, 12.83,
] as const;

export const DATA_SHEET = "Sheet1";
export const EMPTY_SHEET = "Лист1";

/** This partner profile always uses a 100% copyright share (Excel value 1.0). */
export const COPYRIGHT_SHARE = 1;

export interface ExcelRow {
  upc: string;
  isrc: string;
  releaseArtists: string;
  releaseName: string;
  trackArtists: string;
  trackName: string;
  composers: string;
  lyricists: string;
  share: number;
  countries: string;
  position: number;
  /** YYYY-MM-DD */
  date: string;
  trackLink: string | null;
  artworkLink: string | null;
  genre: string;
  label: string;
  catalog: string;
}

/** Column index (0-based) -> field + cell kind. Order is the template's column order. */
export const COLUMNS: { key: keyof ExcelRow; kind: "text" | "percent" | "int" | "date" }[] = [
  { key: "upc", kind: "text" },
  { key: "isrc", kind: "text" },
  { key: "releaseArtists", kind: "text" },
  { key: "releaseName", kind: "text" },
  { key: "trackArtists", kind: "text" },
  { key: "trackName", kind: "text" },
  { key: "composers", kind: "text" },
  { key: "lyricists", kind: "text" },
  { key: "share", kind: "percent" },
  { key: "countries", kind: "text" },
  { key: "position", kind: "int" },
  { key: "date", kind: "date" },
  { key: "trackLink", kind: "text" },
  { key: "artworkLink", kind: "text" },
  { key: "genre", kind: "text" },
  { key: "label", kind: "text" },
  { key: "catalog", kind: "text" },
];

export function rowsComplete(rows: readonly ExcelRow[]): boolean {
  return rows.every((r) => r.trackLink !== null && r.artworkLink !== null);
}
