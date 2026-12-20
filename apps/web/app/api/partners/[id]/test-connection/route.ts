import { z } from "zod";
import { requestConnectionTest } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Runs in the worker: reads the host key, authenticates only if the key is verified. Never uploads or deletes. */
export const POST = route({ permission: "partner.manage", body: z.object({ connectionId: z.string().uuid() }) }, async ({ ctx, body }) => requestConnectionTest(ctx, body.connectionId));
