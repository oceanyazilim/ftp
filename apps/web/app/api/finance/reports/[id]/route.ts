import { archiveReport, getReport } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "finance.read" }, async ({ ctx, params }) => getReport(ctx, params.id!));
export const DELETE = route({ permission: "finance.import" }, async ({ ctx, params }) => { await archiveReport(ctx, params.id!); return { ok: true }; });
