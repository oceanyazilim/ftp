import { Readable } from "node:stream";
import { AppError } from "@ocean/shared";
import { openAsset } from "@ocean/services";
import { route } from "@/lib/server/api";

const KINDS = ["release", "track", "delivery-item", "rights", "legal", "promo", "label-logo", "artist-image", "report"] as const;

/**
 * Private media streaming with authorization and HTTP Range support (audio
 * preview seeking). Storage keys and server paths are never exposed.
 */
export const GET = route({}, async ({ ctx, params, req }) => {
  const kind = params.kind as (typeof KINDS)[number];
  if (!KINDS.includes(kind)) throw AppError.notFound();
  const a = await openAsset(ctx, kind, params.id!, req.headers.get("range"));
  const download = req.nextUrl.searchParams.get("download") === "1";
  const headers: Record<string, string> = {
    "content-type": a.mime,
    "content-length": String(a.end - a.start + 1),
    "accept-ranges": "bytes",
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
    "content-disposition": `${download ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(a.filename)}`,
  };
  if (a.partial) headers["content-range"] = `bytes ${a.start}-${a.end}/${a.size}`;
  return new Response(Readable.toWeb(a.stream) as ReadableStream, { status: a.partial ? 206 : 200, headers });
});
