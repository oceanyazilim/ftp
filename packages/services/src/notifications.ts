import { prisma, type Tx } from "@ocean/database";
import type { Permission } from "@ocean/auth";
import type { ServiceContext } from "./core";

export type NotificationType =
  | "release.review"
  | "release.validation_failed" | "delivery.package_ready" | "delivery.uploaded" | "delivery.failed" | "delivery.ack_required"
  | "delivery.rejected" | "rights.deadline" | "finance.imported" | "user.invited" | "security.event" | "import.completed";

/**
 * Creates in-app notifications for every member of the organization who holds
 * `permission` (respecting label scope when labelId is given). External email /
 * webhooks are not sent — they are disabled by default.
 */
export async function notifyOrg(
  organizationId: string,
  permission: Permission,
  n: { type: NotificationType; title: string; body?: string; link?: string; dedupeKey?: string; labelId?: string | null },
  db: Tx | typeof prisma = prisma,
): Promise<number> {
  const grants = await db.userRole.findMany({
    where: {
      OR: [{ organizationId }, { organizationId: null }],
      role: { permissions: { some: { permission: { key: permission } } } },
      user: { status: "ACTIVE", deletedAt: null },
    },
    select: { userId: true, labelId: true, organizationId: true, user: { select: { memberships: { where: { organizationId }, select: { id: true } } } } },
  });
  const users = new Set<string>();
  for (const g of grants) {
    if (g.organizationId === null && g.user.memberships.length === 0) continue; // global admin not a member of this org
    if (n.labelId && g.labelId && g.labelId !== n.labelId) continue;
    users.add(g.userId);
  }
  let created = 0;
  for (const userId of users) {
    try {
      await db.notification.create({
        data: { userId, organizationId, type: n.type, title: n.title, body: n.body ?? "", link: n.link ?? null, dedupeKey: n.dedupeKey ? `${n.dedupeKey}` : null },
      });
      created++;
    } catch {
      /* duplicate dedupeKey — already notified */
    }
  }
  return created;
}

export async function listNotifications(ctx: ServiceContext, limit = 30) {
  const [items, unread] = await Promise.all([
    prisma.notification.findMany({
      where: { userId: ctx.scope.userId, OR: [{ organizationId: ctx.scope.organizationId }, { organizationId: null }] },
      orderBy: { createdAt: "desc" },
      take: limit,
    }),
    prisma.notification.count({ where: { userId: ctx.scope.userId, readAt: null, OR: [{ organizationId: ctx.scope.organizationId }, { organizationId: null }] } }),
  ]);
  return { items, unread };
}

export async function markNotificationsRead(ctx: ServiceContext, ids: string[] | "all") {
  await prisma.notification.updateMany({
    where: { userId: ctx.scope.userId, readAt: null, ...(ids === "all" ? {} : { id: { in: ids } }) },
    data: { readAt: new Date() },
  });
}
