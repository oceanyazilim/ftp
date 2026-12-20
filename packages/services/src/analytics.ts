/**
 * Analytics over IMPORTED data only. Ocean Delivery has no DSP analytics API
 * access; nothing is estimated or generated. Empty data => empty result.
 */
import { Prisma, prisma } from "@ocean/database";
import { fromIsoDate } from "@ocean/shared";
import { orgId, releaseScopeWhere, requirePermission, type ServiceContext } from "./core";

export interface StreamsQuery {
  from: string;
  to: string;
  granularity: "day" | "week" | "month";
  territories?: string[];
  stores?: string[];
  labelId?: string;
  artistId?: string;
  releaseId?: string;
}

function conditions(ctx: ServiceContext, q: StreamsQuery, from: string, to: string): Prisma.Sql {
  const parts: Prisma.Sql[] = [
    Prisma.sql`r."organizationId" = ${orgId(ctx)}::uuid`,
    Prisma.sql`r."date" >= ${fromIsoDate(from)}::date`,
    Prisma.sql`r."date" <= ${fromIsoDate(to)}::date`,
  ];
  if (q.territories?.length) parts.push(Prisma.sql`r."territory" IN (${Prisma.join(q.territories)})`);
  if (q.stores?.length) parts.push(Prisma.sql`r."store" IN (${Prisma.join(q.stores)})`);
  if (q.labelId) parts.push(Prisma.sql`r."labelId" = ${q.labelId}::uuid`);
  if (q.releaseId) parts.push(Prisma.sql`r."releaseId" = ${q.releaseId}::uuid`);
  if (q.artistId) parts.push(Prisma.sql`r."releaseId" IN (SELECT "releaseId" FROM release_artists WHERE "artistId" = ${q.artistId}::uuid)`);
  if (ctx.scope.labelIds !== null) parts.push(ctx.scope.labelIds.length ? Prisma.sql`r."labelId" IN (${Prisma.join(ctx.scope.labelIds.map((l) => Prisma.sql`${l}::uuid`))})` : Prisma.sql`false`);
  if (ctx.scope.artistIds !== null) parts.push(ctx.scope.artistIds.length ? Prisma.sql`r."releaseId" IN (SELECT "releaseId" FROM release_artists WHERE "artistId" IN (${Prisma.join(ctx.scope.artistIds.map((a) => Prisma.sql`${a}::uuid`))}))` : Prisma.sql`false`);
  return Prisma.join(parts, " AND ");
}

function previousPeriod(from: string, to: string): [string, string] {
  const f = fromIsoDate(from)!.getTime(), t = fromIsoDate(to)!.getTime();
  const len = t - f + 86400000;
  return [new Date(f - len).toISOString().slice(0, 10), new Date(f - 86400000).toISOString().slice(0, 10)];
}

export async function streamsOverview(ctx: ServiceContext, q: StreamsQuery) {
  requirePermission(ctx, "analytics.read");
  const has = await prisma.analyticsDailyRecord.count({ where: { organizationId: orgId(ctx) } });
  if (!has) return { hasData: false as const };
  const [pf, pt] = previousPeriod(q.from, q.to);
  const where = conditions(ctx, q, q.from, q.to);
  const wherePrev = conditions(ctx, q, pf, pt);
  const unit = Prisma.raw(`'${q.granularity}'`);
  const [series, prevSeries, totals, stores, territories, releases, sources] = await Promise.all([
    prisma.$queryRaw<{ bucket: Date; streams: bigint }[]>`SELECT date_trunc(${unit}, r."date")::date AS bucket, SUM(r."streams")::bigint AS streams FROM analytics_daily_records r WHERE ${where} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ bucket: Date; streams: bigint }[]>`SELECT date_trunc(${unit}, r."date")::date AS bucket, SUM(r."streams")::bigint AS streams FROM analytics_daily_records r WHERE ${wherePrev} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ cur: bigint | null; prev: bigint | null }[]>`SELECT (SELECT SUM(r."streams") FROM analytics_daily_records r WHERE ${where})::bigint AS cur, (SELECT SUM(r."streams") FROM analytics_daily_records r WHERE ${wherePrev})::bigint AS prev`,
    prisma.$queryRaw<{ key: string; cur: bigint; prev: bigint }[]>`SELECT k AS key, SUM(cur)::bigint AS cur, SUM(prev)::bigint AS prev FROM (
        SELECT r."store" AS k, r."streams" AS cur, 0 AS prev FROM analytics_daily_records r WHERE ${where}
        UNION ALL SELECT r."store", 0, r."streams" FROM analytics_daily_records r WHERE ${wherePrev}) x GROUP BY k ORDER BY 2 DESC LIMIT 10`,
    prisma.$queryRaw<{ key: string; cur: bigint; prev: bigint }[]>`SELECT k AS key, SUM(cur)::bigint AS cur, SUM(prev)::bigint AS prev FROM (
        SELECT r."territory" AS k, r."streams" AS cur, 0 AS prev FROM analytics_daily_records r WHERE ${where}
        UNION ALL SELECT r."territory", 0, r."streams" FROM analytics_daily_records r WHERE ${wherePrev}) x GROUP BY k ORDER BY 2 DESC LIMIT 10`,
    prisma.$queryRaw<{ releaseId: string | null; title: string; upc: string; streams: bigint }[]>`SELECT r."releaseId" AS "releaseId", COALESCE(MAX(rel."title"), MAX(r."releaseTitle"), '') AS title, MAX(r."upc") AS upc, SUM(r."streams")::bigint AS streams
        FROM analytics_daily_records r LEFT JOIN releases rel ON rel.id = r."releaseId" WHERE ${where} GROUP BY r."releaseId", COALESCE(r."releaseId"::text, r."upc") ORDER BY 4 DESC LIMIT 50`,
    prisma.analyticsImport.findMany({ where: { organizationId: orgId(ctx) }, orderBy: { createdAt: "desc" }, take: 5, select: { id: true, source: true, periodStart: true, periodEnd: true, rowCount: true, createdAt: true } }),
  ]);
  const cur = Number(totals[0]?.cur ?? 0n), prev = Number(totals[0]?.prev ?? 0n);
  const pct = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null);
  const latest = await prisma.release.findFirst({ where: { ...releaseScopeWhere(ctx.scope), digitalReleaseDate: { not: null, lte: new Date() } }, orderBy: { digitalReleaseDate: "desc" }, select: { id: true, title: true, digitalReleaseDate: true } });
  const share = (list: { key: string; cur: bigint; prev: bigint }[]) => list.map((s) => ({ key: s.key, streams: Number(s.cur), share: cur ? (Number(s.cur) / cur) * 100 : 0, change: pct(Number(s.cur), Number(s.prev)) }));
  return {
    hasData: true as const,
    total: cur, previousTotal: prev, change: pct(cur, prev),
    series: series.map((s) => ({ date: s.bucket.toISOString().slice(0, 10), streams: Number(s.streams) })),
    previousSeries: prevSeries.map((s) => ({ date: s.bucket.toISOString().slice(0, 10), streams: Number(s.streams) })),
    topStores: share(stores), topTerritories: share(territories),
    releases: releases.map((r) => ({ ...r, streams: Number(r.streams) })),
    mostPopular: releases[0] ? { releaseId: releases[0].releaseId, title: releases[0].title, streams: Number(releases[0].streams) } : null,
    latestRelease: latest, sources,
  };
}

export async function dailyStatistics(ctx: ServiceContext, q: { from: string; to: string; page: number }) {
  requirePermission(ctx, "analytics.read");
  const where = conditions(ctx, { from: q.from, to: q.to, granularity: "day" }, q.from, q.to);
  const rows = await prisma.$queryRaw<{ date: Date; stores: number; territories: number; tracks: number; streams: bigint }[]>`
    SELECT r."date" AS date, COUNT(DISTINCT r."store")::int AS stores, COUNT(DISTINCT r."territory")::int AS territories, COUNT(DISTINCT r."isrc")::int AS tracks, SUM(r."streams")::bigint AS streams
    FROM analytics_daily_records r WHERE ${where} GROUP BY r."date" ORDER BY r."date" DESC LIMIT 100 OFFSET ${(q.page - 1) * 100}`;
  return rows.map((r) => ({ ...r, date: r.date.toISOString().slice(0, 10), streams: Number(r.streams) }));
}

export async function analyticsFilterOptions(ctx: ServiceContext) {
  requirePermission(ctx, "analytics.read");
  const [stores, territories] = await Promise.all([
    prisma.analyticsDailyRecord.findMany({ where: { organizationId: orgId(ctx) }, distinct: ["store"], select: { store: true }, orderBy: { store: "asc" }, take: 200 }),
    prisma.analyticsDailyRecord.findMany({ where: { organizationId: orgId(ctx) }, distinct: ["territory"], select: { territory: true }, orderBy: { territory: "asc" }, take: 300 }),
  ]);
  return { stores: stores.map((s) => s.store), territories: territories.map((t) => t.territory) };
}

/** Catalog optimization: real metadata-quality metrics computed from the catalog itself. */
export async function catalogOptimization(ctx: ServiceContext) {
  requirePermission(ctx, "release.read");
  const base = releaseScopeWhere(ctx.scope);
  const active = { ...base, status: { not: "ARCHIVED" as const } };
  const [total, missingArtwork, missingAudio, missingMetadata, failed, noUpc, noIsrcTracks, noComposer, drafts, actionRequired] = await Promise.all([
    prisma.release.count({ where: active }),
    prisma.release.count({ where: { ...active, missingArtwork: true } }),
    prisma.release.count({ where: { ...active, missingAudio: true } }),
    prisma.release.count({ where: { ...active, missingMetadata: true } }),
    prisma.release.count({ where: { ...active, status: "VALIDATION_FAILED" } }),
    prisma.release.count({ where: { ...active, upc: null } }),
    prisma.track.count({ where: { isrc: null, release: active } }),
    prisma.track.count({ where: { release: active, contributors: { none: { role: "COMPOSER" } } } }),
    prisma.release.count({ where: { ...active, status: "DRAFT" } }),
    prisma.release.count({ where: { ...active, status: "ACTION_REQUIRED" } }),
  ]);
  return { total, missingArtwork, missingAudio, missingMetadata, failed, noUpc, noIsrcTracks, noComposer, drafts, actionRequired };
}

/** Keep the same organization, artist and label filters as the streams dashboard. */
export async function streamRanking(ctx: ServiceContext, dimension: "songs" | "artists" | "territories" | "platforms", from: string, to: string) {
  requirePermission(ctx, "analytics.read");
  const where = conditions(ctx, { from, to, granularity: "day" }, from, to);
  const group = {
    songs: Prisma.sql`COALESCE(NULLIF(r."isrc", ''), r."trackId"::text, NULLIF(concat_ws(' · ', NULLIF(r."trackTitle", ''), NULLIF(r."artistName", '')), ''))`,
    artists: Prisma.sql`r."artistName"`,
    territories: Prisma.sql`r."territory"`,
    platforms: Prisma.sql`r."store"`,
  }[dimension];
  const title = dimension === "songs" ? Prisma.sql`MAX(NULLIF(r."trackTitle", ''))` : Prisma.sql`NULL::text`;
  return prisma.$queryRaw<{ name: string | null; title: string | null; streams: bigint }[]>`
    SELECT ${group} AS name, ${title} AS title, SUM(r."streams")::bigint AS streams
    FROM analytics_daily_records r WHERE ${where}
    GROUP BY 1 ORDER BY 3 DESC, 1 LIMIT 100`;
}
