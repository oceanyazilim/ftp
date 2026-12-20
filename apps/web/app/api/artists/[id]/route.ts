import { AppError } from "@ocean/shared";
import { artistSchema } from "@ocean/validation";
import { deleteArtist, getArtist, possibleArtistMatches, saveArtist, suggestArtistDuplicates } from "@ocean/services";
import { route } from "@/lib/server/api";
import { normalizeProfiles } from "@/features/catalog/platform-links";

export const GET = route({ permission: "artist.read" }, async ({ ctx, params }) => getArtist(ctx, params.id!));
export const PUT = route({ permission: "artist.manage", body: artistSchema }, async ({ ctx, params, body }) => {
  const { profiles, errors } = normalizeProfiles(body.profiles);
  if (Object.keys(errors).length) throw AppError.validation("Some profile links are invalid.", { profiles: errors });
  const input = { ...body, profiles };
  const a = await saveArtist(ctx, params.id!, input);
  const [matches, duplicates] = await Promise.all([possibleArtistMatches(ctx, input, params.id!), suggestArtistDuplicates(ctx, input, params.id!)]);
  return { artist: a, matches, duplicates };
});
export const DELETE = route({ permission: "artist.manage" }, async ({ ctx, params }) => {
  await deleteArtist(ctx, params.id!);
  return { ok: true };
});
