import { getImport } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({}, async ({ ctx, params, req }) => getImport(ctx, params.id!, Number(req.nextUrl.searchParams.get("page") ?? 1), req.nextUrl.searchParams.get("status") ?? undefined));
