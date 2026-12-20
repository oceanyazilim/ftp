/**
 * Shared Zod request schemas (API input validation). The same schemas are
 * used by forms (React Hook Form resolver) and API route handlers.
 */
import { z } from "zod";

const trimmed = (max = 500) => z.string().trim().max(max);
const optText = (max = 500) => z.string().trim().max(max).optional();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD").nullable().optional();
const uuid = z.string().uuid();
const year = z.number().int().min(1900).max(2100).nullable().optional();
const names = z.array(trimmed(300)).max(50).default([]);

export const releaseTypeSchema = z.enum(["SINGLE", "EP", "ALBUM"]);
export const explicitSchema = z.enum(["NOT_EXPLICIT", "EXPLICIT", "CLEAN"]);

export const createReleaseSchema = z.object({
  releaseType: releaseTypeSchema,
  title: trimmed(300).default(""),
  labelId: uuid.nullable().optional(),
});

export const aiUsageSchema = z.enum(["UNSPECIFIED", "NONE", "PARTLY", "ALL"]);

export const updateReleaseSchema = z.object({
  version: z.number().int().positive(),
  releaseType: releaseTypeSchema.optional(),
  title: optText(300),
  titleVersion: optText(200),
  titleLanguage: optText(8),
  labelId: uuid.nullable().optional(),
  partnerId: uuid.nullable().optional(),
  upc: z.string().trim().max(20).nullable().optional(),
  catalogNumber: optText(50),
  copyrightYear: year,
  copyrightLine: optText(300),
  phonographicYear: year,
  phonographicLine: optText(300),
  productionYear: year,
  primaryGenre: optText(100),
  secondaryGenre: optText(100),
  releaseLanguage: optText(8),
  explicit: explicitSchema.optional(),
  containsAi: aiUsageSchema.optional(),
  artworkContainsAi: aiUsageSchema.optional(),
  originalReleaseDate: isoDate,
  digitalReleaseDate: isoDate,
  releaseTime: z.string().trim().regex(/^$|^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM").optional(),
  releaseTimezone: optText(64),
  preOrderDate: isoDate,
  previouslyReleased: z.boolean().optional(),
  notes: optText(5000),
  primaryArtistIds: z.array(uuid).max(20).optional(),
  featuringArtistIds: z.array(uuid).max(20).optional(),
  territories: z.array(z.string().trim().toUpperCase().length(2)).max(260).optional(),
  restrictions: z.array(z.object({
    kind: z.enum(["STORE_EXCLUDE", "STORE_INCLUDE_ONLY", "OTHER"]),
    value: trimmed(200),
    note: trimmed(500).default(""),
  })).max(100).optional(),
});
export type UpdateReleaseInput = z.infer<typeof updateReleaseSchema>;

export const contributorsSchema = z.object({
  composers: names,
  lyricists: names,
  producers: names,
  arrangers: names,
  performers: names,
  vocalists: names.optional(),
  publishers: names,
});

export const trackInputSchema = z.object({
  id: uuid.optional(),
  version: z.number().int().positive().optional(),
  discNumber: z.number().int().min(1).max(20).default(1),
  title: trimmed(300).default(""),
  titleVersion: trimmed(200).default(""),
  titleLanguage: trimmed(8).default(""),
  isrc: z.string().trim().max(20).nullable().optional(),
  genre: trimmed(100).default(""),
  language: trimmed(8).default(""),
  instrumental: z.boolean().default(false),
  explicit: explicitSchema.default("NOT_EXPLICIT"),
  // Optional: omitted fields keep their stored value.
  containsAi: aiUsageSchema.optional(),
  aiRoles: z.array(z.enum(["LYRICS", "AUDIO", "PROCESSING"])).max(3).optional(),
  lyrics: z.string().max(20000).optional(),
  copyrightLine: trimmed(300).default(""),
  notes: trimmed(5000).default(""),
  primaryArtistIds: z.array(uuid).max(20).default([]),
  featuringArtistIds: z.array(uuid).max(20).default([]),
  remixerArtistIds: z.array(uuid).max(20).default([]),
}).merge(contributorsSchema);
export type TrackInput = z.infer<typeof trackInputSchema>;

export const reorderTracksSchema = z.object({
  order: z.array(z.object({ id: uuid, discNumber: z.number().int().min(1).max(20) })).min(1).max(500),
});

export const listQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  field: z.enum(["all", "title", "track", "artist", "label", "upc", "isrc", "catalog", "releaseId", "deliveryId"]).default("all"),
  status: z.string().optional(),
  deliveryStatus: z.string().optional(),
  ackStatus: z.string().optional(),
  labelId: z.string().uuid().optional(),
  artistId: z.string().uuid().optional(),
  type: z.string().optional(),
  genre: z.string().max(100).optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  territory: z.string().length(2).optional(),
  partnerId: z.string().uuid().optional(),
  explicit: z.enum(["NOT_EXPLICIT", "EXPLICIT", "CLEAN"]).optional(),
  missing: z.enum(["metadata", "artwork", "audio"]).optional(),
  sort: z.enum(["updatedAt", "createdAt", "title", "digitalReleaseDate", "status"]).default("updatedAt"),
  dir: z.enum(["asc", "desc"]).default("desc"),
  page: z.coerce.number().int().min(1).max(100000).default(1),
  pageSize: z.coerce.number().int().refine((n) => [25, 50, 100].includes(n)).default(25),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

/**
 * Expected hosts per platform for artist profile URLs (https only). OTHER
 * profiles are matched by their label (X/Twitter, Instagram, Facebook);
 * unknown OTHER labels only need a valid https URL.
 */
const ARTIST_PROFILE_HOSTS: Record<string, string[]> = {
  SPOTIFY: ["open.spotify.com"],
  APPLE_MUSIC: ["music.apple.com", "itunes.apple.com"],
  YOUTUBE: ["youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"],
  DEEZER: ["deezer.com", "www.deezer.com"],
  TIKTOK: ["tiktok.com", "www.tiktok.com"],
  SOUNDCLOUD: ["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com"],
  "META:instagram": ["instagram.com", "www.instagram.com"],
  "META:facebook": ["facebook.com", "www.facebook.com", "m.facebook.com"],
  "OTHER:x": ["x.com", "www.x.com", "twitter.com", "www.twitter.com", "mobile.twitter.com"],
  "OTHER:instagram": ["instagram.com", "www.instagram.com"],
  "OTHER:facebook": ["facebook.com", "www.facebook.com", "m.facebook.com"],
};

const artistProfileSchema = z.object({
  platform: z.enum(["SPOTIFY", "APPLE_MUSIC", "YOUTUBE", "DEEZER", "TIKTOK", "META", "SOUNDCLOUD", "YANDEX_MUSIC", "VK_MUSIC", "OTHER"]),
  identifier: trimmed(300).min(1),
  url: z.string().trim().url().max(1000).nullable().optional().or(z.literal("").transform(() => null)),
  label: z.string().trim().max(100).nullable().optional(),
}).superRefine((p, ctx) => {
  if (!p.url) return;
  let u: URL;
  try { u = new URL(p.url); } catch { return; }
  if (u.protocol !== "https:") { ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["url"], message: "Profile URLs must use https://" }); return; }
  const key = p.platform === "META" || p.platform === "OTHER" ? `${p.platform}:${(p.label ?? "").trim().toLowerCase()}` : p.platform;
  const hosts = ARTIST_PROFILE_HOSTS[key];
  if (hosts && !hosts.includes(u.hostname.toLowerCase())) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["url"], message: "This URL does not belong to the selected platform." });
});

export const artistSchema = z.object({
  version: z.number().int().positive().optional(),
  displayName: trimmed(300).min(1, "Display name is required"),
  legalName: z.string().trim().max(300).nullable().optional(),
  artistType: z.enum(["PERSON", "GROUP", "ORCHESTRA", "CHOIR", "OTHER"]).default("PERSON"),
  country: z.string().trim().toUpperCase().length(2).nullable().optional().or(z.literal("").transform(() => null)),
  notes: z.string().trim().max(5000).nullable().optional(),
  /** Optional primary label (must be visible to the user). Omitted = unchanged on update. */
  primaryLabelId: uuid.nullable().optional().or(z.literal("").transform(() => null)),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  profiles: z.array(artistProfileSchema).max(30).default([]),
});

export const labelSchema = z.object({
  version: z.number().int().positive().optional(),
  name: trimmed(300).min(1, "Label name is required"),
  displayName: z.string().trim().max(300).nullable().optional(),
  /** Internal identifier, unique per workspace when set. */
  code: z.string().trim().max(64).regex(/^[A-Za-z0-9._-]*$/, "Use letters, digits, dot, dash or underscore").nullable().optional().transform((v) => (v === undefined ? undefined : v || null)),
  defaultCopyrightLine: z.string().trim().max(300).nullable().optional(),
  defaultPhonographicLine: z.string().trim().max(300).nullable().optional(),
  defaultGenre: z.string().trim().max(100).nullable().optional(),
  defaultTerritories: z.array(z.string().trim().toUpperCase().length(2)).max(260).default([]),
  defaultPartnerId: uuid.nullable().optional(),
  contactName: z.string().trim().max(200).nullable().optional(),
  contactEmail: z.string().trim().email().max(320).nullable().optional().or(z.literal("").transform(() => null)),
  contactPhone: z.string().trim().max(50).nullable().optional(),
  status: z.enum(["ACTIVE", "INACTIVE"]).default("ACTIVE"),
  notes: z.string().trim().max(5000).nullable().optional(),
});

export const connectionSchema = z.object({
  version: z.number().int().positive().optional(),
  partnerId: uuid,
  name: trimmed(200).min(1),
  environment: z.enum(["PRODUCTION", "TEST"]),
  host: z.string().trim().min(1).max(253).regex(/^[A-Za-z0-9.-]+$/, "Host must be a DNS name or IP address"),
  port: z.number().int().min(1).max(65535).nullable(),
  username: trimmed(100).min(1),
  remoteRoot: z.string().trim().min(1).max(300).regex(/^\//, "Must start with /"),
  authMethod: z.enum(["KEY", "PASSWORD", "KEY_PASSWORD"]).nullable(),
  connectTimeoutSec: z.number().int().min(5).max(300).default(30),
  uploadTimeoutSec: z.number().int().min(30).max(86400).default(600),
  maxRetries: z.number().int().min(0).max(10).default(3),
  // Secrets: write-only. Empty string = keep existing; null = clear.
  password: z.string().max(1000).nullable().optional(),
  privateKey: z.string().max(64 * 1024).nullable().optional(),
  passphrase: z.string().max(1000).nullable().optional(),
});

export const ruleUpdateSchema = z.object({
  key: z.string().min(1).max(100),
  value: z.string().trim().max(1000).nullable(),
  status: z.enum(["UNCONFIRMED", "TEST_ONLY", "PARTNER_CONFIRMED", "NOT_APPLICABLE"]),
  source: z.enum(["MANUAL", "PARTNER_MESSAGE", "USER_CONFIRMATION"]),
  note: z.string().trim().max(2000).default(""),
  expectedVersion: z.number().int().min(0),
});

export const sendDeliverySchema = z.object({
  confirm: z.literal(true),
  /** Echo of what the user saw in the confirmation modal — the server re-checks it. */
  expected: z.object({
    upc: z.string(),
    remoteDir: z.string(),
    ruleFingerprint: z.string(),
    totalBytes: z.string(),
    hostKeyFingerprint: z.string(),
  }),
  idempotencyKey: z.string().min(16).max(100),
});

export const prepareDeliverySchema = z.object({
  connectionId: uuid,
  redelivery: z.boolean().default(false),
});

export const acknowledgementSchema = z.object({
  status: z.enum(["ACCEPTED", "REJECTED", "PENDING"]),
  reference: trimmed(300).default(""),
  note: trimmed(5000).default(""),
  receivedAt: isoDate,
});

export const rightsCaseSchema = z.object({
  version: z.number().int().positive().optional(),
  externalClaimId: trimmed(200).default(""),
  claimant: trimmed(300).default(""),
  platform: z.enum(["SPOTIFY", "YOUTUBE", "APPLE_MUSIC", "DEEZER", "TIKTOK", "META", "OTHER"]),
  category: z.enum(["SOUND_RECORDING_CLAIM", "COMPOSITION_CLAIM", "AUDIO_FINGERPRINT_MATCH", "ARTWORK_COPYRIGHT", "UNAUTHORIZED_DISTRIBUTION", "OWNERSHIP_CONFLICT", "CONTENT_ID_CONFLICT", "TAKEDOWN_REQUEST", "OTHER"]),
  action: z.enum(["REVIEW", "DISPUTE", "RELEASE_CLAIM", "ACCEPT_CLAIM", "PROVIDE_EVIDENCE", "NONE"]).default("REVIEW"),
  labelId: uuid.nullable().optional(),
  artistId: uuid.nullable().optional(),
  releaseId: uuid.nullable().optional(),
  upc: trimmed(20).default(""),
  isrc: trimmed(20).default(""),
  territories: z.array(z.string().trim().toUpperCase().length(2)).max(260).default([]),
  receivedDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  responseDeadline: isoDate,
  status: z.enum(["OPEN", "IN_REVIEW", "RESPONDED", "ESCALATED", "RESOLVED", "DISMISSED"]).default("OPEN"),
  assignedToId: uuid.nullable().optional(),
  notes: trimmed(10000).default(""),
  resolution: trimmed(10000).default(""),
});

export const campaignSchema = z.object({
  releaseId: uuid.nullable().optional(),
  title: trimmed(300).min(1),
  platform: trimmed(100).min(1),
  startDate: isoDate,
  endDate: isoDate,
  budget: z.string().trim().regex(/^$|^\d{1,16}(\.\d{1,2})?$/, "Invalid amount").nullable().optional(),
  currency: z.string().trim().toUpperCase().regex(/^$|^[A-Z]{3}$/).nullable().optional(),
  creativeNotes: trimmed(10000).default(""),
  externalLinks: z.array(z.string().trim().url().max(1000)).max(20).default([]),
  status: z.enum(["PLANNED", "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"]).default("PLANNED"),
});

export const splitSchema = z.object({
  level: z.enum(["LABEL", "RELEASE", "TRACK", "CONTRACT"]),
  labelId: uuid.nullable().optional(),
  releaseId: uuid.nullable().optional(),
  trackId: uuid.nullable().optional(),
  contractReference: trimmed(300).default(""),
  revenueScope: trimmed(50).default("ALL"),
  effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  effectiveTo: isoDate,
  note: trimmed(2000).default(""),
  members: z.array(z.object({
    recipientType: z.enum(["LABEL", "ARTIST", "CONTRIBUTOR", "OTHER"]),
    recipientName: trimmed(300).min(1),
    artistId: uuid.nullable().optional(),
    contributorId: uuid.nullable().optional(),
    /** Decimal string, e.g. "50" or "33.333333" — never a float. */
    percentage: z.string().trim().regex(/^\d{1,3}(\.\d{1,6})?$/, "Percentage must be a decimal number"),
  })).min(1).max(50),
});

export const userInviteSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(320),
  displayName: trimmed(200).min(1),
  roleKey: z.string().min(1).max(50),
  labelId: uuid.nullable().optional(),
  artistId: uuid.nullable().optional(),
});

export const organizationSchema = z.object({
  name: trimmed(200).min(1),
  slug: z.string().trim().toLowerCase().regex(/^[a-z0-9-]{2,60}$/, "Lowercase letters, digits and dashes"),
  storageQuotaGb: z.number().int().min(1).max(1000000).nullable().optional(),
});

export const preferencesSchema = z.object({
  displayName: trimmed(200).min(1).optional(),
  locale: z.enum(["en", "tr", "ru"]).optional(),
  timezone: z.string().trim().max(64).optional(),
  tableDensity: z.enum(["standard", "compact"]).optional(),
  sidebarCollapsed: z.boolean().optional(),
});

export const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(12).max(256),
});

export const columnMappingSchema = z.object({
  mapping: z.record(z.string().max(100), z.string().max(200)),
  options: z.record(z.string(), z.union([z.string(), z.boolean(), z.number()])).optional(),
});

export const uploadInitSchema = z.object({
  purpose: z.enum(["artwork", "audio", "release-document", "rights-document", "legal-document", "promo-asset", "import", "label-logo", "artist-image"]),
  targetId: uuid,
  filename: z.string().trim().min(1).max(255),
  size: z.number().int().positive(),
});

export const financeReportRequestSchema = z.object({
  periodStart: z.string().regex(/^\d{4}-\d{2}$/),
  periodEnd: z.string().regex(/^\d{4}-\d{2}$/),
  reportType: z.enum(["FULL_CATALOG", "PER_LABEL", "PER_ARTIST", "PER_RELEASE", "PER_TRACK", "PER_STORE", "PER_TERRITORY", "CUSTOM"]),
  labelId: uuid.nullable().optional(),
  groupBy: z.array(z.enum(["store", "territory", "labelName", "artistName", "releaseTitle", "trackTitle", "upc", "isrc", "revenueType"])).max(4).optional(),
  /** Believe "Rapor tipi" option the report was created from (display only). */
  scope: z.enum(["allCatalog", "atLeastLabel", "atLeastArtist", "atLeastRelease", "atLeastTrack", "atLeastStore", "atLeastCountry", "perLabels", "perArtists", "perReleases", "perStores", "perCountries"]).optional(),
  /** Restricts the rows to these values of one field ("… seç" options). */
  filter: z.object({
    field: z.enum(["labelName", "artistName", "releaseTitle", "trackTitle", "store", "territory"]),
    values: z.array(z.string().max(300)).min(1).max(100),
  }).optional(),
});

export { z };
