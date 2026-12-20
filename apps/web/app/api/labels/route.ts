import { labelSchema } from "@ocean/validation";
import { listLabels, saveLabel } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "label.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  const dir = sp.get("dir");
  return listLabels(ctx, { q: sp.get("q") ?? undefined, status: sp.get("status") ?? undefined, sort: sp.get("sort") ?? undefined, dir: dir === "asc" || dir === "desc" ? dir : undefined, ...pageParams(sp) });
});
export const POST = route({ permission: "label.manage", body: labelSchema }, async ({ ctx, body }) => saveLabel(ctx, null, body));
