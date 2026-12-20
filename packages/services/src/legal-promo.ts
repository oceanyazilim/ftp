import { Prisma, prisma } from "@ocean/database";
import { AppError, fromIsoDate } from "@ocean/shared";
import { assertVersion, audit, orgId, requirePermission, type Page, type ServiceContext } from "./core";
import { notifyOrg } from "./notifications";

// ───────────────────────────── Rights cases ─────────────────────────────

export async function listRightsCases(ctx: ServiceContext, q: { tab: "pending" | "resolved"; platform?: string; category?: string; action?: string; status?: string; labelId?: string; artistId?: string; deadline?: "overdue" | "7d" | "30d"; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "rights.read");
  const now = new Date();
  const where: Prisma.RightsCaseWhereInput = {
    organizationId: orgId(ctx),
    status: q.status ? (q.status as "OPEN") : q.tab === "resolved" ? { in: ["RESOLVED", "DISMISSED"] } : { notIn: ["RESOLVED", "DISMISSED"] },
    ...(q.platform ? { platform: q.platform as "SPOTIFY" } : {}),
    ...(q.category ? { category: q.category as "OTHER" } : {}),
    ...(q.action ? { action: q.action as "REVIEW" } : {}),
    ...(q.labelId ? { labelId: q.labelId } : {}),
    ...(q.artistId ? { artistId: q.artistId } : {}),
    ...(q.deadline === "overdue" ? { responseDeadline: { lt: now } } : q.deadline ? { responseDeadline: { gte: now, lte: new Date(now.getTime() + (q.deadline === "7d" ? 7 : 30) * 86400000) } } : {}),
    ...(ctx.scope.labelIds !== null ? { OR: [{ labelId: { in: ctx.scope.labelIds } }, { release: { labelId: { in: ctx.scope.labelIds } } }] } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.rightsCase.count({ where }),
    prisma.rightsCase.findMany({ where, orderBy: [{ responseDeadline: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { release: { select: { id: true, title: true } }, _count: { select: { documents: true } } } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

export async function rightsAnalytics(ctx: ServiceContext) {
  requirePermission(ctx, "rights.read");
  const [byPlatform, byCategory, byStatus] = await Promise.all([
    prisma.rightsCase.groupBy({ by: ["platform"], where: { organizationId: orgId(ctx) }, _count: true }),
    prisma.rightsCase.groupBy({ by: ["category"], where: { organizationId: orgId(ctx) }, _count: true }),
    prisma.rightsCase.groupBy({ by: ["status"], where: { organizationId: orgId(ctx) }, _count: true }),
  ]);
  return { byPlatform, byCategory, byStatus };
}

export async function getRightsCase(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "rights.read");
  const c = await prisma.rightsCase.findFirst({
    where: { id, organizationId: orgId(ctx) },
    include: { release: { select: { id: true, title: true, upc: true } }, events: { orderBy: { createdAt: "asc" } }, documents: { orderBy: { createdAt: "desc" } } },
  });
  if (!c) throw AppError.notFound("Rights case");
  const users = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set([...c.events.map((e) => e.createdById), c.assignedToId].filter(Boolean) as string[])] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  return { ...c, userNames: Object.fromEntries(users) };
}

type CaseInput = {
  version?: number; externalClaimId: string; claimant: string; platform: string; category: string; action: string; labelId?: string | null; artistId?: string | null;
  releaseId?: string | null; upc: string; isrc: string; territories: string[]; receivedDate: string; responseDeadline?: string | null; status: string;
  assignedToId?: string | null; notes: string; resolution: string;
};

export async function saveRightsCase(ctx: ServiceContext, id: string | null, input: CaseInput) {
  requirePermission(ctx, "rights.manage");
  if (input.releaseId && !(await prisma.release.findFirst({ where: { id: input.releaseId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Release");
  if (input.assignedToId && !(await prisma.organizationMember.findFirst({ where: { userId: input.assignedToId, organizationId: orgId(ctx) } }))) throw AppError.notFound("User");
  const { version, ...rest } = input;
  const data = {
    ...rest, platform: rest.platform as "OTHER", category: rest.category as "OTHER", action: rest.action as "REVIEW", status: rest.status as "OPEN",
    labelId: rest.labelId ?? null, artistId: rest.artistId ?? null, releaseId: rest.releaseId ?? null, assignedToId: rest.assignedToId ?? null,
    receivedDate: fromIsoDate(rest.receivedDate)!, responseDeadline: fromIsoDate(rest.responseDeadline ?? null),
    resolvedAt: ["RESOLVED", "DISMISSED"].includes(rest.status) ? new Date() : null,
  };
  return prisma.$transaction(async (tx) => {
    const before = id ? await tx.rightsCase.findFirst({ where: { id, organizationId: orgId(ctx) } }) : null;
    if (id && !before) throw AppError.notFound("Rights case");
    if (before) assertVersion(before.version, version, "case");
    let c;
    if (before) {
      c = await tx.rightsCase.update({ where: { id: before.id }, data: { ...data, resolvedAt: data.resolvedAt && before.resolvedAt ? before.resolvedAt : data.resolvedAt, version: { increment: 1 } } });
      if (before.status !== c.status) await tx.rightsCaseEvent.create({ data: { caseId: c.id, type: "STATUS_CHANGE", body: `${before.status} → ${c.status}`, createdById: ctx.scope.userId } });
      if (before.assignedToId !== c.assignedToId) await tx.rightsCaseEvent.create({ data: { caseId: c.id, type: "ASSIGNMENT", body: c.assignedToId ? "Case assigned" : "Assignment removed", createdById: ctx.scope.userId } });
    } else {
      const count = await tx.rightsCase.count({ where: { organizationId: orgId(ctx) } });
      c = await tx.rightsCase.create({ data: { ...data, organizationId: orgId(ctx), caseNumber: `RC-${String(count + 1).padStart(6, "0")}`, createdById: ctx.scope.userId } });
    }
    await audit(ctx, { action: before ? "rights.update" : "rights.create", resourceType: "rights_case", resourceId: c.id, before: before ?? undefined, after: data }, tx);
    return c;
  });
}

export async function addRightsEvent(ctx: ServiceContext, caseId: string, input: { type: "NOTE" | "CORRESPONDENCE_IN" | "CORRESPONDENCE_OUT"; body: string }) {
  requirePermission(ctx, "rights.manage");
  if (!(await prisma.rightsCase.findFirst({ where: { id: caseId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Rights case");
  const e = await prisma.rightsCaseEvent.create({ data: { caseId, type: input.type, body: input.body.slice(0, 20000), createdById: ctx.scope.userId } });
  await audit(ctx, { action: "rights.event", resourceType: "rights_case", resourceId: caseId, after: { type: input.type } });
  return e;
}

/** Maintenance (worker): in-app notifications for approaching deadlines. No email, no automatic disputes. */
export async function notifyRightsDeadlines(): Promise<number> {
  const soon = new Date(Date.now() + 3 * 86400000);
  const cases = await prisma.rightsCase.findMany({ where: { status: { notIn: ["RESOLVED", "DISMISSED"] }, responseDeadline: { not: null, lte: soon } }, select: { id: true, organizationId: true, caseNumber: true, responseDeadline: true, labelId: true, claimant: true } });
  let n = 0;
  for (const c of cases) {
    const day = c.responseDeadline!.toISOString().slice(0, 10);
    n += await notifyOrg(c.organizationId, "rights.read", {
      type: "rights.deadline", title: `Rights case ${c.caseNumber}: response due ${day}`, body: c.claimant, link: `/legal/cases/${c.id}`, dedupeKey: `rights-deadline-${c.id}-${day}`, labelId: c.labelId,
    });
  }
  return n;
}

// ───────────────────────────── Legal documents ─────────────────────────────

export async function listDocuments(ctx: ServiceContext, q: { category?: string; q?: string; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "documents.read");
  const where: Prisma.LegalDocumentWhereInput = { organizationId: orgId(ctx), deletedAt: null, ...(q.category ? { category: q.category as "OTHER" } : {}), ...(q.q ? { title: { contains: q.q, mode: "insensitive" } } : {}) };
  const [total, rows] = await prisma.$transaction([
    prisma.legalDocument.count({ where }),
    prisma.legalDocument.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { release: { select: { id: true, title: true } } } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

export async function deleteDocument(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "documents.manage");
  const d = await prisma.legalDocument.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null } });
  if (!d) throw AppError.notFound("Document");
  await prisma.legalDocument.update({ where: { id }, data: { deletedAt: new Date() } });
  await audit(ctx, { action: "document.delete", resourceType: "legal_document", resourceId: id, before: { title: d.title } });
}

// ───────────────────────────── Promotion ─────────────────────────────

export async function listCampaigns(ctx: ServiceContext, q: { status?: string; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "promotion.read");
  const where: Prisma.PromotionalCampaignWhereInput = { organizationId: orgId(ctx), ...(q.status ? { status: q.status as "PLANNED" } : {}) };
  const [total, rows] = await prisma.$transaction([
    prisma.promotionalCampaign.count({ where }),
    prisma.promotionalCampaign.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { release: { select: { id: true, title: true } }, _count: { select: { assets: true } } } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

type CampaignInput = { releaseId?: string | null; title: string; platform: string; startDate?: string | null; endDate?: string | null; budget?: string | null; currency?: string | null; creativeNotes: string; externalLinks: string[]; status: string };

/**
 * Campaigns are INTERNAL records. Changing the status (e.g. "Start campaign")
 * only updates Ocean Delivery — no advertising platform is contacted.
 */
export async function saveCampaign(ctx: ServiceContext, id: string | null, input: CampaignInput) {
  requirePermission(ctx, "promotion.manage");
  if (input.releaseId && !(await prisma.release.findFirst({ where: { id: input.releaseId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Release");
  if (input.budget && !input.currency) throw AppError.validation("Select a currency for the budget.");
  const data = {
    releaseId: input.releaseId ?? null, title: input.title, platform: input.platform, startDate: fromIsoDate(input.startDate ?? null), endDate: fromIsoDate(input.endDate ?? null),
    budget: input.budget ? new Prisma.Decimal(input.budget) : null, currency: input.currency || null, creativeNotes: input.creativeNotes, externalLinks: input.externalLinks, status: input.status as "PLANNED",
  };
  const before = id ? await prisma.promotionalCampaign.findFirst({ where: { id, organizationId: orgId(ctx) } }) : null;
  if (id && !before) throw AppError.notFound("Campaign");
  const c = before
    ? await prisma.promotionalCampaign.update({ where: { id: before.id }, data })
    : await prisma.promotionalCampaign.create({ data: { ...data, organizationId: orgId(ctx), createdById: ctx.scope.userId } });
  await audit(ctx, { action: before ? "promotion.update" : "promotion.create", resourceType: "campaign", resourceId: c.id, before: before ?? undefined, after: data });
  return c;
}

export async function listPromoAssets(ctx: ServiceContext, q: { campaignId?: string; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "promotion.read");
  const where: Prisma.PromotionalAssetWhereInput = { organizationId: orgId(ctx), ...(q.campaignId ? { campaignId: q.campaignId } : {}) };
  const [total, rows] = await prisma.$transaction([
    prisma.promotionalAsset.count({ where }),
    prisma.promotionalAsset.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { campaign: { select: { id: true, title: true } } } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

export async function deletePromoAsset(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "promotion.manage");
  const a = await prisma.promotionalAsset.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!a) throw AppError.notFound("Asset");
  await prisma.promotionalAsset.delete({ where: { id } });
  await audit(ctx, { action: "promotion.asset_delete", resourceType: "promo_asset", resourceId: id, before: { title: a.title } });
}
