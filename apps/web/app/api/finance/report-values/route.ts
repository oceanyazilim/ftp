import { reportFilterValues } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Distinct values of one field in the imported rows of a period (report wizard "… seç" options). */
export const GET = route({ permission: "finance.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  return reportFilterValues(ctx, { field: sp.get("field") ?? "", periodStart: sp.get("periodStart") ?? "", periodEnd: sp.get("periodEnd") ?? "", q: sp.get("q") ?? undefined });
});
