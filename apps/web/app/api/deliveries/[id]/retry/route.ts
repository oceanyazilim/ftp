import { reviewSchema, verifiedBody } from "@/lib/server/confirmation";
import { sendDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Resume/retry an interrupted or failed delivery — same explicit confirmation as a first send. */
export const POST = route({ permission: "delivery.retry", body: reviewSchema }, async ({ ctx, params, body }) => {
  const d = await sendDelivery(ctx, params.id!, await verifiedBody(ctx, params.id!, body));
  return { id: d.id, status: d.status };
});
