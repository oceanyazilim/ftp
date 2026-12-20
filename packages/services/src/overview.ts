import { prisma } from "@ocean/database";
import { getStaging } from "@ocean/storage";
import { orgId, releaseScopeWhere, hasPermission, requirePermission, type ServiceContext } from "./core";

export async function overview(ctx: ServiceContext) {
  requirePermission(ctx, "release.read");
  const base = releaseScopeWhere(ctx.scope);
  const today = new Date(new Date().toISOString().slice(0, 10));
  const [total, drafts, actionRequired, ready, awaitingAck, openRights, recent, upcoming, pending, deadlines, activity] = await Promise.all([
    prisma.release.count({ where: { ...base, status: { not: "ARCHIVED" } } }),
    prisma.release.count({ where: { ...base, status: { in: ["DRAFT", "VALIDATION_FAILED"] } } }),
    prisma.release.count({ where: { ...base, status: "ACTION_REQUIRED" } }),
    prisma.release.count({ where: { ...base, status: "READY" } }),
    prisma.release.count({ where: { ...base, ackStatus: "PENDING" } }),
    hasPermission(ctx, "rights.read") ? prisma.rightsCase.count({ where: { organizationId: orgId(ctx), status: { notIn: ["RESOLVED", "DISMISSED"] } } }) : Promise.resolve(null),
    prisma.release.findMany({ where: { ...base, status: { not: "ARCHIVED" } }, orderBy: { updatedAt: "desc" }, take: 8, select: { id: true, title: true, status: true, deliveryStatus: true, ackStatus: true, updatedAt: true, releaseType: true, label: { select: { name: true } }, artists: { where: { role: "PRIMARY" }, select: { artist: { select: { displayName: true } } } } } }),
    prisma.release.findMany({ where: { ...base, status: { not: "ARCHIVED" }, digitalReleaseDate: { gte: today } }, orderBy: { digitalReleaseDate: "asc" }, take: 8, select: { id: true, title: true, status: true, deliveryStatus: true, digitalReleaseDate: true, label: { select: { name: true } } } }),
    hasPermission(ctx, "delivery.read")
      ? prisma.delivery.findMany({ where: { organizationId: orgId(ctx), release: base, status: { in: ["PREPARING", "PREPARED", "QUEUED", "UPLOADING", "INTERRUPTED", "FAILED"] } }, orderBy: { createdAt: "desc" }, take: 8, select: { id: true, status: true, mode: true, createdAt: true, stale: true, release: { select: { id: true, title: true } } } })
      : Promise.resolve([]),
    hasPermission(ctx, "rights.read")
      ? prisma.rightsCase.findMany({ where: { organizationId: orgId(ctx), status: { notIn: ["RESOLVED", "DISMISSED"] }, responseDeadline: { not: null } }, orderBy: { responseDeadline: "asc" }, take: 6, select: { id: true, caseNumber: true, claimant: true, platform: true, responseDeadline: true } })
      : Promise.resolve([]),
    prisma.auditLog.findMany({ where: { organizationId: orgId(ctx), result: "SUCCESS", resourceType: { in: ["release", "delivery", "track", "rights_case"] } }, orderBy: { timestamp: "desc" }, take: 10, select: { eventId: true, action: true, resourceType: true, resourceId: true, timestamp: true, actorId: true } }),
  ]);
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: activity.map((a) => a.actorId).filter(Boolean) as string[] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  const hasAnalytics = hasPermission(ctx, "analytics.read") ? (await prisma.analyticsDailyRecord.count({ where: { organizationId: orgId(ctx) } })) > 0 : false;
  return {
    counts: { total, drafts, actionRequired, ready, awaitingAck, openRights },
    recent, upcoming, pending, deadlines, hasAnalytics,
    activity: activity.map((a) => ({ ...a, actor: a.actorId ? actors.get(a.actorId) ?? "—" : "system" })),
  };
}

/** Maintenance: audit retention (configurable, min 30 days) and expired upload cleanup. */
export async function runAuditRetention(days: number): Promise<number> {
  const r = await prisma.$queryRaw<{ n: number }[]>`SELECT ocean_audit_retention(${days}::int) AS n`;
  return Number(r[0]?.n ?? 0);
}

export async function cleanupUploadSessions(): Promise<number> {
  const expired = await prisma.uploadSession.findMany({ where: { status: "OPEN", expiresAt: { lt: new Date() } }, take: 500 });
  for (const s of expired) {
    await getStaging().delete(s.stagingKey).catch(() => undefined);
    await prisma.uploadSession.update({ where: { id: s.id }, data: { status: "EXPIRED" } });
  }
  return expired.length;
}

/** Restore check: reports database asset references whose storage object is missing. */
export async function findMissingAssets(limit = 1000) {
  const { getStorage } = await import("@ocean/storage");
  const storage = getStorage();
  const missing: { table: string; id: string; key: string }[] = [];
  const check = async (table: string, rows: { id: string; storageKey: string }[]) => {
    for (const r of rows) if (!(await storage.stat(r.storageKey))) missing.push({ table, id: r.id, key: r.storageKey });
  };
  await check("release_assets", await prisma.releaseAsset.findMany({ where: { isCurrent: true }, select: { id: true, storageKey: true }, take: limit }));
  await check("track_assets", await prisma.trackAsset.findMany({ where: { isCurrent: true }, select: { id: true, storageKey: true }, take: limit }));
  await check("delivery_items", await prisma.deliveryItem.findMany({ select: { id: true, storageKey: true }, take: limit }));
  await check("legal_documents", await prisma.legalDocument.findMany({ where: { deletedAt: null }, select: { id: true, storageKey: true }, take: limit }));
  await check("rights_case_documents", await prisma.rightsCaseDocument.findMany({ select: { id: true, storageKey: true }, take: limit }));
  return missing;
}
