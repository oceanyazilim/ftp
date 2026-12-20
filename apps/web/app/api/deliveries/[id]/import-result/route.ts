import { checkImportResult } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "delivery.acknowledge" }, async ({ ctx, params }) => checkImportResult(ctx, params.id!));
