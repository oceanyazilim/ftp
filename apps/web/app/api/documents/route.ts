import { listDocuments } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "documents.read" }, async ({ ctx, req }) => listDocuments(ctx, { ...pageParams(req.nextUrl.searchParams), category: req.nextUrl.searchParams.get("category") ?? undefined, q: req.nextUrl.searchParams.get("q") ?? undefined }));
