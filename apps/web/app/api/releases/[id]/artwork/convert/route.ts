import { z } from "zod";
import { requestArtworkConversion } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Creates a SEPARATE 1400×1400 JPG; only after the user confirmed. The original is never modified. */
export const POST = route({
  permission: "release.update",
  body: z.object({ assetId: z.string().uuid(), background: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(), confirm: z.literal(true) }),
}, async ({ ctx, params, body }) => requestArtworkConversion(ctx, params.id!, body));
