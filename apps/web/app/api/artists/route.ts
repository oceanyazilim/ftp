import { AppError } from "@ocean/shared";
import { artistSchema } from "@ocean/validation";
import { listArtists, saveArtist, searchArtists, suggestArtistDuplicates } from "@ocean/services";
import { pageParams, route } from "@/lib/server/api";
import { normalizeProfiles } from "@/features/catalog/platform-links";

export const GET = route({ permission: "artist.read" }, async ({ ctx, req }) => {
  const sp = req.nextUrl.searchParams;
  if (sp.has("search")) return searchArtists(ctx, sp.get("search") ?? "");
  const dir = sp.get("dir");
  return listArtists(ctx, {
    q: sp.get("q") ?? undefined, ...pageParams(sp), sort: sp.get("sort") ?? undefined, dir: dir === "asc" || dir === "desc" ? dir : undefined,
    status: sp.get("status") ?? undefined, labelId: sp.get("labelId") ?? undefined,
  });
});

/** Creates an artist, then reports possible duplicates (suggestions only — never merged automatically). */
export const POST = route({ permission: "artist.manage", body: artistSchema }, async ({ ctx, body }) => {
  const { profiles, errors } = normalizeProfiles(body.profiles);
  if (Object.keys(errors).length) throw AppError.validation("Some profile links are invalid.", { profiles: errors });
  const artist = await saveArtist(ctx, null, { ...body, profiles });
  const duplicates = await suggestArtistDuplicates(ctx, { displayName: artist.displayName, profiles }, artist.id);
  return { ...artist, duplicates };
});
