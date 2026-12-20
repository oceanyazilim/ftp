import { z } from "zod";
import { streamsOverview } from "@ocean/services";
import { route } from "@/lib/server/api";

const q = z.object({
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), granularity: z.enum(["day", "week", "month"]).default("day"),
  territories: z.string().optional(), stores: z.string().optional(), labelId: z.string().uuid().optional(), artistId: z.string().uuid().optional(), releaseId: z.string().uuid().optional(),
});

export const GET = route({ permission: "analytics.read" }, async ({ ctx, req }) => {
  const p = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  return streamsOverview(ctx, { ...p, territories: p.territories?.split(",").filter(Boolean), stores: p.stores?.split(",").filter(Boolean) });
});
