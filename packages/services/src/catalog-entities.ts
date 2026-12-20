/**
 * Phase 1 — artist & label entity services: visibility scope, duplicate
 * suggestions, explicit artist merge, and the read models behind the artist
 * profile and label detail tabs. Every query is scoped to the workspace and to
 * the user's label/artist scope. Nothing here invents data: analytics and
 * royalties only come from imported rows; deals do not exist yet (Phase 4).
 */
import { Prisma, prisma, type Tx } from "@ocean/database";
import type { Scope } from "@ocean/auth";
import { AppError } from "@ocean/shared";
import { audit, assertLabelAllowed, hasPermission, orgId, releaseScopeWhere, requirePermission, type ServiceContext } from "./core";
import { recomputeDerived } from "./releases";

// ───────────────────────────── Scope ─────────────────────────────

/**
 * Artist visibility. Unrestricted users see every artist of the workspace.
 * Artist-scoped users see their artists. Label-scoped users see artists whose
 * primary label is theirs, artists credited on their labels' releases, and
 * unassigned artists (no primary label and no credits — not any label's data),
 * so an artist they create inline stays reachable.
 */
export function artistScopeWhere(scope: Scope): Prisma.ArtistWhereInput {
  if (scope.labelIds === null && scope.artistIds === null) return {};
  const ors: Prisma.ArtistWhereInput[] = [];
  if (scope.artistIds !== null) ors.push({ id: { in: scope.artistIds } });
  if (scope.labelIds !== null) {
    ors.push({ primaryLabelId: { in: scope.labelIds } });
    ors.push({ releaseArtists: { some: { release: { labelId: { in: scope.labelIds }, deletedAt: null } } } });
    ors.push({ primaryLabelId: null, releaseArtists: { none: {} }, trackArtists: { none: {} } });
  }
  return ors.length ? { OR: ors } : { id: { in: [] } };
}

function isRestricted(scope: Scope): boolean {
  return scope.labelIds !== null || scope.artistIds !== null;
}

/** Loads a visible, non-deleted artist or throws 404. */
export async function findVisibleArtist(ctx: ServiceContext, id: string, db: Tx | typeof prisma = prisma) {
  if (!/^[0-9a-f-]{36}$/i.test(id)) throw AppError.notFound("Artist");
  const a = await db.artist.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null, ...artistScopeWhere(ctx.scope) } });
  if (!a) throw AppError.notFound("Artist");
  return a;
}

/** Verifies a label exists in the workspace and is visible to the user. */
export async function assertUsableLabel(ctx: ServiceContext, labelId: string | null | undefined, db: Tx | typeof prisma = prisma) {
  if (!labelId) return;
  assertLabelAllowed(ctx, labelId);
  const l = await db.label.findFirst({ where: { id: labelId, organizationId: orgId(ctx), deletedAt: null }, select: { id: true } });
  if (!l) throw AppError.validation("The selected label does not exist.", { fields: { primaryLabelId: ["Unknown label"] } });
}

/** Artist ids whose uuid starts with the given hex prefix (internal ID search). */
export async function artistIdsByPrefix(ctx: ServiceContext, prefix: string): Promise<string[]> {
  const p = prefix.trim().toLowerCase();
  if (!/^[0-9a-f-]{8,36}$/.test(p)) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>`SELECT a."id"::text AS id FROM artists a WHERE a."organizationId" = ${orgId(ctx)}::uuid AND a."deletedAt" IS NULL AND a."id"::text LIKE ${`${p}%`} LIMIT 50`;
  return rows.map((r) => r.id);
}

/** Platform identifiers that a search term may refer to (raw id, or an id inside a pasted profile URL). */
export function identifierCandidates(term: string): string[] {
  const q = term.trim();
  if (!q) return [];
  const out = new Set<string>([q]);
  const spotify = /(?:open\.spotify\.com\/(?:intl-[a-z-]+\/)?artist\/|spotify:artist:)([A-Za-z0-9]{22})/.exec(q);
  if (spotify) { out.add(spotify[1]!); out.add(`spotify:artist:${spotify[1]}`); }
  else if (/^[A-Za-z0-9]{22}$/.test(q)) out.add(`spotify:artist:${q}`);
  const apple = /music\.apple\.com\/(?:[a-z]{2}\/)?artist\/(?:[^/?#]+\/)?(?:id)?(\d+)/.exec(q);
  if (apple) out.add(apple[1]!);
  const deezer = /deezer\.com\/(?:[a-z]{2}\/)?artist\/(\d+)/.exec(q);
  if (deezer) out.add(deezer[1]!);
  return [...out];
}

// ───────────────────────────── Duplicates ─────────────────────────────

/** Lower-case, Unicode-normalised, without whitespace, punctuation and symbols. Diacritics are removed. */
export function normalizeArtistName(name: string): string {
  return name.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, "");
}

export type DuplicateReason = { kind: "name" } | { kind: "identifier"; platform: string; identifier: string };

export interface DuplicateSuggestion {
  id: string;
  displayName: string;
  country: string | null;
  hasImage: boolean;
  status: string;
  createdAt: Date;
  primaryLabel: string | null;
  releases: number;
  tracks: number;
  reasons: DuplicateReason[];
}

function identifierVariants(platform: string, identifier: string): string[] {
  const id = identifier.trim();
  if (platform !== "SPOTIFY") return [id];
  const m = /^spotify:artist:([A-Za-z0-9]{22})$/.exec(id);
  return m ? [id, m[1]!] : /^[A-Za-z0-9]{22}$/.test(id) ? [id, `spotify:artist:${id}`] : [id];
}

/**
 * Suggests possible duplicates: same normalised name, or a shared platform
 * identifier. Suggestions only — nothing is merged automatically.
 */
export async function suggestArtistDuplicates(ctx: ServiceContext, input: { displayName: string; profiles: { platform: string; identifier: string }[] }, excludeId?: string): Promise<DuplicateSuggestion[]> {
  requirePermission(ctx, "artist.read");
  const base: Prisma.ArtistWhereInput = { organizationId: orgId(ctx), deletedAt: null, ...(excludeId ? { id: { not: excludeId } } : {}), ...artistScopeWhere(ctx.scope) };
  const reasons = new Map<string, DuplicateReason[]>();
  const add = (id: string, r: DuplicateReason) => {
    const list = reasons.get(id) ?? [];
    if (!list.some((x) => JSON.stringify(x) === JSON.stringify(r))) list.push(r);
    reasons.set(id, list);
  };

  const norm = normalizeArtistName(input.displayName);
  if (norm) {
    // Pre-filter in SQL by the longest word fragments, compare normalised names in JS.
    const tokens = input.displayName.normalize("NFKC").split(/[\s\p{P}\p{S}]+/u).filter((x) => x.length >= 2).sort((a, b) => b.length - a.length).slice(0, 3);
    const candidates = await prisma.artist.findMany({
      where: { ...base, OR: tokens.length ? tokens.map((tk) => ({ displayName: { contains: tk, mode: "insensitive" as const } })) : [{ displayName: { equals: input.displayName.trim(), mode: "insensitive" } }] },
      select: { id: true, displayName: true }, take: 500,
    });
    for (const c of candidates) if (normalizeArtistName(c.displayName) === norm) add(c.id, { kind: "name" });
  }

  const ors = input.profiles.filter((p) => p.identifier.trim()).flatMap((p) => identifierVariants(p.platform, p.identifier).map((v) => ({ platform: p.platform as Prisma.EnumPlatformKindFilter["equals"], identifier: { equals: v, mode: "insensitive" as const } })));
  if (ors.length) {
    const shared = await prisma.artistPlatformProfile.findMany({ where: { OR: ors, artist: base }, select: { artistId: true, platform: true, identifier: true }, take: 100 });
    for (const s of shared) add(s.artistId, { kind: "identifier", platform: s.platform, identifier: s.identifier });
  }

  if (!reasons.size) return [];
  const rows = await prisma.artist.findMany({
    where: { id: { in: [...reasons.keys()] } },
    select: {
      id: true, displayName: true, country: true, imageKey: true, status: true, createdAt: true, primaryLabelId: true, primaryLabel: { select: { name: true } },
      _count: { select: { releaseArtists: { where: { release: releaseScopeWhere(ctx.scope) } }, trackArtists: { where: { track: { release: releaseScopeWhere(ctx.scope) } } } } },
    },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((a) => ({
    id: a.id, displayName: a.displayName, country: a.country, hasImage: !!a.imageKey, status: a.status, createdAt: a.createdAt,
    primaryLabel: a.primaryLabelId && (ctx.scope.labelIds === null || ctx.scope.labelIds.includes(a.primaryLabelId)) ? a.primaryLabel?.name ?? null : null,
    releases: a._count.releaseArtists, tracks: a._count.trackArtists, reasons: reasons.get(a.id) ?? [],
  }));
}

/** Duplicate suggestions for an existing artist. */
export async function findArtistDuplicates(ctx: ServiceContext, artistId: string): Promise<DuplicateSuggestion[]> {
  requirePermission(ctx, "artist.read");
  const a = await findVisibleArtist(ctx, artistId);
  const profiles = await prisma.artistPlatformProfile.findMany({ where: { artistId: a.id }, select: { platform: true, identifier: true } });
  return suggestArtistDuplicates(ctx, { displayName: a.displayName, profiles }, a.id);
}

// ───────────────────────────── Merge ─────────────────────────────

export interface MergePreview {
  source: { id: string; displayName: string };
  target: { id: string; displayName: string };
  releaseCreditsMoved: number;
  releaseCreditsDropped: number;
  trackCreditsMoved: number;
  trackCreditsDropped: number;
  profilesMoved: number;
  profilesDropped: number;
  releasesAffected: number;
  /** References that intentionally stay on the archived source record. */
  untouched: { userGrants: number; splitMembers: number; statements: number; documents: number };
}

async function computeMerge(db: Tx | typeof prisma, sourceId: string, targetId: string) {
  const [sRel, tRel, sTrk, tTrk, sProf, tProf] = await Promise.all([
    db.releaseArtist.findMany({ where: { artistId: sourceId }, select: { id: true, releaseId: true, role: true } }),
    db.releaseArtist.findMany({ where: { artistId: targetId }, select: { releaseId: true, role: true } }),
    db.trackArtist.findMany({ where: { artistId: sourceId }, select: { id: true, trackId: true, role: true } }),
    db.trackArtist.findMany({ where: { artistId: targetId }, select: { trackId: true, role: true } }),
    db.artistPlatformProfile.findMany({ where: { artistId: sourceId }, select: { id: true, platform: true, identifier: true } }),
    db.artistPlatformProfile.findMany({ where: { artistId: targetId }, select: { platform: true, identifier: true } }),
  ]);
  const tRelKeys = new Set(tRel.map((r) => `${r.releaseId}|${r.role}`));
  const tTrkKeys = new Set(tTrk.map((r) => `${r.trackId}|${r.role}`));
  const tProfKeys = new Set(tProf.map((p) => `${p.platform}|${p.identifier}`));
  return {
    relMove: sRel.filter((r) => !tRelKeys.has(`${r.releaseId}|${r.role}`)),
    relDrop: sRel.filter((r) => tRelKeys.has(`${r.releaseId}|${r.role}`)),
    trkMove: sTrk.filter((r) => !tTrkKeys.has(`${r.trackId}|${r.role}`)),
    trkDrop: sTrk.filter((r) => tTrkKeys.has(`${r.trackId}|${r.role}`)),
    profMove: sProf.filter((p) => !tProfKeys.has(`${p.platform}|${p.identifier}`)),
    profDrop: sProf.filter((p) => tProfKeys.has(`${p.platform}|${p.identifier}`)),
    releaseIds: [...new Set(sRel.map((r) => r.releaseId))],
  };
}

async function loadMergePair(ctx: ServiceContext, targetId: string, sourceId: string, db: Tx | typeof prisma) {
  if (targetId === sourceId) throw AppError.validation("An artist cannot be merged into itself.");
  const [target, source] = await Promise.all([findVisibleArtist(ctx, targetId, db), findVisibleArtist(ctx, sourceId, db)]);
  // Label-scoped users may only merge artists whose credits are all within their labels.
  if (ctx.scope.labelIds !== null) {
    const outside: Prisma.ReleaseWhereInput = { OR: [{ labelId: null }, { labelId: { notIn: ctx.scope.labelIds } }] };
    const foreign = await db.releaseArtist.count({ where: { artistId: sourceId, release: outside } }) + await db.trackArtist.count({ where: { artistId: sourceId, track: { release: outside } } });
    if (foreign) throw AppError.forbidden("This artist is credited on releases of labels you cannot access.");
  }
  return { target, source };
}

export async function previewArtistMerge(ctx: ServiceContext, targetId: string, sourceId: string): Promise<MergePreview> {
  requirePermission(ctx, "artist.manage");
  const { target, source } = await loadMergePair(ctx, targetId, sourceId, prisma);
  const m = await computeMerge(prisma, source.id, target.id);
  const [userGrants, splitMembers, statements, documents] = await Promise.all([
    prisma.userRole.count({ where: { artistId: source.id } }),
    prisma.royaltySplitMember.count({ where: { artistId: source.id } }),
    prisma.royaltyStatement.count({ where: { artistId: source.id, organizationId: orgId(ctx) } }),
    prisma.legalDocument.count({ where: { artistId: source.id, organizationId: orgId(ctx), deletedAt: null } }),
  ]);
  return {
    source: { id: source.id, displayName: source.displayName }, target: { id: target.id, displayName: target.displayName },
    releaseCreditsMoved: m.relMove.length, releaseCreditsDropped: m.relDrop.length,
    trackCreditsMoved: m.trkMove.length, trackCreditsDropped: m.trkDrop.length,
    profilesMoved: m.profMove.length, profilesDropped: m.profDrop.length,
    releasesAffected: m.releaseIds.length,
    untouched: { userGrants, splitMembers, statements, documents },
  };
}

/**
 * Merges `sourceId` into `targetId` in one transaction: release and track
 * credits and platform profiles move to the target (rows the target already
 * has are dropped instead of violating unique constraints), the source is
 * soft-deleted, and an audit entry records exactly what moved.
 */
export async function mergeArtists(ctx: ServiceContext, targetId: string, sourceId: string) {
  requirePermission(ctx, "artist.manage");
  return prisma.$transaction(async (tx) => {
    const { target, source } = await loadMergePair(ctx, targetId, sourceId, tx);
    const m = await computeMerge(tx, source.id, target.id);
    if (m.relMove.length) await tx.releaseArtist.updateMany({ where: { id: { in: m.relMove.map((r) => r.id) } }, data: { artistId: target.id } });
    if (m.relDrop.length) await tx.releaseArtist.deleteMany({ where: { id: { in: m.relDrop.map((r) => r.id) } } });
    if (m.trkMove.length) await tx.trackArtist.updateMany({ where: { id: { in: m.trkMove.map((r) => r.id) } }, data: { artistId: target.id } });
    if (m.trkDrop.length) await tx.trackArtist.deleteMany({ where: { id: { in: m.trkDrop.map((r) => r.id) } } });
    if (m.profMove.length) await tx.artistPlatformProfile.updateMany({ where: { id: { in: m.profMove.map((p) => p.id) } }, data: { artistId: target.id } });
    if (m.profDrop.length) await tx.artistPlatformProfile.deleteMany({ where: { id: { in: m.profDrop.map((p) => p.id) } } });
    await tx.artist.update({ where: { id: source.id }, data: { deletedAt: new Date(), version: { increment: 1 } } });
    await tx.artist.update({ where: { id: target.id }, data: { version: { increment: 1 } } });
    for (const releaseId of m.releaseIds) await recomputeDerived(tx, releaseId);
    await audit(ctx, {
      action: "artist.merge", resourceType: "artist", resourceId: target.id,
      before: { source: { id: source.id, displayName: source.displayName }, target: { id: target.id, displayName: target.displayName } },
      after: {
        sourceSoftDeleted: true,
        releaseCreditsMoved: m.relMove.map((r) => r.releaseId), releaseCreditsDropped: m.relDrop.map((r) => r.releaseId),
        trackCreditsMoved: m.trkMove.map((r) => r.trackId), trackCreditsDropped: m.trkDrop.map((r) => r.trackId),
        profilesMoved: m.profMove.map((p) => `${p.platform}:${p.identifier}`), profilesDropped: m.profDrop.map((p) => `${p.platform}:${p.identifier}`),
      },
    }, tx);
    return { targetId: target.id, sourceId: source.id, releaseCreditsMoved: m.relMove.length, trackCreditsMoved: m.trkMove.length, profilesMoved: m.profMove.length };
  }, { timeout: 60_000 });
}

// ───────────────────────────── Artist profile ─────────────────────────────

export async function getArtistProfile(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "artist.read");
  const base = await findVisibleArtist(ctx, id);
  const a = await prisma.artist.findUniqueOrThrow({
    where: { id: base.id },
    include: {
      profiles: { orderBy: { createdAt: "asc" } },
      primaryLabel: { select: { id: true, name: true, deletedAt: true } },
      _count: { select: { releaseArtists: { where: { release: releaseScopeWhere(ctx.scope) } }, trackArtists: { where: { track: { release: releaseScopeWhere(ctx.scope) } } } } },
    },
  });
  const labelVisible = a.primaryLabelId && !a.primaryLabel?.deletedAt && (ctx.scope.labelIds === null || ctx.scope.labelIds.includes(a.primaryLabelId));
  const canLegal = hasPermission(ctx, "artist.legal_name");
  return {
    id: a.id, version: a.version, displayName: a.displayName, legalName: canLegal ? a.legalName : undefined, artistType: a.artistType, country: a.country,
    hasImage: !!a.imageKey, notes: a.notes, status: a.status, createdAt: a.createdAt, updatedAt: a.updatedAt,
    primaryLabelId: labelVisible ? a.primaryLabelId : null, primaryLabel: labelVisible && a.primaryLabel ? { id: a.primaryLabel.id, name: a.primaryLabel.name } : null,
    profiles: a.profiles.map((p) => ({ id: p.id, platform: p.platform, identifier: p.identifier, url: p.url, label: p.label })),
    releaseCount: a._count.releaseArtists, trackCount: a._count.trackArtists,
  };
}

const ARTWORK_KINDS = ["ARTWORK_DERIVED", "ARTWORK_ORIGINAL"] as const;

export async function listArtistDiscography(ctx: ServiceContext, artistId: string, limit = 200) {
  requirePermission(ctx, "artist.read");
  const a = await findVisibleArtist(ctx, artistId);
  const where: Prisma.ReleaseWhereInput = { ...releaseScopeWhere(ctx.scope), artists: { some: { artistId: a.id } } };
  const [total, rows] = await Promise.all([
    prisma.release.count({ where }),
    prisma.release.findMany({
      where, orderBy: [{ digitalReleaseDate: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }], take: limit,
      select: {
        id: true, title: true, titleVersion: true, releaseType: true, status: true, deliveryStatus: true, ackStatus: true, digitalReleaseDate: true, upc: true,
        label: { select: { id: true, name: true } },
        artists: { where: { artistId: a.id }, select: { role: true } },
        assets: { where: { isCurrent: true, kind: { in: [...ARTWORK_KINDS] } }, select: { id: true, kind: true } },
        _count: { select: { tracks: true } },
      },
    }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id, title: r.title, titleVersion: r.titleVersion, releaseType: r.releaseType, status: r.status, deliveryStatus: r.deliveryStatus, ackStatus: r.ackStatus,
      digitalReleaseDate: r.digitalReleaseDate, upc: r.upc, label: r.label, roles: r.artists.map((x) => x.role), trackCount: r._count.tracks,
      artworkAssetId: r.assets.find((x) => x.kind === "ARTWORK_DERIVED")?.id ?? r.assets[0]?.id ?? null,
    })),
  };
}

export async function listArtistTracks(ctx: ServiceContext, artistId: string, limit = 300) {
  requirePermission(ctx, "artist.read");
  const a = await findVisibleArtist(ctx, artistId);
  const where: Prisma.TrackWhereInput = { organizationId: orgId(ctx), release: releaseScopeWhere(ctx.scope), artists: { some: { artistId: a.id } } };
  const [total, rows] = await Promise.all([
    prisma.track.count({ where }),
    prisma.track.findMany({
      where, orderBy: [{ release: { digitalReleaseDate: { sort: "desc", nulls: "last" } } }, { releaseId: "asc" }, { discNumber: "asc" }, { position: "asc" }], take: limit,
      select: {
        id: true, title: true, titleVersion: true, isrc: true, durationMs: true, discNumber: true, position: true, releaseId: true,
        release: { select: { title: true, status: true, label: { select: { name: true } } } },
        artists: { where: { artistId: a.id }, select: { role: true } },
      },
    }),
  ]);
  return { total, rows: rows.map((t) => ({ ...t, roles: t.artists.map((x) => x.role) })) };
}

// ───────────────────────────── Analytics & royalties (real rows only) ─────────────────────────────

export interface StreamsSummary {
  matchedRecords: number;
  totalStreams: number;
  firstDate: Date | null;
  lastDate: Date | null;
  stores: { store: string; streams: number }[];
  months: { month: Date; streams: number }[];
}

async function streamsSummary(where: Prisma.Sql): Promise<StreamsSummary> {
  const [tot, stores, months] = await Promise.all([
    prisma.$queryRaw<{ streams: bigint | null; first: Date | null; last: Date | null; n: bigint }[]>`SELECT SUM(r."streams")::bigint AS streams, MIN(r."date") AS first, MAX(r."date") AS last, COUNT(*)::bigint AS n FROM analytics_daily_records r WHERE ${where}`,
    prisma.$queryRaw<{ store: string; streams: bigint }[]>`SELECT r."store" AS store, SUM(r."streams")::bigint AS streams FROM analytics_daily_records r WHERE ${where} GROUP BY 1 ORDER BY 2 DESC LIMIT 10`,
    prisma.$queryRaw<{ month: Date; streams: bigint }[]>`SELECT date_trunc('month', r."date")::date AS month, SUM(r."streams")::bigint AS streams FROM analytics_daily_records r WHERE ${where} GROUP BY 1 ORDER BY 1 DESC LIMIT 12`,
  ]);
  const t = tot[0];
  return {
    matchedRecords: Number(t?.n ?? 0), totalStreams: Number(t?.streams ?? 0), firstDate: t?.first ?? null, lastDate: t?.last ?? null,
    stores: stores.map((s) => ({ store: s.store, streams: Number(s.streams) })), months: months.map((m) => ({ month: m.month, streams: Number(m.streams) })),
  };
}

export interface RoyaltySummary {
  matchedRows: number;
  totals: { currency: string; net: string; gross: string; units: number }[];
  periods: { month: Date; currency: string; net: string }[];
  stores: { store: string; currency: string; net: string }[];
}

async function royaltySummary(where: Prisma.Sql): Promise<RoyaltySummary> {
  const [totals, periods, stores] = await Promise.all([
    prisma.$queryRaw<{ currency: string; net: string; gross: string; units: bigint; n: bigint }[]>`SELECT r."currency" AS currency, SUM(r."netRoyalty")::text AS net, SUM(r."grossRoyalty")::text AS gross, SUM(r."units")::bigint AS units, COUNT(*)::bigint AS n FROM financial_report_rows r WHERE ${where} GROUP BY 1 ORDER BY 1`,
    prisma.$queryRaw<{ month: Date; currency: string; net: string }[]>`SELECT date_trunc('month', r."reportingPeriod")::date AS month, r."currency" AS currency, SUM(r."netRoyalty")::text AS net FROM financial_report_rows r WHERE ${where} GROUP BY 1, 2 ORDER BY 1 DESC, 2 LIMIT 24`,
    prisma.$queryRaw<{ store: string; currency: string; net: string }[]>`SELECT r."store" AS store, r."currency" AS currency, SUM(r."netRoyalty")::text AS net FROM financial_report_rows r WHERE ${where} GROUP BY 1, 2 ORDER BY SUM(r."netRoyalty") DESC LIMIT 10`,
  ]);
  return {
    matchedRows: totals.reduce((s, x) => s + Number(x.n), 0),
    totals: totals.map((x) => ({ currency: x.currency, net: x.net, gross: x.gross, units: Number(x.units) })),
    periods, stores,
  };
}

async function artistMatchIds(ctx: ServiceContext, artistId: string) {
  const [releases, tracks] = await Promise.all([
    prisma.release.findMany({ where: { ...releaseScopeWhere(ctx.scope), artists: { some: { artistId } } }, select: { id: true } }),
    prisma.track.findMany({ where: { organizationId: orgId(ctx), release: releaseScopeWhere(ctx.scope), artists: { some: { artistId } } }, select: { id: true } }),
  ]);
  return { releaseIds: releases.map((r) => r.id), trackIds: tracks.map((t) => t.id) };
}

/**
 * Rows attributed to an artist: by track id, by release id (rows without a
 * track), or — for unrestricted users — by exact artist name as imported.
 */
function artistRowWhere(ctx: ServiceContext, ids: { releaseIds: string[]; trackIds: string[] }, name: string): Prisma.Sql {
  const byName = isRestricted(ctx.scope) ? Prisma.sql`FALSE` : Prisma.sql`lower(r."artistName") = lower(${name})`;
  return Prisma.sql`r."organizationId" = ${orgId(ctx)}::uuid AND (r."trackId" = ANY(${ids.trackIds}::uuid[]) OR (r."trackId" IS NULL AND r."releaseId" = ANY(${ids.releaseIds}::uuid[])) OR ${byName})`;
}

export async function artistAnalytics(ctx: ServiceContext, artistId: string): Promise<StreamsSummary> {
  requirePermission(ctx, "analytics.read");
  const a = await findVisibleArtist(ctx, artistId);
  return streamsSummary(artistRowWhere(ctx, await artistMatchIds(ctx, a.id), a.displayName));
}

export async function artistRoyalties(ctx: ServiceContext, artistId: string) {
  requirePermission(ctx, "finance.read");
  const a = await findVisibleArtist(ctx, artistId);
  const [summary, statements] = await Promise.all([
    royaltySummary(artistRowWhere(ctx, await artistMatchIds(ctx, a.id), a.displayName)),
    prisma.royaltyStatement.findMany({
      where: { organizationId: orgId(ctx), artistId: a.id }, orderBy: { periodStart: "desc" }, take: 50,
      select: { id: true, periodStart: true, periodEnd: true, currency: true, netAmount: true, status: true, recipientName: true },
    }),
  ]);
  return { summary, statements: statements.map((s) => ({ ...s, netAmount: s.netAmount.toString() })) };
}

export async function artistAgreements(ctx: ServiceContext, artistId: string, opts: { documents: boolean; splits: boolean }) {
  requirePermission(ctx, "artist.read");
  const a = await findVisibleArtist(ctx, artistId);
  const [documents, splits] = await Promise.all([
    opts.documents
      ? (requirePermission(ctx, "documents.read"), prisma.legalDocument.findMany({
        where: { organizationId: orgId(ctx), artistId: a.id, deletedAt: null }, orderBy: { createdAt: "desc" }, take: 100,
        select: { id: true, title: true, category: true, effectiveDate: true, expiryDate: true, originalFilename: true, createdAt: true },
      }))
      : Promise.resolve(null),
    opts.splits
      ? (requirePermission(ctx, "finance.read"), prisma.royaltySplitMember.findMany({
        where: { artistId: a.id, split: { organizationId: orgId(ctx), status: { not: "SUPERSEDED" } } }, take: 100,
        select: { id: true, percentage: true, recipientName: true, split: { select: { id: true, level: true, status: true, contractReference: true, effectiveFrom: true, effectiveTo: true, label: { select: { name: true } }, release: { select: { title: true } } } } },
      }))
      : Promise.resolve(null),
  ]);
  return { documents, splits: splits?.map((s) => ({ ...s, percentage: s.percentage.toString() })) ?? null };
}

// ───────────────────────────── Labels ─────────────────────────────

/** Artist, release and track counts for a set of labels (respecting the user's scope). */
export async function labelCounts(ctx: ServiceContext, labelIds: string[]) {
  const out = new Map<string, { artists: number; releases: number; tracks: number }>();
  for (const id of labelIds) out.set(id, { artists: 0, releases: 0, tracks: 0 });
  if (!labelIds.length) return out;
  const org = orgId(ctx);
  const artistFilter = ctx.scope.artistIds !== null
    ? Prisma.sql`AND EXISTS (SELECT 1 FROM release_artists x WHERE x."releaseId" = r."id" AND x."artistId" = ANY(${ctx.scope.artistIds}::uuid[]))`
    : Prisma.empty;
  const [rel, trk, art] = await Promise.all([
    prisma.$queryRaw<{ id: string; n: bigint }[]>`SELECT r."labelId"::text AS id, COUNT(*)::bigint AS n FROM releases r WHERE r."organizationId" = ${org}::uuid AND r."deletedAt" IS NULL AND r."labelId" = ANY(${labelIds}::uuid[]) ${artistFilter} GROUP BY 1`,
    prisma.$queryRaw<{ id: string; n: bigint }[]>`SELECT r."labelId"::text AS id, COUNT(t."id")::bigint AS n FROM tracks t JOIN releases r ON r."id" = t."releaseId" WHERE r."organizationId" = ${org}::uuid AND r."deletedAt" IS NULL AND r."labelId" = ANY(${labelIds}::uuid[]) ${artistFilter} GROUP BY 1`,
    prisma.$queryRaw<{ id: string; n: bigint }[]>`SELECT q.lid::text AS id, COUNT(DISTINCT q.aid)::bigint AS n FROM (
        SELECT r."labelId" AS lid, ra."artistId" AS aid FROM release_artists ra JOIN releases r ON r."id" = ra."releaseId" JOIN artists a ON a."id" = ra."artistId"
          WHERE r."organizationId" = ${org}::uuid AND r."deletedAt" IS NULL AND a."deletedAt" IS NULL AND r."labelId" = ANY(${labelIds}::uuid[]) ${artistFilter}
        UNION ALL
        SELECT a."primaryLabelId" AS lid, a."id" AS aid FROM artists a WHERE a."organizationId" = ${org}::uuid AND a."deletedAt" IS NULL AND a."primaryLabelId" = ANY(${labelIds}::uuid[])
          ${ctx.scope.artistIds !== null ? Prisma.sql`AND a."id" = ANY(${ctx.scope.artistIds}::uuid[])` : Prisma.empty}
      ) q GROUP BY 1`,
  ]);
  for (const r of rel) out.get(r.id)!.releases = Number(r.n);
  for (const r of trk) out.get(r.id)!.tracks = Number(r.n);
  for (const r of art) out.get(r.id)!.artists = Number(r.n);
  return out;
}

async function visibleLabel(ctx: ServiceContext, labelId: string) {
  requirePermission(ctx, "label.read");
  assertLabelAllowed(ctx, labelId);
  if (!/^[0-9a-f-]{36}$/i.test(labelId)) throw AppError.notFound("Label");
  const l = await prisma.label.findFirst({ where: { id: labelId, organizationId: orgId(ctx), deletedAt: null }, select: { id: true, name: true } });
  if (!l) throw AppError.notFound("Label");
  return l;
}

export async function labelSummary(ctx: ServiceContext, labelId: string) {
  const l = await visibleLabel(ctx, labelId);
  return (await labelCounts(ctx, [l.id])).get(l.id)!;
}

export async function listLabelArtists(ctx: ServiceContext, labelId: string, limit = 300) {
  const l = await visibleLabel(ctx, labelId);
  const where: Prisma.ArtistWhereInput = {
    organizationId: orgId(ctx), deletedAt: null, ...artistScopeWhere(ctx.scope),
    AND: [{ OR: [{ primaryLabelId: l.id }, { releaseArtists: { some: { release: { ...releaseScopeWhere(ctx.scope), labelId: l.id } } } }] }],
  };
  const [total, rows] = await Promise.all([
    prisma.artist.count({ where }),
    prisma.artist.findMany({
      where, orderBy: { displayName: "asc" }, take: limit,
      select: {
        id: true, displayName: true, imageKey: true, status: true, country: true, primaryLabelId: true, createdAt: true,
        _count: { select: { releaseArtists: { where: { release: { ...releaseScopeWhere(ctx.scope), labelId: l.id } } }, trackArtists: { where: { track: { release: { ...releaseScopeWhere(ctx.scope), labelId: l.id } } } } } },
      },
    }),
  ]);
  return { total, rows: rows.map((a) => ({ id: a.id, displayName: a.displayName, hasImage: !!a.imageKey, status: a.status, country: a.country, isPrimary: a.primaryLabelId === l.id, createdAt: a.createdAt, releases: a._count.releaseArtists, tracks: a._count.trackArtists })) };
}

export async function listLabelReleases(ctx: ServiceContext, labelId: string, limit = 200) {
  const l = await visibleLabel(ctx, labelId);
  const where: Prisma.ReleaseWhereInput = { ...releaseScopeWhere(ctx.scope), labelId: l.id };
  const [total, rows] = await Promise.all([
    prisma.release.count({ where }),
    prisma.release.findMany({
      where, orderBy: [{ digitalReleaseDate: { sort: "desc", nulls: "last" } }, { updatedAt: "desc" }], take: limit,
      select: {
        id: true, title: true, titleVersion: true, releaseType: true, status: true, deliveryStatus: true, ackStatus: true, digitalReleaseDate: true, upc: true,
        artists: { orderBy: { position: "asc" }, where: { role: "PRIMARY" }, select: { artist: { select: { id: true, displayName: true } } } },
        assets: { where: { isCurrent: true, kind: { in: [...ARTWORK_KINDS] } }, select: { id: true, kind: true } },
        _count: { select: { tracks: true } },
      },
    }),
  ]);
  return {
    total,
    rows: rows.map((r) => ({
      id: r.id, title: r.title, titleVersion: r.titleVersion, releaseType: r.releaseType, status: r.status, deliveryStatus: r.deliveryStatus, ackStatus: r.ackStatus,
      digitalReleaseDate: r.digitalReleaseDate, upc: r.upc, artists: r.artists.map((x) => x.artist), trackCount: r._count.tracks,
      artworkAssetId: r.assets.find((x) => x.kind === "ARTWORK_DERIVED")?.id ?? r.assets[0]?.id ?? null,
    })),
  };
}

export async function listLabelTracks(ctx: ServiceContext, labelId: string, limit = 300) {
  const l = await visibleLabel(ctx, labelId);
  const where: Prisma.TrackWhereInput = { organizationId: orgId(ctx), release: { ...releaseScopeWhere(ctx.scope), labelId: l.id } };
  const [total, rows] = await Promise.all([
    prisma.track.count({ where }),
    prisma.track.findMany({
      where, orderBy: [{ release: { digitalReleaseDate: { sort: "desc", nulls: "last" } } }, { releaseId: "asc" }, { discNumber: "asc" }, { position: "asc" }], take: limit,
      select: {
        id: true, title: true, titleVersion: true, isrc: true, durationMs: true, releaseId: true,
        release: { select: { title: true } },
        artists: { orderBy: { position: "asc" }, where: { role: "PRIMARY" }, select: { artist: { select: { id: true, displayName: true } } } },
      },
    }),
  ]);
  return { total, rows: rows.map((t) => ({ ...t, artists: t.artists.map((x) => x.artist) })) };
}

/** Deliveries of the label's releases. Status is reported as stored; publication is only claimed via partner acknowledgement. */
export async function listLabelDeliveries(ctx: ServiceContext, labelId: string, limit = 100) {
  requirePermission(ctx, "delivery.read");
  const l = await visibleLabel(ctx, labelId);
  const where: Prisma.DeliveryWhereInput = { organizationId: orgId(ctx), release: { ...releaseScopeWhere(ctx.scope), labelId: l.id } };
  const [total, rows] = await Promise.all([
    prisma.delivery.count({ where }),
    prisma.delivery.findMany({
      where, orderBy: { createdAt: "desc" }, take: limit,
      select: {
        id: true, status: true, ackStatus: true, isRedelivery: true, createdAt: true, finishedAt: true, errorSummary: true,
        release: { select: { id: true, title: true, upc: true } }, partner: { select: { name: true } },
      },
    }),
  ]);
  return { total, rows };
}

function labelRowWhere(ctx: ServiceContext, labelId: string, releaseIds: string[]): Prisma.Sql {
  // Artist-scoped users only see rows of releases they can see; otherwise the label id also matches.
  const byLabel = ctx.scope.artistIds !== null ? Prisma.sql`FALSE` : Prisma.sql`r."labelId" = ${labelId}::uuid`;
  return Prisma.sql`r."organizationId" = ${orgId(ctx)}::uuid AND (${byLabel} OR r."releaseId" = ANY(${releaseIds}::uuid[]))`;
}

async function labelReleaseIds(ctx: ServiceContext, labelId: string) {
  return (await prisma.release.findMany({ where: { ...releaseScopeWhere(ctx.scope), labelId }, select: { id: true } })).map((r) => r.id);
}

export async function labelAnalytics(ctx: ServiceContext, labelId: string): Promise<StreamsSummary> {
  requirePermission(ctx, "analytics.read");
  const l = await visibleLabel(ctx, labelId);
  return streamsSummary(labelRowWhere(ctx, l.id, await labelReleaseIds(ctx, l.id)));
}

export async function labelRoyalties(ctx: ServiceContext, labelId: string): Promise<RoyaltySummary> {
  requirePermission(ctx, "finance.read");
  const l = await visibleLabel(ctx, labelId);
  return royaltySummary(labelRowWhere(ctx, l.id, await labelReleaseIds(ctx, l.id)));
}

/** Label-level revenue splits (the label's default royalty configuration lives in /finance/splits). */
export async function labelSplits(ctx: ServiceContext, labelId: string) {
  requirePermission(ctx, "finance.read");
  const l = await visibleLabel(ctx, labelId);
  const rows = await prisma.royaltySplit.findMany({
    where: { organizationId: orgId(ctx), level: "LABEL", labelId: l.id, status: { not: "SUPERSEDED" } }, orderBy: { effectiveFrom: "desc" }, take: 20,
    select: { id: true, status: true, revision: true, effectiveFrom: true, effectiveTo: true, contractReference: true, revenueScope: true, members: { select: { recipientName: true, percentage: true } } },
  });
  return rows.map((r) => ({ ...r, members: r.members.map((m) => ({ recipientName: m.recipientName, percentage: m.percentage.toString() })) }));
}
