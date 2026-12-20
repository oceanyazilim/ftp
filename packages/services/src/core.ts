/**
 * Service context, authorization and audit helpers. Every domain service
 * receives a ServiceContext whose organization scope was resolved SERVER-SIDE
 * from the session — client-supplied organization ids are never trusted.
 */
import { Prisma, prisma, type Tx } from "@ocean/database";
import { can, type Permission, type Scope } from "@ocean/auth";
import { AppError, sanitizeForAudit } from "@ocean/shared";

export interface ServiceContext {
  scope: Scope;
  requestId: string;
  ipHash?: string | null;
}

export function requirePermission(ctx: ServiceContext, ...perms: Permission[]): void {
  for (const p of perms) {
    if (!can(ctx.scope, p)) throw AppError.forbidden();
  }
}

export function hasPermission(ctx: ServiceContext, p: Permission): boolean {
  return can(ctx.scope, p);
}

export function orgId(ctx: ServiceContext): string {
  return ctx.scope.organizationId;
}

/**
 * Release visibility filter. Label-scoped and artist-scoped grants combine
 * with OR (a user sees releases of their labels OR featuring their artists).
 */
export function releaseScopeWhere(scope: Scope): Prisma.ReleaseWhereInput {
  const base: Prisma.ReleaseWhereInput = { organizationId: scope.organizationId, deletedAt: null };
  const ors: Prisma.ReleaseWhereInput[] = [];
  if (scope.labelIds !== null) ors.push({ labelId: { in: scope.labelIds } });
  if (scope.artistIds !== null) ors.push({ artists: { some: { artistId: { in: scope.artistIds } } } });
  if (scope.labelIds === null && scope.artistIds === null) return base;
  if (ors.length === 0) return { ...base, id: { in: [] } };
  return { ...base, OR: ors };
}

export async function assertReleaseAccess(ctx: ServiceContext, releaseId: string, db: Tx | typeof prisma = prisma) {
  const r = await db.release.findFirst({ where: { id: releaseId, ...releaseScopeWhere(ctx.scope) }, select: { id: true, labelId: true, version: true, status: true, hasBeenDelivered: true } });
  if (!r) throw AppError.notFound("Release");
  return r;
}

export function assertLabelAllowed(ctx: ServiceContext, labelId: string | null | undefined): void {
  if (!labelId) return;
  if (ctx.scope.labelIds !== null && !ctx.scope.labelIds.includes(labelId)) throw AppError.forbidden("You do not have access to this label.");
}

export interface AuditInput {
  action: string;
  resourceType: string;
  resourceId?: string | null;
  before?: unknown;
  after?: unknown;
  result?: "SUCCESS" | "FAILURE" | "DENIED";
  organizationId?: string | null;
}

/** Writes an immutable audit record. Credential values are dropped by sanitizeForAudit. */
export async function audit(ctx: ServiceContext | null, input: AuditInput, db: Tx | typeof prisma = prisma): Promise<void> {
  await db.auditLog.create({
    data: {
      organizationId: input.organizationId !== undefined ? input.organizationId : ctx?.scope.organizationId ?? null,
      actorId: ctx?.scope.userId ?? null,
      action: input.action,
      resourceType: input.resourceType,
      resourceId: input.resourceId ?? null,
      sanitizedBefore: input.before === undefined ? Prisma.JsonNull : (sanitizeForAudit(input.before) as Prisma.InputJsonValue),
      sanitizedAfter: input.after === undefined ? Prisma.JsonNull : (sanitizeForAudit(input.after) as Prisma.InputJsonValue),
      requestId: ctx?.requestId ?? null,
      result: input.result ?? "SUCCESS",
      ipHash: ctx?.ipHash ?? null,
    },
  });
}

/** Records a denied access attempt without throwing. */
export async function auditDenied(ctx: ServiceContext, action: string, resourceType: string, resourceId?: string): Promise<void> {
  await audit(ctx, { action, resourceType, resourceId, result: "DENIED" }).catch(() => undefined);
}

/** Optimistic concurrency guard: throws 409 when the row changed meanwhile. */
export function assertVersion(current: number, expected: number | undefined, what = "record"): void {
  if (expected !== undefined && current !== expected) {
    throw AppError.conflict(`This ${what} was changed by someone else. Reload and try again.`, "version_conflict");
  }
}

export interface Page<T> {
  rows: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** JSON-safe conversion (BigInt → number when safe else string, Decimal → string, Date → ISO). */
export function toJson<T>(value: T): unknown {
  return JSON.parse(JSON.stringify(value, (_k, v) => {
    if (typeof v === "bigint") return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
    if (v && typeof v === "object" && typeof (v as { toFixed?: unknown }).toFixed === "function" && "d" in v && "e" in v) return String(v);
    return v;
  }));
}
