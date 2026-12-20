/**
 * Catalog-wide track and media-asset listings (Phase 1: /catalog/tracks and
 * /catalog/assets). Read-only. Every query is scoped to the workspace and to the
 * user's label/artist scope through releaseScopeWhere — a track or asset is only
 * visible when its release is.
 */
import { Prisma, prisma } from "@ocean/database";
import { normalizeIsrc } from "@ocean/metadata";
import { orgId, releaseScopeWhere, requirePermission, type Page, type ServiceContext } from "./core";

// ───────────────────────────── Tracks ─────────────────────────────

export type TrackAudioState = "MISSING" | "INSPECTING" | "VALID" | "INVALID";

export interface CatalogTrackQuery {
  q?: string;
  /** "audio" → no current audio original; "isrc" → no ISRC. */
  missing?: string;
  /** Audio state filter (MISSING | INSPECTING | VALID | INVALID). */
  audio?: string;
  labelId?: string;
  sort?: string;
  dir?: "asc" | "desc";
  page: number;
  pageSize: number;
}

export interface CatalogTrackRow {
  id: string;
  title: string;
  titleVersion: string;
  isrc: string | null;
  genre: string;
  explicit: string;
  artists: { id: string; displayName: string }[];
  release: { id: string; title: string; titleVersion: string; status: string; label: { id: string; name: string } | null };
  audio: { id: string; filename: string; state: TrackAudioState; durationMs: number | null; problems: string[] } | null;
  audioState: TrackAudioState;
  updatedAt: string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURRENT_AUDIO = { isCurrent: true, kind: "AUDIO_ORIGINAL" as const };

function audioStateOf(status: string | null | undefined): TrackAudioState {
  if (!status) return "MISSING";
  if (status === "VALID") return "VALID";
  if (status === "INVALID") return "INVALID";
  return "INSPECTING"; // UPLOADED (queued for inspection) or INSPECTING
}

export function buildTrackFilter(ctx: ServiceContext, q: Partial<CatalogTrackQuery>): Prisma.TrackWhereInput {
  const and: Prisma.TrackWhereInput[] = [{ organizationId: orgId(ctx) }, { release: releaseScopeWhere(ctx.scope) }];
  const term = q.q?.trim();
  if (term) {
    const contains = { contains: term, mode: "insensitive" as const };
    const ors: Prisma.TrackWhereInput[] = [
      { title: contains },
      { titleVersion: contains },
      { artists: { some: { artist: { displayName: contains } } } },
    ];
    const isrc = normalizeIsrc(term);
    if (isrc.length >= 5 && /^[A-Z]{2}[A-Z0-9]/.test(isrc)) ors.push({ isrc: { startsWith: isrc } });
    if (UUID_RE.test(term)) ors.push({ id: term });
    and.push({ OR: ors });
  }
  if (q.missing === "audio") and.push({ assets: { none: CURRENT_AUDIO } });
  if (q.missing === "isrc") and.push({ OR: [{ isrc: null }, { isrc: "" }] });
  switch (q.audio) {
    case "MISSING": and.push({ assets: { none: CURRENT_AUDIO } }); break;
    case "INSPECTING": and.push({ assets: { some: { ...CURRENT_AUDIO, status: { in: ["UPLOADED", "INSPECTING"] } } } }); break;
    case "VALID": and.push({ assets: { some: { ...CURRENT_AUDIO, status: "VALID" } } }); break;
    case "INVALID": and.push({ assets: { some: { ...CURRENT_AUDIO, status: "INVALID" } } }); break;
  }
  if (q.labelId && UUID_RE.test(q.labelId)) and.push({ release: { labelId: q.labelId } });
  return { AND: and };
}

export async function listCatalogTracks(ctx: ServiceContext, q: CatalogTrackQuery): Promise<Page<CatalogTrackRow>> {
  requirePermission(ctx, "release.read");
  const where = buildTrackFilter(ctx, q);
  const dir = q.dir === "asc" ? "asc" : "desc";
  const primary: Prisma.TrackOrderByWithRelationInput =
    q.sort === "title" ? { title: dir } : q.sort === "isrc" ? { isrc: { sort: dir, nulls: "last" } } : { updatedAt: dir };
  const [total, rows] = await prisma.$transaction([
    prisma.track.count({ where }),
    prisma.track.findMany({
      where,
      orderBy: [primary, { id: "asc" }],
      skip: (q.page - 1) * q.pageSize,
      take: q.pageSize,
      select: {
        id: true, title: true, titleVersion: true, isrc: true, genre: true, explicit: true, updatedAt: true,
        artists: { where: { role: "PRIMARY" }, orderBy: { position: "asc" }, select: { artist: { select: { id: true, displayName: true } } } },
        release: { select: { id: true, title: true, titleVersion: true, status: true, label: { select: { id: true, name: true } } } },
        assets: {
          where: CURRENT_AUDIO,
          orderBy: { createdAt: "desc" },
          take: 1,
          select: { id: true, originalFilename: true, status: true, durationMs: true, problems: true },
        },
      },
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    rows: rows.map((r) => {
      const a = r.assets[0];
      const state = audioStateOf(a?.status);
      return {
        id: r.id, title: r.title, titleVersion: r.titleVersion, isrc: r.isrc || null, genre: r.genre, explicit: r.explicit,
        artists: r.artists.map((x) => x.artist),
        release: r.release,
        audio: a ? { id: a.id, filename: a.originalFilename, state, durationMs: a.durationMs, problems: a.problems } : null,
        audioState: state,
        updatedAt: r.updatedAt.toISOString(),
      };
    }),
  };
}

// ───────────────────────────── Assets ─────────────────────────────

export type CatalogAssetType = "artwork" | "audio" | "document";

export interface CatalogAssetQuery {
  q?: string;
  type?: string;
  status?: string;
  /** "all" includes superseded versions; default lists current files only. */
  versions?: string;
  page: number;
  pageSize: number;
}

export interface CatalogAssetRow {
  id: string;
  /** Asset route kind: /api/assets/{source}/{id}. */
  source: "release" | "track";
  kind: string;
  status: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  format: string | null;
  codec: string | null;
  sampleRate: number | null;
  bitDepth: number | null;
  channels: number | null;
  durationMs: number | null;
  problems: string[];
  isCurrent: boolean;
  release: { id: string; title: string; status: string };
  track: { id: string; title: string; position: number; discNumber: number } | null;
  createdAt: string;
}

const KINDS: Record<CatalogAssetType, Prisma.EnumAssetKindFilter["in"]> = {
  artwork: ["ARTWORK_ORIGINAL", "ARTWORK_DERIVED"],
  audio: ["AUDIO_ORIGINAL", "AUDIO_DERIVED"],
  document: ["DOCUMENT"],
};
const STATUSES = ["UPLOADED", "INSPECTING", "VALID", "INVALID"] as const;

function assetFilters(q: Partial<CatalogAssetQuery>) {
  const kinds = q.type && q.type in KINDS ? KINDS[q.type as CatalogAssetType] : undefined;
  const status = STATUSES.find((s) => s === q.status);
  const term = q.q?.trim();
  return {
    kinds,
    common: {
      ...(kinds ? { kind: { in: kinds } } : {}),
      ...(status ? { status } : {}),
      ...(q.versions === "all" ? {} : { isCurrent: true }),
      ...(term ? { originalFilename: { contains: term, mode: "insensitive" as const } } : {}),
    },
  };
}

/**
 * Lists release-level and track-level media in one table, newest first.
 * The two tables are merged by createdAt: ids/timestamps for the first
 * `page × pageSize` rows of each source are read, merged, then only the page's
 * rows are loaded in full.
 */
export async function listCatalogAssets(ctx: ServiceContext, q: CatalogAssetQuery): Promise<Page<CatalogAssetRow>> {
  requirePermission(ctx, "release.read");
  const scope = releaseScopeWhere(ctx.scope);
  const { kinds, common } = assetFilters(q);
  const wantRelease = !kinds || kinds.some((k) => k === "ARTWORK_ORIGINAL" || k === "ARTWORK_DERIVED" || k === "DOCUMENT");
  const wantTrack = !kinds || kinds.some((k) => k === "AUDIO_ORIGINAL" || k === "AUDIO_DERIVED" || k === "DOCUMENT");
  const rWhere: Prisma.ReleaseAssetWhereInput = { organizationId: orgId(ctx), release: scope, ...common };
  const tWhere: Prisma.TrackAssetWhereInput = { organizationId: orgId(ctx), track: { release: scope }, ...common };
  const upto = q.page * q.pageSize;
  const order = [{ createdAt: "desc" as const }, { id: "asc" as const }];

  const [rCount, tCount, rKeys, tKeys] = await Promise.all([
    wantRelease ? prisma.releaseAsset.count({ where: rWhere }) : 0,
    wantTrack ? prisma.trackAsset.count({ where: tWhere }) : 0,
    wantRelease ? prisma.releaseAsset.findMany({ where: rWhere, orderBy: order, take: upto, select: { id: true, createdAt: true } }) : [],
    wantTrack ? prisma.trackAsset.findMany({ where: tWhere, orderBy: order, take: upto, select: { id: true, createdAt: true } }) : [],
  ]);
  const merged = [
    ...rKeys.map((k) => ({ ...k, source: "release" as const })),
    ...tKeys.map((k) => ({ ...k, source: "track" as const })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || a.id.localeCompare(b.id));
  const pageKeys = merged.slice((q.page - 1) * q.pageSize, upto);
  const rIds = pageKeys.filter((k) => k.source === "release").map((k) => k.id);
  const tIds = pageKeys.filter((k) => k.source === "track").map((k) => k.id);

  const [rRows, tRows] = await Promise.all([
    rIds.length ? prisma.releaseAsset.findMany({
      where: { id: { in: rIds }, organizationId: orgId(ctx) },
      select: {
        id: true, kind: true, status: true, originalFilename: true, mimeType: true, sizeBytes: true, format: true, width: true, height: true,
        problems: true, isCurrent: true, createdAt: true, release: { select: { id: true, title: true, status: true } },
      },
    }) : [],
    tIds.length ? prisma.trackAsset.findMany({
      where: { id: { in: tIds }, organizationId: orgId(ctx) },
      select: {
        id: true, kind: true, status: true, originalFilename: true, mimeType: true, sizeBytes: true, container: true, codec: true,
        sampleRate: true, bitDepth: true, channels: true, durationMs: true, problems: true, isCurrent: true, createdAt: true,
        track: { select: { id: true, title: true, position: true, discNumber: true, release: { select: { id: true, title: true, status: true } } } },
      },
    }) : [],
  ]);

  const byId = new Map<string, CatalogAssetRow>();
  for (const a of rRows) {
    byId.set(`release:${a.id}`, {
      id: a.id, source: "release", kind: a.kind, status: a.status, filename: a.originalFilename, mimeType: a.mimeType, sizeBytes: Number(a.sizeBytes),
      width: a.width, height: a.height, format: a.format, codec: null, sampleRate: null, bitDepth: null, channels: null, durationMs: null,
      problems: a.problems, isCurrent: a.isCurrent, release: a.release, track: null, createdAt: a.createdAt.toISOString(),
    });
  }
  for (const a of tRows) {
    byId.set(`track:${a.id}`, {
      id: a.id, source: "track", kind: a.kind, status: a.status, filename: a.originalFilename, mimeType: a.mimeType, sizeBytes: Number(a.sizeBytes),
      width: null, height: null, format: a.container, codec: a.codec, sampleRate: a.sampleRate, bitDepth: a.bitDepth, channels: a.channels,
      durationMs: a.durationMs, problems: a.problems, isCurrent: a.isCurrent, release: a.track.release,
      track: { id: a.track.id, title: a.track.title, position: a.track.position, discNumber: a.track.discNumber }, createdAt: a.createdAt.toISOString(),
    });
  }
  return {
    total: rCount + tCount, page: q.page, pageSize: q.pageSize,
    rows: pageKeys.map((k) => byId.get(`${k.source}:${k.id}`)).filter((r): r is CatalogAssetRow => !!r),
  };
}
