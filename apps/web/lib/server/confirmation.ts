import { z } from "zod";
import { createHmac, timingSafeEqual } from "node:crypto";
import { getSendConfirmation, type ServiceContext } from "@ocean/services";
import { sendDeliverySchema } from "@ocean/validation";
import { AppError } from "@ocean/shared";

type Review = Awaited<ReturnType<typeof getSendConfirmation>>;
export const reviewSchema = sendDeliverySchema.omit({ expected: true }).extend({
  review: z.string().regex(/^[a-f0-9]{64}$/),
}).or(sendDeliverySchema);

function expected(c: Review) {
  return { upc: c.upc, remoteDir: c.remoteFolder, ruleFingerprint: c.ruleFingerprint,
    totalBytes: c.totalBytes, hostKeyFingerprint: c.hostKeyFingerprint };
}

// Bind confirmation to the user, destination and immutable package without returning routing data.
function sign(ctx: ServiceContext, c: Review) {
  const key = process.env.AUTH_SECRET;
  if (!key) throw new Error("Missing signing key");
  return createHmac("sha256", key).update(JSON.stringify(["review-v1", ctx.scope.userId,
    c.deliveryId, c.mode, c.targetHost, c.targetPort, c.releaseTitle, c.artist, c.label,
    c.trackCount, c.isRedelivery, c.storeReview, expected(c)])).digest("hex");
}

export async function review(ctx: ServiceContext, id: string) {
  const c = await getSendConfirmation(ctx, id);
  if (ctx.scope.isSuperAdmin) return c;
  const { deliveryId, status, mode, releaseTitle, artist, label, upc, trackCount, totalBytes, canSend, isRedelivery } = c;
  return { deliveryId, status, mode, releaseTitle, artist, label, upc, trackCount, totalBytes, canSend, isRedelivery,
    storeReview: c.storeReview,
    blockers: canSend ? [] : ["Distribution unavailable"], review: sign(ctx, c) };
}

export async function verifiedBody(ctx: ServiceContext, id: string, body: ReturnType<typeof reviewSchema.parse>) {
  if ("expected" in body && ctx.scope.isSuperAdmin) return body;
  const c = await getSendConfirmation(ctx, id);
  if (!("review" in body) || !timingSafeEqual(Buffer.from(body.review), Buffer.from(sign(ctx, c)))) throw AppError.conflict("Review the release again.", "review_changed");
  return { confirm: body.confirm, idempotencyKey: body.idempotencyKey, expected: expected(c) };
}
