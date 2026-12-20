import { organizationSchema } from "@ocean/validation";
import { listOrganizations, saveOrganization } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({}, async ({ ctx }) => listOrganizations(ctx));
export const POST = route({ permission: "system.manage", body: organizationSchema }, async ({ ctx, body }) => saveOrganization(ctx, null, body));
