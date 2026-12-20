import { z } from "zod";
import { userInviteSchema } from "@ocean/validation";
import { createUserWithPassword, inviteUser, listUsers } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";
import { appUrl } from "@/lib/server/env";

export const GET = route({ permission: "users.manage" }, async ({ ctx, req }) => listUsers(ctx, { q: req.nextUrl.searchParams.get("q") ?? undefined, ...pageParams(req.nextUrl.searchParams) }));

/** Invite (one-time link, no email is sent automatically) or create with an initial password. */
export const POST = route({ permission: "users.manage", body: userInviteSchema.extend({ password: z.string().min(12).max(256).optional() }) }, async ({ ctx, body }) => {
  if (body.password) return createUserWithPassword(ctx, { ...body, password: body.password });
  return inviteUser(ctx, body, appUrl());
});
