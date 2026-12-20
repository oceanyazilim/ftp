import { campaignSchema } from "@ocean/validation";
import { listCampaigns, saveCampaign } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "promotion.read" }, async ({ ctx, req }) => listCampaigns(ctx, { ...pageParams(req.nextUrl.searchParams), status: req.nextUrl.searchParams.get("status") ?? undefined }));
export const POST = route({ permission: "promotion.manage", body: campaignSchema }, async ({ ctx, body }) => saveCampaign(ctx, null, body));
