/** Calendar date helpers. All values are calendar dates (YYYY-MM-DD) handled in UTC so they never shift by timezone. */

export const INTL_LOCALE: Record<string, string> = { en: "en-GB", tr: "tr-TR", ru: "ru-RU" };
const DAY = 86400000;

export function isIsoDay(s: string | null | undefined): s is string {
  return !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(new Date(`${s}T00:00:00Z`).getTime());
}

export function toDate(iso: string): Date {
  return new Date(`${iso}T00:00:00Z`);
}

export function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, n: number): string {
  return toIso(new Date(toDate(iso).getTime() + n * DAY));
}

/** First day of the month containing `iso`, shifted by `n` months. */
export function addMonths(iso: string, n: number): string {
  const d = toDate(iso);
  return toIso(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)));
}

export function monthStart(iso: string): string {
  return `${iso.slice(0, 7)}-01`;
}

export function monthEnd(iso: string): string {
  return addDays(addMonths(iso, 1), -1);
}

/** Monday of the week containing `iso`. */
export function weekStart(iso: string): string {
  const dow = (toDate(iso).getUTCDay() + 6) % 7; // Monday = 0
  return addDays(iso, -dow);
}

/** Full weeks (Monday–Sunday) covering the month of `iso`. */
export function monthGrid(iso: string): string[] {
  const start = weekStart(monthStart(iso));
  const end = addDays(weekStart(monthEnd(iso)), 6);
  const days: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) days.push(d);
  return days;
}

export function weekDays(iso: string): string[] {
  const s = weekStart(iso);
  return Array.from({ length: 7 }, (_, i) => addDays(s, i));
}

export function weekdayNames(locale: string, style: "short" | "narrow" = "short"): string[] {
  const f = new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", { weekday: style, timeZone: "UTC" });
  return Array.from({ length: 7 }, (_, i) => f.format(toDate(addDays("2024-01-01", i)))); // 2024-01-01 is a Monday
}

export function monthNames(locale: string): string[] {
  const f = new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", { month: "long", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => f.format(new Date(Date.UTC(2024, i, 1))));
}

export function fmtMonthYear(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(toDate(iso));
}

export function fmtDayLong(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(INTL_LOCALE[locale] ?? "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(toDate(iso));
}

/** Today's calendar date in the user's timezone. */
export function todayIn(timezone: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    return isIsoDay(parts) ? parts : new Date().toISOString().slice(0, 10);
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

export function groupByDate<T extends { releaseDate: string }>(rows: T[]): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const r of rows) {
    const list = m.get(r.releaseDate);
    if (list) list.push(r);
    else m.set(r.releaseDate, [r]);
  }
  return m;
}
