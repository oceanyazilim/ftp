/**
 * Immutable release snapshot. Validation, Excel generation and package
 * building operate ONLY on a snapshot — never on live, mutable rows — so that
 * a prepared delivery always reflects exactly what was validated.
 */
import type { ReleaseType } from "@ocean/shared/status";

export type ExplicitContent = "NOT_EXPLICIT" | "EXPLICIT" | "CLEAN";

export type AiUsage = "UNSPECIFIED" | "NONE" | "PARTLY" | "ALL";
export type AiRole = "LYRICS" | "AUDIO" | "PROCESSING";

export interface ArtworkRef {
  assetId: string;
  storageKey: string;
  sha256: string | null;
  sizeBytes: number;
  /** Detected from the file signature, never from the extension. e.g. "jpeg", "png". */
  format: string | null;
  width: number | null;
  height: number | null;
  isDerived: boolean;
  /** Result of server-side inspection. */
  inspected: boolean;
  problems: string[];
}

export interface AudioRef {
  assetId: string;
  storageKey: string;
  sha256: string | null;
  sizeBytes: number;
  container: string | null;
  codec: string | null;
  formatTag: number | null;
  sampleRate: number | null;
  bitDepth: number | null;
  channels: number | null;
  durationMs: number | null;
  inspected: boolean;
  problems: string[];
}

export interface TrackSnapshot {
  id: string;
  discNumber: number;
  position: number;
  title: string;
  titleVersion: string;
  titleLanguage: string;
  isrc: string;
  genre: string;
  language: string;
  instrumental: boolean;
  explicit: ExplicitContent;
  primaryArtists: string[];
  featuringArtists: string[];
  remixers: string[];
  composers: string[];
  lyricists: string[];
  producers: string[];
  arrangers: string[];
  performers: string[];
  /** Absent in older snapshots. */
  vocalists?: string[];
  publishers: string[];
  copyrightLine: string;
  /** Absent in snapshots created before DDEX support. */
  containsAi?: AiUsage;
  aiRoles?: AiRole[];
  lyrics?: string;
  audio: AudioRef | null;
}

export interface DistributionRestriction {
  kind: "STORE_EXCLUDE" | "STORE_INCLUDE_ONLY" | "OTHER";
  value: string;
  note: string;
}

export interface ReleaseSnapshot {
  schema: 1;
  id: string;
  organizationId: string;
  version: number;
  releaseType: ReleaseType;
  title: string;
  titleVersion: string;
  titleLanguage: string;
  upc: string;
  catalogNumber: string;
  label: { id: string; name: string } | null;
  primaryArtists: string[];
  featuringArtists: string[];
  copyrightYear: number | null;
  copyrightLine: string;
  phonographicYear: number | null;
  phonographicLine: string;
  productionYear: number | null;
  primaryGenre: string;
  secondaryGenre: string;
  releaseLanguage: string;
  explicit: ExplicitContent;
  containsAi?: AiUsage;
  artworkContainsAi?: AiUsage;
  originalReleaseDate: string | null;
  digitalReleaseDate: string | null;
  releaseTime: string;
  releaseTimezone: string;
  preOrderDate: string | null;
  previouslyReleased: boolean;
  territories: string[];
  restrictions: DistributionRestriction[];
  artwork: ArtworkRef | null;
  tracks: TrackSnapshot[];
}

export function emptyTrack(id: string, position: number): TrackSnapshot {
  return {
    id, discNumber: 1, position, title: "", titleVersion: "", titleLanguage: "", isrc: "", genre: "", language: "",
    instrumental: false, explicit: "NOT_EXPLICIT", primaryArtists: [], featuringArtists: [], remixers: [], composers: [],
    lyricists: [], producers: [], arrangers: [], performers: [], publishers: [], copyrightLine: "", audio: null,
  };
}
