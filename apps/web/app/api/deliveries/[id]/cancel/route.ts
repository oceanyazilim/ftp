import { cancelDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "delivery.cancel" }, async ({ ctx, params }) => {
  await cancelDelivery(ctx, params.id!);
  return { ok: true };
});
