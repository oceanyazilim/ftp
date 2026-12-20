import { cookies } from "next/headers";
import { z } from "zod";
import { AppError } from "@ocean/shared";
import { setActiveOrganization } from "@ocean/services";
import { route } from "@/lib/server/api";
import { ORG_COOKIE } from "@/lib/server/session";
import { appUrl } from "@/lib/server/env";

/** Switches the active organization. Membership is verified server-side. */
export const POST = route({ body: z.object({ organizationId: z.string().uuid() }) }, async ({ session, body }) => {
  if (!session.organizations.some((o) => o.id === body.organizationId)) throw AppError.forbidden("You are not a member of this organization.");
  (await cookies()).set(ORG_COOKIE, body.organizationId, { httpOnly: true, sameSite: "lax", secure: appUrl().startsWith("https://"), path: "/" });
  await setActiveOrganization(session.user.id, body.organizationId);
  return { ok: true };
});
