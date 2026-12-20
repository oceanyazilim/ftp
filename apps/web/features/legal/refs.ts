import "server-only";
import { prisma } from "@ocean/database";
import { allLabels, type ServiceContext } from "@ocean/services";

export async function legalRefs(ctx: ServiceContext) {
  const org = ctx.scope.organizationId;
  const [labels, artists, releases, users] = await Promise.all([
    allLabels(ctx),
    prisma.artist.findMany({ where: { organizationId: org, deletedAt: null }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 1000 }),
    prisma.release.findMany({ where: { organizationId: org, deletedAt: null }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 1000 }),
    prisma.user.findMany({ where: { memberships: { some: { organizationId: org } }, status: "ACTIVE" }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" } }),
  ]);
  return { labels, artists, releases, users };
}
