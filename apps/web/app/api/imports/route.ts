import { z } from "zod";
import { listImports } from "@ocean/services";
import { route } from "@/lib/server/api";
import { handleImportUpload } from "@/lib/server/imports";

const kind = z.enum(["BULK_RELEASE", "ANALYTICS", "FINANCE"]);

export const GET = route({}, async ({ ctx, req }) => listImports(ctx, kind.parse(req.nextUrl.searchParams.get("kind")), Number(req.nextUrl.searchParams.get("page") ?? 1)));
export const POST = route({}, async ({ ctx, req }) => handleImportUpload(ctx, req, kind.parse(req.nextUrl.searchParams.get("kind"))));
