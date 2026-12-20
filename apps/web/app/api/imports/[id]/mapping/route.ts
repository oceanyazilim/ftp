import { columnMappingSchema } from "@ocean/validation";
import { setImportMapping } from "@ocean/services";
import { route } from "@/lib/server/api";

export const PUT = route({ body: columnMappingSchema }, async ({ ctx, params, body }) => setImportMapping(ctx, params.id!, body.mapping, body.options));
