import { z } from "zod";
import { completeUpload } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({
  body: z.object({
    title: z.string().trim().max(300).optional(),
    category: z.enum(["CONTRACT", "LICENSE", "LABEL_COPY", "RIGHTS_EVIDENCE", "INVOICE", "OTHER"]).optional(),
    campaignId: z.string().uuid().nullable().optional(),
    releaseId: z.string().uuid().nullable().optional(),
  }),
}, async ({ ctx, params, body }) => completeUpload(ctx, params.id!, body));
