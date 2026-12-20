import { z } from "zod";
import { proposeDefaultSplit } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Creates a DRAFT default split proposal; never replaces an approved contract split. */
export const POST = route({ permission: "finance.splits", body: z.object({ labelId: z.string().uuid(), artistShare: z.string().regex(/^\d{1,3}(\.\d{1,6})?$/).default("50") }) }, async ({ ctx, body }) => proposeDefaultSplit(ctx, body.labelId, body.artistShare));
