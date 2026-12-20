import "server-only";

/**
 * Startup environment validation. The app refuses to run with insecure
 * defaults: missing AUTH_SECRET, database or storage configuration is fatal.
 * A missing CREDENTIAL_ENCRYPTION_KEY does not stop the app, but credential
 * storage is disabled (never falls back to plaintext).
 */
let checked = false;

export function assertEnv(): void {
  if (checked) return;
  const problems: string[] = [];
  const env = process.env;
  if (!env.DATABASE_URL) problems.push("DATABASE_URL is required.");
  if (!env.AUTH_SECRET || env.AUTH_SECRET.length < 32) problems.push("AUTH_SECRET must be set (at least 32 characters).");
  if (!env.APP_URL) problems.push("APP_URL is required (public base URL, used for CSRF origin checks and invitation links).");
  const storage = env.STORAGE_PROVIDER ?? "local";
  if (storage === "local" && !env.STORAGE_ROOT) problems.push("STORAGE_ROOT is required for local storage.");
  if (storage === "s3" && (!env.S3_BUCKET || !env.S3_ACCESS_KEY || !env.S3_SECRET_KEY)) problems.push("S3_BUCKET, S3_ACCESS_KEY and S3_SECRET_KEY are required for S3 storage.");
  if (env.NODE_ENV === "production" && env.APP_URL && !env.APP_URL.startsWith("https://") && env.ALLOW_INSECURE_HTTP !== "1") {
    problems.push("APP_URL must use https:// in production (set ALLOW_INSECURE_HTTP=1 only for an isolated local test).");
  }
  for (const k of Object.keys(env)) {
    if (k.startsWith("NEXT_PUBLIC_") && /SECRET|KEY|PASSWORD|TOKEN/i.test(k)) problems.push(`${k}: secrets must never be exposed through NEXT_PUBLIC_ variables.`);
  }
  if (problems.length) throw new Error(`Ocean Delivery configuration error:\n- ${problems.join("\n- ")}`);
  checked = true;
}

export const appUrl = () => (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, "");
