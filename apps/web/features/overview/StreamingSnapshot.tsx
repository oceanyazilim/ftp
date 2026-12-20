"use client";
import Link from "next/link";
import { useState } from "react";
import { BarChart3 } from "lucide-react";
import type { StreamingSnapshot as Snapshot } from "@ocean/services";
import { useT } from "@/components/shell/I18n";
import { EmptyState } from "@/components/ui/primitives";
import { fmtDate, fmtNumber, fmtPct, type FormatPrefs } from "@/lib/format";

/** Imported stream totals (last 7/30/90 days of imported data). Never estimated. */
export function StreamingSnapshot({ data, prefs, canImport }: { data: Snapshot | null; prefs: FormatPrefs; canImport: boolean }) {
  const t = useT();
  const [days, setDays] = useState<7 | 30 | 90>(30);
  if (!data) {
    return (
      <EmptyState
        icon={<BarChart3 className="h-8 w-8" strokeWidth={1.5} />}
        title={t("No streaming data yet")}
        action={canImport ? <Link className="btn btn-sm" href="/analytics/import">{t("Import a streaming report")}</Link> : undefined}
      >
        {t("Import a streaming report to see performance. Ocean does not estimate or generate streaming numbers.")}
      </EmptyState>
    );
  }
  const w = data.windows.find((x) => x.days === days)!;
  const series = data.series.slice(-days);
  const max = Math.max(1, ...series.map((s) => s.streams));
  const from = series[0]?.date;
  return (
    <div className="p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label={t("Period")} className="inline-flex rounded-md border border-line p-0.5">
          {([7, 30, 90] as const).map((d) => (
            <button
              key={d}
              role="tab"
              aria-selected={d === days}
              onClick={() => setDays(d)}
              className={`h-[26px] rounded-[5px] px-2.5 text-[12.5px] font-medium ${d === days ? "bg-primary text-white" : "text-ink-2 hover:bg-subtle"}`}
            >
              {t("{n} days", { n: d })}
            </button>
          ))}
        </div>
        <div className="text-[12px] text-ink-3">{t("Data through {date}", { date: fmtDate(data.dataThrough, prefs) })}</div>
      </div>
      <div className="flex flex-wrap items-end gap-x-4 gap-y-1">
        <div className="num text-[28px] font-semibold leading-none tracking-[-0.01em]">{fmtNumber(w.total, prefs)}</div>
        <div className="text-[12.5px] text-ink-2">
          {t("streams")}
          {w.change !== null && <> · <span className={`num font-medium ${w.change < 0 ? "text-error" : "text-ink"}`}>{fmtPct(w.change)}</span> {t("vs previous {n} days", { n: days })}</>}
        </div>
      </div>
      <svg className="mt-4 block h-24 w-full" viewBox={`0 0 ${series.length} 100`} preserveAspectRatio="none" role="img" aria-label={t("Daily streams")}>
        {series.map((s, i) => {
          const h = (s.streams / max) * 100;
          return <rect key={s.date} x={i + 0.12} width={0.76} y={100 - h} height={h} className="fill-primary"><title>{`${fmtDate(s.date, prefs)}: ${fmtNumber(s.streams, prefs)}`}</title></rect>;
        })}
      </svg>
      <div className="mt-1 flex justify-between text-[11px] text-ink-3 num">
        <span>{from ? fmtDate(from, prefs) : ""}</span>
        <span>{fmtDate(data.dataThrough, prefs)}</span>
      </div>
      {data.sources.length > 0 && <div className="mt-3 text-[12px] text-ink-3">{t("Sources: {list}", { list: data.sources.join(", ") })}</div>}
    </div>
  );
}
