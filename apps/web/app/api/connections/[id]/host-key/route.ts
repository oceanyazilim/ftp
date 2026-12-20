import { z } from "zod";
import { revokeHostKey, verifyHostKey } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Trust a host key only after comparing it with the fingerprint supplied independently by the partner. */
export const POST = route({
  permission: "partner.manage",
  body: z.object({ fingerprint: z.string().min(10).max(200), algorithm: z.string().min(3).max(100), partnerProvidedFingerprint: z.string().min(10).max(200) }),
}, async ({ ctx, params, body }) => verifyHostKey(ctx, params.id!, body));

export const DELETE = route({ permission: "partner.manage" }, async ({ ctx, params }) => revokeHostKey(ctx, params.id!));
