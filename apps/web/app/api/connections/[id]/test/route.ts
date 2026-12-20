import { requestConnectionTest } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "partner.manage" }, async ({ ctx, params }) => requestConnectionTest(ctx, params.id!));
