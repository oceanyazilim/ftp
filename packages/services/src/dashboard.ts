/**
 * Phase 1 — Overview module services (workspace dashboard, release calendar,
 * activity feed). Every number comes from PostgreSQL; nothing is estimated.
 * All queries are scoped to the workspace (organization) and to the user's
 * label/artist scope via releaseScopeWhere().
 *
 * Publication note: a past release date or an UPLOADED delivery does NOT mean
 * a release is live. The only partner confirmation we hold is a manual
 * acknowledgement (ackStatus ACCEPTED); callers must not show "Live".
 */
import { Prisma, prisma } from "@ocean/database";
import { fromIsoDate, toIsoDate } from "@ocean/shared";
import { hasPermission, orgId, releaseScopeWhere, requirePermission, type Page, type ServiceContext } from "./core";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DAY = 86400000;

function isoToday(today?: string): string {
  return today && /^\d{4}-\d{2}-\d{2}$/.test(today) ? today : new Date().toISOString().slice(0, 10);
}
function addDays(iso: string, n: number): string {
  return new Date(fromIsoDate(iso)!.getTime() + n * DAY).toISOString().slice(0, 10);
}

/** Delivery statuses that do not mean "upload completed". */
const NOT_UPLOADED = ["NOT_PREPARED", "PREPARING", "PREPARED", "QUEUED", "UPLOADING", "INTERRUPTED", "FAILED", "CANCELLED"] as const;

// ───────────────────────────── Workspace overview ─────────────────────────────

export interface OperationsItem {
  key: "incomplete_metadata" | "missing_artwork" | "missing_audio" | "validation_errors" | "upcoming_deadlines" | "packages_ready" | "failed_deliveries";
  label: string;
  description: string;
  count: number;
  href: string;
  tone: "error" | "warning" | "neutral";
}

export interface StreamingSnapshot {
  /** Last date covered by imported data (YYYY-MM-DD); windows end on this date. */
  dataThrough: string;
  windows: { days: 7 | 30 | 90; total: number; previous: number; change: number | null }[];
  /** Daily totals for the last 90 days of imported data (missing days = 0). */
  series: { date: string; streams: number }[];
  sources: string[];
}

export async function workspaceOverview(ctx: ServiceContext, opts: { today?: string } = {}) {
  requirePermission(ctx, "release.read");
  const base = releaseScopeWhere(ctx.scope);
  const active: Prisma.ReleaseWhereInput = { ...base, status: { not: "ARCHIVED" } };
  const today = isoToday(opts.today);
  const horizon = addDays(today, 14);
  const canDelivery = hasPermission(ctx, "delivery.read");
  const canArtists = hasPermission(ctx, "artist.read");
  const canLabels = hasPermission(ctx, "label.read");

  const [
    totalReleases, totalTracks, activeArtists, activeLabels, drafts, ready, delivered, attention,
    incompleteMetadata, missingArtwork, missingAudio, validationErrors, upcomingDeadlines, packagesReady, failedDeliveries,
  ] = await Promise.all([
    prisma.release.count({ where: active }),
    prisma.track.count({ where: { organizationId: orgId(ctx), release: active } }),
    canArtists
      ? prisma.artist.count({ where: { organizationId: orgId(ctx), deletedAt: null, status: "ACTIVE", ...(ctx.scope.artistIds !== null ? { id: { in: ctx.scope.artistIds } } : {}) } })
      : Promise.resolve(null),
    canLabels
      ? prisma.label.count({ where: { organizationId: orgId(ctx), deletedAt: null, status: "ACTIVE", ...(ctx.scope.labelIds !== null ? { id: { in: ctx.scope.labelIds } } : {}) } })
      : Promise.resolve(null),
    prisma.release.count({ where: { ...base, status: { in: ["DRAFT", "VALIDATION_FAILED"] } } }),
    prisma.release.count({ where: { ...base, status: "READY" } }),
    prisma.release.count({ where: { ...active, deliveryStatus: "UPLOADED" } }),
    prisma.release.count({ where: { AND: [active, { OR: [{ status: { in: ["ACTION_REQUIRED", "VALIDATION_FAILED"] } }, { deliveryStatus: { in: ["FAILED", "INTERRUPTED"] } }] }] } }),
    prisma.release.count({ where: { ...active, missingMetadata: true } }),
    prisma.release.count({ where: { ...active, missingArtwork: true } }),
    prisma.release.count({ where: { ...active, missingAudio: true } }),
    prisma.release.count({ where: { ...base, status: "VALIDATION_FAILED" } }),
    prisma.release.count({ where: { ...active, digitalReleaseDate: { gte: fromIsoDate(today)!, lte: fromIsoDate(horizon)! }, deliveryStatus: { in: [...NOT_UPLOADED] } } }),
    canDelivery ? prisma.delivery.count({ where: { organizationId: orgId(ctx), release: base, status: "PREPARED", stale: false } }) : Promise.resolve(null),
    canDelivery ? prisma.delivery.count({ where: { organizationId: orgId(ctx), release: base, status: { in: ["FAILED", "INTERRUPTED"] } } }) : Promise.resolve(null),
  ]);

  const operations: OperationsItem[] = [
    { key: "incomplete_metadata", label: "Incomplete metadata", description: "Releases missing required metadata (title, label, UPC, artists, copyright lines or track ISRCs).", count: incompleteMetadata, href: "/catalog/releases?missing=metadata", tone: "warning" },
    { key: "missing_artwork", label: "Missing artwork", description: "Releases without cover artwork.", count: missingArtwork, href: "/catalog/releases?missing=artwork", tone: "warning" },
    { key: "missing_audio", label: "Missing audio", description: "Releases with at least one track without an audio file.", count: missingAudio, href: "/catalog/releases?missing=audio", tone: "warning" },
    { key: "validation_errors", label: "Validation errors", description: "Releases whose last validation failed.", count: validationErrors, href: "/catalog/releases?status=VALIDATION_FAILED", tone: "error" },
    { key: "upcoming_deadlines", label: "Upcoming release deadlines", description: "Release date within the next 14 days and no completed upload.", count: upcomingDeadlines, href: `/catalog/releases?from=${today}&to=${horizon}&deliveryStatus=${NOT_UPLOADED.join(",")}&sort=digitalReleaseDate&dir=asc`, tone: "error" },
  ];
  if (packagesReady !== null) operations.push({ key: "packages_ready", label: "Packages ready for delivery", description: "Prepared packages that are current and waiting to be sent.", count: packagesReady, href: "/deliveries/history?status=PREPARED", tone: "neutral" });
  if (failedDeliveries !== null) operations.push({ key: "failed_deliveries", label: "Failed deliveries", description: "Deliveries that failed or were interrupted.", count: failedDeliveries, href: "/deliveries/history?status=FAILED,INTERRUPTED", tone: "error" });

  const [activity, streaming] = await Promise.all([
    workspaceActivity(ctx, { page: 1, pageSize: 8 }),
    hasPermission(ctx, "analytics.read") ? streamingSnapshot(ctx) : Promise.resolve(null),
  ]);

  return {
    today,
    summary: { totalReleases, totalTracks, activeArtists, activeLabels, drafts, ready, delivered, attention },
    operations,
    activity: activity.rows,
    streaming,
  };
}

// ───────────────────────────── Streaming snapshot ─────────────────────────────

function analyticsScopeSql(ctx: ServiceContext): Prisma.Sql {
  const parts: Prisma.Sql[] = [Prisma.sql`r."organizationId" = ${orgId(ctx)}::uuid`];
  if (ctx.scope.labelIds !== null) parts.push(ctx.scope.labelIds.length ? Prisma.sql`r."labelId" IN (${Prisma.join(ctx.scope.labelIds.map((l) => Prisma.sql`${l}::uuid`))})` : Prisma.sql`false`);
  if (ctx.scope.artistIds !== null) parts.push(ctx.scope.artistIds.length ? Prisma.sql`r."releaseId" IN (SELECT "releaseId" FROM release_artists WHERE "artistId" IN (${Prisma.join(ctx.scope.artistIds.map((a) => Prisma.sql`${a}::uuid`))}))` : Prisma.sql`false`);
  return Prisma.join(parts, " AND ");
}

/** Totals from imported stream reports (analytics_daily_records). Null when nothing is imported. */
export async function streamingSnapshot(ctx: ServiceContext): Promise<StreamingSnapshot | null> {
  requirePermission(ctx, "analytics.read");
  const scope = analyticsScopeSql(ctx);
  const latest = await prisma.$queryRaw<{ d: Date | null }[]>`SELECT MAX(r."date") AS d FROM analytics_daily_records r WHERE ${scope}`;
  const last = latest[0]?.d ? toIsoDate(latest[0].d)! : null;
  if (!last) return null;
  const [sums, daily, sources] = await Promise.all([
    prisma.$queryRaw<Record<string, bigint | null>[]>`SELECT
        SUM(r."streams") FILTER (WHERE r."date" > ${last}::date - 7)::bigint AS c7,
        SUM(r."streams") FILTER (WHERE r."date" <= ${last}::date - 7 AND r."date" > ${last}::date - 14)::bigint AS p7,
        SUM(r."streams") FILTER (WHERE r."date" > ${last}::date - 30)::bigint AS c30,
        SUM(r."streams") FILTER (WHERE r."date" <= ${last}::date - 30 AND r."date" > ${last}::date - 60)::bigint AS p30,
        SUM(r."streams") FILTER (WHERE r."date" > ${last}::date - 90)::bigint AS c90,
        SUM(r."streams") FILTER (WHERE r."date" <= ${last}::date - 90)::bigint AS p90
      FROM analytics_daily_records r WHERE ${scope} AND r."date" > ${last}::date - 180 AND r."date" <= ${last}::date`,
    prisma.$queryRaw<{ date: Date; streams: bigint }[]>`SELECT r."date" AS date, SUM(r."streams")::bigint AS streams FROM analytics_daily_records r WHERE ${scope} AND r."date" > ${last}::date - 90 AND r."date" <= ${last}::date GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ source: string }[]>`SELECT DISTINCT r."source" AS source FROM analytics_daily_records r WHERE ${scope} AND r."date" > ${last}::date - 90 ORDER BY 1`,
  ]);
  const s = sums[0] ?? {};
  const n = (k: string) => Number(s[k] ?? 0n);
  const pct = (a: number, b: number) => (b > 0 ? ((a - b) / b) * 100 : null);
  const byDay = new Map(daily.map((d) => [toIsoDate(d.date)!, Number(d.streams)]));
  const series: { date: string; streams: number }[] = [];
  for (let i = 89; i >= 0; i--) {
    const d = addDays(last, -i);
    series.push({ date: d, streams: byDay.get(d) ?? 0 });
  }
  return {
    dataThrough: last,
    windows: ([7, 30, 90] as const).map((days) => ({ days, total: n(`c${days}`), previous: n(`p${days}`), change: pct(n(`c${days}`), n(`p${days}`)) })),
    series,
    sources: sources.map((x) => x.source),
  };
}

// ───────────────────────────── Activity ─────────────────────────────

export interface ActivityRow {
  id: string;
  timestamp: string;
  action: string;
  /** English source label (translate with t()). */
  label: string;
  actor: string | null;
  entityType: string;
  entityId: string | null;
  entityTitle: string | null;
  href: string | null;
}

const ACTIVITY_TYPES = ["release", "track", "delivery", "artist", "label"] as const;

function actionLabel(action: string, after: unknown): string {
  const a = (after && typeof after === "object" ? after : {}) as Record<string, unknown>;
  switch (action) {
    case "release.create": return "Release created";
    case "release.update": return "Metadata updated";
    case "release.duplicate": return "Release duplicated";
    case "release.archive": return "Release archived";
    case "release.delete_draft": return "Draft deleted";
    case "release.validate": return Number(a.errors ?? 0) > 0 ? "Validation failed" : "Validation passed";
    case "release.status_change":
      if (a.status === "VALIDATION_FAILED") return "Validation failed";
      if (a.status === "READY") return "Ready for delivery";
      if (a.status === "ACTION_REQUIRED") return "Action required";
      if (a.status === "DRAFT") return "Returned to draft";
      return "Status changed";
    case "track.create": return "Track added";
    case "track.update": return "Track updated";
    case "track.delete": return "Track removed";
    case "track.reorder": return "Tracks reordered";
    case "artist.create": return "Artist created";
    case "artist.update": return "Artist updated";
    case "artist.delete": return "Artist deleted";
    case "label.create": return "Label created";
    case "label.update": return "Label updated";
    case "delivery.prepare_requested": return "Package preparation requested";
    case "delivery.package_created": return "Package prepared";
    case "delivery.send_requested": return "Delivery initiated";
    case "delivery.retry_requested": return "Delivery retry initiated";
    case "delivery.uploaded": return "Delivery completed";
    case "delivery.reconciled": return "Delivery status reconciled";
    case "delivery.marked_stale": return "Package marked as outdated";
    case "delivery.cancel_requested": return "Cancellation requested";
    case "delivery.cancel": return "Delivery cancelled";
    case "delivery.acknowledge":
      if (a.ackStatus === "ACCEPTED") return "Partner accepted the delivery";
      if (a.ackStatus === "REJECTED") return "Partner rejected the delivery";
      return "Partner acknowledgement recorded";
    default: return "Other activity";
  }
}

/** Audit-log visibility for the overview feed: workspace-only, operational resource types, user's scope. */
async function activityWhere(ctx: ServiceContext): Promise<Prisma.AuditLogWhereInput> {
  const types: string[] = ["release", "track"];
  if (hasPermission(ctx, "delivery.read")) types.push("delivery");
  if (hasPermission(ctx, "artist.read")) types.push("artist");
  if (hasPermission(ctx, "label.read")) types.push("label");
  const base: Prisma.AuditLogWhereInput = { organizationId: orgId(ctx), result: "SUCCESS", resourceType: { in: types } };
  if (ctx.scope.labelIds === null && ctx.scope.artistIds === null) return base;
  // Label/artist-scoped users only see activity on resources inside their scope.
  const releases = await prisma.release.findMany({ where: releaseScopeWhere(ctx.scope), select: { id: true }, take: 5000 });
  const releaseIds = releases.map((r) => r.id);
  const [tracks, deliveries] = await Promise.all([
    prisma.track.findMany({ where: { releaseId: { in: releaseIds } }, select: { id: true }, take: 20000 }),
    types.includes("delivery") ? prisma.delivery.findMany({ where: { releaseId: { in: releaseIds } }, select: { id: true }, take: 20000 }) : Promise.resolve([]),
  ]);
  const ors: Prisma.AuditLogWhereInput[] = [
    { resourceType: "release", resourceId: { in: releaseIds } },
    { resourceType: "track", resourceId: { in: tracks.map((t) => t.id) } },
  ];
  if (types.includes("delivery")) ors.push({ resourceType: "delivery", resourceId: { in: deliveries.map((d) => d.id) } });
  if (types.includes("artist") && ctx.scope.artistIds !== null) ors.push({ resourceType: "artist", resourceId: { in: ctx.scope.artistIds } });
  if (types.includes("label") && ctx.scope.labelIds !== null) ors.push({ resourceType: "label", resourceId: { in: ctx.scope.labelIds } });
  return { ...base, OR: ors };
}

export async function workspaceActivity(ctx: ServiceContext, q: { page: number; pageSize: number }): Promise<Page<ActivityRow>> {
  requirePermission(ctx, "release.read");
  const where = await activityWhere(ctx);
  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({
      where, orderBy: [{ timestamp: "desc" }, { eventId: "desc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      select: { eventId: true, action: true, resourceType: true, resourceId: true, timestamp: true, actorId: true, sanitizedAfter: true },
    }),
  ]);
  const idsOf = (type: string) => [...new Set(logs.filter((l) => l.resourceType === type && l.resourceId && UUID_RE.test(l.resourceId)).map((l) => l.resourceId!))];
  const actorIds = [...new Set(logs.map((l) => l.actorId).filter((x): x is string => !!x))];
  const [users, releases, tracks, deliveries, artists, labels] = await Promise.all([
    actorIds.length ? prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, displayName: true } }) : [],
    idsOf("release").length ? prisma.release.findMany({ where: { id: { in: idsOf("release") }, organizationId: orgId(ctx) }, select: { id: true, title: true, deletedAt: true } }) : [],
    idsOf("track").length ? prisma.track.findMany({ where: { id: { in: idsOf("track") }, organizationId: orgId(ctx) }, select: { id: true, title: true, release: { select: { id: true, title: true, deletedAt: true } } } }) : [],
    idsOf("delivery").length ? prisma.delivery.findMany({ where: { id: { in: idsOf("delivery") }, organizationId: orgId(ctx) }, select: { id: true, release: { select: { title: true } } } }) : [],
    idsOf("artist").length ? prisma.artist.findMany({ where: { id: { in: idsOf("artist") }, organizationId: orgId(ctx) }, select: { id: true, displayName: true, deletedAt: true } }) : [],
    idsOf("label").length ? prisma.label.findMany({ where: { id: { in: idsOf("label") }, organizationId: orgId(ctx) }, select: { id: true, name: true, deletedAt: true } }) : [],
  ]);
  const userMap = new Map(users.map((u) => [u.id, u.displayName]));
  const relMap = new Map(releases.map((r) => [r.id, r]));
  const trackMap = new Map(tracks.map((t) => [t.id, t]));
  const delMap = new Map(deliveries.map((d) => [d.id, d]));
  const artMap = new Map(artists.map((a) => [a.id, a]));
  const labMap = new Map(labels.map((l) => [l.id, l]));

  const rows: ActivityRow[] = logs.map((l) => {
    let title: string | null = null;
    let href: string | null = null;
    const id = l.resourceId;
    if (id) {
      if (l.resourceType === "release") {
        const r = relMap.get(id);
        if (r) { title = r.title; href = r.deletedAt ? null : `/catalog/releases/${id}`; }
      } else if (l.resourceType === "track") {
        const t = trackMap.get(id);
        if (t) { title = [t.title, t.release.title].filter(Boolean).join(" — ") || t.title; href = t.release.deletedAt ? null : `/catalog/releases/${t.release.id}`; }
      } else if (l.resourceType === "delivery") {
        const d = delMap.get(id);
        if (d) { title = d.release.title; href = `/deliveries/${id}`; }
      } else if (l.resourceType === "artist") {
        const a = artMap.get(id);
        if (a) { title = a.displayName; href = a.deletedAt ? null : `/catalog/artists/${id}`; }
      } else if (l.resourceType === "label") {
        const b = labMap.get(id);
        if (b) { title = b.name; href = b.deletedAt ? null : `/catalog/labels/${id}`; }
      }
    }
    return {
      id: l.eventId, timestamp: l.timestamp.toISOString(), action: l.action, label: actionLabel(l.action, l.sanitizedAfter),
      actor: l.actorId ? userMap.get(l.actorId) ?? null : null,
      entityType: l.resourceType, entityId: id, entityTitle: title, href,
    };
  });
  return { rows, total, page: q.page, pageSize: q.pageSize };
}

// ───────────────────────────── Release calendar ─────────────────────────────

export interface CalendarQuery {
  from: string;
  to: string;
  artistId?: string;
  labelId?: string;
  partnerId?: string;
  /** Comma-separated ReleaseStatus values. Archived releases are excluded unless requested. */
  status?: string;
}

export interface CalendarRelease {
  id: string;
  title: string;
  titleVersion: string;
  artworkAssetId: string | null;
  artists: { id: string; displayName: string }[];
  label: { id: string; name: string } | null;
  partner: { id: string; name: string } | null;
  releaseType: string;
  releaseDate: string;
  status: string;
  deliveryStatus: string;
  ackStatus: string;
  validationErrors: number | null;
  validationWarnings: number | null;
  lastValidatedAt: string | null;
}

const RELEASE_STATUSES = ["DRAFT", "VALIDATING", "VALIDATION_FAILED", "READY", "ACTION_REQUIRED", "ARCHIVED"] as const;
type RS = (typeof RELEASE_STATUSES)[number];

export async function releaseCalendar(ctx: ServiceContext, q: CalendarQuery): Promise<CalendarRelease[]> {
  requirePermission(ctx, "release.read");
  const from = fromIsoDate(q.from), to = fromIsoDate(q.to);
  if (!from || !to || to < from) return [];
  const statuses = (q.status ?? "").split(",").filter((s): s is RS => (RELEASE_STATUSES as readonly string[]).includes(s));
  const and: Prisma.ReleaseWhereInput[] = [
    releaseScopeWhere(ctx.scope),
    { digitalReleaseDate: { gte: from, lte: to } },
    statuses.length ? { status: { in: statuses } } : { status: { not: "ARCHIVED" } },
  ];
  if (q.artistId && UUID_RE.test(q.artistId)) and.push({ artists: { some: { artistId: q.artistId } } });
  if (q.labelId && UUID_RE.test(q.labelId)) and.push({ labelId: q.labelId });
  if (q.partnerId && UUID_RE.test(q.partnerId)) and.push({ partnerId: q.partnerId });
  const rows = await prisma.release.findMany({
    where: { AND: and },
    orderBy: [{ digitalReleaseDate: "asc" }, { title: "asc" }, { id: "asc" }],
    take: 2000,
    select: {
      id: true, title: true, titleVersion: true, releaseType: true, digitalReleaseDate: true, status: true, deliveryStatus: true, ackStatus: true,
      validationErrors: true, validationWarnings: true, lastValidatedAt: true,
      label: { select: { id: true, name: true } },
      artists: { where: { role: "PRIMARY" }, orderBy: { position: "asc" }, select: { artist: { select: { id: true, displayName: true } } } },
      assets: { where: { isCurrent: true, kind: { in: ["ARTWORK_ORIGINAL", "ARTWORK_DERIVED"] } }, select: { id: true, kind: true }, orderBy: { createdAt: "desc" } },
    },
  });
  return rows.map((r) => ({
    id: r.id, title: r.title, titleVersion: r.titleVersion,
    artworkAssetId: r.assets.find((a) => a.kind === "ARTWORK_ORIGINAL")?.id ?? r.assets[0]?.id ?? null,
    artists: r.artists.map((a) => a.artist), label: r.label, partner: null,
    releaseType: r.releaseType, releaseDate: toIsoDate(r.digitalReleaseDate)!,
    status: r.status, deliveryStatus: r.deliveryStatus, ackStatus: r.ackStatus,
    validationErrors: r.validationErrors, validationWarnings: r.validationWarnings,
    lastValidatedAt: r.lastValidatedAt ? r.lastValidatedAt.toISOString() : null,
  }));
}

/** Filter options for the calendar, limited to what the user may see. */
export async function calendarFilterOptions(ctx: ServiceContext) {
  requirePermission(ctx, "release.read");
  const [artists, labels] = await Promise.all([
    prisma.artist.findMany({ where: { organizationId: orgId(ctx), deletedAt: null, ...(ctx.scope.artistIds !== null ? { id: { in: ctx.scope.artistIds } } : {}) }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 1000 }),
    prisma.label.findMany({ where: { organizationId: orgId(ctx), deletedAt: null, ...(ctx.scope.labelIds !== null ? { id: { in: ctx.scope.labelIds } } : {}) }, select: { id: true, name: true }, orderBy: { name: "asc" }, take: 1000 }),
  ]);
  return {
    artists: artists.map((a) => ({ value: a.id, label: a.displayName })),
    labels: labels.map((l) => ({ value: l.id, label: l.name })),
    partners: [],
  };
}
