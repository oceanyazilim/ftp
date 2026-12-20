import { z } from "zod";
import { addRightsEvent } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "rights.manage", body: z.object({ type: z.enum(["NOTE", "CORRESPONDENCE_IN", "CORRESPONDENCE_OUT"]), body: z.string().trim().min(1).max(20000) }) }, async ({ ctx, params, body }) => addRightsEvent(ctx, params.id!, body));
