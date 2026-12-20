import { organizationSchema } from "@ocean/validation";
import { saveOrganization } from "@ocean/services";
import { route } from "@/lib/server/api";

export const PUT = route({ body: organizationSchema }, async ({ ctx, params, body }) => saveOrganization(ctx, params.id!, body));
