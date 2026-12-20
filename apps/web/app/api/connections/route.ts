import { connectionSchema } from "@ocean/validation";
import { listConnections, saveConnection } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "partner.manage" }, async ({ ctx }) => listConnections(ctx));
/** Secrets in the body are encrypted server-side (AES-256-GCM) and never returned. */
export const POST = route({ permission: "partner.manage", body: connectionSchema }, async ({ ctx, body }) => saveConnection(ctx, null, body));
