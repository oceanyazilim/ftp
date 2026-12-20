import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { link, mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { prisma, Prisma } from "@ocean/database";

const tables = ["organizations", "labels", "artists", "contributors", "releases", "release_artists",
  "tracks", "track_artists", "track_contributors", "release_assets", "track_assets",
  "release_territories", "release_distribution_rules"] as const;
type Asset = { storageKey: string; sizeBytes: number; sha256: string };
type Bundle = {
  nonce: string;
  accounts: { name: string; email: string; role: string; passwordHash: string }[];
  catalog: Record<typeof tables[number], Record<string, unknown>[]> & {
    release_assets: Asset[]; track_assets: Asset[]; organizations: { id: string }[];
  };
  chunks: string[][];
};
const hex = /^[a-f0-9]{64}$/;
const digest = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const reply = (status: number) => new Response(null, { status });

// Atomic and retryable. Never replace an existing media object.
async function install(file: string, body: Buffer, hash: string) {
  if (digest(body) !== hash) throw Error("Invalid checksum");
  await mkdir(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID();
  await writeFile(tmp, body, { flag: "wx", mode: 0o600 });
  try {
    await link(tmp, file);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "EEXIST" || digest(await readFile(file)) !== hash) throw err;
  } finally {
    await unlink(tmp);
  }
}

async function occupied(db: Prisma.TransactionClient) {
  return !!(await db.user.count() || await db.organization.count() || await db.release.count());
}

export async function POST(req: Request) {
  const pin = process.env.FIRST_IMPORT_SHA256 ?? "";
  const root = process.env.STORAGE_ROOT;
  if (!hex.test(pin) || !root || process.env.STORAGE_PROVIDER !== "local") return reply(404);
  const length = Number(req.headers.get("content-length"));
  const n = Number(req.headers.get("x-manifest-length"));
  if (!Number.isInteger(n) || n < 1 || n > 65536 || !Number.isInteger(length) || length < n || length > n + 4194304) return reply(400);
  const raw = Buffer.from(await req.arrayBuffer());
  const manifest = raw.subarray(0, n);
  if (raw.length !== length || !timingSafeEqual(Buffer.from(digest(manifest)), Buffer.from(pin))) return reply(403);
  const { catalog, accounts, chunks, nonce } = JSON.parse(manifest.toString()) as Bundle;
  if (!hex.test(nonce) || accounts.length !== 2 || accounts[0].role !== "SUPER_ADMIN" ||
      accounts[1].role !== "AR_MANAGER" || catalog.organizations.length !== 1) return reply(400);
  if (await occupied(prisma)) return reply(409);
  const part = new URL(req.url).searchParams.get("part");
  const dir = path.join(root, ".first-import", pin);
  const hashes = new Set(chunks.flat());
  if ([...hashes].some(h => !hex.test(h))) return reply(400);
  if (part === "check") return Response.json({ ready: true });
  if (part && hashes.has(part)) {
    const data = raw.subarray(n);
    if (digest(data) !== part) return reply(422);
    await install(path.join(dir, part), data, part);
    return Response.json({ stored: true });
  }
  if (part !== "finish") return reply(400);
  const org = catalog.organizations[0].id;
  const assets = [...catalog.release_assets, ...catalog.track_assets] as Asset[];
  for (const [i, asset] of assets.entries()) {
    if (!/^organizations\/[a-f0-9-]+\/releases\/[a-f0-9-]+\/[a-zA-Z0-9_/-]+\.[a-zA-Z0-9]+$/.test(asset.storageKey) ||
        !asset.storageKey.startsWith("organizations/" + org + "/")) return reply(400);
    const bytes = Buffer.concat(await Promise.all(chunks[i].map(h => readFile(path.join(dir, h)))));
    if (bytes.length !== asset.sizeBytes) return reply(422);
    await install(path.join(root, asset.storageKey), bytes, asset.sha256);
  }
  const imported = await prisma.$transaction(async tx => {
    await tx.$executeRaw`LOCK TABLE users, organizations, releases IN SHARE ROW EXCLUSIVE MODE`;
    if (await occupied(tx)) return false;
    const partner = await tx.distributionPartner.findUniqueOrThrow({ where: { key: "zvonko-digital" } });
    const adminId = randomUUID();
    for (const release of catalog.releases) {
      release.partnerId = partner.id;
      release.lastDeliveryId = null;
      release.deliveryStatus = "NOT_PREPARED";
    }
    for (const table of tables) {
      const rows = catalog[table];
      for (const row of rows) {
        if (row.createdById) row.createdById = adminId;
        if (row.updatedById) row.updatedById = adminId;
      }
      // Only fixed identifiers. The uploaded JSON is always a bound parameter.
      const name = Prisma.raw(table);
      await tx.$executeRaw`INSERT INTO ${name} SELECT * FROM jsonb_populate_recordset(NULL::${name}, ${JSON.stringify(rows)}::jsonb)`;
    }
    for (const a of accounts) {
      const role = await tx.role.findUniqueOrThrow({ where: { key: a.role } });
      const user = await tx.user.create({ data: {
        id: role.isGlobal ? adminId : randomUUID(), email: a.email, displayName: a.name, status: "ACTIVE",
        passwordHash: a.passwordHash, passwordChangedAt: new Date(),
        memberships: { create: { organizationId: org } },
        roles: { create: { roleId: role.id, organizationId: role.isGlobal ? null : org } },
        preference: { create: { activeOrganizationId: org } },
      } });
      await tx.auditLog.create({ data: { organizationId: org, action: "user.create", resourceType: "user", resourceId: user.id } });
    }
    await tx.auditLog.create({ data: { organizationId: org, action: "catalog.import", resourceType: "organization", resourceId: org } });
    return true;
  }, { timeout: 30000 });
  if (!imported) return reply(409);
  await Promise.allSettled([...hashes].map(h => unlink(path.join(dir, h))));
  return Response.json({ users: accounts.length, releases: catalog.releases.length, tracks: catalog.tracks.length, assets: assets.length });
}
