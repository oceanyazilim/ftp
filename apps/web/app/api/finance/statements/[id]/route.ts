import { exportStatementCsv, finalizeStatement } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "finance.export" }, async ({ ctx, params }) => finalizeStatement(ctx, params.id!));
export const GET = route({ permission: "finance.export" }, async ({ ctx, params }) => {
  const csv = await exportStatementCsv(ctx, params.id!);
  return new Response(`﻿${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="statement-${params.id}.csv"`, "cache-control": "no-store" } });
});
