"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { CalendarRelease } from "@ocean/services";
import { useT } from "@/components/shell/I18n";
import { useUrlParams } from "@/components/ui/table";
import { Artwork } from "@/components/ui/primitives";
import { DeliveryStatusPill } from "@/components/ui/status";
import type { FormatPrefs } from "@/lib/format";
import { addMonths, fmtDayLong, fmtMonthYear, groupByDate, monthGrid, weekdayNames } from "./dates";
import { artistLine, PublicationPill } from "./ReleaseCard";

/** Compact month view for the workspace overview, with a selected-day preview. */
export function MiniCalendar({ month, today, releases, prefs }: { month: string; today: string; releases: CalendarRelease[]; prefs: FormatPrefs }) {
  const t = useT();
  const { set } = useUrlParams();
  const days = useMemo(() => monthGrid(month), [month]);
  const byDate = useMemo(() => groupByDate(releases), [releases]);
  const inMonth = (d: string) => d.slice(0, 7) === month.slice(0, 7);
  const initial = inMonth(today) ? today : releases.find((r) => inMonth(r.releaseDate))?.releaseDate ?? month;
  const [selected, setSelected] = useState(initial);
  const [shownMonth, setShownMonth] = useState(month);
  if (shownMonth !== month) { setShownMonth(month); setSelected(initial); }
  const dayReleases = byDate.get(selected) ?? [];
  const names = weekdayNames(prefs.locale, "narrow");
  const monthCount = releases.filter((r) => inMonth(r.releaseDate)).length;

  return (
    <div className="grid gap-4 p-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-cols-1 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div>
        <div className="mb-2 flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold capitalize">{fmtMonthYear(month, prefs.locale)}</div>
            <div className="text-[12px] text-ink-3">{t("{count} releases scheduled", { count: monthCount })}</div>
          </div>
          <div className="flex items-center gap-1">
            <button className="btn btn-sm btn-icon" onClick={() => set({ month: addMonths(month, -1).slice(0, 7) })} aria-label={t("Previous month")}><ChevronLeft className="h-4 w-4" /></button>
            <button className="btn btn-sm" onClick={() => set({ month: null })}>{t("Today")}</button>
            <button className="btn btn-sm btn-icon" onClick={() => set({ month: addMonths(month, 1).slice(0, 7) })} aria-label={t("Next month")}><ChevronRight className="h-4 w-4" /></button>
          </div>
        </div>
        <div className="grid grid-cols-7 text-center text-[11px] font-medium uppercase text-ink-3">
          {names.map((n, i) => <div key={i} className="py-1">{n}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {days.map((d) => {
            const count = byDate.get(d)?.length ?? 0;
            const isSel = d === selected, isToday = d === today, other = !inMonth(d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelected(d)}
                aria-pressed={isSel}
                aria-label={`${fmtDayLong(d, prefs.locale)}${count ? ` — ${t("{count} releases", { count })}` : ""}`}
                className={`relative flex h-10 flex-col items-center justify-center rounded-md border text-[12.5px] transition-colors ${
                  isSel ? "border-primary bg-primary text-white" : isToday ? "border-primary/60 bg-surface" : "border-transparent hover:bg-subtle"
                } ${other && !isSel ? "text-ink-3" : ""}`}
              >
                <span className="num leading-none">{Number(d.slice(8))}</span>
                {count > 0 && (
                  <span className={`num mt-0.5 rounded-full px-1 text-[10px] font-semibold leading-[14px] ${isSel ? "bg-white text-primary" : "bg-primary-soft text-ink"}`}>{count}</span>
                )}
              </button>
            );
          })}
        </div>
      </div>
      <div className="min-w-0">
        <div className="mb-1 flex items-center justify-between gap-2">
          <div className="truncate text-[13px] font-semibold capitalize">{fmtDayLong(selected, prefs.locale)}</div>
          <Link className="link shrink-0 text-[12.5px]" href={`/overview/calendar?date=${selected}&day=${selected}`}>{t("View day")}</Link>
        </div>
        {dayReleases.length === 0 ? (
          <div className="rounded-md border border-dashed border-line px-3 py-6 text-center text-[12.5px] text-ink-3">{t("No releases scheduled for this day.")}</div>
        ) : (
          <ul className="divide-y divide-line-soft">
            {dayReleases.slice(0, 4).map((r) => (
              <li key={r.id} className="flex min-h-[56px] items-center gap-3 py-2">
                <Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={40} />
                <div className="min-w-0 flex-1">
                  <Link href={`/catalog/releases/${r.id}`} className="block truncate text-[13px] font-medium hover:underline">{r.title || t("Untitled release")}</Link>
                  <div className="truncate text-[12px] text-ink-2">{artistLine(r, t("No primary artist"))}</div>
                </div>
                <div className="hidden shrink-0 flex-col items-end gap-1 sm:flex">
                  {r.deliveryStatus !== "NOT_PREPARED" ? <DeliveryStatusPill status={r.deliveryStatus} /> : <span className="text-[12px] text-ink-3">{t("Not prepared")}</span>}
                  <PublicationPill ack={r.ackStatus} />
                </div>
              </li>
            ))}
            {dayReleases.length > 4 && (
              <li className="py-2 text-[12.5px]"><Link className="link" href={`/overview/calendar?date=${selected}&day=${selected}`}>{t("{count} more", { count: dayReleases.length - 4 })}</Link></li>
            )}
          </ul>
        )}
      </div>
    </div>
  );
}
