import path from "node:path";
import { AppError, storageKey } from "@ocean/shared";
import { LocalStorageProvider } from "./local";
import { S3CompatibleStorageProvider } from "./s3";
import type { StorageProvider } from "./provider";

export * from "./provider";
export * from "./local";
export * from "./s3";
export * from "./media";

let provider: StorageProvider | null = null;
let staging: LocalStorageProvider | null = null;

/** Storage provider selected by STORAGE_PROVIDER (local | s3). */
export function getStorage(env: NodeJS.ProcessEnv = process.env): StorageProvider {
  if (provider) return provider;
  const kind = env.STORAGE_PROVIDER ?? "local";
  if (kind === "local") {
    if (!env.STORAGE_ROOT) throw new AppError("storage_misconfigured", "STORAGE_ROOT is not set.", 500);
    provider = new LocalStorageProvider(env.STORAGE_ROOT);
  } else if (kind === "s3") {
    if (!env.S3_BUCKET || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY) {
      throw new AppError("storage_misconfigured", "S3_BUCKET, S3_ACCESS_KEY and S3_SECRET_KEY are required for S3 storage.", 500);
    }
    provider = new S3CompatibleStorageProvider({
      endpoint: env.S3_ENDPOINT, region: env.S3_REGION ?? "us-east-1", bucket: env.S3_BUCKET,
      accessKeyId: env.S3_ACCESS_KEY, secretAccessKey: env.S3_SECRET_KEY,
    });
  } else {
    throw new AppError("storage_misconfigured", `Unknown STORAGE_PROVIDER '${kind}'.`, 500);
  }
  return provider;
}

/** Local staging area for resumable uploads and package assembly. */
export function getStaging(env: NodeJS.ProcessEnv = process.env): LocalStorageProvider {
  staging ??= new LocalStorageProvider(env.STAGING_ROOT ?? path.join(env.STORAGE_ROOT ?? "./data/storage", "..", "staging"));
  return staging;
}

export function setStorageForTests(p: StorageProvider | null, s?: LocalStorageProvider | null): void {
  provider = p;
  if (s !== undefined) staging = s;
}

/** Canonical storage layout. Only ids and safe segments are used. */
export const keys = {
  releaseArtwork: (org: string, release: string, asset: string, ext: string) =>
    storageKey("organizations", org, "releases", release, "artwork", `${asset}.${ext}`),
  releaseAudio: (org: string, release: string, asset: string) =>
    storageKey("organizations", org, "releases", release, "audio", `${asset}.wav`),
  releaseDocument: (org: string, release: string, asset: string, ext: string) =>
    storageKey("organizations", org, "releases", release, "documents", `${asset}.${ext}`),
  deliveryFile: (org: string, delivery: string, name: string) =>
    storageKey("organizations", org, "deliveries", delivery, "package", name),
  deliveryManifest: (org: string, delivery: string) =>
    storageKey("organizations", org, "deliveries", delivery, "manifest", "manifest.json"),
  deliveryPrefix: (org: string, delivery: string) => `organizations/${org}/deliveries/${delivery}/`,
  report: (org: string, id: string, ext: string) => storageKey("organizations", org, "reports", `${id}.${ext}`),
  importFile: (org: string, id: string, ext: string) => storageKey("organizations", org, "imports", `${id}.${ext}`),
  rightsDocument: (org: string, caseId: string, id: string, ext: string) => storageKey("organizations", org, "rights", caseId, `${id}.${ext}`),
  legalDocument: (org: string, id: string, ext: string) => storageKey("organizations", org, "documents", `${id}.${ext}`),
  promoAsset: (org: string, id: string, ext: string) => storageKey("organizations", org, "promotion", `${id}.${ext}`),
  labelLogo: (org: string, label: string, ext: string) => storageKey("organizations", org, "labels", `${label}.${ext}`),
  artistImage: (org: string, artist: string, ext: string) => storageKey("organizations", org, "artists", `${artist}.${ext}`),
  uploadStaging: (session: string) => storageKey("uploads", `${session}.part`),
  orgPrefix: (org: string) => `organizations/${org}/`,
};
