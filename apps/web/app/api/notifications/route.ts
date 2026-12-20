import { z } from "zod";
import { listNotifications, markNotificationsRead } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({}, async ({ ctx }) => listNotifications(ctx));
export const POST = route({ body: z.object({ ids: z.union([z.literal("all"), z.array(z.string().uuid()).max(200)]) }) }, async ({ ctx, body }) => {
  await markNotificationsRead(ctx, body.ids);
  return { ok: true };
});
