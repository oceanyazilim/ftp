import "server-only";
import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getServerSession } from "next-auth";
import { prisma } from "@ocean/database";
import { can, type Permission } from "@ocean/auth";
import { resolveUserContext, validateSession, type ServiceContext, type SessionUser } from "@ocean/services";
import { hashIp } from "@ocean/security";
import { authOptions } from "./auth-options";
import { assertEnv } from "./env";

export const ORG_COOKIE = "od.org";

export interface AppSession {
  user: SessionUser;
  ctx: ServiceContext;
  organizations: { id: string; name: string; accountNumber: string }[];
  organization: { id: string; name: string; accountNumber: string };
  prefs: { locale: string; timezone: string; tableDensity: string; sidebarCollapsed: boolean };
}

/** Resolves the authenticated session and the server-side organization scope. Cached per request. */
export const getAppSession = cache(async (): Promise<AppSession | null> => {
  assertEnv();
  const s = (await getServerSession(authOptions)) as { uid?: string; sid?: string } | null;
  if (!s?.uid || !s.sid) return null;
  const user = await validateSession(s.sid, s.uid);
  if (!user) return null;
  const requestedOrg = (await cookies()).get(ORG_COOKIE)?.value ?? null;
  const { organizations, scope } = await resolveUserContext(user.id, requestedOrg);
  if (!scope) return null;
  const organization = organizations.find((o) => o.id === scope.organizationId)!;
  const h = await headers();
  const ip = (h.get("x-forwarded-for") ?? "").split(",")[0]?.trim() || h.get("x-real-ip");
  const pref = await prisma.userPreference.findUnique({ where: { userId: user.id } });
  return {
    user, organizations, organization,
    ctx: { scope, requestId: h.get("x-request-id") ?? crypto.randomUUID(), ipHash: hashIp(ip, process.env.AUTH_SECRET ?? "") },
    prefs: { locale: pref?.locale ?? "en", timezone: pref?.timezone ?? "UTC", tableDensity: pref?.tableDensity ?? "standard", sidebarCollapsed: pref?.sidebarCollapsed ?? false },
  };
});

/** For pages: redirects to /login when not authenticated, and enforces a permission server-side. */
export async function requirePage(permission?: Permission): Promise<AppSession> {
  const s = await getAppSession();
  if (!s) redirect("/login");
  if (permission && !can(s.ctx.scope, permission)) redirect("/forbidden");
  return s;
}

export function permitted(s: AppSession, p: Permission): boolean {
  return can(s.ctx.scope, p);
}
