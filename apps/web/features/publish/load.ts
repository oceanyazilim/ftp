import "server-only";
import { prisma } from "@ocean/database";
import { CIS_COUNTRIES, COUNTRIES, countryName, GENRE_TREE, LANGUAGES, ZVONKO_STORES } from "@ocean/metadata";
import { toIsoDate } from "@ocean/shared";
import { allLabels, getAdapterForPartner, getRelease, editorRuleSet, previewValidation, type ServiceContext } from "@ocean/services";
import { usesDdex } from "@ocean/partner-zvonko-digital";
import type { RefInput, ReleaseData } from "./types";

export async function loadPublishWizard(ctx: ServiceContext, id: string) {
  const r = await getRelease(ctx, id);
  const art = r.assets.find((a) => a.kind === "ARTWORK_ORIGINAL");
  const derived = r.assets.find((a) => a.kind === "ARTWORK_DERIVED" && a.status === "VALID");
  const active = await prisma.delivery.count({ where: { releaseId: id, status: { in: ["QUEUED", "UPLOADING"] } } });
  const s = (n: number | null) => (n === null ? "" : String(n));
  const release: ReleaseData = {
    id: r.id, version: r.version, status: r.status, releaseType: r.releaseType, title: r.title, titleVersion: r.titleVersion, titleLanguage: r.titleLanguage,
    labelId: r.labelId ?? "", partnerId: r.partnerId ?? "", upc: r.upc ?? "", catalogNumber: r.catalogNumber, copyrightYear: s(r.copyrightYear), copyrightLine: r.copyrightLine,
    phonographicYear: s(r.phonographicYear), phonographicLine: r.phonographicLine, productionYear: s(r.productionYear), primaryGenre: r.primaryGenre,
    secondaryGenre: r.secondaryGenre, releaseLanguage: r.releaseLanguage, explicit: r.explicit, containsAi: r.containsAi, artworkContainsAi: r.artworkContainsAi, originalReleaseDate: toIsoDate(r.originalReleaseDate) ?? "",
    digitalReleaseDate: toIsoDate(r.digitalReleaseDate) ?? "", releaseTime: r.releaseTime, releaseTimezone: r.releaseTimezone, preOrderDate: toIsoDate(r.preOrderDate) ?? "",
    previouslyReleased: r.previouslyReleased, notes: r.notes,
    primaryArtists: r.artists.filter((a) => a.role === "PRIMARY").map((a) => a.artist),
    featuringArtists: r.artists.filter((a) => a.role === "FEATURING").map((a) => a.artist),
    territories: r.territories.map((t) => t.territoryCode),
    restrictions: r.restrictions.map((x) => ({ kind: x.kind, value: x.value, note: x.note })),
    artwork: art ? {
      id: art.id, derivedId: derived?.id ?? null, format: art.format, width: art.width, height: art.height, status: art.status,
      hasAlpha: !!(art.inspection as { hasAlpha?: boolean } | null)?.hasAlpha, problems: art.problems,
    } : null,
    locked: r.status === "ARCHIVED" ? "Archived releases cannot be edited. Restore it from the archive first." : active ? "A delivery of this release is in progress; editing is locked until it finishes." : null,
    rejected: r.ackStatus === "REJECTED",
    tracks: r.tracks.map((t) => {
      const a = t.assets.find((x) => x.kind === "AUDIO_ORIGINAL");
      const names = (role: string) => t.contributors.filter((c) => c.role === role).map((c) => c.contributor.name);
      return {
        id: t.id, version: t.version, discNumber: t.discNumber, position: t.position, title: t.title, titleVersion: t.titleVersion, titleLanguage: t.titleLanguage,
        isrc: t.isrc ?? "", genre: t.genre, language: t.language, instrumental: t.instrumental, explicit: t.explicit, containsAi: t.containsAi, aiRoles: t.aiRoles as ReleaseData["tracks"][number]["aiRoles"], lyrics: t.lyrics, copyrightLine: t.copyrightLine, notes: t.notes,
        primaryArtists: t.artists.filter((x) => x.role === "PRIMARY").map((x) => x.artist),
        featuringArtists: t.artists.filter((x) => x.role === "FEATURING").map((x) => x.artist),
        remixers: t.artists.filter((x) => x.role === "REMIXER").map((x) => x.artist),
        composers: names("COMPOSER"), lyricists: names("LYRICIST"), producers: names("PRODUCER"), arrangers: names("ARRANGER"), performers: names("PERFORMER"), vocalists: names("VOCALIST"), publishers: names("PUBLISHER"),
        audio: a ? { id: a.id, status: a.status, filename: a.originalFilename, sizeBytes: Number(a.sizeBytes), sampleRate: a.sampleRate, bitDepth: a.bitDepth, channels: a.channels, durationMs: a.durationMs, codec: a.codec, problems: a.problems } : null,
      };
    }),
  };
  const { partner } = await getAdapterForPartner(r.partnerId);
  const [labels, validation, rules] = await Promise.all([allLabels(ctx), previewValidation(ctx, id), editorRuleSet(partner.id)]);
  const refs: RefInput = {
    labels, genreTree: GENRE_TREE, languages: LANGUAGES.filter((l) => l.code !== "zxx"), countries: COUNTRIES.map((c) => ({ code: c, name: countryName(c) })).sort((a, b) => a.name.localeCompare(b.name)),
    cis: CIS_COUNTRIES, stores: ZVONKO_STORES, storeScope: r.organization?.storeScope ?? [], codesOptional: usesDdex(rules),
  };
  if (ctx.scope.isSuperAdmin) return { release, refs, validation };
  return { release, refs, validation: {
    ...validation,
    issues: validation.issues.map(issue => ({ ...issue, source: "distribution", message: issue.message.replace(/zvonko(?:[ -]digital)?/gi, "Ocean") })),
    gates: validation.gates.filter(g => g.blocking).map(() => ({ rule: "distribution", blocking: true, message: "Distribution unavailable" })),
  } };
}
