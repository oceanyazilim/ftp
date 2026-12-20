import { splitSchema } from "@ocean/validation";
import { listSplits, saveSplit } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "finance.read" }, async ({ ctx, req }) => listSplits(ctx, { ...pageParams(req.nextUrl.searchParams), level: req.nextUrl.searchParams.get("level") ?? undefined, status: req.nextUrl.searchParams.get("status") ?? undefined }));
export const POST = route({ permission: "finance.splits", body: splitSchema }, async ({ ctx, body }) => saveSplit(ctx, null, body));
