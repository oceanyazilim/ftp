import { rightsCaseSchema } from "@ocean/validation";
import { listRightsCases, saveRightsCase } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "rights.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  return listRightsCases(ctx, { tab: sp.get("tab") === "resolved" ? "resolved" : "pending", ...pageParams(sp), platform: sp.get("platform") ?? undefined, status: sp.get("status") ?? undefined });
});
/** Manual case entry. No automatic disputes or emails are sent to any platform. */
export const POST = route({ permission: "rights.manage", body: rightsCaseSchema }, async ({ ctx, body }) => saveRightsCase(ctx, null, body));
