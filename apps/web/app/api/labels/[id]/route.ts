import { labelSchema } from "@ocean/validation";
import { getLabel, saveLabel } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "label.read" }, async ({ ctx, params }) => getLabel(ctx, params.id!));
export const PUT = route({ permission: "label.manage", body: labelSchema }, async ({ ctx, params, body }) => saveLabel(ctx, params.id!, body));
