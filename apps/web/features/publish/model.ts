/** Pure helpers of the release wizard: steps, validation mapping and request bodies. */
import type { AiUsage, Issue, ReleaseData, TrackData } from "./types";

export type StepKey = "album" | "tracks" | "settings" | "options" | "review";
export interface Step { key: StepKey; label: string; anchors: [string, string][] }

/** A single is one form about its only track; EPs and albums separate the album from its tracks. */
export function stepsFor(type: ReleaseData["releaseType"]): Step[] {
  const tail: Step[] = [
    { key: "settings", label: "Release settings", anchors: [["s-time", "Release date"], ["s-territories", "Territories"], ["s-platforms", "Music platforms"]] },
    { key: "options", label: "More release options", anchors: [["s-ai", "AI use"], ["s-codes", "Internal information"]] },
    { key: "review", label: "Review", anchors: [] },
  ];
  return type === "SINGLE"
    ? [{ key: "tracks", label: "Track information", anchors: [["s-audio", "Audio file"], ["s-details", "Track details"], ["s-cover", "Cover art"], ["s-distribution", "Track distribution"]] }, ...tail]
    : [
      { key: "album", label: "Album information", anchors: [["s-details", "Album details"], ["s-cover", "Cover art"], ["s-distribution", "Album distribution"]] },
      { key: "tracks", label: "Track information", anchors: [] },
      ...tail,
    ];
}

const SETTINGS = new Set(["digitalReleaseDate", "preOrderDate", "releaseTime", "releaseTimezone", "territories", "restrictions"]);
/** Release fields that a single takes from its track: reporting both would repeat every message. */
const FROM_TRACK = new Set(["title", "titleLanguage", "primaryArtists", "primaryGenre"]);

export function stepOf(i: Issue, type: ReleaseData["releaseType"]): StepKey {
  if (i.field === "tracks.containsAi" || i.field === "catalogNumber") return "options";
  if (SETTINGS.has(i.field)) return "settings";
  if (i.level === "track" || type === "SINGLE" || i.field === "tracks") return "tracks";
  return "album";
}

export function visibleIssues(issues: Issue[], r: ReleaseData): Issue[] {
  return issues.filter((i) => {
    if (r.releaseType === "SINGLE" && i.level === "release" && FROM_TRACK.has(i.field)) return false;
    // Without an earlier release the original date simply follows the release date.
    if (i.field === "originalReleaseDate" && !r.previouslyReleased) return false;
    return true;
  });
}

export const rightsYear = (r: ReleaseData) => ((r.previouslyReleased && r.originalReleaseDate) || r.digitalReleaseDate || new Date().toISOString()).slice(0, 4);
/** "℗ 2026 Lost Label" → "Lost Label": the year is shown separately and follows the release date. */
export const rightsHolder = (line: string) => line.replace(/^\s*[℗©ⓅⒸ]?\s*(\d{4}\s+)?/, "");

const aiSummary = (tracks: TrackData[]): AiUsage => {
  const v = tracks.map((t) => t.containsAi);
  if (!v.length || v.includes("UNSPECIFIED")) return v.some((x) => x === "PARTLY" || x === "ALL") ? "PARTLY" : "UNSPECIFIED";
  return v.every((x) => x === "ALL") ? "ALL" : v.every((x) => x === "NONE") ? "NONE" : "PARTLY";
};

/** Request body for the release, including everything derived from the tracks and dates. */
export function releaseBody(r: ReleaseData, tracks: TrackData[], labelName: string) {
  const year = rightsYear(r);
  const one = r.releaseType === "SINGLE" ? tracks[0] : undefined;
  const line = (v: string) => { const h = rightsHolder(v).trim() || labelName; return h ? `${year} ${h}` : ""; };
  return {
    releaseType: r.releaseType,
    title: one?.title ?? r.title, titleVersion: one?.titleVersion ?? r.titleVersion, titleLanguage: one?.titleLanguage ?? r.titleLanguage,
    primaryArtistIds: (one ?? r).primaryArtists.map((a) => a.id), featuringArtistIds: (one ?? r).featuringArtists.map((a) => a.id),
    primaryGenre: r.primaryGenre, secondaryGenre: r.secondaryGenre,
    labelId: r.labelId || null, upc: r.upc.trim() || null, catalogNumber: r.catalogNumber,
    phonographicYear: Number(year), phonographicLine: line(r.phonographicLine), copyrightYear: Number(year), copyrightLine: line(r.copyrightLine), productionYear: Number(year),
    explicit: tracks.some((t) => t.explicit === "EXPLICIT") ? "EXPLICIT" as const : tracks.length > 0 && tracks.every((t) => t.explicit === "CLEAN") ? "CLEAN" as const : "NOT_EXPLICIT" as const,
    containsAi: aiSummary(tracks), artworkContainsAi: r.artworkContainsAi,
    previouslyReleased: r.previouslyReleased,
    digitalReleaseDate: r.digitalReleaseDate || null,
    originalReleaseDate: (r.previouslyReleased ? r.originalReleaseDate : r.digitalReleaseDate) || null,
    territories: r.territories, notes: r.notes,
  };
}

/** The same fields as releaseBody, exactly as stored: the first save also writes derived values that are missing. */
export function storedBody(r: ReleaseData): Record<string, unknown> {
  const n = (v: string) => (v ? Number(v) : null);
  return {
    releaseType: r.releaseType, title: r.title, titleVersion: r.titleVersion, titleLanguage: r.titleLanguage, primaryArtistIds: r.primaryArtists.map((a) => a.id), featuringArtistIds: r.featuringArtists.map((a) => a.id),
    primaryGenre: r.primaryGenre, secondaryGenre: r.secondaryGenre, labelId: r.labelId || null, upc: r.upc || null, catalogNumber: r.catalogNumber,
    phonographicYear: n(r.phonographicYear), phonographicLine: r.phonographicLine, copyrightYear: n(r.copyrightYear), copyrightLine: r.copyrightLine, productionYear: n(r.productionYear),
    explicit: r.explicit, containsAi: r.containsAi, artworkContainsAi: r.artworkContainsAi, previouslyReleased: r.previouslyReleased,
    digitalReleaseDate: r.digitalReleaseDate || null, originalReleaseDate: r.originalReleaseDate || null, territories: r.territories, notes: r.notes,
  };
}

export function trackBody(t: TrackData) {
  return {
    version: t.version, discNumber: t.discNumber, title: t.title, titleVersion: t.titleVersion, titleLanguage: t.titleLanguage, isrc: t.isrc.trim() || null, genre: t.genre,
    language: t.instrumental ? "" : t.language, instrumental: t.instrumental, explicit: t.explicit, copyrightLine: t.copyrightLine, notes: t.notes,
    containsAi: t.containsAi, aiRoles: t.containsAi === "PARTLY" ? t.aiRoles : [], lyrics: t.instrumental ? "" : t.lyrics,
    primaryArtistIds: t.primaryArtists.map((a) => a.id), featuringArtistIds: t.featuringArtists.map((a) => a.id), remixerArtistIds: t.remixers.map((a) => a.id),
    composers: t.composers, lyricists: t.instrumental ? [] : t.lyricists, producers: t.producers, arrangers: t.arrangers, performers: t.performers, vocalists: t.vocalists, publishers: t.publishers,
  };
}

export function blankTrack(like: TrackData | undefined, genre: string) {
  return {
    discNumber: like?.discNumber ?? 1, title: "", titleVersion: "", titleLanguage: like?.titleLanguage ?? "", isrc: null, genre: like?.genre || genre, language: like?.language ?? "",
    instrumental: false, explicit: "NOT_EXPLICIT", copyrightLine: "", notes: "", primaryArtistIds: like?.primaryArtists.map((a) => a.id) ?? [], featuringArtistIds: [],
    remixerArtistIds: [], composers: [], lyricists: [], producers: [], arrangers: [], performers: [], vocalists: [], publishers: [],
  };
}

export type TerritoryMode = "all" | "only" | "except" | "cis";
export function territoryMode(codes: string[], all: string[], cis: readonly string[]): TerritoryMode | null {
  if (!codes.length) return null;
  if (codes.includes("WW")) return "all";
  if (codes.length === cis.length && cis.every((c) => codes.includes(c))) return "cis";
  return codes.length > all.length / 2 ? "except" : "only";
}
