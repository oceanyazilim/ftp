import { z } from "zod";
import { revokeHostKey, verifyHostKey } from "@ocean/services";
import { route } from "@/lib/server/api";

const observed = z.object({ fingerprint: z.string().min(10).max(200), algorithm: z.string().min(3).max(100) });
export const POST = route({
  permission: "partner.manage",
  body: observed.extend({ partnerProvidedFingerprint: z.string().min(10).max(200) })
    .or(observed.extend({ trustPreviousTestKey: z.literal(true) })),
}, async ({ ctx, params, body }) => verifyHostKey(ctx, params.id!, body));

export const DELETE = route({ permission: "partner.manage" }, async ({ ctx, params }) => revokeHostKey(ctx, params.id!));
