import { reviewSchema, verifiedBody, review } from "@/lib/server/confirmation";
import { sendDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Data for the confirmation modal (re-checked server-side on POST). */
export const GET = route({ permission: "delivery.read" }, async ({ ctx, params }) => review(ctx, params.id!));

/**
 * Explicit, confirmed send. The body must echo the values the user confirmed;
 * the server re-validates everything before creating the BullMQ job.
 */
export const POST = route({ permission: "delivery.send", body: reviewSchema }, async ({ ctx, params, body }) => {
  const d = await sendDelivery(ctx, params.id!, await verifiedBody(ctx, params.id!, body));
  return { id: d.id, status: d.status };
});
