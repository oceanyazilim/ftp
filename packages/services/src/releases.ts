import { Prisma, prisma, type Tx } from "@ocean/database";
import {
  normalizeIsrc, normalizeUpc, ZVONKO_STORES, type ArtworkRef, type AudioRef, type ReleaseSnapshot, type TrackSnapshot,
} from "@ocean/metadata";
import { AppError, fromIsoDate, sha256Hex, stableStringify, toIsoDate, type ReleaseStatus } from "@ocean/shared";
import type { ListQuery, TrackInput, UpdateReleaseInput } from "@ocean/validation";
import {
  assertLabelAllowed, assertReleaseAccess, assertVersion, audit, orgId, releaseScopeWhere, requirePermission, type Page, type ServiceContext,
} from "./core";
import { getAdapterForPartner, loadRuleSet } from "./partners";

// ───────────────────────────── List ─────────────────────────────

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function buildReleaseFilter(ctx: ServiceContext, q: Partial<ListQuery>): Prisma.ReleaseWhereInput {
  const and: Prisma.ReleaseWhereInput[] = [releaseScopeWhere(ctx.scope)];
  const term = q.q?.trim();
  if (term) {
    const contains = { contains: term, mode: "insensitive" as const };
    switch (q.field ?? "all") {
      case "title": and.push({ title: contains }); break;
      case "track": and.push({ tracks: { some: { title: contains } } }); break;
      case "artist": and.push({ artists: { some: { artist: { displayName: contains } } } }); break;
      case "label": and.push({ label: { name: contains } }); break;
      case "upc": and.push({ upc: { startsWith: normalizeUpc(term) } }); break;
      case "isrc": and.push({ tracks: { some: { isrc: normalizeIsrc(term) } } }); break;
      case "catalog": and.push({ catalogNumber: contains }); break;
      case "releaseId": and.push(UUID_RE.test(term) ? { id: term } : { id: { in: [] } }); break;
      case "deliveryId": and.push(UUID_RE.test(term) ? { deliveries: { some: { id: term } } } : { id: { in: [] } }); break;
      default: {
        const ors: Prisma.ReleaseWhereInput[] = [{ searchText: { contains: term.toLowerCase() } }];
        const isrc = normalizeIsrc(term);
        if (/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc)) ors.push({ tracks: { some: { isrc } } });
        if (UUID_RE.test(term)) ors.push({ id: term }, { deliveries: { some: { id: term } } });
        ors.push({ tracks: { some: { title: contains } } });
        and.push({ OR: ors });
      }
    }
  }
  const list = (v?: string) => (v ? v.split(",").filter(Boolean) : []);
  if (q.status) and.push({ status: { in: list(q.status) as ReleaseStatus[] } });
  else and.push({ status: { not: "ARCHIVED" } });
  if (q.deliveryStatus) and.push({ deliveryStatus: { in: list(q.deliveryStatus) as Prisma.EnumDeliveryStatusFilter["in"] } });
  if (q.ackStatus) and.push({ ackStatus: { in: list(q.ackStatus) as Prisma.EnumAckStatusFilter["in"] } });
  if (q.labelId) and.push({ labelId: q.labelId });
  if (q.artistId) and.push({ artists: { some: { artistId: q.artistId } } });
  if (q.type) and.push({ releaseType: { in: list(q.type) as Prisma.EnumReleaseTypeFilter["in"] } });
  if (q.genre) and.push({ primaryGenre: q.genre });
  if (q.from) and.push({ digitalReleaseDate: { gte: fromIsoDate(q.from)! } });
  if (q.to) and.push({ digitalReleaseDate: { lte: fromIsoDate(q.to)! } });
  if (q.territory) and.push({ territories: { some: { territoryCode: { in: [q.territory.toUpperCase(), "WW"] } } } });
  if (q.partnerId) and.push({ partnerId: q.partnerId });
  if (q.explicit) and.push({ explicit: q.explicit });
  if (q.missing === "artwork") and.push({ missingArtwork: true });
  if (q.missing === "audio") and.push({ missingAudio: true });
  if (q.missing === "metadata") and.push({ missingMetadata: true });
  return { AND: and };
}

export async function listReleases(ctx: ServiceContext, q: ListQuery, inReview = false): Promise<Page<ReleaseListRow>> {
  requirePermission(ctx, "release.read");
  const where = buildReleaseFilter(ctx, q);
  if (inReview) where.review = { is: { state: "IN_REVIEW" } };
  // NULLS LAST is only valid for nullable columns (digitalReleaseDate).
  const primary = q.sort === "digitalReleaseDate" ? { digitalReleaseDate: { sort: q.dir, nulls: "last" as const } } : ({ [q.sort]: q.dir } as Prisma.ReleaseOrderByWithRelationInput);
  const orderBy: Prisma.ReleaseOrderByWithRelationInput[] = [primary, { id: "asc" }];
  const [total, rows] = await prisma.$transaction([
    prisma.release.count({ where }),
    prisma.release.findMany({
      where, orderBy, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      select: {
        id: true, releaseType: true, status: true, deliveryStatus: true, ackStatus: true, title: true, titleVersion: true, upc: true,
        catalogNumber: true, digitalReleaseDate: true, lastDeliveryId: true, validationErrors: true, updatedAt: true,
        label: { select: { id: true, name: true } },
        artists: { where: { role: "PRIMARY" }, orderBy: { position: "asc" }, select: { artist: { select: { id: true, displayName: true } } } },
        assets: { where: { isCurrent: true, kind: { in: ["ARTWORK_ORIGINAL", "ARTWORK_DERIVED"] } }, select: { id: true, kind: true }, orderBy: { createdAt: "desc" } },
        _count: { select: { tracks: true } },
      },
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    rows: rows.map((r) => ({
      id: r.id, releaseType: r.releaseType, status: r.status, deliveryStatus: r.deliveryStatus, ackStatus: r.ackStatus,
      title: r.title, titleVersion: r.titleVersion, upc: r.upc, catalogNumber: r.catalogNumber,
      digitalReleaseDate: toIsoDate(r.digitalReleaseDate), label: r.label, partner: null,
      artists: r.artists.map((a) => a.artist), trackCount: r._count.tracks, lastDeliveryId: r.lastDeliveryId,
      artworkAssetId: r.assets.find((a) => a.kind === "ARTWORK_ORIGINAL")?.id ?? r.assets[0]?.id ?? null,
      validationErrors: r.validationErrors, updatedAt: r.updatedAt.toISOString(),
    })),
  };
}

export interface ReleaseListRow {
  id: string; releaseType: string; status: string; deliveryStatus: string; ackStatus: string; title: string; titleVersion: string;
  upc: string | null; catalogNumber: string; digitalReleaseDate: string | null; label: { id: string; name: string } | null;
  partner: { id: string; name: string } | null; artists: { id: string; displayName: string }[]; trackCount: number;
  lastDeliveryId: string | null; artworkAssetId: string | null; validationErrors: number | null; updatedAt: string;
}

// ───────────────────────────── Detail ─────────────────────────────

const detailInclude = {
  label: { select: { id: true, name: true } },
  artists: { orderBy: { position: "asc" }, include: { artist: { select: { id: true, displayName: true } } } },
  organization: { select: { storeScope: true } },
  territories: true,
  restrictions: { orderBy: { createdAt: "asc" } },
  assets: { where: { isCurrent: true }, orderBy: { createdAt: "desc" } },
  tracks: {
    orderBy: [{ discNumber: "asc" }, { position: "asc" }],
    include: {
      artists: { orderBy: { position: "asc" }, include: { artist: { select: { id: true, displayName: true } } } },
      contributors: { orderBy: { position: "asc" }, include: { contributor: { select: { id: true, name: true } } } },
      assets: { where: { isCurrent: true }, orderBy: { createdAt: "desc" } },
    },
  },
} satisfies Prisma.ReleaseInclude;

export type ReleaseDetail = Prisma.ReleaseGetPayload<{ include: typeof detailInclude }>;

export async function getRelease(ctx: ServiceContext, id: string): Promise<ReleaseDetail> {
  requirePermission(ctx, "release.read");
  const r = await prisma.release.findFirst({ where: { id, ...releaseScopeWhere(ctx.scope) }, include: detailInclude });
  if (!r) throw AppError.notFound("Release");
  return r;
}

export async function latestValidation(releaseId: string) {
  return prisma.validationRun.findFirst({ where: { releaseId }, orderBy: { createdAt: "desc" }, include: { issues: true } });
}

// ───────────────────────────── Snapshot ─────────────────────────────

function pickArtwork(assets: ReleaseDetail["assets"], targetPx = 1400): ReleaseDetail["assets"][number] | null {
  const original = assets.find((a) => a.kind === "ARTWORK_ORIGINAL" && a.isCurrent) ?? null;
  const derived = assets.find((a) => a.kind === "ARTWORK_DERIVED" && a.isCurrent && a.status === "VALID") ?? null;
  const originalOk = original && original.format === "jpeg" && original.width === targetPx && original.height === targetPx && original.status === "VALID";
  if (originalOk) return original;
  return derived ?? original;
}

/** Account store scope → restrictions. Empty or every store = no restriction. */
function accountStoreRestrictions(scope: string[]): ReleaseSnapshot["restrictions"] {
  const all = new Set(ZVONKO_STORES as readonly string[]);
  const picked = [...new Set(scope)].filter((s) => all.has(s));
  if (!picked.length || picked.length === all.size) return [];
  return picked.sort().map((value) => ({ kind: "STORE_INCLUDE_ONLY" as const, value, note: "Account store scope" }));
}

/** Builds the immutable snapshot used by validation, Excel generation and packaging. */
export function snapshotFromDetail(r: ReleaseDetail): ReleaseSnapshot {
  const art = pickArtwork(r.assets);
  const artwork: ArtworkRef | null = art ? {
    assetId: art.id, storageKey: art.storageKey, sha256: art.sha256, sizeBytes: Number(art.sizeBytes), format: art.format, width: art.width,
    height: art.height, isDerived: art.kind === "ARTWORK_DERIVED", inspected: art.status === "VALID" || art.status === "INVALID", problems: art.problems,
  } : null;
  const byRole = (t: ReleaseDetail["tracks"][number], role: string) => t.contributors.filter((c) => c.role === role).map((c) => c.contributor.name);
  const tracks: TrackSnapshot[] = r.tracks.map((t) => {
    const a = t.assets.find((x) => x.kind === "AUDIO_ORIGINAL" && x.isCurrent) ?? null;
    const audio: AudioRef | null = a ? {
      assetId: a.id, storageKey: a.storageKey, sha256: a.sha256, sizeBytes: Number(a.sizeBytes), container: a.container, codec: a.codec,
      formatTag: a.formatTag, sampleRate: a.sampleRate, bitDepth: a.bitDepth, channels: a.channels, durationMs: a.durationMs,
      inspected: a.status === "VALID" || a.status === "INVALID", problems: a.problems,
    } : null;
    return {
      id: t.id, discNumber: t.discNumber, position: t.position, title: t.title, titleVersion: t.titleVersion, titleLanguage: t.titleLanguage,
      isrc: t.isrc ?? "", genre: t.genre, language: t.language, instrumental: t.instrumental, explicit: t.explicit,
      primaryArtists: t.artists.filter((x) => x.role === "PRIMARY").map((x) => x.artist.displayName),
      featuringArtists: t.artists.filter((x) => x.role === "FEATURING").map((x) => x.artist.displayName),
      remixers: t.artists.filter((x) => x.role === "REMIXER").map((x) => x.artist.displayName),
      composers: byRole(t, "COMPOSER"), lyricists: byRole(t, "LYRICIST"), producers: byRole(t, "PRODUCER"), arrangers: byRole(t, "ARRANGER"),
      performers: byRole(t, "PERFORMER"), vocalists: byRole(t, "VOCALIST"), publishers: byRole(t, "PUBLISHER"), copyrightLine: t.copyrightLine,
      containsAi: t.containsAi, aiRoles: t.aiRoles as TrackSnapshot["aiRoles"], lyrics: t.lyrics, audio,
    };
  });
  return {
    schema: 1, id: r.id, organizationId: r.organizationId, version: r.version, releaseType: r.releaseType, title: r.title,
    titleVersion: r.titleVersion, titleLanguage: r.titleLanguage, upc: r.upc ?? "", catalogNumber: r.catalogNumber,
    label: r.label ? { id: r.label.id, name: r.label.name } : null,
    primaryArtists: r.artists.filter((a) => a.role === "PRIMARY").map((a) => a.artist.displayName),
    featuringArtists: r.artists.filter((a) => a.role === "FEATURING").map((a) => a.artist.displayName),
    copyrightYear: r.copyrightYear, copyrightLine: r.copyrightLine, phonographicYear: r.phonographicYear, phonographicLine: r.phonographicLine,
    productionYear: r.productionYear, primaryGenre: r.primaryGenre, secondaryGenre: r.secondaryGenre, releaseLanguage: r.releaseLanguage,
    explicit: r.explicit, containsAi: r.containsAi, artworkContainsAi: r.artworkContainsAi, originalReleaseDate: toIsoDate(r.originalReleaseDate), digitalReleaseDate: toIsoDate(r.digitalReleaseDate),
    releaseTime: r.releaseTime, releaseTimezone: r.releaseTimezone, preOrderDate: toIsoDate(r.preOrderDate), previouslyReleased: r.previouslyReleased,
    territories: r.territories.map((t) => t.territoryCode).sort(),
    // Store coverage is account-level (set by an administrator); release-level store rules are ignored.
    restrictions: [
      ...r.restrictions.map((x) => ({ kind: x.kind, value: x.value, note: x.note })),
      ...effectiveAccountRestrictions(r),
    ],
    artwork, tracks,
  };
}

export function snapshotHash(s: ReleaseSnapshot): string {
  return sha256Hex(stableStringify(s));
}

export async function loadSnapshot(organizationId: string, releaseId: string, db: Tx | typeof prisma = prisma): Promise<ReleaseSnapshot> {
  const r = await db.release.findFirst({ where: { id: releaseId, organizationId, deletedAt: null }, include: detailInclude });
  if (!r) throw AppError.notFound("Release");
  return snapshotFromDetail(r);
}

// ───────────────────────────── Create / update ─────────────────────────────

async function defaultPartnerId(db: Tx | typeof prisma): Promise<string | null> {
  const p = await db.distributionPartner.findFirst({ where: { key: "zvonko-digital", status: "ACTIVE" }, select: { id: true } });
  return p?.id ?? null;
}

export async function createRelease(ctx: ServiceContext, input: { releaseType: "SINGLE" | "EP" | "ALBUM"; title?: string; labelId?: string | null }) {
  requirePermission(ctx, "release.create");
  assertLabelAllowed(ctx, input.labelId);
  if (ctx.scope.labelIds !== null && !input.labelId) {
    if (ctx.scope.labelIds.length === 1) input.labelId = ctx.scope.labelIds[0]!;
    else throw AppError.validation("Select one of your labels for the new release.");
  }
  return prisma.$transaction(async (tx) => {
    const label = input.labelId ? await tx.label.findFirst({ where: { id: input.labelId, organizationId: orgId(ctx), deletedAt: null } }) : null;
    if (input.labelId && !label) throw AppError.notFound("Label");
    const year = new Date().getUTCFullYear();
    const r = await tx.release.create({
      data: {
        organizationId: orgId(ctx), releaseType: input.releaseType, title: input.title ?? "", labelId: label?.id ?? null,
        partnerId: label?.defaultPartnerId ?? (await defaultPartnerId(tx)),
        copyrightLine: label?.defaultCopyrightLine ?? "", phonographicLine: label?.defaultPhonographicLine ?? "",
        copyrightYear: year, phonographicYear: year, productionYear: year,
        primaryGenre: label?.defaultGenre ?? "",
        createdById: ctx.scope.userId, updatedById: ctx.scope.userId,
        territories: label?.defaultTerritories.length ? { create: label.defaultTerritories.map((t) => ({ territoryCode: t })) } : undefined,
      },
    });
    await tx.track.create({ data: { releaseId: r.id, organizationId: r.organizationId, position: 1, genre: label?.defaultGenre ?? "" } });
    await recomputeDerived(tx, r.id);
    await audit(ctx, { action: "release.create", resourceType: "release", resourceId: r.id, after: { releaseType: r.releaseType, title: r.title, labelId: r.labelId } }, tx);
    return r;
  });
}

/** Moves a release back to DRAFT when its content changes after validation, and marks prepared packages stale. */
async function onContentChanged(tx: Tx, ctx: ServiceContext, releaseId: string, reason: string) {
  await tx.releaseReview.updateMany({
    where: { releaseId, state: { in: ["IN_REVIEW", "APPROVED"] } },
    data: { state: "CHANGES_REQUESTED", revision: { increment: 1 }, decidedById: null, decidedAt: null, note: "" },
  });
  const r = await tx.release.findUniqueOrThrow({ where: { id: releaseId }, select: { status: true } });
  if (r.status === "READY" || r.status === "VALIDATION_FAILED") {
    await tx.release.update({ where: { id: releaseId }, data: { status: "DRAFT" } });
    await audit(ctx, { action: "release.status_change", resourceType: "release", resourceId: releaseId, before: { status: r.status }, after: { status: "DRAFT", reason } }, tx);
  }
  const stale = await tx.delivery.updateMany({
    where: { releaseId, status: { in: ["PREPARING", "PREPARED"] }, stale: false },
    data: { stale: true, staleReason: `Release changed after the package was prepared (${reason}). Prepare the package again.` },
  });
  if (stale.count > 0) {
    await audit(ctx, { action: "delivery.marked_stale", resourceType: "release", resourceId: releaseId, after: { count: stale.count, reason } }, tx);
  }
}

async function assertEditable(ctx: ServiceContext, releaseId: string, db: Tx) {
  const r = await assertReleaseAccess(ctx, releaseId, db);
  if (r.status === "ARCHIVED") throw AppError.conflict("Archived releases cannot be edited.", "release_archived");
  const active = await db.delivery.count({ where: { releaseId, status: { in: ["QUEUED", "UPLOADING"] } } });
  if (active > 0) throw AppError.conflict("A delivery of this release is in progress; editing is locked until it finishes.", "delivery_active");
  return r;
}

export async function updateRelease(ctx: ServiceContext, id: string, input: UpdateReleaseInput) {
  requirePermission(ctx, "release.update");
  return prisma.$transaction(async (tx) => {
    const access = await assertEditable(ctx, id, tx);
    assertVersion(access.version, input.version, "release");
    const before = await tx.release.findUniqueOrThrow({ where: { id } });
    if (input.labelId !== undefined) {
      assertLabelAllowed(ctx, input.labelId);
      if (input.labelId && !(await tx.label.findFirst({ where: { id: input.labelId, organizationId: orgId(ctx), deletedAt: null } }))) throw AppError.notFound("Label");
    }
    if (input.partnerId && !(await tx.distributionPartner.findUnique({ where: { id: input.partnerId } }))) throw AppError.notFound("Distribution partner");
    const d = (v: string | null | undefined) => (v === undefined ? undefined : fromIsoDate(v));
    const data: Prisma.ReleaseUncheckedUpdateInput = {
      releaseType: input.releaseType, title: input.title, titleVersion: input.titleVersion, titleLanguage: input.titleLanguage,
      labelId: input.labelId, partnerId: input.partnerId,
      upc: input.upc === undefined ? undefined : input.upc ? normalizeUpc(input.upc) : null,
      catalogNumber: input.catalogNumber, copyrightYear: input.copyrightYear, copyrightLine: input.copyrightLine,
      phonographicYear: input.phonographicYear, phonographicLine: input.phonographicLine, productionYear: input.productionYear,
      primaryGenre: input.primaryGenre, secondaryGenre: input.secondaryGenre, releaseLanguage: input.releaseLanguage, explicit: input.explicit,
      containsAi: input.containsAi, artworkContainsAi: input.artworkContainsAi,
      originalReleaseDate: d(input.originalReleaseDate), digitalReleaseDate: d(input.digitalReleaseDate), releaseTime: input.releaseTime,
      releaseTimezone: input.releaseTimezone, preOrderDate: d(input.preOrderDate), previouslyReleased: input.previouslyReleased, notes: input.notes,
      version: { increment: 1 }, updatedById: ctx.scope.userId,
    };
    await tx.release.update({ where: { id }, data });
    if (input.primaryArtistIds || input.featuringArtistIds) {
      const ids = [...(input.primaryArtistIds ?? []), ...(input.featuringArtistIds ?? [])];
      const count = await tx.artist.count({ where: { id: { in: ids }, organizationId: orgId(ctx), deletedAt: null } });
      if (count !== new Set(ids).size) throw AppError.validation("One or more artists do not exist in this organization.");
      if (input.primaryArtistIds) {
        await tx.releaseArtist.deleteMany({ where: { releaseId: id, role: "PRIMARY" } });
        await tx.releaseArtist.createMany({ data: input.primaryArtistIds.map((artistId, i) => ({ releaseId: id, artistId, role: "PRIMARY" as const, position: i })) });
      }
      if (input.featuringArtistIds) {
        await tx.releaseArtist.deleteMany({ where: { releaseId: id, role: "FEATURING" } });
        await tx.releaseArtist.createMany({ data: input.featuringArtistIds.map((artistId, i) => ({ releaseId: id, artistId, role: "FEATURING" as const, position: i })) });
      }
    }
    if (input.territories) {
      await tx.releaseTerritory.deleteMany({ where: { releaseId: id } });
      const uniq = [...new Set(input.territories)];
      if (uniq.length) await tx.releaseTerritory.createMany({ data: uniq.map((territoryCode) => ({ releaseId: id, territoryCode })) });
    }
    if (input.restrictions) {
      await tx.releaseDistributionRule.deleteMany({ where: { releaseId: id } });
      const seen = new Set<string>();
      const org = await tx.organization.findUniqueOrThrow({ where: { id: before.organizationId }, select: { storeScope: true } });
      const allowed = new Set<string>(org.storeScope.length ? org.storeScope : ZVONKO_STORES);
      for (const rule of input.restrictions) {
        if (rule.kind !== "OTHER" && (!allowed.has(rule.value) || !(ZVONKO_STORES as readonly string[]).includes(rule.value))) {
          throw AppError.validation("Store outside account scope.");
        }
      }
      const rows = input.restrictions.filter((r) => r.value && !seen.has(`${r.kind}|${r.value}`) && seen.add(`${r.kind}|${r.value}`));
      if (rows.length) await tx.releaseDistributionRule.createMany({ data: rows.map((r) => ({ releaseId: id, kind: r.kind, value: r.value, note: r.note })) });
    }
    await recomputeDerived(tx, id);
    await onContentChanged(tx, ctx, id, "metadata");
    const after = await tx.release.findUniqueOrThrow({ where: { id } });
    const changed = Object.fromEntries(Object.keys(input).filter((k) => k !== "version").map((k) => [k, (after as Record<string, unknown>)[k] ?? (input as Record<string, unknown>)[k]]));
    const prev = Object.fromEntries(Object.keys(changed).map((k) => [k, (before as Record<string, unknown>)[k]]));
    await audit(ctx, { action: "release.update", resourceType: "release", resourceId: id, before: prev, after: changed }, tx);
    return after;
  });
}

/** Recomputes denormalized search text and missing-data flags. */
export async function recomputeDerived(tx: Tx, releaseId: string) {
  const r = await tx.release.findUniqueOrThrow({
    where: { id: releaseId },
    include: {
      label: { select: { name: true } },
      artists: { include: { artist: { select: { displayName: true } } } },
      assets: { where: { isCurrent: true, kind: { in: ["ARTWORK_ORIGINAL", "ARTWORK_DERIVED"] } }, select: { id: true } },
      tracks: { select: { title: true, isrc: true, assets: { where: { isCurrent: true, kind: "AUDIO_ORIGINAL" }, select: { id: true } } } },
    },
  });
  const searchText = [r.title, r.titleVersion, r.label?.name, r.upc, r.catalogNumber, ...r.artists.map((a) => a.artist.displayName), ...r.tracks.map((t) => t.isrc)]
    .filter(Boolean).join(" ").toLowerCase();
  const missingAudio = r.tracks.length === 0 || r.tracks.some((t) => t.assets.length === 0);
  const missingMetadata = !r.title || !r.labelId || !r.upc || r.artists.length === 0 || !r.copyrightLine || !r.phonographicLine || r.tracks.some((t) => !t.title || !t.isrc);
  await tx.release.update({ where: { id: releaseId }, data: { searchText, missingArtwork: r.assets.length === 0, missingAudio, missingMetadata } });
}

// ───────────────────────────── Tracks ─────────────────────────────

async function upsertContributors(tx: Tx, organizationId: string, names: string[]): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const name of names) {
    if (out.has(name)) continue;
    const found = await tx.contributor.findFirst({ where: { organizationId, name, deletedAt: null }, select: { id: true } });
    out.set(name, found?.id ?? (await tx.contributor.create({ data: { organizationId, name }, select: { id: true } })).id);
  }
  return out;
}

async function writeTrackRelations(tx: Tx, ctx: ServiceContext, trackId: string, input: TrackInput) {
  const artistIds = [...input.primaryArtistIds, ...input.featuringArtistIds, ...input.remixerArtistIds];
  if (artistIds.length) {
    const n = await tx.artist.count({ where: { id: { in: artistIds }, organizationId: orgId(ctx), deletedAt: null } });
    if (n !== new Set(artistIds).size) throw AppError.validation("One or more artists do not exist in this organization.");
  }
  await tx.trackArtist.deleteMany({ where: { trackId } });
  const ta = [
    ...input.primaryArtistIds.map((artistId, i) => ({ trackId, artistId, role: "PRIMARY" as const, position: i })),
    ...input.featuringArtistIds.map((artistId, i) => ({ trackId, artistId, role: "FEATURING" as const, position: i })),
    ...input.remixerArtistIds.map((artistId, i) => ({ trackId, artistId, role: "REMIXER" as const, position: i })),
  ];
  if (ta.length) await tx.trackArtist.createMany({ data: ta, skipDuplicates: true });

  // Contributor roles are independent: producers are NEVER copied into composers.
  const roles = [
    ["COMPOSER", input.composers], ["LYRICIST", input.instrumental ? [] : input.lyricists], ["PRODUCER", input.producers],
    ["ARRANGER", input.arrangers], ["PERFORMER", input.performers], ["VOCALIST", input.vocalists ?? []], ["PUBLISHER", input.publishers],
  ] as const;
  const allNames = roles.flatMap(([, n]) => n.map((x) => x.trim()).filter(Boolean));
  const ids = await upsertContributors(tx, orgId(ctx), allNames);
  await tx.trackContributor.deleteMany({ where: { trackId } });
  const tc = roles.flatMap(([role, list]) => [...new Set(list.map((x) => x.trim()).filter(Boolean))].map((n, i) => ({ trackId, contributorId: ids.get(n)!, role, position: i })));
  if (tc.length) await tx.trackContributor.createMany({ data: tc, skipDuplicates: true });
}

export async function addTrack(ctx: ServiceContext, releaseId: string, input: TrackInput) {
  requirePermission(ctx, "release.update");
  return prisma.$transaction(async (tx) => {
    await assertEditable(ctx, releaseId, tx);
    const max = await tx.track.aggregate({ where: { releaseId, discNumber: input.discNumber }, _max: { position: true } });
    const t = await tx.track.create({
      data: {
        releaseId, organizationId: orgId(ctx), discNumber: input.discNumber, position: (max._max.position ?? 0) + 1, title: input.title,
        titleVersion: input.titleVersion, titleLanguage: input.titleLanguage, isrc: input.isrc ? normalizeIsrc(input.isrc) : null, genre: input.genre,
        language: input.language, instrumental: input.instrumental, explicit: input.explicit, copyrightLine: input.copyrightLine, notes: input.notes,
        containsAi: input.containsAi, aiRoles: input.aiRoles, lyrics: input.lyrics,
      },
    });
    await writeTrackRelations(tx, ctx, t.id, input);
    await tx.release.update({ where: { id: releaseId }, data: { version: { increment: 1 }, updatedById: ctx.scope.userId } });
    await recomputeDerived(tx, releaseId);
    await onContentChanged(tx, ctx, releaseId, "track added");
    await audit(ctx, { action: "track.create", resourceType: "track", resourceId: t.id, after: { releaseId, title: t.title, position: t.position } }, tx);
    return t;
  });
}

export async function updateTrack(ctx: ServiceContext, releaseId: string, trackId: string, input: TrackInput) {
  requirePermission(ctx, "release.update");
  return prisma.$transaction(async (tx) => {
    await assertEditable(ctx, releaseId, tx);
    const before = await tx.track.findFirst({ where: { id: trackId, releaseId } });
    if (!before) throw AppError.notFound("Track");
    assertVersion(before.version, input.version, "track");
    const t = await tx.track.update({
      where: { id: trackId },
      data: {
        discNumber: input.discNumber, title: input.title, titleVersion: input.titleVersion, titleLanguage: input.titleLanguage,
        isrc: input.isrc ? normalizeIsrc(input.isrc) : null, genre: input.genre, language: input.language, instrumental: input.instrumental,
        explicit: input.explicit, copyrightLine: input.copyrightLine, notes: input.notes, containsAi: input.containsAi, aiRoles: input.aiRoles, lyrics: input.lyrics, version: { increment: 1 },
      },
    });
    await writeTrackRelations(tx, ctx, trackId, input);
    await tx.release.update({ where: { id: releaseId }, data: { version: { increment: 1 }, updatedById: ctx.scope.userId } });
    await recomputeDerived(tx, releaseId);
    await onContentChanged(tx, ctx, releaseId, "track updated");
    await audit(ctx, {
      action: "track.update", resourceType: "track", resourceId: trackId,
      before: { title: before.title, isrc: before.isrc, instrumental: before.instrumental, genre: before.genre },
      after: { title: t.title, isrc: t.isrc, instrumental: t.instrumental, genre: t.genre, composers: input.composers, lyricists: input.lyricists, producers: input.producers },
    }, tx);
    return t;
  });
}

export async function deleteTrack(ctx: ServiceContext, releaseId: string, trackId: string) {
  requirePermission(ctx, "release.update");
  await prisma.$transaction(async (tx) => {
    await assertEditable(ctx, releaseId, tx);
    const t = await tx.track.findFirst({ where: { id: trackId, releaseId } });
    if (!t) throw AppError.notFound("Track");
    await tx.track.delete({ where: { id: trackId } });
    const rest = await tx.track.findMany({ where: { releaseId, discNumber: t.discNumber }, orderBy: { position: "asc" } });
    for (const [i, x] of rest.entries()) if (x.position !== i + 1) await tx.track.update({ where: { id: x.id }, data: { position: i + 1 } });
    await tx.release.update({ where: { id: releaseId }, data: { version: { increment: 1 } } });
    await recomputeDerived(tx, releaseId);
    await onContentChanged(tx, ctx, releaseId, "track removed");
    await audit(ctx, { action: "track.delete", resourceType: "track", resourceId: trackId, before: { title: t.title, position: t.position } }, tx);
  });
}

export async function reorderTracks(ctx: ServiceContext, releaseId: string, order: { id: string; discNumber: number }[]) {
  requirePermission(ctx, "release.update");
  await prisma.$transaction(async (tx) => {
    await assertEditable(ctx, releaseId, tx);
    const existing = await tx.track.findMany({ where: { releaseId }, select: { id: true } });
    const ids = new Set(existing.map((t) => t.id));
    if (order.length !== ids.size || !order.every((o) => ids.has(o.id))) throw AppError.validation("The new order must contain every track exactly once.");
    const counters = new Map<number, number>();
    for (const o of order) {
      const pos = (counters.get(o.discNumber) ?? 0) + 1;
      counters.set(o.discNumber, pos);
      await tx.track.update({ where: { id: o.id }, data: { discNumber: o.discNumber, position: pos } });
    }
    await tx.release.update({ where: { id: releaseId }, data: { version: { increment: 1 } } });
    await onContentChanged(tx, ctx, releaseId, "track order");
    await audit(ctx, { action: "track.reorder", resourceType: "release", resourceId: releaseId, after: { order: order.map((o) => o.id) } }, tx);
  });
}

// ───────────────────────────── Validation & lifecycle ─────────────────────────────

export async function validateRelease(ctx: ServiceContext, releaseId: string, trigger: "MANUAL" | "AUTO" | "PREPARE" = "MANUAL") {
  requirePermission(ctx, trigger === "AUTO" ? "release.read" : "release.validate");
  await assertReleaseAccess(ctx, releaseId);
  const r = await prisma.release.findUniqueOrThrow({ where: { id: releaseId }, include: detailInclude });
  const snap = snapshotFromDetail(r);
  const { adapter, partner } = await getAdapterForPartner(r.partnerId);
  const rules = await editorRuleSet(partner.id);
  const result = await adapter.validateRelease(snap, { rules, mode: rules.mode, target: { host: "", port: null, username: "", remoteRoot: "/" } });
  return prisma.$transaction(async (tx) => {
    const run = await tx.validationRun.create({
      data: {
        organizationId: r.organizationId, releaseId, partnerKey: partner.key, releaseVersion: r.version, ruleFingerprint: rules.fingerprint(), trigger,
        errorCount: result.errorCount, warningCount: result.warningCount, createdById: ctx.scope.userId,
        issues: { create: result.issues.map((i) => ({ severity: i.severity, code: i.code, field: i.field, level: i.level, trackId: i.trackId, trackPosition: i.trackPosition, message: i.message, source: i.source })) },
      },
      include: { issues: true },
    });
    const current = await tx.release.findUniqueOrThrow({ where: { id: releaseId }, select: { status: true } });
    let next: ReleaseStatus = current.status;
    if (trigger !== "AUTO" && current.status !== "ARCHIVED" && current.status !== "ACTION_REQUIRED") {
      next = result.errorCount > 0 ? "VALIDATION_FAILED" : "READY";
    }
    await tx.release.update({ where: { id: releaseId }, data: { status: next, validationErrors: result.errorCount, validationWarnings: result.warningCount, lastValidatedAt: new Date() } });
    if (next !== current.status) {
      await audit(ctx, { action: "release.status_change", resourceType: "release", resourceId: releaseId, before: { status: current.status }, after: { status: next, validationRunId: run.id } }, tx);
    }
    if (trigger !== "AUTO") await audit(ctx, { action: "release.validate", resourceType: "release", resourceId: releaseId, after: { errors: result.errorCount, warnings: result.warningCount, runId: run.id } }, tx);
    return { run, gates: result.gates, status: next };
  });
}

/** A test-only installation previews its test profile. Preparation and sending always
 * reload the explicitly selected connection and validate against its actual mode. */
export async function editorRuleSet(partnerId: string) {
  const active = await prisma.partnerConnection.findMany({
    where: { partnerId, isActive: true }, select: { environment: true },
  });
  const testOnly = active.length > 0 && active.every(c => c.environment === "TEST");
  return loadRuleSet(partnerId, testOnly ? "TEST" : "PRODUCTION");
}

/** Live validation for the Smart Entry panel — not stored, no status change. */
export async function previewValidation(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "release.read");
  await assertReleaseAccess(ctx, releaseId);
  const r = await prisma.release.findUniqueOrThrow({ where: { id: releaseId }, include: detailInclude });
  const { adapter, partner } = await getAdapterForPartner(r.partnerId);
  const rules = await editorRuleSet(partner.id);
  return adapter.validateRelease(snapshotFromDetail(r), { rules, mode: rules.mode, target: { host: "", port: null, username: "", remoteRoot: "/" } });
}

export async function archiveRelease(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "release.archive");
  await prisma.$transaction(async (tx) => {
    const r = await assertReleaseAccess(ctx, releaseId, tx);
    const active = await tx.delivery.count({ where: { releaseId, status: { in: ["QUEUED", "UPLOADING", "PREPARING"] } } });
    if (active) throw AppError.conflict("A delivery of this release is in progress.", "delivery_active");
    await tx.release.update({ where: { id: releaseId }, data: { status: "ARCHIVED", archivedAt: new Date() } });
    await audit(ctx, { action: "release.archive", resourceType: "release", resourceId: releaseId, before: { status: r.status }, after: { status: "ARCHIVED" } }, tx);
  });
}

export async function unarchiveRelease(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "release.archive");
  await prisma.$transaction(async (tx) => {
    const r = await assertReleaseAccess(ctx, releaseId, tx);
    if (r.status !== "ARCHIVED") return;
    await tx.release.update({ where: { id: releaseId }, data: { status: "DRAFT", archivedAt: null } });
    await audit(ctx, { action: "release.status_change", resourceType: "release", resourceId: releaseId, before: { status: "ARCHIVED" }, after: { status: "DRAFT" } }, tx);
  });
}

/** Only drafts that never reached a partner server can be deleted. */
export async function deleteDraft(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "release.delete_draft");
  await prisma.$transaction(async (tx) => {
    const r = await assertReleaseAccess(ctx, releaseId, tx);
    const deliveries = await tx.delivery.count({ where: { releaseId, status: { in: ["QUEUED", "UPLOADING", "INTERRUPTED", "FAILED", "UPLOADED"] } } });
    if (r.hasBeenDelivered || deliveries > 0) throw AppError.conflict("This release was sent to a partner and cannot be deleted. Archive it instead.", "release_delivered");
    if (r.status !== "DRAFT" && r.status !== "VALIDATION_FAILED") throw AppError.conflict("Only drafts can be deleted.", "not_draft");
    await tx.release.update({ where: { id: releaseId }, data: { deletedAt: new Date() } });
    await audit(ctx, { action: "release.delete_draft", resourceType: "release", resourceId: releaseId, before: { status: r.status } }, tx);
  });
}

export async function duplicateRelease(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "release.create");
  const src = await getRelease(ctx, releaseId);
  return prisma.$transaction(async (tx) => {
    const r = await tx.release.create({
      data: {
        organizationId: src.organizationId, labelId: src.labelId, partnerId: src.partnerId, releaseType: src.releaseType,
        title: `${src.title} (copy)`.trim(), titleVersion: src.titleVersion, titleLanguage: src.titleLanguage,
        upc: null, // identifiers are never duplicated
        catalogNumber: "", copyrightYear: src.copyrightYear, copyrightLine: src.copyrightLine, phonographicYear: src.phonographicYear,
        phonographicLine: src.phonographicLine, productionYear: src.productionYear, primaryGenre: src.primaryGenre, secondaryGenre: src.secondaryGenre,
        releaseLanguage: src.releaseLanguage, explicit: src.explicit, containsAi: src.containsAi, previouslyReleased: src.previouslyReleased,
        createdById: ctx.scope.userId, updatedById: ctx.scope.userId,
        artists: { create: src.artists.map((a) => ({ artistId: a.artistId, role: a.role, position: a.position })) },
        territories: { create: src.territories.map((t) => ({ territoryCode: t.territoryCode })) },
        restrictions: { create: src.restrictions.map((x) => ({ kind: x.kind, value: x.value, note: x.note })) },
      },
    });
    for (const t of src.tracks) {
      await tx.track.create({
        data: {
          releaseId: r.id, organizationId: r.organizationId, discNumber: t.discNumber, position: t.position, title: t.title, titleVersion: t.titleVersion,
          titleLanguage: t.titleLanguage, isrc: null, genre: t.genre, language: t.language, instrumental: t.instrumental, explicit: t.explicit,
          copyrightLine: t.copyrightLine, containsAi: t.containsAi, aiRoles: t.aiRoles, lyrics: t.lyrics,
          artists: { create: t.artists.map((a) => ({ artistId: a.artistId, role: a.role, position: a.position })) },
          contributors: { create: t.contributors.map((c) => ({ contributorId: c.contributorId, role: c.role, position: c.position, sharePercent: c.sharePercent })) },
        },
      });
    }
    await recomputeDerived(tx, r.id);
    await audit(ctx, { action: "release.duplicate", resourceType: "release", resourceId: r.id, after: { sourceId: releaseId } }, tx);
    return r;
  });
}

/** UPC/ISRC duplicate check scoped to the organization; legitimate reuse is a warning, not a block. */
export async function identifierUsage(ctx: ServiceContext, kind: "upc" | "isrc", code: string, excludeReleaseId?: string) {
  requirePermission(ctx, "release.read");
  if (kind === "upc") {
    return prisma.release.findMany({
      where: { organizationId: orgId(ctx), upc: normalizeUpc(code), deletedAt: null, id: excludeReleaseId ? { not: excludeReleaseId } : undefined },
      select: { id: true, title: true, status: true }, take: 5,
    });
  }
  const tracks = await prisma.track.findMany({
    where: { organizationId: orgId(ctx), isrc: normalizeIsrc(code), release: { deletedAt: null, id: excludeReleaseId ? { not: excludeReleaseId } : undefined } },
    select: { id: true, title: true, release: { select: { id: true, title: true, status: true } } }, take: 5,
  });
  return tracks.map((t) => ({ id: t.release.id, title: `${t.release.title} — ${t.title}`, status: t.release.status }));
}

// An explicit release allowlist may narrow the account scope, never expand it.
function effectiveAccountRestrictions(r: ReleaseDetail) {
  const account = accountStoreRestrictions(r.organization?.storeScope ?? []);
  const included = r.restrictions.filter(x => x.kind === "STORE_INCLUDE_ONLY");
  if (!included.length) return account;
  if (account.length && included.some(x => !account.some(a => a.value === x.value))) {
    throw AppError.validation("Store outside account scope.");
  }
  return [];
}
