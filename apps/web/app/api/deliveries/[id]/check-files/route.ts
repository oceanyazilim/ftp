import { checkExcelFiles } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "delivery.acknowledge" }, async ({ ctx, params }) =>
  checkExcelFiles(ctx, params.id!));
