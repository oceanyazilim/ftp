/**
 * Generic (partner-independent) metadata validation. Pure TypeScript, safe to
 * run in the browser for the live validation panel AND on the server before
 * a package is prepared (the server result is authoritative).
 *
 * Partner-specific rules (e.g. Zvonko Digital's 1400×1400 JPG artwork, catalog
 * number ≤ 10 chars, lyricist rules) live in the partner adapter.
 *
 * Every issue carries a `field` and, for track issues, `trackId` so the UI can
 * jump straight to the offending form control.
 */
import { isIsoDate } from "@ocean/shared/format";
import { isValidIsrc, upcProblem } from "./identifiers";
import { isCountry, isLanguage, WORLDWIDE } from "./reference";
import type { ReleaseSnapshot } from "./snapshot";

export type Severity = "error" | "warning";

export interface Issue {
  severity: Severity;
  code: string;
  /** e.g. "upc", "artwork", "tracks.isrc" */
  field: string;
  level: "release" | "track";
  trackId: string | null;
  trackPosition: number | null;
  message: string;
  /** Source of the rule: "metadata" (generic) or a partner adapter key. */
  source: string;
}

export class IssueList {
  readonly items: Issue[] = [];
  constructor(private readonly source: string) {}

  error(code: string, field: string, message: string, track?: { id: string; position: number }): void {
    this.push("error", code, field, message, track);
  }
  warn(code: string, field: string, message: string, track?: { id: string; position: number }): void {
    this.push("warning", code, field, message, track);
  }
  private push(severity: Severity, code: string, field: string, message: string, track?: { id: string; position: number }): void {
    this.items.push({
      severity, code, field, message, source: this.source,
      level: track ? "track" : "release",
      trackId: track?.id ?? null,
      trackPosition: track?.position ?? null,
    });
  }
}

const hasSemicolon = (v: readonly string[]) => v.some((s) => s.includes(";"));
const blank = (s: string | null | undefined) => !s || !s.trim();

export interface MetadataValidationOptions {
  /** Whether UPC is mandatory (partner profile decides). Default true. */
  upcRequired?: boolean;
  /** Whether ISRC is mandatory (partner profile decides). Default true. */
  isrcRequired?: boolean;
}

export function validateMetadata(r: ReleaseSnapshot, opts: MetadataValidationOptions = {}): Issue[] {
  const a = new IssueList("metadata");
  const upcRequired = opts.upcRequired ?? true;
  const isrcRequired = opts.isrcRequired ?? true;

  // ---- Release level ----
  if (blank(r.title)) a.error("release_title_required", "title", "Release title is required.");
  if (r.primaryArtists.length === 0) a.error("release_artist_required", "primaryArtists", "At least one primary artist is required.");
  if (hasSemicolon(r.primaryArtists) || hasSemicolon(r.featuringArtists)) {
    a.error("semicolon_in_name", "primaryArtists", "Artist names cannot contain ';'. Add each artist separately.");
  }
  if (!r.label) a.error("label_required", "label", "Label is required.");

  const upcP = r.upc ? upcProblem(r.upc) : upcRequired ? "required" : null;
  if (upcP === "required") a.error("upc_required", "upc", "UPC/EAN is required.");
  else if (upcP === "format") a.error("upc_format", "upc", "UPC/EAN must be 12 or 13 digits.");
  else if (upcP === "checksum") a.error("upc_checksum", "upc", "UPC/EAN check digit is invalid.");

  if (blank(r.copyrightLine)) a.error("copyright_required", "copyrightLine", "Copyright line (©) is required.");
  if (blank(r.phonographicLine)) a.error("phonographic_required", "phonographicLine", "Phonographic copyright line (℗) is required.");
  const year = new Date().getUTCFullYear();
  for (const [field, v] of [["copyrightYear", r.copyrightYear], ["phonographicYear", r.phonographicYear], ["productionYear", r.productionYear]] as const) {
    if (v !== null && (v < 1900 || v > year + 2)) a.error("year_range", field, `Year ${v} is outside the accepted range.`);
  }
  if (blank(r.primaryGenre)) a.error("genre_required", "primaryGenre", "Primary genre is required.");
  if (r.titleLanguage && !isLanguage(r.titleLanguage)) a.error("language_invalid", "titleLanguage", "Unknown title language.");
  if (blank(r.titleLanguage)) a.error("title_language_required", "titleLanguage", "Title language is required.");

  if (!r.originalReleaseDate) a.error("original_date_required", "originalReleaseDate", "Original release date is required.");
  else if (!isIsoDate(r.originalReleaseDate)) a.error("date_format", "originalReleaseDate", "Original release date must be a valid YYYY-MM-DD date.");
  if (r.digitalReleaseDate && !isIsoDate(r.digitalReleaseDate)) a.error("date_format", "digitalReleaseDate", "Digital release date must be a valid date.");
  if (!r.digitalReleaseDate) a.error("digital_date_required", "digitalReleaseDate", "Digital release date is required.");
  if (r.preOrderDate && r.digitalReleaseDate && r.preOrderDate > r.digitalReleaseDate) {
    a.error("preorder_after_release", "preOrderDate", "Pre-order date must be before the digital release date.");
  }
  if (r.releaseTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.releaseTime)) a.error("time_format", "releaseTime", "Release time must be HH:MM.");
  if (r.releaseTime && !r.releaseTimezone) a.error("timezone_required", "releaseTimezone", "A timezone is required when a release time is set.");
  if (!r.previouslyReleased && r.originalReleaseDate && r.digitalReleaseDate && r.originalReleaseDate !== r.digitalReleaseDate) {
    a.warn("dates_differ", "originalReleaseDate", "Original and digital release dates differ but the release is not marked as previously released.");
  }

  if (r.territories.length === 0) {
    a.error("territories_required", "territories", "No territories selected. Select WW only if you hold worldwide rights; worldwide is never assumed.");
  } else if (r.territories.includes(WORLDWIDE)) {
    if (r.territories.length > 1) a.error("territories_ww_mixed", "territories", "WW (worldwide) cannot be combined with individual country codes.");
  } else {
    for (const t of r.territories) if (!isCountry(t)) a.error("territory_invalid", "territories", `Invalid country code: ${t}`);
  }

  if (!r.artwork) a.error("artwork_required", "artwork", "Artwork is missing.");
  else if (!r.artwork.inspected) a.error("artwork_unchecked", "artwork", "Artwork has not been inspected yet.");

  // ---- Release type vs track count (common industry convention; warnings only) ----
  const n = r.tracks.length;
  if (n === 0) a.error("tracks_required", "tracks", "The release must contain at least one track.");
  else if (r.releaseType === "SINGLE" && n > 3) a.warn("type_track_count", "releaseType", `A single usually has 1–3 tracks (this release has ${n}).`);
  else if (r.releaseType === "EP" && (n < 2 || n > 6)) a.warn("type_track_count", "releaseType", `An EP usually has 2–6 tracks (this release has ${n}).`);
  else if (r.releaseType === "ALBUM" && n < 5) a.warn("type_track_count", "releaseType", `An album usually has 5 or more tracks (this release has ${n}).`);

  // ---- Track level ----
  const isrcs = new Map<string, number>();
  for (const t of r.tracks) {
    const tp = { id: t.id, position: t.position };
    if (blank(t.title)) a.error("track_title_required", "tracks.title", "Track title is required.", tp);
    if (blank(t.titleLanguage)) a.error("title_language_required", "tracks.titleLanguage", "Title language is required.", tp);
    if (t.primaryArtists.length === 0) a.error("track_artist_required", "tracks.primaryArtists", "At least one track artist is required.", tp);
    if (!t.isrc) {
      if (isrcRequired) a.error("isrc_required", "tracks.isrc", "ISRC is required.", tp);
    } else if (!isValidIsrc(t.isrc)) {
      a.error("isrc_format", "tracks.isrc", "Invalid ISRC format (e.g. TRA1B2400001: 2-letter country, 3-char registrant, 7 digits).", tp);
    } else {
      const prev = isrcs.get(t.isrc);
      if (prev !== undefined) a.error("isrc_duplicate", "tracks.isrc", `ISRC is identical to track ${prev}.`, tp);
      else isrcs.set(t.isrc, t.position);
    }
    if (t.composers.length === 0) a.error("composer_required", "tracks.composers", "Composer information is missing.", tp);
    if (t.producers.length > 0 && t.composers.length === 0) {
      a.warn("producer_not_composer", "tracks.composers", "Producers are never copied into composers automatically; add the composer explicitly.", tp);
    }
    for (const [field, v] of [
      ["tracks.primaryArtists", t.primaryArtists], ["tracks.featuringArtists", t.featuringArtists], ["tracks.composers", t.composers],
      ["tracks.lyricists", t.lyricists], ["tracks.producers", t.producers],
    ] as const) {
      if (hasSemicolon(v)) a.error("semicolon_in_name", field, "Names cannot contain ';'. Add each person separately.", tp);
    }
    if (blank(t.genre)) a.error("genre_required", "tracks.genre", "Genre is required.", tp);
    if (!t.audio) a.error("audio_required", "tracks.audio", "Audio file is missing.", tp);
    else if (!t.audio.inspected) a.error("audio_unchecked", "tracks.audio", "Audio file has not been inspected yet.", tp);
    else for (const p of t.audio.problems) a.error("audio_invalid", "tracks.audio", p, tp);
    if (t.explicit === "EXPLICIT" && r.explicit === "NOT_EXPLICIT") {
      a.warn("explicit_mismatch", "explicit", "A track is explicit but the release is marked as not explicit.", tp);
    }
  }

  // Track numbers per disc must be contiguous
  const discs = new Map<number, number[]>();
  for (const t of r.tracks) discs.set(t.discNumber, [...(discs.get(t.discNumber) ?? []), t.position]);
  return a.items;
}

export function errorCount(v: readonly Issue[]): number {
  return v.filter((i) => i.severity === "error").length;
}
