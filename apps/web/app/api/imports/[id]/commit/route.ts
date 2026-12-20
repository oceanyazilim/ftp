import { commitImport } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Imports never trigger deliveries: bulk releases are always created as drafts. */
export const POST = route({}, async ({ ctx, params }) => { await commitImport(ctx, params.id!); return { ok: true }; });
