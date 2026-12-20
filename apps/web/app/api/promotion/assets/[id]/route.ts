import { deletePromoAsset } from "@ocean/services";
import { route } from "@/lib/server/api";

export const DELETE = route({ permission: "promotion.manage" }, async ({ ctx, params }) => { await deletePromoAsset(ctx, params.id!); return { ok: true }; });
