/**
 * Authentication & session registry. Passwords are Argon2id hashes; the
 * session cookie (Auth.js JWT) carries only a session id that is checked
 * against the sessions table on EVERY request, so revocation is immediate.
 * Public registration does not exist: users are invited or created by an admin.
 */
import { prisma } from "@ocean/database";
import { ALL_PERMISSIONS, PERMISSIONS, resolveScope, SYSTEM_ROLES, type RoleGrant, type Scope } from "@ocean/auth";
import { dummyVerify, hashIp, hashPassword, hashToken, randomToken, verifyPassword } from "@ocean/security";
import { AppError } from "@ocean/shared";
import { audit } from "./core";

const SESSION_DAYS = Number(process.env.SESSION_MAX_AGE_DAYS || 7);
const IDLE_HOURS = Number(process.env.SESSION_IDLE_HOURS || 12);
const MAX_FAILS_PER_EMAIL = 5;
const MAX_FAILS_PER_IP = 30;
const WINDOW_MIN = 15;
const salt = () => process.env.AUTH_SECRET ?? "";

export interface LoginResult {
  userId: string;
  sessionId: string;
  sessionToken: string;
}

/** Called by the Auth.js Credentials provider. Applies rate limiting and lockout. */
export async function authenticate(email: string, password: string, meta: { ip?: string | null; userAgent?: string | null }): Promise<LoginResult | null> {
  const normalized = email.trim().toLowerCase();
  const emailHash = hashToken(`login:${normalized}`);
  const ipHash = hashIp(meta.ip, salt());
  const since = new Date(Date.now() - WINDOW_MIN * 60 * 1000);
  const [emailFails, ipFails] = await Promise.all([
    prisma.loginAttempt.count({ where: { emailHash, success: false, createdAt: { gte: since } } }),
    ipHash ? prisma.loginAttempt.count({ where: { ipHash, success: false, createdAt: { gte: since } } }) : Promise.resolve(0),
  ]);
  if (emailFails >= MAX_FAILS_PER_EMAIL || ipFails >= MAX_FAILS_PER_IP) {
    await prisma.loginAttempt.create({ data: { emailHash, ipHash, success: false } });
    await audit(null, { action: "auth.login_rate_limited", resourceType: "user", organizationId: null, result: "DENIED", after: { emailHash: emailHash.slice(0, 12) } });
    return null;
  }
  const user = await prisma.user.findUnique({ where: { email: normalized } });
  if (!user || !user.passwordHash || user.status !== "ACTIVE" || user.deletedAt) {
    await dummyVerify(password);
    await prisma.loginAttempt.create({ data: { emailHash, ipHash, success: false } });
    await audit(null, { action: "auth.login_failed", resourceType: "user", organizationId: null, result: "FAILURE", after: { reason: "unknown_or_inactive" } });
    return null;
  }
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    await prisma.loginAttempt.create({ data: { emailHash, ipHash, success: false } });
    await audit(null, { action: "auth.login_failed", resourceType: "user", resourceId: user.id, organizationId: null, result: "DENIED", after: { reason: "locked" } });
    return null;
  }
  if (!(await verifyPassword(user.passwordHash, password))) {
    const fails = user.failedLoginCount + 1;
    await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: fails, lockedUntil: fails >= 10 ? new Date(Date.now() + 30 * 60 * 1000) : null } });
    await prisma.loginAttempt.create({ data: { emailHash, ipHash, success: false } });
    await audit(null, { action: "auth.login_failed", resourceType: "user", resourceId: user.id, organizationId: null, result: "FAILURE", after: { reason: "bad_password", fails } });
    return null;
  }
  const sessionToken = randomToken(32);
  const session = await prisma.session.create({
    data: { userId: user.id, sessionToken: hashToken(sessionToken), expires: new Date(Date.now() + SESSION_DAYS * 86400 * 1000), ipHash, userAgent: meta.userAgent?.slice(0, 300) ?? null },
  });
  await prisma.user.update({ where: { id: user.id }, data: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } });
  await prisma.loginAttempt.create({ data: { emailHash, ipHash, success: true } });
  await audit(null, { action: "auth.login", resourceType: "user", resourceId: user.id, organizationId: null, after: { sessionId: session.id } });
  return { userId: user.id, sessionId: session.id, sessionToken };
}

export interface SessionUser {
  id: string;
  email: string;
  displayName: string;
  sessionId: string;
}

/** Validates a session id from the JWT against the registry (revocation, expiry, idle timeout). */
export async function validateSession(sessionId: string, userId: string): Promise<SessionUser | null> {
  const s = await prisma.session.findUnique({ where: { id: sessionId }, include: { user: true } });
  if (!s || s.userId !== userId || s.revokedAt || s.expires < new Date()) return null;
  if (s.lastSeenAt < new Date(Date.now() - IDLE_HOURS * 3600 * 1000)) {
    await prisma.session.update({ where: { id: s.id }, data: { revokedAt: new Date(), revokedReason: "idle_timeout" } });
    return null;
  }
  if (s.user.status !== "ACTIVE" || s.user.deletedAt) return null;
  if (s.lastSeenAt < new Date(Date.now() - 5 * 60 * 1000)) await prisma.session.update({ where: { id: s.id }, data: { lastSeenAt: new Date() } });
  return { id: s.user.id, email: s.user.email, displayName: s.user.displayName, sessionId: s.id };
}

export async function revokeSession(sessionId: string, reason: string, actorId?: string) {
  await prisma.session.updateMany({ where: { id: sessionId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
  await audit(null, { action: "auth.session_revoked", resourceType: "session", resourceId: sessionId, organizationId: null, after: { reason, actorId } });
}

export async function revokeAllSessions(userId: string, reason: string, exceptSessionId?: string) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null, id: exceptSessionId ? { not: exceptSessionId } : undefined }, data: { revokedAt: new Date(), revokedReason: reason } });
}

export async function listSessions(userId: string) {
  return prisma.session.findMany({ where: { userId, revokedAt: null, expires: { gt: new Date() } }, orderBy: { lastSeenAt: "desc" }, select: { id: true, createdAt: true, lastSeenAt: true, userAgent: true, expires: true } });
}

/** Organizations the user can act in, and the resolved scope in the active one. */
export async function resolveUserContext(userId: string, requestedOrgId: string | null): Promise<{ organizations: { id: string; name: string; accountNumber: string }[]; scope: Scope | null }> {
  const grants = await prisma.userRole.findMany({ where: { userId }, include: { role: { include: { permissions: { include: { permission: true } } } } } });
  const isSuper = grants.some((g) => g.role.key === "SUPER_ADMIN" && g.organizationId === null);
  const organizations = await prisma.organization.findMany({
    where: { deletedAt: null, status: "ACTIVE", ...(isSuper ? {} : { members: { some: { userId } } }) },
    orderBy: { name: "asc" }, select: { id: true, name: true, accountNumber: true },
  });
  const pref = await prisma.userPreference.findUnique({ where: { userId } });
  const active = organizations.find((o) => o.id === requestedOrgId) ?? organizations.find((o) => o.id === pref?.activeOrganizationId) ?? organizations[0] ?? null;
  if (!active) return { organizations, scope: null };
  const g: RoleGrant[] = grants.map((x) => ({ roleKey: x.role.key, organizationId: x.organizationId, labelId: x.labelId, artistId: x.artistId, permissions: x.role.permissions.map((p) => p.permission.key) }));
  return { organizations, scope: resolveScope(userId, active.id, g) };
}

export async function changePassword(userId: string, sessionId: string, current: string, next: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  if (!u.passwordHash || !(await verifyPassword(u.passwordHash, current))) throw new AppError("bad_password", "The current password is incorrect.", 422);
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: await hashPassword(next), passwordChangedAt: new Date() } });
  await revokeAllSessions(userId, "password_changed", sessionId);
  await audit(null, { action: "auth.password_changed", resourceType: "user", resourceId: userId, organizationId: null });
}

// ───────────────────────────── Bootstrap / seed (idempotent) ─────────────────────────────

/** Seeds permissions and system roles. Never touches users or business data. */
export async function seedRolesAndPermissions() {
  for (const [key, description] of Object.entries(PERMISSIONS)) {
    await prisma.permission.upsert({ where: { key }, create: { key, description }, update: { description } });
  }
  const perms = new Map((await prisma.permission.findMany()).map((p) => [p.key, p.id]));
  for (const [key, def] of Object.entries(SYSTEM_ROLES)) {
    const existing = await prisma.role.findUnique({ where: { key } });
    const role = existing ?? (await prisma.role.create({ data: { key, name: def.name, description: def.description, isGlobal: def.global } }));
    if (!existing) {
      await prisma.rolePermission.createMany({ data: def.permissions.map((p) => ({ roleId: role.id, permissionId: perms.get(p)! })), skipDuplicates: true });
    } else if (key === "SUPER_ADMIN") {
      // Super admin always holds every permission (new permissions are added on upgrade).
      await prisma.rolePermission.createMany({ data: ALL_PERMISSIONS.map((p) => ({ roleId: role.id, permissionId: perms.get(p)! })), skipDuplicates: true });
    }
  }
}

/**
 * Secure first-administrator bootstrap. Refuses to run if any super admin
 * exists. The password is supplied by the operator (never hard-coded).
 */
export async function bootstrapAdmin(input: { email: string; displayName: string; password: string; organizationName: string; organizationSlug: string }) {
  await seedRolesAndPermissions();
  const superRole = await prisma.role.findUniqueOrThrow({ where: { key: "SUPER_ADMIN" } });
  const existing = await prisma.userRole.count({ where: { roleId: superRole.id } });
  if (existing > 0) throw new AppError("already_bootstrapped", "A Super Administrator already exists. Bootstrap refused.", 409);
  const passwordHash = await hashPassword(input.password);
  return prisma.$transaction(async (tx) => {
    const org = await tx.organization.upsert({
      where: { slug: input.organizationSlug },
      create: { name: input.organizationName, slug: input.organizationSlug, accountNumber: await nextAccountNumber(tx) },
      update: {},
    });
    const user = await tx.user.create({ data: { email: input.email.toLowerCase(), displayName: input.displayName, passwordHash, status: "ACTIVE", passwordChangedAt: new Date() } });
    await tx.organizationMember.create({ data: { organizationId: org.id, userId: user.id } });
    await tx.userRole.create({ data: { userId: user.id, roleId: superRole.id, organizationId: null } });
    await tx.userPreference.create({ data: { userId: user.id, activeOrganizationId: org.id } });
    await audit(null, { action: "system.bootstrap_admin", resourceType: "user", resourceId: user.id, organizationId: org.id, after: { email: user.email, organization: org.slug } }, tx);
    return { userId: user.id, organizationId: org.id };
  });
}

export async function nextAccountNumber(tx: Pick<typeof prisma, "organization"> = prisma): Promise<string> {
  const count = await tx.organization.count();
  for (let i = count + 100001; ; i++) {
    const candidate = `OD-${i}`;
    if (!(await tx.organization.findUnique({ where: { accountNumber: candidate } }))) return candidate;
  }
}
