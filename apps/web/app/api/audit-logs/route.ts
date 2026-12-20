import { listAuditLogs } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "audit.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  return listAuditLogs(ctx, { ...pageParams(sp), action: sp.get("action") ?? undefined, resourceType: sp.get("resourceType") ?? undefined, result: sp.get("result") ?? undefined, resourceId: sp.get("resourceId") ?? undefined });
});
