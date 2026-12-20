import { Readable } from "node:stream";
import { audit, openReportFile } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "finance.read" }, async ({ ctx, params, req }) => {
  const which = req.nextUrl.searchParams.get("which") === "original" ? "original" : "generated";
  const f = await openReportFile(ctx, params.id!, which);
  await audit(ctx, { action: "finance.export", resourceType: "financial_report", resourceId: params.id!, after: { which } });
  return new Response(Readable.toWeb(f.stream) as ReadableStream, { headers: { "content-type": f.mime, "content-length": String(f.size), "content-disposition": `attachment; filename="${f.filename}"`, "cache-control": "private, no-store" } });
});
