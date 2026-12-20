import { rightsCaseSchema } from "@ocean/validation";
import { getRightsCase, saveRightsCase } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "rights.read" }, async ({ ctx, params }) => getRightsCase(ctx, params.id!));
export const PUT = route({ permission: "rights.manage", body: rightsCaseSchema }, async ({ ctx, params, body }) => saveRightsCase(ctx, params.id!, body));
