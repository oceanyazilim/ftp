import type { RuleDefinition, RuleSet, RuleGate, RuleValue } from "@ocean/partner-adapters";

export const R = {
  // Fixed profile facts (confirmed by the partner)
  DELIVERY_METHOD: "PROFILE_DELIVERY_METHOD",
  AUDIO_FORMAT: "PROFILE_AUDIO_FORMAT",
  ARTWORK_FORMAT: "PROFILE_ARTWORK_FORMAT",
  ARTWORK_SIZE: "PROFILE_ARTWORK_SIZE_PX",
  COPYRIGHT_SHARE: "PROFILE_COPYRIGHT_SHARE_PCT",
  INSTRUMENTAL_NO_LYRICIST: "PROFILE_INSTRUMENTAL_NO_LYRICIST",
  DEFAULT_GENRE: "PROFILE_DEFAULT_GENRE",
  WORLDWIDE_CODE: "PROFILE_WORLDWIDE_CODE",
  CATALOG_MAX_LEN: "PROFILE_CATALOG_MAX_LEN",
  PRODUCER_SEPARATE: "PROFILE_PRODUCER_COMPOSER_SEPARATE",
  EXCEL_TEMPLATE: "PROFILE_EXCEL_TEMPLATE",
  // Pending partner confirmation
  RELEASE_FOLDER: "PARTNER_RELEASE_FOLDER_RULE",
  ASSET_NAMING: "PARTNER_ASSET_NAMING_RULE",
  EXCEL_FILENAME: "PARTNER_EXCEL_FILENAME_RULE",
  EXCEL_SUBMISSION: "PARTNER_EXCEL_SUBMISSION_METHOD",
  EXCEL_REMOTE_PATH: "PARTNER_EXCEL_REMOTE_PATH_RULE",
  MEDIA_REFERENCE: "PARTNER_MEDIA_REFERENCE_FORMAT",
  IMPORT_TRIGGER: "PARTNER_IMPORT_TRIGGER",
  COMPLETION_MARKER: "PARTNER_COMPLETION_MARKER_SPEC",
  STAGING: "PARTNER_STAGING_POLICY",
  REDELIVERY: "PARTNER_REDELIVERY_POLICY",
  ACKNOWLEDGEMENT: "PARTNER_ACKNOWLEDGEMENT_METHOD",
  HOST_KEY: "PARTNER_HOST_KEY_FINGERPRINT",
  PRODUCER_MAPPING: "PARTNER_PRODUCER_MAPPING",
  STORE_RESTRICTIONS: "PARTNER_STORE_RESTRICTION_METHOD",
  DDEX_SENDER_DPID: "PARTNER_DDEX_SENDER_DPID",
  DDEX_SENDER_NAME: "PARTNER_DDEX_SENDER_NAME",
} as const;

export const EXCEL_METHOD = "excel+sftp";
export const DDEX_METHOD = "ddex-ern432+sftp";

export const RULE_DEFINITIONS: RuleDefinition[] = [
  { key: R.DELIVERY_METHOD, group: "profile", critical: true, label: "Delivery method", description: "How releases are sent: excel+sftp (Excel template) or ddex-ern432+sftp (DDEX ERN 4.3.2 XML, as described in the partner manual).", example: DDEX_METHOD },
  { key: R.AUDIO_FORMAT, group: "profile", critical: true, label: "Audio format", description: "WAV audio files." },
  { key: R.ARTWORK_FORMAT, group: "profile", critical: true, label: "Artwork format", description: "JPG artwork." },
  { key: R.ARTWORK_SIZE, group: "profile", critical: true, label: "Artwork dimensions", description: "Artwork must be exactly N × N pixels." },
  { key: R.COPYRIGHT_SHARE, group: "profile", critical: true, label: "Copyright share", description: "Share of copyrights in track: 100% (written as numeric 1 with 0% format)." },
  { key: R.INSTRUMENTAL_NO_LYRICIST, group: "profile", critical: false, label: "Instrumental tracks", description: "Instrumental tracks have no lyricist." },
  { key: R.DEFAULT_GENRE, group: "profile", critical: false, label: "Default genre", description: "Default genre proposed for new tracks." },
  { key: R.WORLDWIDE_CODE, group: "profile", critical: true, label: "Worldwide territory code", description: "Code used for worldwide distribution." },
  { key: R.CATALOG_MAX_LEN, group: "profile", critical: true, label: "Catalog number length", description: "Maximum characters of the internal catalogue code." },
  { key: R.PRODUCER_SEPARATE, group: "profile", critical: false, label: "Producer vs composer", description: "Producer and composer are separate roles; producers are never written as composers." },
  { key: R.EXCEL_TEMPLATE, group: "profile", critical: true, label: "Excel template", description: "Template contract version (sheet names, column names, column order, formats)." },
  { key: R.RELEASE_FOLDER, group: "pending", critical: true, label: "Release folder", description: "Remote folder per release. Variables: {upc}, {catalog}, {delivery} (UTC timestamp).", example: "{upc}" },
  { key: R.ASSET_NAMING, group: "pending", critical: true, label: "Asset naming", description: "'track pattern;artwork name'. Variables: {nnn} (zero-padded) or {n}.", example: "track_{nnn}.wav;image.jpg" },
  { key: R.EXCEL_FILENAME, group: "pending", critical: true, label: "Excel file name", description: "Variables: {upc}, {catalog}. Must end with .xlsx.", example: "{upc}.xlsx" },
  { key: R.EXCEL_SUBMISSION, group: "pending", critical: true, label: "Excel submission method", description: "'sftp' uploads the Excel; anything else keeps it as a local file for manual submission.", example: "sftp" },
  { key: R.EXCEL_REMOTE_PATH, group: "pending", critical: true, label: "Excel remote location", description: "'{release_folder}', '{root}' or a relative path under the remote root.", example: "{release_folder}" },
  { key: R.MEDIA_REFERENCE, group: "pending", critical: true, label: "Media reference format", description: "Excel 'Link' columns. Variables: {host} {root} {folder} {file} {path}.", example: "resources/{file}" },
  { key: R.IMPORT_TRIGGER, group: "pending", critical: false, label: "Import trigger", description: "'automatic', 'notify' or 'marker_file'.", example: "automatic" },
  { key: R.COMPLETION_MARKER, group: "pending", critical: false, label: "Completion marker", description: "Marker file name (only with import trigger 'marker_file').", example: "delivery.complete" },
  { key: R.STAGING, group: "pending", critical: false, label: "Staging policy", description: "'none' or 'temp_suffix:.part'. When unknown files are uploaded with final names and Excel last.", example: "none" },
  { key: R.REDELIVERY, group: "pending", critical: false, label: "Redelivery policy", description: "What to do when the same UPC is delivered again. Contains 'overwrite' to allow replacing files. Unconfirmed ⇒ redelivery blocked." },
  { key: R.ACKNOWLEDGEMENT, group: "pending", critical: false, label: "Acknowledgement method", description: "How acceptance/rejection is communicated. Recorded manually in Ocean Delivery.", example: "manual" },
  { key: R.HOST_KEY, group: "pending", critical: false, label: "Host key fingerprint", description: "SHA-256 fingerprint confirmed by the partner. Verified per SFTP connection." },
  { key: R.PRODUCER_MAPPING, group: "pending", critical: false, label: "Producer mapping", description: "Where producer credits go. The template has no producer column; producers are never written as composers." },
  { key: R.STORE_RESTRICTIONS, group: "pending", critical: false, label: "Store restrictions", description: "Use account_panel: followed by the exact semicolon-separated stores covered by the account. For releases marked ADDITIONAL_SETTINGS_OFF, keep Additional settings off on the imported draft. No store list is sent in the file." },
  { key: R.DDEX_SENDER_DPID, group: "pending", critical: false, label: "DDEX sender ID (DPID)", description: "Your own DDEX Party ID, written as the message sender. Required only for the ddex-ern432+sftp delivery method." },
  { key: R.DDEX_SENDER_NAME, group: "pending", critical: false, label: "DDEX sender name", description: "Company name registered with your DPID. When empty, the release label name is used." },
];

const PROFILE_DEFAULTS: Record<string, string> = {
  [R.DELIVERY_METHOD]: "excel+sftp",
  [R.AUDIO_FORMAT]: "wav",
  [R.ARTWORK_FORMAT]: "jpg",
  [R.ARTWORK_SIZE]: "1400",
  [R.COPYRIGHT_SHARE]: "100",
  [R.INSTRUMENTAL_NO_LYRICIST]: "true",
  [R.DEFAULT_GENRE]: "Electronic",
  [R.WORLDWIDE_CODE]: "WW",
  [R.CATALOG_MAX_LEN]: "10",
  [R.PRODUCER_SEPARATE]: "true",
  [R.EXCEL_TEMPLATE]: "zvonko-excel-v1",
};

export function defaultRules(): Omit<RuleValue, "version" | "confirmedAt" | "confirmedBy">[] {
  return RULE_DEFINITIONS.map((d) => ({
    key: d.key,
    value: PROFILE_DEFAULTS[d.key] ?? null,
    status: d.group === "profile" ? "PARTNER_CONFIRMED" : "UNCONFIRMED",
    source: d.group === "profile" ? "PARTNER_MESSAGE" : "SYSTEM_DEFAULT",
    note: d.group === "profile" ? "Fixed partner profile rule." : "",
  }));
}

/**
 * Example values seen during the desktop test phase. They are offered in the
 * UI as TEST_ONLY suggestions and are NEVER assumed to be real partner rules.
 */
export const TEST_EXAMPLES: Record<string, string> = {
  [R.RELEASE_FOLDER]: "{upc}",
  [R.ASSET_NAMING]: "track_{nnn}.wav;image.jpg",
  [R.EXCEL_FILENAME]: "{upc}.xlsx",
  [R.EXCEL_SUBMISSION]: "sftp",
  [R.EXCEL_REMOTE_PATH]: "{release_folder}",
  [R.MEDIA_REFERENCE]: "ftp://{host}{root}/{folder}/{file}",
  [R.ACKNOWLEDGEMENT]: "manual",
};

export const usesDdex = (rs: RuleSet) => rs.value(R.DELIVERY_METHOD)?.toLowerCase() === DDEX_METHOD;
export const excelViaSftp = (rs: RuleSet) => rs.value(R.EXCEL_SUBMISSION)?.toLowerCase() === "sftp";
export const usesMarker = (rs: RuleSet) => rs.value(R.IMPORT_TRIGGER)?.toLowerCase() === "marker_file";

export type Staging = { kind: "none" } | { kind: "temp_suffix"; ext: string };
export function staging(rs: RuleSet): Staging {
  const v = rs.value(R.STAGING);
  if (v?.startsWith("temp_suffix")) {
    const ext = v.split(":")[1]?.trim() || ".part";
    return { kind: "temp_suffix", ext: /^\.[A-Za-z0-9_-]{1,10}$/.test(ext) ? ext : ".part" };
  }
  return { kind: "none" };
}

export function intRule(rs: RuleSet, key: string, fallback: number | null): number | null {
  const v = rs.value(key);
  const n = v ? Number.parseInt(v, 10) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Rule gates for a delivery (ported from rules.rs `delivery_gates`). */
export function deliveryGates(rs: RuleSet, restrictions: readonly { kind: string; value: string }[] = []): RuleGate[] {
  const g: RuleGate[] = [];
  const need = (key: string, msg: string) => {
    if (!rs.satisfied(key)) g.push({ rule: key, blocking: true, message: msg });
  };
  for (const d of RULE_DEFINITIONS.filter((d) => d.group === "profile" && d.critical)) {
    need(d.key, `Profile rule '${d.label}' is not confirmed.`);
  }
  // Territory codes are independent of storefronts. A panel policy only covers
  // its exact allowlist. Never silently apply it to a different set or exclusions.
  const requested = restrictions.filter(x => x.kind !== "OTHER");
  if (requested.length) {
    const method = rs.value(R.STORE_RESTRICTIONS);
    const prefix = "account_panel:";
    const covered = new Set(method?.startsWith(prefix)
      ? method.slice(prefix.length).split(";").map(name => name.trim()).filter(Boolean) : []);
    const panelDefault = restrictions.some(x => x.kind === "OTHER" && x.value === "ADDITIONAL_SETTINGS_OFF");
    const matches = panelDefault && covered.size === new Set(requested.map(x => x.value)).size &&
      requested.every(x => x.kind === "STORE_INCLUDE_ONLY" && covered.has(x.value));
    g.push({ rule: R.STORE_RESTRICTIONS, blocking: !matches, message: matches
      ? "Review the selected stores in Additional settings after import. Store names are not embedded in the package."
      : "Selected stores do not match the configured account scope." });
  }
  if (usesDdex(rs)) {
    // Folder layout, file references, completion marker and result files are defined by the partner's DDEX 4 manual.
    need(R.DDEX_SENDER_DPID, "The sender DDEX Party ID (DPID) is not configured; a DDEX message cannot be generated.");
    if (rs.mode === "PRODUCTION" && rs.value(R.DDEX_SENDER_DPID) === "PADPIDA0000000001") {
      g.push({ rule: R.DDEX_SENDER_DPID, blocking: true, message: "Replace the example DPID with your assigned sender ID." });
    }
    return g;
  }
  if (rs.value(R.EXCEL_TEMPLATE) === "zvonko-excel-ru-v2") {
    if (!excelViaSftp(rs) || rs.value(R.EXCEL_REMOTE_PATH) !== "{release_folder}" || rs.value(R.MEDIA_REFERENCE) !== "resources/{file}") {
      g.push({ rule: R.MEDIA_REFERENCE, blocking: true, message: "Use sftp, {release_folder} and resources/{file} for the Russian Excel template." });
    }
    need(R.IMPORT_TRIGGER, "Confirm how the Excel package starts processing.");
  }
  need(R.RELEASE_FOLDER, "Release folder rule is not confirmed; media upload cannot start.");
  need(R.ASSET_NAMING, "Asset naming rule is not confirmed; media upload cannot start.");
  need(R.MEDIA_REFERENCE, "Excel media reference format is not confirmed; the final Excel cannot be generated.");
  need(R.EXCEL_FILENAME, "Excel file name rule is not confirmed.");
  need(R.EXCEL_SUBMISSION, "Excel submission method is not confirmed.");
  if (excelViaSftp(rs) && !rs.satisfied(R.EXCEL_REMOTE_PATH)) {
    g.push({ rule: R.EXCEL_REMOTE_PATH, blocking: true, message: "Excel is submitted via SFTP but its remote location is not confirmed." });
  }
  if (usesMarker(rs) && !rs.value(R.COMPLETION_MARKER)) {
    g.push({ rule: R.COMPLETION_MARKER, blocking: true, message: "Marker-file import trigger selected but the marker specification is not confirmed." });
  }
  if (!rs.value(R.IMPORT_TRIGGER)) {
    g.push({ rule: R.IMPORT_TRIGGER, blocking: false, message: "Import trigger is not confirmed; an upload is never shown as completed processing." });
  }
  if (!rs.value(R.STAGING)) {
    g.push({ rule: R.STAGING, blocking: false, message: "Staging policy is not confirmed; files are uploaded with final names and the Excel last." });
  }
  if (!rs.value(R.ACKNOWLEDGEMENT)) {
    g.push({ rule: R.ACKNOWLEDGEMENT, blocking: false, message: "Acknowledgement method is unknown; status stays 'Awaiting partner acknowledgement'." });
  }
  if (!rs.value(R.REDELIVERY)) {
    g.push({ rule: R.REDELIVERY, blocking: false, message: "Redelivery policy is not confirmed; the same UPC cannot be delivered twice." });
  }
  return g;
}
