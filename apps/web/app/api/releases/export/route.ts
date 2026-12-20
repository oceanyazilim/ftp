import { listQuerySchema } from "@ocean/validation";
import { toCsv } from "@ocean/excel";
import { audit, listReleases } from "@ocean/services";
import { route } from "@/lib/server/api";

/** CSV export of the current filter (max 10,000 rows, paged server-side). Formula prefixes are neutralised. */
export const GET = route({ permission: "release.read" }, async ({ ctx, req }) => {
  const q = listQuerySchema.parse({ ...Object.fromEntries(req.nextUrl.searchParams), page: 1, pageSize: 100 });
  const rows: unknown[][] = [];
  for (let page = 1; page <= 100; page++) {
    const p = await listReleases(ctx, { ...q, page });
    for (const r of p.rows) rows.push([r.id, r.releaseType, r.status, r.deliveryStatus, r.ackStatus, r.title, r.titleVersion, r.artists.map((a) => a.displayName).join("; "), r.label?.name ?? "", r.digitalReleaseDate ?? "", r.trackCount, r.upc ?? "", r.catalogNumber]);
    if (page * 100 >= p.total) break;
  }
  await audit(ctx, { action: "release.export", resourceType: "release", after: { rows: rows.length } });
  const csv = toCsv(["release_id", "type", "status", "delivery_status", "acknowledgement", "title", "version", "artists", "label", "release_date", "tracks", "upc", "catalog_number"], rows);
  return new Response(`﻿${csv}`, { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="ocean-releases-${new Date().toISOString().slice(0, 10)}.csv"`, "cache-control": "no-store" } });
});
