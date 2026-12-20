/** Locale/timezone aware formatting (browser and server safe). */
export interface FormatPrefs {
  locale: string;
  timezone: string;
}

const LOCALES: Record<string, string> = { en: "en-GB", tr: "tr-TR", ru: "ru-RU" };

export function fmtDate(value: string | Date | null | undefined, p: FormatPrefs, opts: { time?: boolean; dayOnly?: boolean } = {}): string {
  if (!value) return "—";
  const d = typeof value === "string" ? new Date(value.length === 10 ? `${value}T00:00:00Z` : value) : value;
  if (Number.isNaN(d.getTime())) return "—";
  const dayOnly = opts.dayOnly ?? (typeof value === "string" && value.length === 10);
  return new Intl.DateTimeFormat(LOCALES[p.locale] ?? "en-GB", {
    year: "numeric", month: "short", day: "2-digit",
    ...(opts.time ? { hour: "2-digit", minute: "2-digit" } : {}),
    // Day-only values (release dates) are calendar dates: never shift them by timezone.
    timeZone: dayOnly ? "UTC" : p.timezone,
  }).format(d);
}

export function fmtNumber(n: number | bigint | string | null | undefined, p: FormatPrefs): string {
  if (n === null || n === undefined || n === "") return "—";
  return new Intl.NumberFormat(LOCALES[p.locale] ?? "en-GB").format(typeof n === "string" ? Number(n) : n);
}

/** Money: formatted from a decimal STRING; never parsed into floating point arithmetic. */
export function fmtMoney(amount: string | null | undefined, currency: string | null | undefined, p: FormatPrefs): string {
  if (amount === null || amount === undefined) return "—";
  const [int, frac = ""] = amount.replace(/^-/, "").split(".");
  const neg = amount.startsWith("-");
  const grouped = new Intl.NumberFormat(LOCALES[p.locale] ?? "en-GB").format(BigInt(int || "0"));
  const sep = new Intl.NumberFormat(LOCALES[p.locale] ?? "en-GB").formatToParts(1.1).find((x) => x.type === "decimal")?.value ?? ".";
  const f = (frac + "00").slice(0, Math.max(2, frac.replace(/0+$/, "").length > 2 ? 4 : 2));
  return `${neg ? "-" : ""}${grouped}${sep}${f}${currency ? ` ${currency}` : ""}`;
}

export function fmtBytes(n: number | string | bigint | null | undefined): string {
  if (n === null || n === undefined) return "—";
  const v = Number(n);
  if (v < 1024) return `${v} B`;
  const u = ["KiB", "MiB", "GiB", "TiB"];
  let x = v / 1024, i = 0;
  while (x >= 1024 && i < u.length - 1) { x /= 1024; i++; }
  return `${x.toFixed(x < 10 ? 2 : 1)} ${u[i]}`;
}

export function fmtDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return "—";
  const t = Math.round(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), s = t % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

export function fmtPct(n: number | null | undefined, digits = 1): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(digits)}%`;
}
