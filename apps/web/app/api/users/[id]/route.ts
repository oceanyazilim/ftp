import { z } from "zod";
import { inviteUser, setUserStatus } from "@ocean/services";
import { prisma } from "@ocean/database";
import { AppError } from "@ocean/shared";
import { route } from "@/lib/server/api";
import { appUrl } from "@/lib/server/env";

export const PATCH = route({ permission: "users.manage", body: z.object({ status: z.enum(["ACTIVE", "DISABLED"]) }) }, async ({ ctx, params, body }) => {
  await setUserStatus(ctx, params.id!, body.status);
  return { ok: true };
});

/** Adds a role grant to an existing member. */
export const POST = route({ permission: "users.manage", body: z.object({ roleKey: z.string(), labelId: z.string().uuid().nullable().optional(), artistId: z.string().uuid().nullable().optional() }) }, async ({ ctx, params, body }) => {
  const u = await prisma.user.findFirst({ where: { id: params.id!, memberships: { some: { organizationId: ctx.scope.organizationId } } } });
  if (!u) throw AppError.notFound("User");
  return inviteUser(ctx, { email: u.email, displayName: u.displayName, ...body }, appUrl());
});
