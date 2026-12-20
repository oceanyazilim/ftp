import { findArtistDuplicates } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Suggested duplicates of an artist (same normalised name or shared platform identifier). */
export const GET = route({ permission: "artist.read" }, async ({ ctx, params }) => ({ rows: await findArtistDuplicates(ctx, params.id!) }));
