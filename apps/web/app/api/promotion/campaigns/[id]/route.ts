import { campaignSchema } from "@ocean/validation";
import { saveCampaign } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Internal status only: no advertising platform is contacted and no paid campaign is started. */
export const PUT = route({ permission: "promotion.manage", body: campaignSchema }, async ({ ctx, params, body }) => saveCampaign(ctx, params.id!, body));
