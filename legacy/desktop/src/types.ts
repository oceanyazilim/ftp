// Backend (Rust) ile paylaşılan tipler. Hiçbir tip parola veya anahtar içeriği taşımaz.

export interface Track {
  id: string;
  position: number;
  isrc: string;
  title: string;
  artists: string[];
  composers: string[];
  lyricists: string[];
  producers: string[];
  instrumental: boolean;
  genre: string;
  wavPath: string | null;
}

export interface Release {
  id: string;
  upc: string;
  title: string;
  artists: string[];
  label: string;
  originalReleaseDate: string;
  territories: string[];
  catalogCode: string;
  artworkPath: string | null;
  artworkConvertedPath: string | null;
  notes: string;
  createdAt: string;
  updatedAt: string;
  tracks: Track[];
}

export interface AppError {
  code: string;
  message: string;
}

export type Res<T> = { Ok: T } | { Err: AppError };

export interface WavInfo {
  sizeBytes: number;
  sampleRate: number;
  bitsPerSample: number;
  channels: number;
  formatTag: number;
  formatName: string;
  durationSecs: number;
  dataBytes: number;
}

export interface ArtworkInfo {
  width: number;
  height: number;
  format: string;
  sizeBytes: number;
  hasAlpha: boolean;
  exifOrientation: number;
  isSquare: boolean;
  deliverableAsIs: boolean;
  problems: string[];
  thumbnail: string;
}

export interface Issue {
  severity: "error" | "warning";
  code: string;
  field: string;
  trackId: string | null;
  trackPosition: number | null;
  message: string;
}

export interface ValidationResult {
  issues: Issue[];
  wav: Record<string, Res<WavInfo>>;
  artwork: Res<ArtworkInfo> | null;
  converted: Res<ArtworkInfo> | null;
  readiness: Readiness;
}

export type Readiness = "draft" | "needs_validation" | "ready";

export interface ReleaseSummary {
  id: string;
  title: string;
  artists: string[];
  upc: string;
  trackCount: number;
  readiness: Readiness;
  errorCount: number;
  warningCount: number;
  lastDeliveryStatus: DeliveryStatus | null;
  thumbnail: string | null;
  updatedAt: string;
}

export type DeliveryStatus =
  | "ready"
  | "queued"
  | "uploading"
  | "paused"
  | "failed"
  | "cancelled"
  | "uploaded_awaiting"
  | "accepted"
  | "rejected";

export interface DeliveryFile {
  seq: number;
  kind: "audio" | "artwork" | "excel" | "marker";
  sourceName: string;
  deliveryName: string;
  remotePath: string;
  upload: boolean;
  size: number;
  sha256: string;
  bytesSent: number;
  status: string;
  verified: string | null;
}

export interface Delivery {
  id: string;
  releaseId: string;
  upc: string;
  attemptNo: number;
  packageVersion: number;
  status: DeliveryStatus;
  isRedelivery: boolean;
  rulesFingerprint: string;
  remoteDir: string;
  target: string;
  packageDir: string;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  errorCode: string | null;
  errorSummary: string | null;
  retryCount: number;
  partnerNote: string;
  releaseTitle: string;
  files: DeliveryFile[];
}

export interface DeliveryEvent {
  ts: string;
  level: "info" | "warn" | "error";
  message: string;
}

export interface Progress {
  deliveryId: string;
  phase: string;
  fileSeq: number;
  fileName: string;
  fileSent: number;
  fileTotal: number;
  totalSent: number;
  totalBytes: number;
  speedBps: number;
  etaSecs: number | null;
  attempt: number;
}

export interface ExcelRow {
  upc: string;
  isrc: string;
  releaseArtists: string;
  releaseName: string;
  trackArtists: string;
  trackName: string;
  composers: string;
  lyricists: string;
  share: number;
  countries: string;
  position: number;
  date: string;
  trackLink: string | null;
  artworkLink: string | null;
  genre: string;
  label: string;
  catalog: string;
}

export interface PlannedFile {
  kind: string;
  trackId: string | null;
  sourcePath: string | null;
  deliveryName: string;
  remotePath: string;
  upload: boolean;
  size: number;
}

export interface RuleGate {
  rule: string;
  blocking: boolean;
  message: string;
}

export interface Plan {
  folder: string;
  remoteDir: string;
  excelName: string;
  excelRemoteDir: string | null;
  excelViaSftp: boolean;
  markerName: string | null;
  files: PlannedFile[];
  rows: ExcelRow[];
  excelFinal: boolean;
  gates: RuleGate[];
  namesAreDefaults: boolean;
}

export interface PriorDelivery {
  id: string;
  status: DeliveryStatus;
  createdAt: string;
  attemptNo: number;
}

export interface DeliveryPreview {
  plan: Plan | null;
  planError: AppError | null;
  target: { host: string; port: number | null; user: string; root: string };
  issues: Issue[];
  prior: PriorDelivery[];
  needsRedelivery: boolean;
  redeliveryAllowed: boolean;
  diff: { previousId: string | null; metadataChanges: string[]; fileChanges: string[] };
  credentials: { settingsComplete: boolean; missing: string[]; hostKeyTrusted: boolean };
  totalBytes: number;
  rulesFingerprint: string;
  readyPackages: Delivery[];
}

export type SecretStatus = "session" | "stored" | "env_file" | "missing" | "store_unavailable";
export type SecretKind = "account_password" | "key_passphrase";

export interface ConnSettings {
  host: string;
  port: number | null;
  user: string;
  root: string;
  authMethod: "key" | "password" | "key+password" | null;
  timeoutSecs: number;
  maxRetries: number;
}

export interface ObservedHostKey {
  algorithm: string;
  fingerprint: string;
}

export interface HostKey {
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
  trustedAt: string;
}

export interface SettingsView {
  settings: ConnSettings;
  key: {
    selected: boolean;
    fileName: string | null;
    status: "ok" | "missing" | "passphrase_needed" | "passphrase_wrong" | "unsupported" | "not_selected";
    algorithm: string | null;
    message: string | null;
  };
  accountPassword: SecretStatus;
  keyPassphrase: SecretStatus;
  hostKey: HostKey | null;
  pendingHostKey: ObservedHostKey | null;
  expectedFingerprint: string | null;
  envFile: string | null;
  envHasSecrets: boolean;
}

export interface TestReport {
  hostKey: ObservedHostKey;
  authenticated: boolean;
  remoteRootExists: boolean;
  remoteRootListable: boolean;
  entryCount: number | null;
  note: string;
}

export interface TestOutcome {
  ok: boolean;
  report: TestReport | null;
  error: AppError | null;
  unknownHostKey: ObservedHostKey | null;
  expectedFingerprintMatch: boolean | null;
}

export type RuleStatus = "unconfirmed" | "confirmed" | "not_applicable";
export interface Rule {
  key: string;
  value: string | null;
  status: RuleStatus;
  source: "manual" | "partner_message" | "user_confirmation";
  confirmedAt: string | null;
  note: string;
}

export interface RulesView {
  rules: Rule[];
  gates: RuleGate[];
  fingerprint: string;
  stalePackages: number;
}

export interface AppInfo {
  version: string;
  dataDir: string;
  schemaVersion: number;
  envFile: string | null;
  rulesFile: string | null;
  sqliteEncrypted: boolean;
}

export interface Reference {
  genres: string[];
  countries: string[];
  defaultGenre: string;
}
