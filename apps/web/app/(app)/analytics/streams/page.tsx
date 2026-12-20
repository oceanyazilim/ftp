import Link from "next/link";
import { prisma } from "@ocean/database";
import { allLabels, analyticsFilterOptions, streamsOverview } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { StreamsFilters, StreamsView, type StreamsData } from "@/features/analytics/StreamsView";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Streams") };
}

export default async function StreamsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("analytics.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const today = new Date();
  const to = /^\d{4}-\d{2}-\d{2}$/.test(sp.to ?? "") ? sp.to! : today.toISOString().slice(0, 10);
  const from = /^\d{4}-\d{2}-\d{2}$/.test(sp.from ?? "") ? sp.from! : new Date(today.getTime() - 89 * 86400000).toISOString().slice(0, 10);
  const granularity = (["day", "week", "month"].includes(sp.granularity ?? "") ? sp.granularity : "day") as "day" | "week" | "month";
  const uuid = (v?: string) => (v && /^[0-9a-f-]{36}$/.test(v) ? v : undefined);
  const [d, opts, labels, artists] = await Promise.all([
    streamsOverview(s.ctx, { from, to, granularity, territories: sp.territories ? [sp.territories] : undefined, stores: sp.stores ? [sp.stores] : undefined, labelId: uuid(sp.labelId), artistId: uuid(sp.artistId) }),
    analyticsFilterOptions(s.ctx), allLabels(s.ctx),
    prisma.artist.findMany({ where: { organizationId: s.organization.id, deletedAt: null }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 500 }),
  ]);
  return (
    <div>
      <PageHeader title={t("Streams")} actions={permitted(s, "analytics.import") && <Link className="btn" href="/analytics/import">{t("Import report")}</Link>} />
      {!d.hasData ? (
        <div className="panel"><EmptyState title={t("No analytics data available")}>{t("No data for this period")}</EmptyState></div>
      ) : (
        <>
          <StreamsFilters from={from} to={to} granularity={granularity} stores={opts.stores} territories={opts.territories} labels={labels} artists={artists} />
          <StreamsView d={JSON.parse(JSON.stringify({ ...d, sources: [] })) as StreamsData} prefs={s.prefs} compare={sp.compare !== "0"} />
        </>
      )}
    </div>
  );
}
