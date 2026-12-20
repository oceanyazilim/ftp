import { z } from "zod";
import { route } from "@/lib/server/api";
import { reviewRelease } from "@ocean/services";

export const POST = route({
  permission: "release.read",
  body: z.object({
    action: z.enum(["submit", "approve", "return"]),
    revision: z.number().int().nonnegative(),
    hash: z.string().regex(/^[0-9a-f]{64}$/),
    note: z.string().trim().max(2000).optional(),
  }),
}, async ({ ctx, params, body }) => reviewRelease(ctx, params.id!, body));
