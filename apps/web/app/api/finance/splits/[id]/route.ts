import { splitSchema } from "@ocean/validation";
import { approveSplit, saveSplit } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Edits a draft, or creates a new revision of an approved split (history kept). */
export const PUT = route({ permission: "finance.splits", body: splitSchema }, async ({ ctx, params, body }) => saveSplit(ctx, params.id!, body));
export const POST = route({ permission: "finance.splits" }, async ({ ctx, params }) => { await approveSplit(ctx, params.id!); return { ok: true }; });
