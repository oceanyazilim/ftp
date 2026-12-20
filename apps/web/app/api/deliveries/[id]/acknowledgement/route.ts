import { acknowledgementSchema } from "@ocean/validation";
import { acknowledgeDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "delivery.acknowledge", body: acknowledgementSchema }, async ({ ctx, params, body }) => {
  await acknowledgeDelivery(ctx, params.id!, body);
  return { ok: true };
});
