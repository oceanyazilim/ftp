import { prepareDeliverySchema } from "@ocean/validation";
import { prepareDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Prepares the immutable package (worker). Opens NO network connection. */
export const POST = route({ permission: "release.prepare", body: prepareDeliverySchema }, async ({ ctx, params, body }) => {
  const { id, status } = await prepareDelivery(ctx, params.id!, body);
  return { id, status };
});
