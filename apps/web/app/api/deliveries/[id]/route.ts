import { getDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "delivery.read" }, async ({ ctx, params }) => {
  const d = await getDelivery(ctx, params.id!);
  if (ctx.scope.isSuperAdmin) return d;
  const { id, releaseId, status, mode, ackStatus, stale, createdAt, finishedAt } = d;
  return { id, releaseId, status, mode, ackStatus, stale, createdAt, finishedAt };
});
