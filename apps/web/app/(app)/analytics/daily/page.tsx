import { dailyStatistics } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { fmtDate, fmtNumber } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Daily statistics") };
}

export default async function DailyPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("analytics.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const to = sp.to ?? new Date().toISOString().slice(0, 10);
  const from = sp.from ?? new Date(Date.now() - 89 * 86400000).toISOString().slice(0, 10);
  const rows = await dailyStatistics(s.ctx, { from, to, page: Number(sp.page ?? 1) });
  return (
    <div>
      <PageHeader title={t("Daily statistics")} subtitle={`${fmtDate(from, s.prefs)} – ${fmtDate(to, s.prefs)} · ${t("imported data only")}`} />
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No analytics data available")}>{t("Import stream reports to see daily figures.")}</EmptyState></div> : (
        <table className="tbl rounded-lg border border-line"><thead><tr><th>{t("Date")}</th><th className="text-right">{t("Streams")}</th><th className="text-right">{t("Stores")}</th><th className="text-right">{t("Territories")}</th><th className="text-right">{t("Tracks")}</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.date} className="[&>td]:h-10"><td>{fmtDate(r.date, s.prefs)}</td><td className="text-right tabular-nums">{fmtNumber(r.streams, s.prefs)}</td><td className="text-right">{r.stores}</td><td className="text-right">{r.territories}</td><td className="text-right">{r.tracks}</td></tr>)}</tbody>
        </table>
      )}
    </div>
  );
}
