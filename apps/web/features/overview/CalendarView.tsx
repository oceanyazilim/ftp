"use client";
import { useMemo } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import type { CalendarRelease } from "@ocean/services";
import { useT } from "@/components/shell/I18n";
import { useUrlParams } from "@/components/ui/table";
import Link from "next/link";
import { Artwork, EmptyState } from "@/components/ui/primitives";
import { DeliveryStatusPill, RELEASE_STATUS, RELEASE_TYPE_LABEL, ReleaseStatus } from "@/components/ui/status";
import type { FormatPrefs } from "@/lib/format";
import { addDays, addMonths, fmtDayLong, fmtMonthYear, groupByDate, monthGrid, monthNames, weekDays, weekdayNames } from "./dates";
import { artistLine, PublicationPill, ReleaseCard, ValidationText } from "./ReleaseCard";

export type CalendarMode = "month" | "week" | "agenda";
type Option = { value: string; label: string };

export interface CalendarViewProps {
  mode: CalendarMode;
  /** Anchor date (YYYY-MM-DD) of the visible period. */
  anchor: string;
  /** Initially selected day (from the URL or computed default). */
  defaultDay: string;
  today: string;
  releases: CalendarRelease[];
  prefs: FormatPrefs;
  filters: { artistId: string; labelId: string; partnerId: string; status: string };
  options: { artists: Option[]; labels: Option[]; partners: Option[] };
  truncated: boolean;
}

const STATUS_FILTER = ["DRAFT", "VALIDATION_FAILED", "READY", "ACTION_REQUIRED", "ARCHIVED"];

export function CalendarView(p: CalendarViewProps) {
  const t = useT();
  const { set } = useUrlParams();
  const sp = useSearchParams();
  const pathname = usePathname();
  const selected = sp.get("day") || p.defaultDay;
  const byDate = useMemo(() => groupByDate(p.releases), [p.releases]);
  const loc = p.prefs.locale;

  // Day selection only changes the URL (shareable) — the data for the visible period is already loaded.
  const selectDay = (d: string) => {
    const next = new URLSearchParams(sp.toString());
    next.set("day", d);
    window.history.pushState(null, "", `${pathname}?${next}`);
  };
  const go = (anchor: string, day?: string) => set({ date: anchor, ...(day ? { day } : { day: null }) });
  const prev = () => go(p.mode === "week" ? addDays(p.anchor, -7) : addMonths(p.anchor, -1));
  const next = () => go(p.mode === "week" ? addDays(p.anchor, 7) : addMonths(p.anchor, 1));

  const year = Number(p.anchor.slice(0, 4)), month = Number(p.anchor.slice(5, 7));
  const years = Array.from({ length: 11 }, (_, i) => year - 5 + i);
  const months = monthNames(loc);
  const title = p.mode === "week"
    ? `${fmtDayLong(weekDays(p.anchor)[0]!, loc)} – ${fmtDayLong(weekDays(p.anchor)[6]!, loc)}`
    : fmtMonthYear(p.anchor, loc);
  const activeFilters = !!(p.filters.artistId || p.filters.labelId || p.filters.partnerId || p.filters.status);

  return (
    <div>
      {/* Toolbar */}
      <div className="panel mb-4 p-3">
        <div className="flex flex-wrap items-center gap-2">
          <div role="tablist" aria-label={t("Calendar view")} className="inline-flex rounded-md border border-line p-0.5">
            {(["month", "week", "agenda"] as const).map((m) => (
              <button key={m} role="tab" aria-selected={p.mode === m} onClick={() => set({ view: m === "month" ? null : m })}
                className={`h-[28px] rounded-[5px] px-3 text-[12.5px] font-medium ${p.mode === m ? "bg-primary text-white" : "text-ink-2 hover:bg-subtle"}`}>
                {t(m === "month" ? "Month" : m === "week" ? "Week" : "Agenda")}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-1">
            <button className="btn btn-sm btn-icon" onClick={prev} aria-label={t(p.mode === "week" ? "Previous week" : "Previous month")}><ChevronLeft className="h-4 w-4" /></button>
            <button className="btn btn-sm" onClick={() => go(p.today, p.today)}>{t("Today")}</button>
            <button className="btn btn-sm btn-icon" onClick={next} aria-label={t(p.mode === "week" ? "Next week" : "Next month")}><ChevronRight className="h-4 w-4" /></button>
          </div>
          <select className="input h-[30px] w-auto py-0 text-[12.5px] capitalize" aria-label={t("Month")} value={month}
            onChange={(e) => go(`${year}-${String(e.target.value).padStart(2, "0")}-01`)}>
            {months.map((m, i) => <option key={i} value={i + 1}>{m}</option>)}
          </select>
          <select className="input h-[30px] w-auto py-0 text-[12.5px]" aria-label={t("Year")} value={year}
            onChange={(e) => go(`${e.target.value}-${String(month).padStart(2, "0")}-01`)}>
            {years.map((y) => <option key={y} value={y}>{y}</option>)}
          </select>
          <div className="ml-auto truncate text-[14px] font-semibold capitalize">{title}</div>
        </div>
        <div className="mt-2 grid grid-cols-1 gap-2 border-t border-line-soft pt-2 sm:grid-cols-2 lg:grid-cols-[repeat(4,minmax(0,1fr))_auto]">
          <FilterSel label={t("Artist")} all={t("All artists")} value={p.filters.artistId} options={p.options.artists} onChange={(v) => set({ artistId: v })} />
          <FilterSel label={t("Label")} all={t("All labels")} value={p.filters.labelId} options={p.options.labels} onChange={(v) => set({ labelId: v })} />
          <FilterSel label={t("Release status")} all={t("All statuses (except archived)")} value={p.filters.status}
            options={STATUS_FILTER.map((s) => ({ value: s, label: t(RELEASE_STATUS[s]?.label ?? s) }))} onChange={(v) => set({ status: v })} />
          {activeFilters && (
            <button className="btn btn-sm btn-ghost self-end" onClick={() => set({ artistId: null, labelId: null, partnerId: null, status: null })}><X className="h-4 w-4" />{t("Clear filters")}</button>
          )}
        </div>
      </div>

      {p.truncated && <div className="mb-3 text-[12.5px] text-warning">{t("Only the first 2,000 releases of this period are shown. Narrow the filters to see all of them.")}</div>}

      {p.mode === "agenda" ? (
        <Agenda releases={p.releases} prefs={p.prefs} today={p.today} />
      ) : (
        <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="panel overflow-hidden">
            {p.mode === "month"
              ? <MonthGrid anchor={p.anchor} today={p.today} selected={selected} byDate={byDate} locale={loc} onSelect={selectDay} />
              : <WeekGrid anchor={p.anchor} today={p.today} selected={selected} byDate={byDate} locale={loc} onSelect={selectDay} />}
          </div>
          <DayPanel day={selected} releases={byDate.get(selected) ?? []} prefs={p.prefs} />
        </div>
      )}
    </div>
  );
}

function FilterSel({ label, all, value, options, onChange }: { label: string; all: string; value: string; options: Option[]; onChange: (v: string | null) => void }) {
  return (
    <label className="block min-w-0">
      <span className="mb-1 block text-[11.5px] font-medium text-ink-3">{label}</span>
      <select className="input h-[32px] w-full py-0 text-[12.5px]" value={value} onChange={(e) => onChange(e.target.value || null)}>
        <option value="">{all}</option>
        {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
      </select>
    </label>
  );
}

interface GridProps { anchor: string; today: string; selected: string; byDate: Map<string, CalendarRelease[]>; locale: string; onSelect: (d: string) => void }

function MonthGrid({ anchor, today, selected, byDate, locale, onSelect }: GridProps) {
  const t = useT();
  const days = monthGrid(anchor);
  const names = weekdayNames(locale);
  const inMonth = (d: string) => d.slice(0, 7) === anchor.slice(0, 7);
  return (
    <div>
      <div className="grid grid-cols-7 border-b border-line-soft text-center text-[11.5px] font-medium uppercase text-ink-3">
        {names.map((n, i) => <div key={i} className="py-2">{n}</div>)}
      </div>
      <div className="grid grid-cols-7">
        {days.map((d, i) => {
          const list = byDate.get(d) ?? [];
          const isSel = d === selected, isToday = d === today;
          return (
            <button key={d} type="button" onClick={() => onSelect(d)} aria-pressed={isSel}
              aria-label={`${fmtDayLong(d, locale)}${list.length ? ` — ${t("{count} releases", { count: list.length })}` : ""}`}
              className={`flex min-h-[56px] flex-col items-stretch gap-1 border-line-soft p-1.5 text-left align-top sm:min-h-[96px] ${i % 7 ? "border-l" : ""} ${i >= 7 ? "border-t" : ""} ${isSel ? "bg-primary-soft outline outline-2 -outline-offset-2 outline-primary" : "hover:bg-subtle"} ${inMonth(d) ? "" : "bg-bg/60 text-ink-3"}`}>
              <div className="flex items-center justify-between gap-1">
                <span className={`num inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12.5px] ${isToday ? "bg-primary font-semibold text-white" : ""}`}>{Number(d.slice(8))}</span>
                {list.length > 0 && <span className="num rounded-full bg-primary px-1.5 text-[10.5px] font-semibold leading-[17px] text-white">{list.length}</span>}
              </div>
              <div className="hidden min-w-0 flex-col gap-0.5 sm:flex">
                {list.slice(0, 2).map((r) => (
                  <span key={r.id} className="truncate rounded-[3px] border-l-2 border-primary bg-surface px-1 text-[11.5px] leading-[18px] text-ink">{r.title || t("Untitled release")}</span>
                ))}
                {list.length > 2 && <span className="px-1 text-[11px] text-ink-3">{t("{count} more", { count: list.length - 2 })}</span>}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function WeekGrid({ anchor, today, selected, byDate, locale, onSelect }: GridProps) {
  const t = useT();
  const days = weekDays(anchor);
  const names = weekdayNames(locale);
  return (
    <div className="grid grid-cols-1 sm:grid-cols-7">
      {days.map((d, i) => {
        const list = byDate.get(d) ?? [];
        const isSel = d === selected, isToday = d === today;
        return (
          <div key={d} className={`min-w-0 border-line-soft ${i ? "border-t sm:border-l sm:border-t-0" : ""} ${isSel ? "bg-primary-soft" : ""}`}>
            <button type="button" onClick={() => onSelect(d)} aria-pressed={isSel}
              className="flex w-full items-center justify-between gap-1 border-b border-line-soft px-2 py-2 text-left hover:bg-subtle">
              <span className="text-[11.5px] font-medium uppercase text-ink-3">{names[i]}</span>
              <span className={`num inline-flex h-6 min-w-6 items-center justify-center rounded-full px-1 text-[12.5px] ${isToday ? "bg-primary font-semibold text-white" : ""}`}>{Number(d.slice(8))}</span>
            </button>
            <div className="flex flex-col gap-1 p-1.5 sm:min-h-[220px]">
              {list.length === 0 && <span className="px-1 py-1 text-[11.5px] text-ink-3 sm:hidden">{t("No releases")}</span>}
              {list.map((r) => (
                <button key={r.id} type="button" onClick={() => onSelect(d)} className="min-w-0 rounded-[4px] border border-line bg-surface px-1.5 py-1 text-left hover:border-primary">
                  <span className="block truncate text-[12px] font-medium">{r.title || t("Untitled release")}</span>
                  <span className="block truncate text-[11px] text-ink-2">{artistLine(r, "—")}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function DayPanel({ day, releases, prefs }: { day: string; releases: CalendarRelease[]; prefs: FormatPrefs }) {
  const t = useT();
  return (
    <aside className="panel self-start lg:sticky lg:top-4">
      <div className="panel-h">
        <span className="truncate capitalize">{fmtDayLong(day, prefs.locale)}</span>
        <span className="num shrink-0 text-[12.5px] font-normal text-ink-2">{t("{count} releases", { count: releases.length })}</span>
      </div>
      {releases.length === 0 ? (
        <EmptyState icon={<CalendarDays className="h-7 w-7" strokeWidth={1.5} />} title={t("No releases on this day")}>
          {t("Select a date with a release count to see its releases.")}
        </EmptyState>
      ) : (
        <div className="max-h-none divide-y divide-line-soft px-4 lg:max-h-[calc(100vh-220px)] lg:overflow-y-auto">
          {releases.map((r) => <ReleaseCard key={r.id} r={r} prefs={prefs} showDate={false} />)}
        </div>
      )}
      <div className="border-t border-line-soft px-4 py-2.5 text-[11.5px] text-ink-3">
        {t("Acceptance does not confirm store publication.")}
      </div>
    </aside>
  );
}

function Agenda({ releases, prefs, today }: { releases: CalendarRelease[]; prefs: FormatPrefs; today: string }) {
  const t = useT();
  const groups = [...groupByDate(releases).entries()];
  if (groups.length === 0) {
    return <div className="panel"><EmptyState icon={<CalendarDays className="h-8 w-8" strokeWidth={1.5} />} title={t("No releases in this period")}>{t("Releases appear here once they have a digital release date in this month.")}</EmptyState></div>;
  }
  return (
    <div className="panel divide-y divide-line">
      {groups.map(([d, list]) => (
        <section key={d}>
          <div className="flex items-center justify-between bg-subtle/60 px-4 py-2">
            <h3 className="text-[13px] font-semibold capitalize">{fmtDayLong(d, prefs.locale)}{d === today && <span className="ml-2 pill bg-primary text-white">{t("Today")}</span>}</h3>
            <span className="num text-[12px] text-ink-2">{t("{count} releases", { count: list.length })}</span>
          </div>
          <div className="overflow-x-auto">
            <table className="tbl min-w-[820px]">
              <tbody>
                {list.map((r) => (
                  <tr key={r.id} className="[&>td]:h-14 [&>td]:px-4">
                    <td className="w-[44%]"><AgendaTitle r={r} /></td>
                    <td><ReleaseStatus status={r.status} /><div className="mt-0.5 text-[11.5px]"><ValidationText r={r} /></div></td>
                    <td className="text-[12.5px] text-ink-2">{t(RELEASE_TYPE_LABEL[r.releaseType] ?? r.releaseType)}</td>
                    <td>{r.deliveryStatus === "NOT_PREPARED" ? <span className="text-[12px] text-ink-3">{t("Not prepared")}</span> : <DeliveryStatusPill status={r.deliveryStatus} />}</td>
                    <td><PublicationPill ack={r.ackStatus} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      ))}
    </div>
  );
}

function AgendaTitle({ r }: { r: CalendarRelease }) {
  const t = useT();
  return (
    <div className="flex min-w-0 items-center gap-3">
      <Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={40} />
      <div className="min-w-0">
        <Link href={`/catalog/releases/${r.id}/edit`} className="block truncate text-[13.5px] font-medium hover:underline">{r.title || t("Untitled release")}</Link>
        <div className="truncate text-[12px] text-ink-2">{artistLine(r, t("No primary artist"))}{r.label ? ` · ${r.label.name}` : ""}</div>
      </div>
    </div>
  );
}
