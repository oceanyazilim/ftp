import { financeReportRequestSchema } from "@ocean/validation";
import { listReports, requestReport } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";

export const GET = route({ permission: "finance.read" }, async ({ ctx, req }) => listReports(ctx, { ...pageParams(req.nextUrl.searchParams), includeArchived: req.nextUrl.searchParams.get("archived") === "1" }));
/** Generates a report from REAL imported rows only (worker). */
export const POST = route({ permission: "finance.export", body: financeReportRequestSchema }, async ({ ctx, body }) => requestReport(ctx, body));
