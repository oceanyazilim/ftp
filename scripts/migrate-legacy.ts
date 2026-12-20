/**
 * Migration tool: Ocean Delivery desktop (Rust/Tauri, SQLite) → web platform (PostgreSQL).
 *
 *   npx tsx scripts/migrate-legacy.ts --org <slug> [--sqlite <catalog.sqlite>] [--rules <partner-rules.toml>] [--apply] [--import-files]
 *
 * Guarantees:
 *  - The source database is never modified: the .sqlite (+ -wal/-shm) files are
 *    copied to a temporary directory and the COPY is opened read-only.
 *  - Default is a DRY RUN; nothing is written unless --apply is given.
 *  - Secrets are never migrated: .env.local, Windows Credential Manager entries
 *    and key files are not read. Credentials must be configured again in
 *    Settings → SFTP configuration (encrypted server-side).
 *  - Desktop partner rules marked "confirmed" with source "user_confirmation"
 *    were test defaults; they are imported as TEST_ONLY, never as partner confirmed.
 *  - Duplicates (same UPC in the organization) are skipped and reported.
 *  - Desktop deliveries that reached the server are imported as history so the
 *    redelivery protection for the same UPC keeps working.
 *  - Missing files and unmapped fields are reported explicitly.
 */
import { copyFileSync, existsSync, mkdtempSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createReadStream } from "node:fs";
import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

const args = process.argv.slice(2);
const arg = (n: string) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : undefined; };
const apply = args.includes("--apply");
const importFiles = args.includes("--import-files");
const orgSlug = arg("--org");
const sqlitePath = arg("--sqlite") ?? path.join(process.env.APPDATA ?? path.join(process.env.HOME ?? "", ".config"), "com.oceandelivery.desktop", "catalog.sqlite");
const rulesPath = arg("--rules") ?? path.resolve("partner-rules.toml");

interface Report {
  startedAt: string; mode: "dry-run" | "apply"; source: string; organization: string | null;
  releases: { found: number; imported: number; skippedDuplicates: string[]; problems: string[] };
  tracks: { found: number; imported: number };
  artists: { created: string[]; matched: string[] };
  labels: { created: string[]; matched: string[] };
  files: { found: number; missing: string[]; imported: number; notImportedReason: string | null };
  rules: { key: string; desktopStatus: string; desktopSource: string; importedAs: string; value: string | null }[];
  deliveries: { found: number; imported: number; skipped: string[] };
  hostKeys: { host: string; port: number; fingerprint: string; note: string }[];
  unmapped: string[];
  secrets: string;
}

const RULE_MAP: Record<string, string> = {
  release_folder: "PARTNER_RELEASE_FOLDER_RULE", asset_naming: "PARTNER_ASSET_NAMING_RULE", excel_filename: "PARTNER_EXCEL_FILENAME_RULE",
  excel_submission_method: "PARTNER_EXCEL_SUBMISSION_METHOD", excel_remote_path: "PARTNER_EXCEL_REMOTE_PATH_RULE", media_reference_format: "PARTNER_MEDIA_REFERENCE_FORMAT",
  import_trigger: "PARTNER_IMPORT_TRIGGER", completion_marker: "PARTNER_COMPLETION_MARKER_SPEC", staging_policy: "PARTNER_STAGING_POLICY",
  redelivery_policy: "PARTNER_REDELIVERY_POLICY", acknowledgement_method: "PARTNER_ACKNOWLEDGEMENT_METHOD", producer_mapping: "PARTNER_PRODUCER_MAPPING",
};

const DELIVERY_STATUS: Record<string, { status: string; ack: string; reached: boolean }> = {
  uploaded_awaiting: { status: "UPLOADED", ack: "PENDING", reached: true },
  accepted: { status: "UPLOADED", ack: "ACCEPTED", reached: true },
  rejected: { status: "UPLOADED", ack: "REJECTED", reached: true },
  failed: { status: "FAILED", ack: "NOT_APPLICABLE", reached: true },
  paused: { status: "INTERRUPTED", ack: "NOT_APPLICABLE", reached: true },
  uploading: { status: "INTERRUPTED", ack: "NOT_APPLICABLE", reached: true },
  queued: { status: "CANCELLED", ack: "NOT_APPLICABLE", reached: false },
  ready: { status: "CANCELLED", ack: "NOT_APPLICABLE", reached: false },
  cancelled: { status: "CANCELLED", ack: "NOT_APPLICABLE", reached: false },
};

/** Minimal parser for the partner-rules.toml layout written by the desktop app. */
function parseRulesToml(text: string): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  let section: string | null = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.replace(/\s+#.*$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    const sec = /^\[rules\.([a-z_]+)\]$/.exec(line);
    if (sec) { section = sec[1]!; out[section] = {}; continue; }
    if (line.startsWith("[")) { section = null; continue; }
    const kv = /^([a-z_]+)\s*=\s*"((?:[^"\\]|\\.)*)"$/.exec(line);
    if (section && kv) out[section]![kv[1]!] = kv[2]!.replace(/\\(.)/g, "$1");
  }
  return out;
}

const parseList = (s: string | null | undefined): string[] => { try { const v = JSON.parse(s ?? "[]"); return Array.isArray(v) ? v.map(String).filter(Boolean) : []; } catch { return []; } };

async function sha256File(p: string): Promise<string> {
  const h = createHash("sha256");
  for await (const c of createReadStream(p)) h.update(c as Buffer);
  return h.digest("hex");
}

async function main() {
  const report: Report = {
    startedAt: new Date().toISOString(), mode: apply ? "apply" : "dry-run", source: path.basename(sqlitePath), organization: orgSlug ?? null,
    releases: { found: 0, imported: 0, skippedDuplicates: [], problems: [] }, tracks: { found: 0, imported: 0 }, artists: { created: [], matched: [] },
    labels: { created: [], matched: [] }, files: { found: 0, missing: [], imported: 0, notImportedReason: importFiles ? null : "Run with --import-files to copy WAV/artwork into storage." },
    rules: [], deliveries: { found: 0, imported: 0, skipped: [] }, hostKeys: [], unmapped: [],
    secrets: "Not migrated by design. Configure the SFTP password/key again in Settings → SFTP configuration.",
  };
  if (!existsSync(sqlitePath)) {
    console.error(`Source SQLite not found: ${sqlitePath}. Nothing was migrated.`);
    process.exit(2);
  }
  if (apply && !orgSlug) { console.error("--org <slug> is required with --apply."); process.exit(2); }

  // Copy the database (and WAL files) so the source is never touched.
  const tmp = mkdtempSync(path.join(tmpdir(), "ocean-migrate-"));
  const copy = path.join(tmp, "catalog.sqlite");
  copyFileSync(sqlitePath, copy);
  for (const ext of ["-wal", "-shm"]) if (existsSync(sqlitePath + ext)) copyFileSync(sqlitePath + ext, copy + ext);
  const src = new DatabaseSync(copy, { readOnly: true });
  const all = <T>(sql: string) => src.prepare(sql).all() as T[];

  type R = { id: string; upc: string; title: string; artists: string; label: string; original_release_date: string; territories: string; catalog_code: string; artwork_path: string | null; artwork_converted_path: string | null; notes: string; created_at: string; updated_at: string };
  type T = { id: string; release_id: string; position: number; isrc: string; title: string; artists: string; composers: string; lyricists: string; producers: string; instrumental: number; genre: string; wav_path: string | null };
  const releases = all<R>("SELECT * FROM releases ORDER BY created_at");
  const tracks = all<T>("SELECT * FROM tracks ORDER BY release_id, position");
  const deliveries = all<Record<string, string | number | null>>("SELECT * FROM deliveries ORDER BY created_at");
  const hostKeys = all<{ host: string; port: number; algorithm: string; fingerprint: string }>("SELECT host, port, algorithm, fingerprint FROM host_keys");
  const dbRules = all<{ key: string; value: string | null; status: string; source: string; note: string }>("SELECT key, value, status, source, note FROM partner_rules");
  report.releases.found = releases.length;
  report.tracks.found = tracks.length;
  report.deliveries.found = deliveries.length;
  report.hostKeys = hostKeys.map((h) => ({ ...h, note: "Not trusted automatically. Re-verify the host key with the partner fingerprint in Settings → SFTP configuration." }));

  // Partner rules: toml (if present) overrides database values, as in the desktop app.
  const toml = existsSync(rulesPath) ? parseRulesToml(readFileSync(rulesPath, "utf8")) : {};
  const ruleKeys = new Set([...dbRules.map((r) => r.key), ...Object.keys(toml)]);
  for (const k of ruleKeys) {
    const t = toml[k];
    const d = dbRules.find((r) => r.key === k);
    const status = t?.status ?? d?.status ?? "unconfirmed";
    const source = t?.source ?? d?.source ?? "manual";
    const value = (t?.value ?? d?.value ?? "").trim() || null;
    const importedAs = status === "not_applicable" ? "NOT_APPLICABLE"
      : status === "confirmed" && source === "partner_message" && value ? "PARTNER_CONFIRMED"
        : status === "confirmed" && value ? "TEST_ONLY" : "UNCONFIRMED";
    if (!RULE_MAP[k]) { report.unmapped.push(`partner rule '${k}'`); continue; }
    report.rules.push({ key: RULE_MAP[k]!, desktopStatus: status, desktopSource: source, importedAs, value });
  }

  for (const r of releases) {
    for (const p of [r.artwork_path, r.artwork_converted_path, ...tracks.filter((t) => t.release_id === r.id).map((t) => t.wav_path)]) {
      if (!p) continue;
      report.files.found++;
      if (!existsSync(p)) report.files.missing.push(`${r.title || r.id}: ${path.basename(p)}`);
    }
  }

  if (!apply) {
    for (const r of releases) if (!r.upc) report.releases.problems.push(`${r.title || r.id}: no UPC in the desktop record`);
    finish(report);
    return;
  }

  // ───────────── APPLY ─────────────
  const { prisma } = await import("@ocean/database");
  const svc = await import("@ocean/services");
  const { getStorage, keys } = await import("@ocean/storage");
  await svc.seedRolesAndPermissions();
  const partner = await svc.ensurePartner("zvonko-digital");
  const org = await prisma.organization.findUnique({ where: { slug: orgSlug! } });
  if (!org) { console.error(`Organization '${orgSlug}' not found.`); process.exit(2); }

  // Rules: a new version per rule (immutable history).
  for (const rr of report.rules) {
    const rule = await prisma.partnerRule.findUnique({ where: { partnerId_key: { partnerId: partner.id, key: rr.key } }, include: { currentVersion: true } });
    if (!rule) continue;
    const cur = rule.currentVersion;
    if (cur && cur.status === rr.importedAs && cur.value === rr.value) continue;
    if (cur && cur.status === "PARTNER_CONFIRMED") continue; // never downgrade a partner-confirmed rule
    const v = await prisma.partnerRuleVersion.create({
      data: { ruleId: rule.id, version: (cur?.version ?? 0) + 1, value: rr.value, status: rr.importedAs as "TEST_ONLY", source: "LEGACY_IMPORT", note: `Imported from desktop app (status=${rr.desktopStatus}, source=${rr.desktopSource}).` },
    });
    await prisma.partnerRule.update({ where: { id: rule.id }, data: { currentVersionId: v.id } });
  }

  const labelId = async (name: string) => {
    const n = name.trim() || "Unknown label";
    const ex = await prisma.label.findFirst({ where: { organizationId: org.id, name: n } });
    if (ex) { if (!report.labels.matched.includes(n)) report.labels.matched.push(n); return ex.id; }
    report.labels.created.push(n);
    return (await prisma.label.create({ data: { organizationId: org.id, name: n, defaultPartnerId: partner.id } })).id;
  };
  const artistId = async (name: string) => {
    const ex = await prisma.artist.findFirst({ where: { organizationId: org.id, deletedAt: null, displayName: { equals: name, mode: "insensitive" } } });
    if (ex) { if (!report.artists.matched.includes(name)) report.artists.matched.push(name); return ex.id; }
    report.artists.created.push(name);
    return (await prisma.artist.create({ data: { organizationId: org.id, displayName: name } })).id;
  };
  const contributorId = async (name: string) =>
    (await prisma.contributor.findFirst({ where: { organizationId: org.id, name } }))?.id ?? (await prisma.contributor.create({ data: { organizationId: org.id, name } })).id;

  const idMap = new Map<string, string>();
  for (const r of releases) {
    if (r.upc && (await prisma.release.findFirst({ where: { organizationId: org.id, upc: r.upc, deletedAt: null } }))) {
      report.releases.skippedDuplicates.push(`${r.title || r.id} (UPC ${r.upc})`);
      continue;
    }
    const terr = parseList(r.territories);
    const rel = await prisma.release.create({
      data: {
        organizationId: org.id, labelId: await labelId(r.label), partnerId: partner.id, releaseType: tracks.filter((t) => t.release_id === r.id).length > 3 ? "ALBUM" : "SINGLE",
        title: r.title, upc: r.upc || null, catalogNumber: r.catalog_code, primaryGenre: tracks.find((t) => t.release_id === r.id)?.genre ?? "",
        originalReleaseDate: /^\d{4}-\d{2}-\d{2}$/.test(r.original_release_date) ? new Date(`${r.original_release_date}T00:00:00Z`) : null,
        digitalReleaseDate: /^\d{4}-\d{2}-\d{2}$/.test(r.original_release_date) ? new Date(`${r.original_release_date}T00:00:00Z`) : null,
        notes: `${r.notes ? `${r.notes}\n` : ""}Migrated from the desktop app (${r.id}). Copyright lines and title language must be completed.`,
        createdAt: new Date(r.created_at), territories: { create: terr.map((t) => ({ territoryCode: t })) },
      },
    });
    idMap.set(r.id, rel.id);
    for (const [i, a] of parseList(r.artists).entries()) await prisma.releaseArtist.create({ data: { releaseId: rel.id, artistId: await artistId(a), role: "PRIMARY", position: i } });
    for (const t of tracks.filter((x) => x.release_id === r.id)) {
      const tr = await prisma.track.create({
        data: { releaseId: rel.id, organizationId: org.id, position: t.position, title: t.title, isrc: t.isrc || null, genre: t.genre, instrumental: t.instrumental === 1 },
      });
      for (const [i, a] of parseList(t.artists).entries()) await prisma.trackArtist.create({ data: { trackId: tr.id, artistId: await artistId(a), role: "PRIMARY", position: i } });
      for (const [role, list] of [["COMPOSER", t.composers], ["LYRICIST", t.instrumental ? "[]" : t.lyricists], ["PRODUCER", t.producers]] as const) {
        for (const [i, n] of [...new Set(parseList(list))].entries()) await prisma.trackContributor.create({ data: { trackId: tr.id, contributorId: await contributorId(n), role, position: i } });
      }
      report.tracks.imported++;
      if (importFiles && t.wav_path && existsSync(t.wav_path)) {
        const id = randomUUID();
        const key = keys.releaseAudio(org.id, rel.id, id);
        await getStorage().put(key, createReadStream(t.wav_path), statSync(t.wav_path).size, "audio/wav");
        await prisma.trackAsset.create({ data: { id, trackId: tr.id, organizationId: org.id, kind: "AUDIO_ORIGINAL", status: "INSPECTING", storageKey: key, originalFilename: path.basename(t.wav_path), mimeType: "audio/wav", sizeBytes: BigInt(statSync(t.wav_path).size), sha256: await sha256File(t.wav_path) } });
        await svc.inspectAsset({ kind: "audio", assetId: id });
        report.files.imported++;
      }
    }
    const art = r.artwork_path && existsSync(r.artwork_path) ? r.artwork_path : null;
    if (importFiles && art) {
      const id = randomUUID();
      const ext = /\.png$/i.test(art) ? "png" : "jpg";
      const key = keys.releaseArtwork(org.id, rel.id, id, ext);
      await getStorage().put(key, createReadStream(art), statSync(art).size, ext === "png" ? "image/png" : "image/jpeg");
      await prisma.releaseAsset.create({ data: { id, releaseId: rel.id, organizationId: org.id, kind: "ARTWORK_ORIGINAL", status: "INSPECTING", storageKey: key, originalFilename: path.basename(art), mimeType: ext === "png" ? "image/png" : "image/jpeg", sizeBytes: BigInt(statSync(art).size), sha256: await sha256File(art) } });
      await svc.inspectAsset({ kind: "artwork", assetId: id });
      report.files.imported++;
    }
    await prisma.$transaction((tx) => svc.recomputeDerived(tx, rel.id));
    await svc.audit(null, { action: "release.create", resourceType: "release", resourceId: rel.id, organizationId: org.id, after: { source: "legacy_migration", legacyId: r.id } });
    report.releases.imported++;
  }

  // Delivery history (no package files; kept for traceability and redelivery protection).
  for (const d of deliveries) {
    const releaseId = idMap.get(String(d.release_id));
    const m = DELIVERY_STATUS[String(d.status)];
    if (!releaseId || !m) { report.deliveries.skipped.push(`${d.id}: ${!releaseId ? "release not imported" : `unknown status ${d.status}`}`); continue; }
    const snapshot = (() => { try { return JSON.parse(String(d.snapshot)); } catch { return {}; } })();
    const rel = await prisma.release.findUniqueOrThrow({ where: { id: releaseId } });
    await prisma.delivery.create({
      data: {
        organizationId: org.id, releaseId, partnerId: partner.id, mode: "PRODUCTION", status: m.status as "UPLOADED", ackStatus: m.ack as "PENDING", releaseVersion: 0,
        snapshot: { legacy: true, ...snapshot }, snapshotHash: "legacy", ruleFingerprint: String(d.rules_fingerprint ?? "legacy"), ruleVersions: {},
        remoteDir: String(d.remote_dir ?? ""), targetSummary: String(d.target ?? "").replace(/:[^:@/]*@/, "@"), isRedelivery: Number(d.is_redelivery) === 1,
        attemptCount: m.reached ? Math.max(1, Number(d.attempt_no ?? 1)) : 0, errorCode: d.error_code ? String(d.error_code) : null, errorSummary: d.error_summary ? String(d.error_summary) : null,
        createdAt: new Date(String(d.created_at)), startedAt: d.started_at ? new Date(String(d.started_at)) : null, finishedAt: d.finished_at ? new Date(String(d.finished_at)) : null,
        events: { create: [{ level: "info", message: `Imported from the desktop app delivery ${d.id} (status ${d.status}). Package files were not migrated.` }] },
      },
    });
    if (m.reached) await prisma.release.update({ where: { id: releaseId }, data: { hasBeenDelivered: true, deliveryStatus: m.status as "UPLOADED", ackStatus: m.ack as "PENDING", status: m.ack === "REJECTED" ? "ACTION_REQUIRED" : rel.status } });
    report.deliveries.imported++;
  }
  await prisma.$disconnect();
  finish(report);
}

function finish(report: Report) {
  mkdirSync(path.resolve("data"), { recursive: true });
  const file = path.resolve("data", `migration-report-${report.startedAt.replace(/[:.]/g, "-")}.json`);
  writeFileSync(file, JSON.stringify(report, null, 2));
  console.log(`Mode: ${report.mode}`);
  console.log(`Releases: ${report.releases.found} found, ${report.releases.imported} imported, ${report.releases.skippedDuplicates.length} duplicates skipped`);
  console.log(`Tracks: ${report.tracks.found} found, ${report.tracks.imported} imported`);
  console.log(`Files: ${report.files.found} referenced, ${report.files.missing.length} missing, ${report.files.imported} imported${report.files.notImportedReason ? ` (${report.files.notImportedReason})` : ""}`);
  console.log(`Deliveries: ${report.deliveries.found} found, ${report.deliveries.imported} imported, ${report.deliveries.skipped.length} skipped`);
  console.log(`Partner rules: ${report.rules.map((r) => `${r.key}=${r.importedAs}`).join(", ") || "none"}`);
  console.log(`Host keys (not trusted automatically): ${report.hostKeys.length}`);
  console.log(`Secrets: ${report.secrets}`);
  console.log(`Report: ${file}`);
}

main().catch((e) => { console.error(e); process.exit(1); });
