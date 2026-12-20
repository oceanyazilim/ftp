export interface Issue {
  severity: "error" | "warning";
  code: string;
  field: string;
  level: "release" | "track";
  trackId: string | null;
  trackPosition: number | null;
  message: string;
  source: string;
}

export interface Validation {
  issues: Issue[];
  errorCount: number;
  warningCount: number;
  gates: { rule: string; blocking: boolean; message: string }[];
}

export interface ArtistRef { id: string; displayName: string }

export type AiUsage = "UNSPECIFIED" | "NONE" | "PARTLY" | "ALL";
export type AiRole = "LYRICS" | "AUDIO" | "PROCESSING";
export const AI_USAGE: [AiUsage, string][] = [["UNSPECIFIED", "Not declared"], ["NONE", "No AI"], ["PARTLY", "Partly"], ["ALL", "Entirely"]];
export const AI_ROLES: [AiRole, string][] = [["LYRICS", "Lyrics"], ["AUDIO", "Music or vocals"], ["PROCESSING", "Mixing or processing"]];

export interface TrackData {
  id: string;
  version: number;
  discNumber: number;
  position: number;
  title: string;
  titleVersion: string;
  titleLanguage: string;
  isrc: string;
  genre: string;
  language: string;
  instrumental: boolean;
  explicit: "NOT_EXPLICIT" | "EXPLICIT" | "CLEAN";
  containsAi: AiUsage;
  aiRoles: AiRole[];
  lyrics: string;
  copyrightLine: string;
  notes: string;
  primaryArtists: ArtistRef[];
  featuringArtists: ArtistRef[];
  remixers: ArtistRef[];
  composers: string[];
  lyricists: string[];
  producers: string[];
  arrangers: string[];
  performers: string[];
  vocalists: string[];
  publishers: string[];
  audio: null | { id: string; status: string; filename: string; sizeBytes: number; sampleRate: number | null; bitDepth: number | null; channels: number | null; durationMs: number | null; codec: string | null; problems: string[] };
}

export interface ReleaseData {
  id: string;
  version: number;
  status: string;
  releaseType: "SINGLE" | "EP" | "ALBUM";
  title: string;
  titleVersion: string;
  titleLanguage: string;
  labelId: string;
  partnerId: string;
  upc: string;
  catalogNumber: string;
  copyrightYear: string;
  copyrightLine: string;
  phonographicYear: string;
  phonographicLine: string;
  productionYear: string;
  primaryGenre: string;
  secondaryGenre: string;
  releaseLanguage: string;
  explicit: "NOT_EXPLICIT" | "EXPLICIT" | "CLEAN";
  containsAi: AiUsage;
  artworkContainsAi: AiUsage;
  originalReleaseDate: string;
  digitalReleaseDate: string;
  releaseTime: string;
  releaseTimezone: string;
  preOrderDate: string;
  previouslyReleased: boolean;
  notes: string;
  primaryArtists: ArtistRef[];
  featuringArtists: ArtistRef[];
  territories: string[];
  restrictions: { kind: "STORE_EXCLUDE" | "STORE_INCLUDE_ONLY" | "OTHER"; value: string; note: string }[];
  artwork: null | { id: string; derivedId: string | null; format: string | null; width: number | null; height: number | null; status: string; hasAlpha: boolean; problems: string[] };
  tracks: TrackData[];
  locked: string | null;
  /** The partner refused the last delivery: the corrected release may be sent again. */
  rejected: boolean;
}

/** Reference data passed from the server. Option lists follow the partner account. */
export interface RefInput {
  labels: { id: string; name: string }[];
  genreTree: Readonly<Record<string, readonly string[]>>;
  languages: readonly { code: string; name: string }[];
  countries: { code: string; name: string }[];
  cis: readonly string[];
  stores: readonly string[];
  /** Account store scope set by a platform administrator; empty = all eligible stores. */
  storeScope: string[];
  /** DDEX: the partner assigns missing UPC / ISRC codes. Excel needs both. */
  codesOptional: boolean;
}

export interface RefData extends RefInput {
  topGenres: string[];
  genrePair: (name: string) => { genre: string; subgenre: string };
}
