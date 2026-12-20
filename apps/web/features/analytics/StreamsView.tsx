"use client";
import Link from "next/link";
import { Area, AreaChart, CartesianGrid, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { fmtDate, fmtNumber, fmtPct, type FormatPrefs } from "@/lib/format";
import { useUrlParams } from "@/components/ui/table";
import { useT } from "@/components/shell/I18n";

interface Ranked { key: string; streams: number; share: number; change: number | null }
export interface StreamsData {
  total: number; previousTotal: number; change: number | null;
  series: { date: string; streams: number }[]; previousSeries: { date: string; streams: number }[];
  topStores: Ranked[]; topTerritories: Ranked[];
  releases: { releaseId: string | null; title: string; upc: string; streams: number }[];
  mostPopular: { releaseId: string | null; title: string; streams: number } | null;
  latestRelease: { id: string; title: string; digitalReleaseDate: string | null } | null;
  sources: { id: string; source: string; periodStart: string; periodEnd: string; rowCount: number }[];
}

export function StreamsFilters({ from, to, granularity, stores, territories, labels, artists }: { from: string; to: string; granularity: string; stores: string[]; territories: string[]; labels: { id: string; name: string }[]; artists: { id: string; displayName: string }[] }) {
  const { sp, set } = useUrlParams();
  const t = useT();
  const sel = (param: string, label: string, opts: [string, string][]) => (
    <select className="input h-[32px] w-auto text-[12.5px]" aria-label={label} value={sp.get(param) ?? ""} onChange={(e) => set({ [param]: e.target.value || null })}>
      <option value="">{t("{label}: All", { label })}</option>{opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      {sel("territories", t("Territories"), territories.map((x) => [x, x]))}
      {sel("stores", t("Stores"), stores.map((s) => [s, s]))}
      {sel("labelId", t("Label"), labels.map((l) => [l.id, l.name]))}
      {sel("artistId", t("Artist"), artists.map((a) => [a.id, a.displayName]))}
      <input type="date" className="input h-[32px] w-auto text-[12.5px]" aria-label={t("From")} value={from} onChange={(e) => set({ from: e.target.value })} />
      <span className="text-ink-3">–</span>
      <input type="date" className="input h-[32px] w-auto text-[12.5px]" aria-label={t("To")} value={to} onChange={(e) => set({ to: e.target.value })} />
      <div className="ml-2 inline-flex overflow-hidden rounded-md border border-line">
        {(["day", "week", "month"] as const).map((g) => <button key={g} type="button" onClick={() => set({ granularity: g })} className={`px-3 py-1 text-[12.5px] ${granularity === g ? "bg-primary text-white" : "bg-white text-ink hover:bg-subtle"}`}>{g === "day" ? t("Daily") : g === "week" ? t("Weekly") : t("Monthly")}</button>)}
      </div>
    </div>
  );
}

export function StreamsView({ d, prefs, compare }: { d: StreamsData; prefs: FormatPrefs; compare: boolean }) {
  const t = useT();
  const merged = d.series.map((p, i) => ({ ...p, previous: compare ? d.previousSeries[i]?.streams ?? null : null }));
  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <div className="rounded-md border border-line px-4 py-3">
          <div className="text-[12.5px] text-ink-2">{t("Total streams")}</div>
          <div className="mt-0.5 text-[20px] font-semibold tabular-nums">{fmtNumber(d.total, prefs)}</div>
          <div className={`text-[12px] ${d.change === null ? "text-ink-3" : d.change >= 0 ? "text-success" : "text-error"}`}>{d.change === null ? t("No previous-period data") : t("{pct} vs previous period", { pct: fmtPct(d.change) })}</div>
        </div>
        <div className="rounded-md border border-line px-4 py-3">
          <div className="text-[12.5px] text-ink-2">{t("Most popular release")}</div>
          <div className="mt-0.5 truncate text-[15px] font-semibold">{d.mostPopular ? (d.mostPopular.releaseId ? <Link className="link" href={`/catalog/releases/${d.mostPopular.releaseId}`}>{d.mostPopular.title || t("Untitled")}</Link> : d.mostPopular.title || t("Unmatched release")) : "—"}</div>
          <div className="text-[12px] text-ink-2">{d.mostPopular ? t("{count} streams", { count: fmtNumber(d.mostPopular.streams, prefs) }) : ""}</div>
        </div>
        <div className="rounded-md border border-line px-4 py-3">
          <div className="text-[12.5px] text-ink-2">{t("Latest release")}</div>
          <div className="mt-0.5 truncate text-[15px] font-semibold">{d.latestRelease ? <Link className="link" href={`/catalog/releases/${d.latestRelease.id}`}>{d.latestRelease.title || t("Untitled")}</Link> : "—"}</div>
          <div className="text-[12px] text-ink-2">{d.latestRelease ? fmtDate(d.latestRelease.digitalReleaseDate?.slice(0, 10) ?? null, prefs) : ""}</div>
        </div>
      </div>

      <div className="panel p-4">
        <div className="mb-2 flex items-center justify-between text-[13px]"><span className="font-semibold">{t("Streams")}</span>{compare && <span className="text-ink-2">{t("Dashed: previous period")}</span>}</div>
        {merged.length === 0 ? <div className="py-16 text-center text-[13px] text-ink-2">{t("No imported data in this period.")}</div> : (
          <div className="h-[320px]">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={merged} margin={{ top: 6, right: 12, left: 4, bottom: 0 }}>
                <defs><linearGradient id="streamFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stopColor="#5b6be0" stopOpacity={0.22} /><stop offset="100%" stopColor="#5b6be0" stopOpacity={0.02} /></linearGradient></defs>
                <CartesianGrid stroke="#eceef0" vertical={false} />
                <XAxis dataKey="date" tick={{ fontSize: 11.5, fill: "#626972" }} tickLine={false} axisLine={{ stroke: "#dcdde1" }} tickFormatter={(v: string) => fmtDate(v, prefs)} minTickGap={24} />
                <YAxis tick={{ fontSize: 11.5, fill: "#626972" }} tickLine={false} axisLine={false} width={64} tickFormatter={(v: number) => new Intl.NumberFormat("en", { notation: "compact" }).format(v)} />
                <Tooltip formatter={(v, n) => [fmtNumber(Number(v ?? 0), prefs), n === "previous" ? t("Previous period") : t("Streams")]} labelFormatter={(l) => fmtDate(String(l ?? ""), prefs)} contentStyle={{ fontSize: 12, borderRadius: 4, borderColor: "#dcdde1" }} />
                <Area type="monotone" dataKey="streams" stroke="#4f63d2" strokeWidth={1.75} fill="url(#streamFill)" />
                {compare && <Line type="monotone" dataKey="previous" stroke="#8a7ad8" strokeDasharray="4 3" strokeWidth={1.25} dot={false} />}
              </AreaChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <Ranking title={t("Top stores")} items={d.topStores} prefs={prefs} />
        <Ranking title={t("Top territories")} items={d.topTerritories} prefs={prefs} />
      </div>

      <div className="panel">
        <div className="panel-h">{t("Release performance")}</div>
        <table className="tbl"><thead><tr><th>{t("Release")}</th><th>UPC</th><th className="text-right">{t("Streams")}</th><th className="text-right">{t("Share")}</th></tr></thead>
          <tbody>{d.releases.map((r, i) => (
            <tr key={i} className="[&>td]:h-10"><td>{r.releaseId ? <Link className="link" href={`/catalog/releases/${r.releaseId}`}>{r.title || t("Untitled")}</Link> : <span className="text-ink-2">{r.title || t("Not matched to the catalog")}</span>}</td><td className="mono">{r.upc}</td><td className="text-right tabular-nums">{fmtNumber(r.streams, prefs)}</td><td className="text-right tabular-nums text-ink-2">{d.total ? ((r.streams / d.total) * 100).toFixed(1) : 0}%</td></tr>
          ))}</tbody>
        </table>
      </div>
    </div>
  );
}

function Ranking({ title, items, prefs }: { title: string; items: Ranked[]; prefs: FormatPrefs }) {
  const t = useT();
  const max = Math.max(1, ...items.map((i) => i.streams));
  return (
    <div className="panel">
      <div className="panel-h">{title}</div>
      <table className="tbl">
        <thead><tr><th></th><th className="text-right">{t("Streams")}</th><th className="text-right">%</th><th className="text-right">{t("Change")}</th></tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.key} className="[&>td]:h-11">
            <td className="w-1/2"><div className="text-[13px]">{i.key}</div><div className="mt-1 h-1.5 rounded bg-[#eef0f6]"><div className="h-full rounded bg-[#5b6be0]" style={{ width: `${(i.streams / max) * 100}%` }} /></div></td>
            <td className="text-right tabular-nums">{fmtNumber(i.streams, prefs)}</td>
            <td className="text-right tabular-nums text-ink-2">{i.share.toFixed(1)}%</td>
            <td className={`text-right tabular-nums ${i.change === null ? "text-ink-3" : i.change >= 0 ? "text-success" : "text-error"}`}>{fmtPct(i.change)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
