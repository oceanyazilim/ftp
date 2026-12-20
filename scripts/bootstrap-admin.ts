/**
 * Secure first-administrator bootstrap (run once after the first migration):
 *   OCEAN_ADMIN_EMAIL=... OCEAN_ADMIN_NAME="..." OCEAN_ORG_NAME="..." OCEAN_ORG_SLUG=... npm run bootstrap:admin
 * The password is read from OCEAN_ADMIN_PASSWORD_FILE (Docker secret) or from
 * an interactive prompt — never from the command line and never hard-coded.
 * Refuses to run when a Super Administrator already exists.
 */
import { readFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

async function promptHidden(q: string): Promise<string> {
  const muted = new Writable({ write: (_c, _e, cb) => cb() });
  process.stdout.write(q);
  const rl = createInterface({ input: process.stdin, output: muted, terminal: true });
  const answer = await new Promise<string>((r) => rl.question("", r));
  rl.close();
  process.stdout.write("\n");
  return answer;
}

async function main() {
  const email = process.env.OCEAN_ADMIN_EMAIL;
  if (!email) throw new Error("Set OCEAN_ADMIN_EMAIL.");
  let password = process.env.OCEAN_ADMIN_PASSWORD_FILE ? readFileSync(process.env.OCEAN_ADMIN_PASSWORD_FILE, "utf8").trim() : "";
  if (!password) {
    if (!process.stdin.isTTY) throw new Error("Provide OCEAN_ADMIN_PASSWORD_FILE or run interactively.");
    password = await promptHidden("Administrator password: ");
    if (password !== (await promptHidden("Repeat password: "))) throw new Error("Passwords do not match.");
  }
  const { bootstrapAdmin, ensurePartner } = await import("@ocean/services");
  const r = await bootstrapAdmin({
    email, password, displayName: process.env.OCEAN_ADMIN_NAME ?? "Administrator",
    organizationName: process.env.OCEAN_ORG_NAME ?? "Ocean Delivery", organizationSlug: process.env.OCEAN_ORG_SLUG ?? "ocean-delivery",
  });
  await ensurePartner("zvonko-digital");
  console.log(`Super Administrator created (user ${r.userId}).`);
  const { prisma } = await import("@ocean/database");
  await prisma.$disconnect();
}

main().catch((e) => { console.error((e as Error).message); process.exit(1); });
