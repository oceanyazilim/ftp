import { z } from "zod";
import { identifierUsage } from "@ocean/services";
import { route } from "@/lib/server/api";

const q = z.object({ kind: z.enum(["upc", "isrc"]), code: z.string().min(3).max(20), exclude: z.string().uuid().optional() });

export const GET = route({ permission: "release.read" }, async ({ ctx, req }) => {
  const p = q.parse(Object.fromEntries(req.nextUrl.searchParams));
  return identifierUsage(ctx, p.kind, p.code, p.exclude);
});
