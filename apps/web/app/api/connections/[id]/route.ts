import { connectionSchema } from "@ocean/validation";
import { getConnection, saveConnection } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "partner.manage" }, async ({ ctx, params }) => getConnection(ctx, params.id!));
export const PUT = route({ permission: "partner.manage", body: connectionSchema }, async ({ ctx, params, body }) => saveConnection(ctx, params.id!, body));
