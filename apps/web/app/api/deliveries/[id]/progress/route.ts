import { getProgress } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Polled by the UI. Values are real worker measurements — no simulated progress. */
export const GET = route({ permission: "delivery.read" }, async ({ ctx, params }) => {
  const data = await getProgress(ctx, params.id!);
  if (ctx.scope.isSuperAdmin) return data;
  return { ...data, live: null, items: data.items.map(({ sizeBytes, bytesSent, status }) => ({ sizeBytes, bytesSent, status })) };
});
