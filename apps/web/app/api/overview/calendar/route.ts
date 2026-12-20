import { z } from "zod";
import { releaseCalendar } from "@ocean/services";
import { route } from "@/lib/server/api";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const q = z.object({
  from: day,
  to: day,
  artistId: z.string().uuid().optional(),
  labelId: z.string().uuid().optional(),
  partnerId: z.string().uuid().optional(),
  status: z.string().regex(/^[A-Z_,]+$/).optional(),
}).refine((v) => v.from <= v.to && Date.parse(v.to) - Date.parse(v.from) <= 62 * 86400000, { message: "Range must be ascending and at most 62 days." });

/** Releases with a digital release date in [from, to], scoped to the workspace and the user's label/artist scope. */
export const GET = route({ permission: "release.read" }, async ({ ctx, req }) => {
  const p = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  return { releases: await releaseCalendar(ctx, p) };
});
