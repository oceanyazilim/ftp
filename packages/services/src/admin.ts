import { Prisma, prisma } from "@ocean/database";
import { PERMISSIONS, SYSTEM_ROLES } from "@ocean/auth";
import { hashPassword, hashToken, randomToken } from "@ocean/security";
import { AppError } from "@ocean/shared";
import { ZVONKO_STORES } from "@ocean/metadata";
import { audit, orgId, requirePermission, type Page, type ServiceContext } from "./core";
import { nextAccountNumber, revokeAllSessions } from "./identity";
import { notifyOrg } from "./notifications";

// ───────────────────────────── Organizations ─────────────────────────────

export async function listOrganizations(ctx: ServiceContext) {
  requirePermission(ctx, ctx.scope.isSuperAdmin ? "system.manage" : "organization.manage");
  return prisma.organization.findMany({
    where: { deletedAt: null, ...(ctx.scope.isSuperAdmin ? {} : { id: orgId(ctx) }) },
    orderBy: { name: "asc" },
    include: { _count: { select: { members: true, labels: true, releases: true } } },
  });
}

/** Store scope of an account (platform administrators only). Empty = all eligible stores. */
export async function setOrganizationStoreScope(ctx: ServiceContext, id: string, stores: string[]) {
  requirePermission(ctx, "system.manage");
  const known = new Set(ZVONKO_STORES as readonly string[]);
  const unknown = stores.filter((s) => !known.has(s));
  if (unknown.length) throw AppError.validation(`Unknown store: ${unknown[0]}`);
  const unique = [...new Set(stores)].sort();
  const storeScope = unique.length === known.size ? [] : unique;
  const before = await prisma.organization.findUniqueOrThrow({ where: { id }, select: { storeScope: true } });
  const after = await prisma.organization.update({ where: { id }, data: { storeScope }, select: { id: true, storeScope: true } });
  await audit(ctx, { action: "organization.store_scope", resourceType: "organization", resourceId: id, before, after: { storeScope } });
  return after;
}

export async function saveOrganization(ctx: ServiceContext, id: string | null, input: { name: string; slug: string; storageQuotaGb?: number | null }) {
  if (!id || id !== orgId(ctx)) requirePermission(ctx, "system.manage");
  else requirePermission(ctx, "organization.manage");
  const data = { name: input.name, slug: input.slug, storageQuotaBytes: input.storageQuotaGb ? BigInt(input.storageQuotaGb) * 1024n ** 3n : null };
  try {
    const before = id ? await prisma.organization.findUnique({ where: { id } }) : null;
    const org = id
      ? await prisma.organization.update({ where: { id }, data: ctx.scope.isSuperAdmin ? data : { name: input.name } })
      : await prisma.organization.create({ data: { ...data, accountNumber: await nextAccountNumber() } });
    await audit(ctx, { action: id ? "organization.update" : "organization.create", resourceType: "organization", resourceId: org.id, organizationId: org.id, before, after: data });
    return org;
  } catch (e) {
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") throw AppError.conflict("This slug is already used.", "slug_exists");
    throw e;
  }
}

// ───────────────────────────── Users & roles ─────────────────────────────

export async function listUsers(ctx: ServiceContext, q: { q?: string; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "users.manage");
  const where: Prisma.UserWhereInput = {
    deletedAt: null, memberships: { some: { organizationId: orgId(ctx) } },
    ...(q.q ? { OR: [{ email: { contains: q.q, mode: "insensitive" } }, { displayName: { contains: q.q, mode: "insensitive" } }] } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.user.count({ where }),
    prisma.user.findMany({
      where, orderBy: { displayName: "asc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      select: {
        id: true, email: true, displayName: true, status: true, lastLoginAt: true, createdAt: true, lockedUntil: true,
        roles: { where: { OR: [{ organizationId: orgId(ctx) }, { organizationId: null }] }, select: { id: true, role: { select: { key: true, name: true } }, label: { select: { id: true, name: true } }, artist: { select: { id: true, displayName: true } }, organizationId: true } },
      },
    }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

export async function listRoles() {
  return prisma.role.findMany({ orderBy: { name: "asc" }, include: { permissions: { include: { permission: true } } } });
}

function assertCanGrant(ctx: ServiceContext, roleKey: string) {
  if (roleKey === "SUPER_ADMIN" && !ctx.scope.isSuperAdmin) throw AppError.forbidden("Only a Super Administrator can grant this role.");
  if (!(roleKey in SYSTEM_ROLES)) throw AppError.validation("Unknown role.");
}

/**
 * Invites a user (or adds an existing user to the organization). Returns a
 * one-time invitation link; no email is sent automatically.
 */
export async function inviteUser(ctx: ServiceContext, input: { email: string; displayName: string; roleKey: string; labelId?: string | null; artistId?: string | null }, appUrl: string) {
  requirePermission(ctx, "users.manage");
  assertCanGrant(ctx, input.roleKey);
  const role = await prisma.role.findUniqueOrThrow({ where: { key: input.roleKey } });
  if (input.labelId && !(await prisma.label.findFirst({ where: { id: input.labelId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Label");
  if (input.artistId && !(await prisma.artist.findFirst({ where: { id: input.artistId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Artist");
  const token = randomToken(32);
  const result = await prisma.$transaction(async (tx) => {
    let user = await tx.user.findUnique({ where: { email: input.email } });
    if (!user) user = await tx.user.create({ data: { email: input.email, displayName: input.displayName, status: "INVITED" } });
    await tx.organizationMember.upsert({ where: { organizationId_userId: { organizationId: orgId(ctx), userId: user.id } }, create: { organizationId: orgId(ctx), userId: user.id }, update: {} });
    const existing = await tx.userRole.findFirst({ where: { userId: user.id, roleId: role.id, organizationId: role.isGlobal ? null : orgId(ctx), labelId: input.labelId ?? null, artistId: input.artistId ?? null } });
    if (!existing) {
      await tx.userRole.create({ data: { userId: user.id, roleId: role.id, organizationId: role.isGlobal ? null : orgId(ctx), labelId: input.labelId ?? null, artistId: input.artistId ?? null, createdById: ctx.scope.userId } });
    }
    let link: string | null = null;
    if (user.status === "INVITED") {
      await tx.invitation.create({ data: { email: input.email, organizationId: orgId(ctx), roleId: role.id, labelId: input.labelId ?? null, tokenHash: hashToken(token), invitedById: ctx.scope.userId, expiresAt: new Date(Date.now() + 7 * 86400 * 1000) } });
      link = `${appUrl.replace(/\/$/, "")}/invite/${token}`;
    }
    await audit(ctx, { action: "user.invite", resourceType: "user", resourceId: user.id, after: { email: input.email, role: input.roleKey, labelId: input.labelId ?? null, artistId: input.artistId ?? null } }, tx);
    await audit(ctx, { action: "permission.grant", resourceType: "user", resourceId: user.id, after: { role: input.roleKey, labelId: input.labelId ?? null } }, tx);
    return { userId: user.id, invitationLink: link };
  });
  await notifyOrg(orgId(ctx), "users.manage", { type: "user.invited", title: `User invited: ${input.email}`, link: "/admin/users" });
  return result;
}

export async function acceptInvitation(token: string, password: string, displayName?: string) {
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(token) } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) throw new AppError("invitation_invalid", "This invitation is invalid or has expired.", 410);
  const passwordHash = await hashPassword(password);
  await prisma.$transaction(async (tx) => {
    const user = await tx.user.findUniqueOrThrow({ where: { email: inv.email } });
    await tx.user.update({ where: { id: user.id }, data: { passwordHash, status: "ACTIVE", passwordChangedAt: new Date(), ...(displayName ? { displayName } : {}) } });
    await tx.invitation.update({ where: { id: inv.id }, data: { acceptedAt: new Date() } });
    await tx.userPreference.upsert({ where: { userId: user.id }, create: { userId: user.id, activeOrganizationId: inv.organizationId }, update: {} });
    await audit(null, { action: "user.invitation_accepted", resourceType: "user", resourceId: user.id, organizationId: inv.organizationId }, tx);
  });
}

export async function invitationInfo(token: string) {
  const inv = await prisma.invitation.findUnique({ where: { tokenHash: hashToken(token) }, include: { organization: { select: { name: true } } } });
  if (!inv || inv.acceptedAt || inv.revokedAt || inv.expiresAt < new Date()) return null;
  return { email: inv.email, organization: inv.organization.name };
}

export async function revokeGrant(ctx: ServiceContext, grantId: string) {
  requirePermission(ctx, "users.manage");
  const g = await prisma.userRole.findFirst({ where: { id: grantId, OR: [{ organizationId: orgId(ctx) }, { organizationId: null }] }, include: { role: true } });
  if (!g) throw AppError.notFound("Role grant");
  assertCanGrant(ctx, g.role.key);
  if (g.userId === ctx.scope.userId && (g.role.key === "SUPER_ADMIN" || g.role.key === "ORG_ADMIN")) throw AppError.conflict("You cannot remove your own administrator role.", "self_demotion");
  await prisma.userRole.delete({ where: { id: grantId } });
  await audit(ctx, { action: "permission.revoke", resourceType: "user", resourceId: g.userId, before: { role: g.role.key, labelId: g.labelId, artistId: g.artistId } });
}

export async function setUserStatus(ctx: ServiceContext, userId: string, status: "ACTIVE" | "DISABLED") {
  requirePermission(ctx, "users.manage");
  if (userId === ctx.scope.userId) throw AppError.conflict("You cannot change your own status.", "self_status");
  const member = await prisma.organizationMember.findUnique({ where: { organizationId_userId: { organizationId: orgId(ctx), userId } } });
  if (!member) throw AppError.notFound("User");
  const target = await prisma.userRole.findFirst({ where: { userId, role: { key: "SUPER_ADMIN" } } });
  if (target && !ctx.scope.isSuperAdmin) throw AppError.forbidden();
  await prisma.user.update({ where: { id: userId }, data: { status, ...(status === "ACTIVE" ? { failedLoginCount: 0, lockedUntil: null } : {}) } });
  if (status === "DISABLED") await revokeAllSessions(userId, "user_disabled");
  await audit(ctx, { action: status === "DISABLED" ? "user.disable" : "user.enable", resourceType: "user", resourceId: userId });
}

/** Admin-created user with an initial password (alternative to invitations). */
export async function createUserWithPassword(ctx: ServiceContext, input: { email: string; displayName: string; roleKey: string; labelId?: string | null; password: string }) {
  requirePermission(ctx, "users.manage");
  assertCanGrant(ctx, input.roleKey);
  if (await prisma.user.findUnique({ where: { email: input.email } })) throw AppError.conflict("A user with this email already exists. Use 'Invite' to add them to this organization.", "user_exists");
  const role = await prisma.role.findUniqueOrThrow({ where: { key: input.roleKey } });
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.create({ data: { email: input.email, displayName: input.displayName, passwordHash, status: "ACTIVE", passwordChangedAt: new Date() } });
    await tx.organizationMember.create({ data: { organizationId: orgId(ctx), userId: user.id } });
    await tx.userRole.create({ data: { userId: user.id, roleId: role.id, organizationId: role.isGlobal ? null : orgId(ctx), labelId: input.labelId ?? null, createdById: ctx.scope.userId } });
    await tx.userPreference.create({ data: { userId: user.id, activeOrganizationId: orgId(ctx) } });
    await audit(ctx, { action: "user.create", resourceType: "user", resourceId: user.id, after: { email: user.email, role: input.roleKey } }, tx);
    return { userId: user.id };
  });
}

/** Edits the permissions of a role (granular permissions are data, not code). */
export async function setRolePermissions(ctx: ServiceContext, roleId: string, permissionKeys: string[]) {
  requirePermission(ctx, "system.manage");
  const role = await prisma.role.findUniqueOrThrow({ where: { id: roleId }, include: { permissions: { include: { permission: true } } } });
  if (role.key === "SUPER_ADMIN") throw AppError.conflict("Super Administrator permissions cannot be reduced.", "role_locked");
  const valid = permissionKeys.filter((k) => k in PERMISSIONS);
  const perms = await prisma.permission.findMany({ where: { key: { in: valid } } });
  await prisma.$transaction([
    prisma.rolePermission.deleteMany({ where: { roleId } }),
    prisma.rolePermission.createMany({ data: perms.map((p) => ({ roleId, permissionId: p.id })) }),
  ]);
  await audit(ctx, { action: "permission.role_update", resourceType: "role", resourceId: roleId, organizationId: null, before: role.permissions.map((p) => p.permission.key), after: valid });
}

// ───────────────────────────── Audit log ─────────────────────────────

export async function listAuditLogs(ctx: ServiceContext, q: { page: number; pageSize: number; action?: string; resourceType?: string; actorId?: string; resourceId?: string; result?: string }): Promise<Page<unknown>> {
  requirePermission(ctx, "audit.read");
  const where: Prisma.AuditLogWhereInput = {
    ...(ctx.scope.isSuperAdmin ? { OR: [{ organizationId: orgId(ctx) }, { organizationId: null }] } : { organizationId: orgId(ctx) }),
    ...(q.action ? { action: { startsWith: q.action } } : {}),
    ...(q.resourceType ? { resourceType: q.resourceType } : {}),
    ...(q.actorId ? { actorId: q.actorId } : {}),
    ...(q.resourceId ? { resourceId: q.resourceId } : {}),
    ...(q.result ? { result: q.result as "SUCCESS" } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, orderBy: { timestamp: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  const actors = new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.actorId).filter(Boolean) as string[])] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  return { total, page: q.page, pageSize: q.pageSize, rows: rows.map((r) => ({ ...r, actorName: r.actorId ? actors.get(r.actorId) ?? r.actorId : "system" })) };
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
  const s = await prisma.systemSetting.findUnique({ where: { key } });
  return (s?.value as T) ?? fallback;
}

export async function setSetting(ctx: ServiceContext, key: string, value: unknown) {
  requirePermission(ctx, "system.manage");
  const before = await prisma.systemSetting.findUnique({ where: { key } });
  await prisma.systemSetting.upsert({ where: { key }, create: { key, value: value as Prisma.InputJsonValue, updatedById: ctx.scope.userId }, update: { value: value as Prisma.InputJsonValue, updatedById: ctx.scope.userId } });
  await audit(ctx, { action: "system.setting", resourceType: "setting", resourceId: key, organizationId: null, before: before?.value, after: value });
}

export async function updatePreferences(ctx: ServiceContext, input: { displayName?: string; locale?: string; timezone?: string; tableDensity?: string; sidebarCollapsed?: boolean }) {
  if (input.timezone) {
    try {
      new Intl.DateTimeFormat("en", { timeZone: input.timezone });
    } catch {
      throw AppError.validation("Unknown timezone.");
    }
  }
  const { displayName, ...prefs } = input;
  if (displayName) await prisma.user.update({ where: { id: ctx.scope.userId }, data: { displayName } });
  await prisma.userPreference.upsert({ where: { userId: ctx.scope.userId }, create: { userId: ctx.scope.userId, ...prefs }, update: prefs });
}

export async function setActiveOrganization(userId: string, organizationId: string) {
  await prisma.userPreference.upsert({ where: { userId }, create: { userId, activeOrganizationId: organizationId }, update: { activeOrganizationId: organizationId } });
}
