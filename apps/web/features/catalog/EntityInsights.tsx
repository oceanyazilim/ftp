/**
 * Server-rendered analytics / royalties summaries for the artist profile and
 * label detail tabs. Only imported rows are shown; amounts in different
 * currencies are never summed together.
 */
import type { StreamsSummary, RoyaltySummary } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { fmtDate, fmtMoney, fmtNumber, type FormatPrefs } from "@/lib/format";
import type { Translate } from "@/lib/i18n";
import { EmptyState, Section, Stat } from "@/components/ui/primitives";

const INTL: Record<string, string> = { en: "en-GB", tr: "tr-TR", ru: "ru-RU" };
const monthLabel = (d: Date | string, prefs: FormatPrefs) => new Intl.DateTimeFormat(INTL[prefs.locale] ?? "en-GB", { year: "numeric", month: "short", timeZone: "UTC" }).format(new Date(d));

export function NoAccess({ t, what }: { t: Translate; what: "analytics" | "royalties" | "documents" | "deliveries" }) {
  const title = what === "analytics" ? t("You do not have access to analytics.") : what === "royalties" ? t("You do not have access to financial data.") : what === "documents" ? t("You do not have access to documents.") : t("You do not have access to deliveries.");
  return <div className="panel"><EmptyState title={title} /></div>;
}

export function StreamsPanel({ data, t, prefs, emptyHint }: { data: StreamsSummary; t: Translate; prefs: FormatPrefs; emptyHint: string }) {
  if (data.matchedRecords === 0) return <div className="panel"><EmptyState title={t("No analytics data yet")}>{emptyHint}</EmptyState></div>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label={t("Total streams")} value={fmtNumber(data.totalStreams, prefs)} />
        <Stat label={t("Reporting period")} value={<span className="text-[15px]">{data.firstDate ? fmtDate(toIsoDate(data.firstDate), prefs) : "—"} – {data.lastDate ? fmtDate(toIsoDate(data.lastDate), prefs) : "—"}</span>} />
        <Stat label={t("Imported records")} value={fmtNumber(data.matchedRecords, prefs)} />
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={t("Top stores")}>
          <table className="tbl"><thead><tr><th>{t("Store")}</th><th className="text-right">{t("Streams")}</th></tr></thead>
            <tbody>{data.stores.map((s) => <tr key={s.store} className="[&>td]:h-12"><td>{s.store || "—"}</td><td className="num text-right">{fmtNumber(s.streams, prefs)}</td></tr>)}</tbody></table>
        </Section>
        <Section title={t("Streams by month")}>
          <table className="tbl"><thead><tr><th>{t("Month")}</th><th className="text-right">{t("Streams")}</th></tr></thead>
            <tbody>{data.months.map((m) => <tr key={String(m.month)} className="[&>td]:h-12"><td>{monthLabel(m.month, prefs)}</td><td className="num text-right">{fmtNumber(m.streams, prefs)}</td></tr>)}</tbody></table>
        </Section>
      </div>
    </div>
  );
}

export function RoyaltiesPanel({ data, t, prefs, emptyHint }: { data: RoyaltySummary; t: Translate; prefs: FormatPrefs; emptyHint: string }) {
  if (data.matchedRows === 0) return <div className="panel"><EmptyState title={t("No royalty data yet")}>{emptyHint}</EmptyState></div>;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        {data.totals.map((x) => <Stat key={x.currency} label={t("Net royalties ({currency})", { currency: x.currency })} value={fmtMoney(x.net, x.currency, prefs)} hint={t("Gross {gross} · {units} units", { gross: fmtMoney(x.gross, x.currency, prefs), units: fmtNumber(x.units, prefs) })} />)}
      </div>
      <div className="grid gap-4 xl:grid-cols-2">
        <Section title={t("By reporting period")}>
          <table className="tbl"><thead><tr><th>{t("Month")}</th><th className="text-right">{t("Net")}</th></tr></thead>
            <tbody>{data.periods.map((p) => <tr key={`${String(p.month)}-${p.currency}`} className="[&>td]:h-12"><td>{monthLabel(p.month, prefs)}</td><td className="num text-right">{fmtMoney(p.net, p.currency, prefs)}</td></tr>)}</tbody></table>
        </Section>
        <Section title={t("Top stores")}>
          <table className="tbl"><thead><tr><th>{t("Store")}</th><th className="text-right">{t("Net")}</th></tr></thead>
            <tbody>{data.stores.map((s) => <tr key={`${s.store}-${s.currency}`} className="[&>td]:h-12"><td>{s.store || "—"}</td><td className="num text-right">{fmtMoney(s.net, s.currency, prefs)}</td></tr>)}</tbody></table>
        </Section>
      </div>
    </div>
  );
}
