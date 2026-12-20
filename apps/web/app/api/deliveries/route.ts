import { listDeliveries } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "delivery.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  return listDeliveries(ctx, { ...pageParams(sp), status: sp.get("status") ?? undefined, ack: sp.get("ack") ?? undefined, q: sp.get("q") ?? undefined });
});
