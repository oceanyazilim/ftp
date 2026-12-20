/** Fails if obvious secrets are present in tracked source files (pre-commit / CI guard). */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const root = path.resolve(__dirname, "..");
const SKIP = new Set(["node_modules", ".next", "dist", "data", "legacy", ".git", "coverage", "test-results", "playwright-report"]);
const PATTERNS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, "private key"],
  [/PuTTY-User-Key-File-\d: [\w-]+\r?\nEncryption:/, "PuTTY private key"],
  [/AKIA[0-9A-Z]{16}/, "AWS access key"],
  [/^(AUTH_SECRET|CREDENTIAL_ENCRYPTION_KEY|S3_SECRET_KEY|POSTGRES_PASSWORD)=\S{8,}/m, "secret value in env file"],
];
const hits: string[] = [];
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name) || (name.startsWith(".env") && name !== ".env.example")) continue;
    const p = path.join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) walk(p);
    else if (st.size < 2_000_000 && /\.(ts|tsx|js|mjs|json|ya?ml|md|toml|env|example|prisma|sql)$/.test(name)) {
      const text = readFileSync(p, "utf8");
      for (const [re, what] of PATTERNS) if (re.test(text) && !p.includes(`${path.sep}tests${path.sep}`)) hits.push(`${path.relative(root, p)}: ${what}`);
    }
  }
};
walk(root);
if (hits.length) {
  console.error(`Possible secrets found:\n${hits.join("\n")}`);
  process.exit(1);
}
console.log("No secrets found in tracked sources.");
