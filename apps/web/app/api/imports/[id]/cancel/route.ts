import { cancelImport } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({}, async ({ ctx, params }) => { await cancelImport(ctx, params.id!); return { ok: true }; });
