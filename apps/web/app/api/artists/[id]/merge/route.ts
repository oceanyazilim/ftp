import { z } from "zod";
import { AppError } from "@ocean/shared";
import { mergeArtists, previewArtistMerge } from "@ocean/services";
import { route } from "@/lib/server/api";

const mergeSchema = z.object({ sourceId: z.string().uuid(), confirm: z.literal(true) });

/** Preview of what a merge of ?sourceId into this artist would move. */
export const GET = route({ permission: "artist.manage" }, async ({ ctx, params, req }) => {
  const sourceId = req.nextUrl.searchParams.get("sourceId") ?? "";
  if (!z.string().uuid().safeParse(sourceId).success) throw AppError.validation("sourceId is required.");
  return previewArtistMerge(ctx, params.id!, sourceId);
});

/** Merges the source artist into this artist. Requires explicit confirmation (confirm: true). */
export const POST = route({ permission: "artist.manage", body: mergeSchema }, async ({ ctx, params, body }) => mergeArtists(ctx, params.id!, body.sourceId));
