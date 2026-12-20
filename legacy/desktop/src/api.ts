// Backend komutlarının tipli sarmalayıcıları. Frontend dosya sistemine, ağa veya
// credential kasasına doğrudan erişmez; her şey bu komutlar üzerinden Rust'ta yürür.
import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type {
  AppError,
  AppInfo,
  ArtworkInfo,
  ConnSettings,
  Delivery,
  DeliveryEvent,
  DeliveryPreview,
  HostKey,
  Progress,
  Reference,
  Release,
  ReleaseSummary,
  Res,
  Rule,
  RulesView,
  SecretKind,
  SecretStatus,
  SettingsView,
  TestOutcome,
  ValidationResult,
  WavInfo,
} from "./types";

export function isAppError(e: unknown): e is AppError {
  return typeof e === "object" && e !== null && "code" in e && "message" in e;
}

export function errorText(e: unknown): string {
  if (isAppError(e)) return e.message;
  if (e instanceof Error) return e.message;
  return String(e);
}

export function unwrap<T>(r: Res<T> | null | undefined): T | null {
  if (!r) return null;
  return "Ok" in r ? r.Ok : null;
}
export function resError<T>(r: Res<T> | null | undefined): AppError | null {
  if (!r) return null;
  return "Err" in r ? r.Err : null;
}

export const api = {
  appInfo: () => invoke<AppInfo>("app_info"),
  reference: () => invoke<Reference>("reference_lists"),

  listReleases: () => invoke<ReleaseSummary[]>("list_releases"),
  getRelease: (id: string) => invoke<Release>("get_release", { id }),
  saveRelease: (release: Release) => invoke<Release>("save_release", { release }),
  deleteRelease: (id: string) => invoke<void>("delete_release", { id }),
  pickWavFiles: () => invoke<{ path: string; fileName: string; info: Res<WavInfo> }[]>("pick_wav_files"),
  pickArtwork: () => invoke<[string, Res<ArtworkInfo>] | null>("pick_artwork"),
  probeWav: (path: string) => invoke<WavInfo>("probe_wav", { path }),
  probeArtwork: (path: string) => invoke<ArtworkInfo>("probe_artwork", { path }),
  convertArtwork: (releaseId: string, background: string | null) =>
    invoke<Release>("convert_artwork", { releaseId, background }),
  validate: (id: string) => invoke<ValidationResult>("validate_release", { id }),

  deliveryPreview: (id: string) => invoke<DeliveryPreview>("delivery_preview", { id }),
  prepareDelivery: (id: string, redelivery: boolean) => invoke<Delivery>("prepare_delivery", { id, redelivery }),
  enqueue: (id: string) => invoke<void>("enqueue_delivery", { id }),
  pause: (id: string) => invoke<void>("pause_delivery", { id }),
  cancel: (id: string) => invoke<void>("cancel_delivery", { id }),
  listDeliveries: (scope: "queue" | "history") => invoke<Delivery[]>("list_deliveries", { scope }),
  deliveryEvents: (id: string) => invoke<DeliveryEvent[]>("delivery_events", { id }),
  setPartnerResult: (id: string, result: "accepted" | "rejected" | "awaiting", note: string) =>
    invoke<void>("set_partner_result", { id, result, note }),
  saveDeliveryExcel: (id: string) => invoke<string | null>("save_delivery_excel", { id }),

  getSettings: () => invoke<SettingsView>("get_settings"),
  saveSettings: (settings: ConnSettings) => invoke<void>("save_settings", { settings }),
  pickKeyFile: () => invoke<boolean>("pick_key_file"),
  clearKeyFile: () => invoke<void>("clear_key_file"),
  setSecret: (kind: SecretKind, value: string, persist: boolean) =>
    invoke<SecretStatus>("set_secret", { kind, value, persist }),
  clearSecret: (kind: SecretKind) => invoke<SecretStatus>("clear_secret", { kind }),
  moveEnvSecrets: (blankFile: boolean) => invoke<number>("move_env_secrets", { blankFile }),
  reloadEnvFile: (overwrite: boolean) => invoke<string | null>("reload_env_file", { overwrite }),
  testConnection: () => invoke<TestOutcome>("test_connection"),
  trustHostKey: (fingerprint: string) => invoke<HostKey>("trust_host_key", { fingerprint }),
  forgetHostKey: () => invoke<void>("forget_host_key"),

  getRules: () => invoke<RulesView>("get_rules"),
  saveRule: (rule: Rule) => invoke<void>("save_rule", { rule }),
  importRulesFile: () => invoke<number>("import_rules_file"),

  backupCreate: (includeMedia: boolean) => invoke<string | null>("backup_create", { includeMedia }),
  backupRestore: () => invoke<string | null>("backup_restore"),
  diagnosticsExport: () => invoke<string | null>("diagnostics_export"),
};

export function onProgress(cb: (p: Progress) => void): Promise<UnlistenFn> {
  return listen<Progress>("transfer-progress", (e) => cb(e.payload));
}
export function onDeliveryChanged(cb: (id: string) => void): Promise<UnlistenFn> {
  return listen<string>("delivery-changed", (e) => cb(e.payload));
}
