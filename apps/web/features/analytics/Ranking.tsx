import { streamRanking } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { translator } from "@/lib/i18n";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { addDays, isIsoDay, todayIn } from "@/features/overview/dates";

export async function Ranking({ dimension, title, dates }: {
  dimension: "songs" | "artists" | "territories" | "platforms";
  title: string;
  dates: { from?: string; to?: string };
}) {
  const s = await requirePage("analytics.read");
  const t = translator(s.prefs.locale);
  const to = dates.to && isIsoDay(dates.to) ? dates.to : todayIn(s.prefs.timezone);
  const from = dates.from && isIsoDay(dates.from) && dates.from <= to ? dates.from : addDays(to, -29);
  const rows = await streamRanking(s.ctx, dimension, from, to);
  const peak = Number(rows[0]?.streams ?? 0);
  return <>
    <PageHeader title={t(title)} subtitle={t("Top 100 by streams")} />
    <form className="mb-5 flex flex-wrap items-end gap-3">
      <label><span className="label">{t("From")}</span><input className="input" type="date" name="from" defaultValue={from} required /></label>
      <label><span className="label">{t("To")}</span><input className="input" type="date" name="to" defaultValue={to} required /></label>
      <button className="btn btn-primary">{t("Apply")}</button>
    </form>
    <div className="panel">
      {!rows.length ? <EmptyState title={t("No data for this period")} /> :
        <table className="tbl">
          <thead><tr><th>#</th><th>{t(title)}</th><th className="text-right">{t("Streams")}</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td className="w-12 text-ink-3">{i + 1}</td>
              <td>{r.title || r.name || "—"}{r.title && r.name && <div className="mono text-xs text-ink-2">{r.name}</div>}</td>
              <td className="w-1/3 text-right tabular-nums">
                {r.streams.toLocaleString(s.prefs.locale)}
                <div className="ml-auto h-1 rounded bg-primary" style={{ width: (peak > 0 ? 100 * Number(r.streams) / peak : 0) + "%" }} />
              </td>
            </tr>
          ))}</tbody>
        </table>}
    </div>
  </>;
}
