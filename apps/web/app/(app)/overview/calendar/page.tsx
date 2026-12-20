import { calendarFilterOptions, releaseCalendar } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { PageHeader } from "@/components/ui/primitives";
import { CalendarView, type CalendarMode } from "@/features/overview/CalendarView";
import { addDays, isIsoDay, monthEnd, monthGrid, monthStart, todayIn, weekDays } from "@/features/overview/dates";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Release calendar") };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function CalendarPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const raw = await searchParams;
  const sp = (k: string) => (typeof raw[k] === "string" ? (raw[k] as string) : "");
  const today = todayIn(s.prefs.timezone);
  const mode: CalendarMode = sp("view") === "week" ? "week" : sp("view") === "agenda" ? "agenda" : "month";
  const anchor = isIsoDay(sp("date")) ? sp("date") : today;
  const uuid = (k: string) => (UUID_RE.test(sp(k)) ? sp(k) : "");
  const filters = { artistId: uuid("artistId"), labelId: uuid("labelId"), partnerId: uuid("partnerId"), status: /^[A-Z_,]+$/.test(sp("status")) ? sp("status") : "" };

  let from: string, to: string;
  if (mode === "week") { const w = weekDays(anchor); from = w[0]!; to = w[6]!; }
  else if (mode === "agenda") { from = monthStart(anchor); to = monthEnd(anchor); }
  else { const g = monthGrid(anchor); from = g[0]!; to = g[g.length - 1]!; }

  const [releases, options] = await Promise.all([
    releaseCalendar(s.ctx, { from, to, artistId: filters.artistId || undefined, labelId: filters.labelId || undefined, partnerId: filters.partnerId || undefined, status: filters.status || undefined }),
    calendarFilterOptions(s.ctx),
  ]);

  // Default selection: the requested day, else today when visible, else the first day with releases, else the anchor.
  const inRange = (d: string) => d >= from && d <= to;
  const defaultDay = isIsoDay(sp("day")) ? sp("day")
    : inRange(today) ? today
    : releases[0]?.releaseDate ?? (inRange(anchor) ? anchor : addDays(from, 0));

  return (
    <div>
      <PageHeader title={t("Release calendar")} subtitle={t("Acceptance does not confirm store publication.")} />
      <CalendarView
        mode={mode}
        anchor={anchor}
        defaultDay={defaultDay}
        today={today}
        releases={releases}
        prefs={{ locale: s.prefs.locale, timezone: s.prefs.timezone }}
        filters={filters}
        options={{ ...options, partners: [] }}
        truncated={releases.length >= 2000}
      />
    </div>
  );
}
