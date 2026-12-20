import Link from "next/link";
import { AlertTriangle, ChevronRight, CircleAlert, Package, XCircle } from "lucide-react";
import { releaseCalendar, workspaceOverview, type OperationsItem } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator, type Translate } from "@/lib/i18n";
import { fmtDate, fmtNumber, type FormatPrefs } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { MiniCalendar } from "@/features/overview/MiniCalendar";
import { StreamingSnapshot } from "@/features/overview/StreamingSnapshot";
import { ActivityList } from "@/features/overview/ActivityList";
import { addDays, isIsoDay, monthGrid, todayIn } from "@/features/overview/dates";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Workspace overview") };
}

export default async function OverviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const prefs: FormatPrefs = { locale: s.prefs.locale, timezone: s.prefs.timezone };
  const sp = await searchParams;
  const today = todayIn(s.prefs.timezone);
  const m = typeof sp.month === "string" && /^\d{4}-\d{2}$/.test(sp.month) && isIsoDay(`${sp.month}-01`) ? `${sp.month}-01` : `${today.slice(0, 7)}-01`;
  const grid = monthGrid(m);
  const [o, calendar] = await Promise.all([
    workspaceOverview(s.ctx, { today }),
    releaseCalendar(s.ctx, { from: grid[0]!, to: grid[grid.length - 1]! }),
  ]);
  const c = o.summary;
  const tiles: { label: string; value: number | null; href?: string; hint?: string }[] = [
    { label: t("Total releases"), value: c.totalReleases, href: "/catalog/releases", hint: t("Excluding archived") },
    { label: t("Total tracks"), value: c.totalTracks, hint: t("On non-archived releases"), href: "/catalog/tracks" },
    { label: t("Active artists"), value: c.activeArtists, href: "/catalog/artists" },
    { label: t("Active labels"), value: c.activeLabels, href: "/catalog/labels?status=ACTIVE" },
    { label: t("Draft releases"), value: c.drafts, href: "/catalog/releases?status=DRAFT,VALIDATION_FAILED" },
    { label: t("Ready for delivery"), value: c.ready, href: "/catalog/releases?status=READY" },
    { label: t("Successfully delivered"), value: c.delivered, href: "/catalog/releases?deliveryStatus=UPLOADED", hint: t("Upload completed; not a publication confirmation") },
    { label: t("Requires attention"), value: c.attention, href: "#operations", hint: t("Action required, validation failed or delivery failed") },
  ];
  const ops = [...o.operations].sort((a, b) => Number(b.count > 0) - Number(a.count > 0));
  const openOps = ops.filter((x) => x.count > 0).length;

  return (
    <div className="space-y-8">
      <PageHeader title={t("Hi {name}!", { name: s.user.displayName })} actions={permitted(s, "release.create") && <Link href="/catalog/releases/new" className="btn btn-primary !rounded-full">{t("Upload your music")}</Link>} />

      <section aria-labelledby="catalog-summary">
        <h2 id="catalog-summary" className="h-section mb-3">{t("Catalog summary")}</h2>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          {tiles.filter((x) => x.value !== null).map((x) => <SummaryTile key={x.label} {...x} value={x.value!} prefs={prefs} />)}
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel min-w-0 overflow-hidden" aria-labelledby="release-calendar">
          <div className="panel-h">
            <span id="release-calendar">{t("Release calendar")}</span>
            <Link className="link text-[13px] font-medium" href="/overview/calendar">{t("Open calendar")}</Link>
          </div>
          <MiniCalendar month={m} today={today} releases={calendar} prefs={prefs} />
        </section>

        <section id="operations" className="panel min-w-0 scroll-mt-4 overflow-hidden" aria-labelledby="operations-center">
          <div className="panel-h">
            <span id="operations-center">{t("Operations center")}</span>
            <span className="text-[12.5px] font-normal text-ink-2">{openOps === 0 ? t("Nothing needs attention") : t("{count} areas need attention", { count: openOps })}</span>
          </div>
          <ul className="divide-y divide-line-soft">
            {ops.map((x) => <OpsRow key={x.key} item={x} t={t} prefs={prefs} />)}
          </ul>
        </section>
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="panel min-w-0 overflow-hidden" aria-labelledby="recent-activity">
          <div className="panel-h">
            <span id="recent-activity">{t("Recent activity")}</span>
            <Link className="link text-[13px] font-medium" href="/overview/activity">{t("View all activity")}</Link>
          </div>
          {o.activity.length === 0
            ? <EmptyState title={t("No activity yet")}>{t("Changes to releases, tracks, artists, labels and deliveries will appear here.")}</EmptyState>
            : <ActivityList rows={o.activity} prefs={prefs} compact />}
        </section>

        <section className="panel min-w-0 overflow-hidden" aria-labelledby="streaming-snapshot">
          <div className="panel-h">
            <span id="streaming-snapshot">{t("Streaming performance")}</span>
            {o.streaming && <Link className="link text-[13px] font-medium" href="/analytics/streams">{t("Open analytics")}</Link>}
          </div>
          {permitted(s, "analytics.read")
            ? <StreamingSnapshot data={o.streaming} prefs={prefs} canImport={permitted(s, "analytics.import")} />
            : <EmptyState title={t("Statistics are not available for your role")}>{t("Ask a workspace administrator for access to analytics.")}</EmptyState>}
        </section>
      </div>
      <p className="text-[11.5px] text-ink-3">{t("Upcoming deadlines cover {from} – {to}. All figures are computed from this workspace's records.", { from: fmtDate(today, prefs), to: fmtDate(addDays(today, 14), prefs) })}</p>
    </div>
  );
}

function SummaryTile({ label, value, href, hint, prefs }: { label: string; value: number; href?: string; hint?: string; prefs: FormatPrefs }) {
  const inner = (
    <>
      <div className="truncate text-[12.5px] font-medium text-ink-2">{label}</div>
      <div className="num mt-2 text-[28px] font-semibold leading-none tracking-[-0.02em] text-ink">{fmtNumber(value, prefs)}</div>
      {hint && <div className="mt-2 line-clamp-2 text-[12px] text-ink-3">{hint}</div>}
    </>
  );
  return href
    ? <Link href={href} className="panel block min-h-[104px] px-5 py-4 transition-[border-color,box-shadow] hover:border-ink-3/60 hover:shadow-[0_2px_8px_rgba(0,0,0,0.05)]">{inner}</Link>
    : <div className="panel min-h-[104px] px-5 py-4">{inner}</div>;
}

const OPS_ICON: Record<OperationsItem["tone"], React.ReactNode> = {
  error: <XCircle className="h-4 w-4 text-error" />,
  warning: <AlertTriangle className="h-4 w-4 text-warning" />,
  neutral: <Package className="h-4 w-4 text-ink-2" />,
};

function OpsRow({ item, t, prefs }: { item: OperationsItem; t: Translate; prefs: FormatPrefs }) {
  const zero = item.count === 0;
  return (
    <li>
      <Link href={item.href} className={`flex min-h-[56px] items-center gap-3 px-5 py-2.5 hover:bg-subtle ${zero ? "text-ink-3" : ""}`}>
        <span className="shrink-0">{zero ? <CircleAlert className="h-4 w-4 text-ink-3" /> : OPS_ICON[item.tone]}</span>
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-[13.5px] ${zero ? "" : "font-medium text-ink"}`}>{t(item.label)}</span>
          <span className="block truncate text-[12px] text-ink-3">{t(item.description)}</span>
        </span>
        <span className={`num shrink-0 text-[15px] ${zero ? "" : "font-semibold text-ink"}`}>{fmtNumber(item.count, prefs)}</span>
        <ChevronRight className="h-4 w-4 shrink-0 text-ink-3" />
      </Link>
    </li>
  );
}
