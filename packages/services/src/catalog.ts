import { Prisma, prisma } from "@ocean/database";
import { AppError } from "@ocean/shared";
import { assertLabelAllowed, assertVersion, audit, hasPermission, orgId, releaseScopeWhere, requirePermission, type Page, type ServiceContext } from "./core";
import { artistIdsByPrefix, artistScopeWhere, assertUsableLabel, findVisibleArtist, identifierCandidates, labelCounts } from "./catalog-entities";
import { recomputeDerived } from "./releases";

// ───────────────────────────── Artists ─────────────────────────────

export async function listArtists(ctx: ServiceContext, q: { q?: string; page: number; pageSize: number; sort?: string; dir?: "asc" | "desc"; status?: string; labelId?: string }): Promise<Page<unknown>> {
  requirePermission(ctx, "artist.read");
  const term = q.q?.trim();
  const ors: Prisma.ArtistWhereInput[] = [];
  if (term) {
    ors.push({ displayName: { contains: term, mode: "insensitive" } });
    const ids = identifierCandidates(term);
    ors.push({ profiles: { some: { OR: ids.map((v) => ({ identifier: { equals: v, mode: "insensitive" as const } })) } } });
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(term)) ors.push({ id: term.toLowerCase() });
    else {
      const prefixed = await artistIdsByPrefix(ctx, term);
      if (prefixed.length) ors.push({ id: { in: prefixed } });
    }
    ors.push({ primaryLabel: { name: { contains: term, mode: "insensitive" }, deletedAt: null, ...(ctx.scope.labelIds !== null ? { id: { in: ctx.scope.labelIds } } : {}) } });
    ors.push({ releaseArtists: { some: { release: { ...releaseScopeWhere(ctx.scope), label: { name: { contains: term, mode: "insensitive" } } } } } });
    // Deals do not exist yet (Phase 4): a deal search term simply matches nothing extra.
  }
  const and: Prisma.ArtistWhereInput[] = [artistScopeWhere(ctx.scope)];
  if (ors.length) and.push({ OR: ors });
  if (q.status === "ACTIVE" || q.status === "INACTIVE") and.push({ status: q.status });
  if (q.labelId && /^[0-9a-f-]{36}$/i.test(q.labelId)) and.push({ OR: [{ primaryLabelId: q.labelId }, { releaseArtists: { some: { release: { ...releaseScopeWhere(ctx.scope), labelId: q.labelId } } } }] });
  const where: Prisma.ArtistWhereInput = { organizationId: orgId(ctx), deletedAt: null, AND: and };
  const dir = q.dir ?? (q.sort === "createdAt" || q.sort === "updatedAt" || q.sort === "releases" || q.sort === "tracks" ? "desc" : "asc");
  const orderBy: Prisma.ArtistOrderByWithRelationInput =
    q.sort === "createdAt" || q.sort === "updatedAt" || q.sort === "status" ? { [q.sort]: dir }
    : q.sort === "releases" ? { releaseArtists: { _count: dir } }
    : q.sort === "tracks" ? { trackArtists: { _count: dir } }
    : { displayName: dir };
  const scoped = releaseScopeWhere(ctx.scope);
  const [total, rows] = await prisma.$transaction([
    prisma.artist.count({ where }),
    prisma.artist.findMany({
      where, orderBy: [orderBy, { id: "asc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: {
        profiles: { where: { platform: { in: ["SPOTIFY", "APPLE_MUSIC"] } } },
        primaryLabel: { select: { id: true, name: true, deletedAt: true } },
        _count: { select: { releaseArtists: { where: { release: scoped } }, trackArtists: { where: { track: { release: scoped } } } } },
        releaseArtists: { where: { release: scoped }, select: { release: { select: { label: { select: { id: true, name: true } } } } }, take: 50 },
      },
    }),
  ]);
  return {
    total, page: q.page, pageSize: q.pageSize,
    rows: rows.map((a) => {
      const labels = new Map<string, string>();
      const primaryVisible = a.primaryLabel && !a.primaryLabel.deletedAt && (ctx.scope.labelIds === null || ctx.scope.labelIds.includes(a.primaryLabel.id));
      if (primaryVisible) labels.set(a.primaryLabel!.id, a.primaryLabel!.name);
      for (const ra of a.releaseArtists) if (ra.release.label) labels.set(ra.release.label.id, ra.release.label.name);
      return {
        id: a.id, displayName: a.displayName, artistType: a.artistType, country: a.country, hasImage: !!a.imageKey, status: a.status,
        primaryLabel: primaryVisible ? { id: a.primaryLabel!.id, name: a.primaryLabel!.name } : null,
        labels: [...labels.values()], labelRefs: [...labels.entries()].map(([id, name]) => ({ id, name })),
        releases: a._count.releaseArtists, tracks: a._count.trackArtists,
        spotify: a.profiles.find((p) => p.platform === "SPOTIFY")?.identifier ?? null,
        appleMusic: a.profiles.find((p) => p.platform === "APPLE_MUSIC")?.identifier ?? null,
        createdAt: a.createdAt, updatedAt: a.updatedAt,
      };
    }),
  };
}

export async function getArtist(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "artist.read");
  await findVisibleArtist(ctx, id);
  const a = await prisma.artist.findUniqueOrThrow({ where: { id }, include: { profiles: true } });
  const releases = await prisma.release.findMany({
    where: { ...releaseScopeWhere(ctx.scope), artists: { some: { artistId: id } } }, orderBy: { updatedAt: "desc" }, take: 100,
    select: { id: true, title: true, releaseType: true, status: true, deliveryStatus: true, digitalReleaseDate: true, upc: true, label: { select: { name: true } } },
  });
  const legalName = hasPermission(ctx, "artist.legal_name") ? a.legalName : undefined;
  return { ...a, legalName, releases };
}

/** Same-name artists are allowed; matching platform identifiers are reported as possible duplicates. */
export async function possibleArtistMatches(ctx: ServiceContext, input: { displayName: string; profiles: { platform: string; identifier: string }[] }, excludeId?: string) {
  const byId = input.profiles.length
    ? await prisma.artistPlatformProfile.findMany({
      where: { OR: input.profiles.map((p) => ({ platform: p.platform as Prisma.EnumPlatformKindFilter["equals"], identifier: p.identifier })), artist: { organizationId: orgId(ctx), deletedAt: null, id: excludeId ? { not: excludeId } : undefined, ...artistScopeWhere(ctx.scope) } },
      include: { artist: { select: { id: true, displayName: true } } },
    })
    : [];
  const byName = await prisma.artist.findMany({ where: { organizationId: orgId(ctx), deletedAt: null, displayName: { equals: input.displayName, mode: "insensitive" }, id: excludeId ? { not: excludeId } : undefined, ...artistScopeWhere(ctx.scope) }, select: { id: true, displayName: true }, take: 10 });
  return {
    sameIdentifier: byId.map((p) => ({ artistId: p.artist.id, displayName: p.artist.displayName, platform: p.platform, identifier: p.identifier })),
    sameName: byName,
  };
}

type ArtistInput = {
  version?: number; displayName: string; legalName?: string | null; artistType: "PERSON" | "GROUP" | "ORCHESTRA" | "CHOIR" | "OTHER"; country?: string | null; notes?: string | null;
  /** Omitted = unchanged on update. */
  primaryLabelId?: string | null; status?: "ACTIVE" | "INACTIVE";
  profiles: { platform: string; identifier: string; url?: string | null; label?: string | null }[];
};

export async function saveArtist(ctx: ServiceContext, id: string | null, input: ArtistInput) {
  requirePermission(ctx, "artist.manage");
  const canLegal = hasPermission(ctx, "artist.legal_name");
  return prisma.$transaction(async (tx) => {
    if (id) await findVisibleArtist(ctx, id, tx);
    const before = id ? await tx.artist.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null }, include: { profiles: true } }) : null;
    if (id && !before) throw AppError.notFound("Artist");
    if (before) assertVersion(before.version, input.version, "artist");
    if (input.primaryLabelId !== undefined && input.primaryLabelId !== before?.primaryLabelId) await assertUsableLabel(ctx, input.primaryLabelId, tx);
    const data = {
      displayName: input.displayName, artistType: input.artistType, country: input.country ?? null, notes: input.notes ?? null,
      ...(canLegal ? { legalName: input.legalName ?? null } : {}),
      ...(input.primaryLabelId !== undefined ? { primaryLabelId: input.primaryLabelId } : {}),
      ...(input.status ? { status: input.status } : {}),
    };
    const a = before
      ? await tx.artist.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 } } })
      : await tx.artist.create({ data: { ...data, organizationId: orgId(ctx) } });
    await tx.artistPlatformProfile.deleteMany({ where: { artistId: a.id } });
    const seen = new Set<string>();
    const profiles = input.profiles.filter((p) => !seen.has(`${p.platform}|${p.identifier}`) && seen.add(`${p.platform}|${p.identifier}`));
    if (profiles.length) {
      await tx.artistPlatformProfile.createMany({ data: profiles.map((p) => ({ artistId: a.id, platform: p.platform as "SPOTIFY", identifier: p.identifier, url: p.url ?? null, label: p.label ?? null })) });
    }
    if (before && before.displayName !== a.displayName) {
      // Release search text contains artist names.
      const linked = await tx.releaseArtist.findMany({ where: { artistId: a.id }, select: { releaseId: true }, distinct: ["releaseId"] });
      for (const l of linked) await recomputeDerived(tx, l.releaseId);
    }
    await audit(ctx, { action: before ? "artist.update" : "artist.create", resourceType: "artist", resourceId: a.id, before: before ?? undefined, after: { ...data, profiles } }, tx);
    return a;
  });
}

export async function deleteArtist(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "artist.manage");
  await findVisibleArtist(ctx, id);
  const used = await prisma.releaseArtist.count({ where: { artistId: id } }) + await prisma.trackArtist.count({ where: { artistId: id } });
  if (used) throw AppError.conflict("This artist is credited on releases and cannot be deleted.", "artist_in_use");
  const a = await prisma.artist.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null } });
  if (!a) throw AppError.notFound("Artist");
  await prisma.artist.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(ctx, { action: "artist.delete", resourceType: "artist", resourceId: id, before: { displayName: a.displayName } });
}

export async function searchArtists(ctx: ServiceContext, term: string, limit = 15) {
  requirePermission(ctx, "artist.read");
  return prisma.artist.findMany({
    where: { organizationId: orgId(ctx), deletedAt: null, displayName: { contains: term, mode: "insensitive" }, ...artistScopeWhere(ctx.scope) },
    orderBy: { displayName: "asc" }, take: limit,
    select: { id: true, displayName: true, country: true, profiles: { select: { platform: true, identifier: true, url: true }, take: 10 } },
  });
}

// ───────────────────────────── Labels ─────────────────────────────

export async function listLabels(ctx: ServiceContext, q: { q?: string; page: number; pageSize: number; status?: string; sort?: string; dir?: "asc" | "desc" }): Promise<Page<unknown>> {
  requirePermission(ctx, "label.read");
  const term = q.q?.trim();
  const where: Prisma.LabelWhereInput = {
    organizationId: orgId(ctx), deletedAt: null,
    ...(term ? { OR: [{ name: { contains: term, mode: "insensitive" } }, { displayName: { contains: term, mode: "insensitive" } }, { code: { contains: term, mode: "insensitive" } }] } : {}),
    ...(q.status === "ACTIVE" || q.status === "INACTIVE" ? { status: q.status } : {}),
    ...(ctx.scope.labelIds !== null ? { id: { in: ctx.scope.labelIds } } : {}),
  };
  const dir = q.dir ?? (q.sort === "createdAt" || q.sort === "updatedAt" || q.sort === "releases" ? "desc" : "asc");
  const orderBy: Prisma.LabelOrderByWithRelationInput =
    q.sort === "createdAt" || q.sort === "updatedAt" || q.sort === "status" ? { [q.sort]: dir }
    : q.sort === "code" ? { code: { sort: dir, nulls: "last" } }
    : q.sort === "releases" ? { releases: { _count: dir } }
    : { name: dir };
  const [total, rows] = await prisma.$transaction([
    prisma.label.count({ where }),
    prisma.label.findMany({
      where, orderBy: [orderBy, { id: "asc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      include: { _count: { select: { releases: { where: { deletedAt: null } } } } },
    }),
  ]);
  const counts = await labelCounts(ctx, rows.map((l) => l.id));
  return {
    total, page: q.page, pageSize: q.pageSize,
    rows: rows.map((l) => {
      const c = counts.get(l.id) ?? { artists: 0, releases: 0, tracks: 0 };
      return { ...l, hasLogo: !!l.logoKey, artistCount: c.artists, releaseCount: c.releases, trackCount: c.tracks };
    }),
  };
}

export async function allLabels(ctx: ServiceContext) {
  return prisma.label.findMany({
    where: { organizationId: orgId(ctx), deletedAt: null, ...(ctx.scope.labelIds !== null ? { id: { in: ctx.scope.labelIds } } : {}) },
    orderBy: { name: "asc" }, select: { id: true, name: true, status: true },
  });
}

export async function getLabel(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "label.read");
  assertLabelAllowed(ctx, id);
  const l = await prisma.label.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null } });
  if (!l) throw AppError.notFound("Label");
  const [releaseCount, recent] = await Promise.all([
    prisma.release.count({ where: { labelId: id, deletedAt: null } }),
    prisma.release.findMany({ where: { labelId: id, ...releaseScopeWhere(ctx.scope) }, orderBy: { updatedAt: "desc" }, take: 25, select: { id: true, title: true, status: true, deliveryStatus: true, digitalReleaseDate: true, upc: true, releaseType: true } }),
  ]);
  return { ...l, releaseCount, recent };
}

type LabelInput = {
  version?: number; name: string; displayName?: string | null; code?: string | null; defaultCopyrightLine?: string | null; defaultPhonographicLine?: string | null; defaultGenre?: string | null;
  defaultTerritories: string[]; defaultPartnerId?: string | null; contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null;
  status: "ACTIVE" | "INACTIVE"; notes?: string | null;
};

export async function saveLabel(ctx: ServiceContext, id: string | null, input: LabelInput) {
  requirePermission(ctx, "label.manage");
  if (id) assertLabelAllowed(ctx, id);
  else if (ctx.scope.labelIds !== null) throw AppError.forbidden("Label-scoped users cannot create new labels.");
  const { version, ...data } = input;
  try {
    return await prisma.$transaction(async (tx) => {
      const before = id ? await tx.label.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null } }) : null;
      if (id && !before) throw AppError.notFound("Label");
      if (before) assertVersion(before.version, version, "label");
      const l = before
        ? await tx.label.update({ where: { id: before.id }, data: { ...data, version: { increment: 1 } } })
        : await tx.label.create({ data: { ...data, organizationId: orgId(ctx) } });
      await audit(ctx, { action: before ? "label.update" : "label.create", resourceType: "label", resourceId: l.id, before: before ?? undefined, after: data }, tx);
      return l;
    });
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const target = JSON.stringify(e.meta?.target ?? "");
      if (target.includes("code")) throw AppError.conflict("Another label in this workspace already uses this internal identifier.", "label_code_exists");
      throw AppError.conflict("A label with this name already exists in the organization.", "label_exists");
    }
    throw e;
  }
}
