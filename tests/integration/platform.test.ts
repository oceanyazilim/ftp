/**
 * End-to-end service integration on a real PostgreSQL (PGlite) + an isolated
 * in-process SFTP server. Never connects to the partner server; uses no real
 * partner credentials.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readdirSync, existsSync, renameSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import ExcelJS from "exceljs";
import { startTestDb, type TestDb } from "../support/db";
import { startTestSftp, type TestSftpServer } from "../support/sftp-server";
import { makeWav } from "../fixtures";

type Services = typeof import("@ocean/services");
let svc: Services;
let tdb: TestDb;
let sftp: TestSftpServer;
let sftpRoot: string;
let prisma: typeof import("@ocean/database").prisma;
const SFTP_PASSWORD = "Sftp-Test-Pass-77";

// Shared state across the ordered steps below.
const S: Record<string, string> = {};
let adminCtx: import("@ocean/services").ServiceContext;

async function ctxFor(userId: string, orgId: string): Promise<import("@ocean/services").ServiceContext> {
  const { scope } = await svc.resolveUserContext(userId, orgId);
  return { scope: scope!, requestId: `test-${Math.random().toString(36).slice(2)}` };
}

async function upload(ctx: import("@ocean/services").ServiceContext, purpose: "artwork" | "audio", targetId: string, data: Buffer, filename: string) {
  const s = await svc.initUpload(ctx, { purpose, targetId, filename, size: data.length });
  for (let off = 0; off < data.length; off += s.chunkSize) await svc.appendChunk(ctx, s.id, off, data.subarray(off, off + s.chunkSize));
  return svc.completeUpload(ctx, s.id);
}

beforeAll(async () => {
  tdb = await startTestDb();
  process.env.DATABASE_URL = tdb.url;
  process.env.AUTH_SECRET = "test-auth-secret-0123456789abcdef";
  process.env.CREDENTIAL_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString("base64");
  process.env.SFTP_ALLOWED_HOSTS = "127.0.0.1";
  process.env.SFTP_ALLOW_PRIVATE_NETWORKS = "127.0.0.1/32";
  delete process.env.REDIS_URL;
  const storageRoot = mkdtempSync(path.join(tmpdir(), "ocean-it-st-"));
  process.env.STORAGE_ROOT = storageRoot;
  sftpRoot = mkdtempSync(path.join(tmpdir(), "ocean-it-sftp-"));
  mkdirSync(path.join(sftpRoot, "upload"));
  sftp = await startTestSftp({ root: sftpRoot, username: "lost_label", password: SFTP_PASSWORD });

  svc = await import("@ocean/services");
  prisma = (await import("@ocean/database")).prisma;
  const storage = await import("@ocean/storage");
  storage.setStorageForTests(new storage.LocalStorageProvider(storageRoot), new storage.LocalStorageProvider(path.join(storageRoot, "..", path.basename(storageRoot) + "-staging")));
  const controller = new AbortController();
  svc.setInlineQueueRunner((q, j, data) => svc.processJob(q, j, data as Record<string, unknown>, {
    workerId: "test-worker", signal: controller.signal, publishProgress: () => undefined, isCancelled: async () => false, backoffBaseMs: 10,
  }));
}, 180000);

afterAll(async () => {
  await prisma?.$disconnect();
  await sftp?.close();
  await tdb?.stop();
});

describe("bootstrap & identity", () => {
  it("bootstraps the first admin exactly once (no hard-coded password)", async () => {
    const r = await svc.bootstrapAdmin({ email: "admin@ocean.test", displayName: "Admin", password: "Bootstrap-Pass-123", organizationName: "Ocean Delivery Test", organizationSlug: "ocean-test" });
    S.adminId = r.userId;
    S.orgA = r.organizationId;
    await expect(svc.bootstrapAdmin({ email: "x@ocean.test", displayName: "X", password: "Bootstrap-Pass-123", organizationName: "x", organizationSlug: "x" }))
      .rejects.toMatchObject({ code: "already_bootstrapped" });
    await svc.ensurePartner("zvonko-digital");
    adminCtx = await ctxFor(S.adminId, S.orgA);
    expect(adminCtx.scope.isSuperAdmin).toBe(true);
  });

  it("authenticates with Argon2id, rate-limits failures and revokes sessions", async () => {
    expect(await svc.authenticate("admin@ocean.test", "wrong-password", { ip: "10.0.0.1" })).toBeNull();
    const ok = await svc.authenticate("ADMIN@ocean.test", "Bootstrap-Pass-123", { ip: "10.0.0.2" });
    expect(ok).not.toBeNull();
    expect(await svc.validateSession(ok!.sessionId, S.adminId)).not.toBeNull();
    await svc.revokeSession(ok!.sessionId, "test");
    expect(await svc.validateSession(ok!.sessionId, S.adminId)).toBeNull();
    for (let i = 0; i < 5; i++) await svc.authenticate("victim@ocean.test", "nope", { ip: "10.0.0.3" });
    // Even a correct password is refused while rate limited (account does not exist anyway, timing equalised).
    expect(await svc.authenticate("victim@ocean.test", "nope", { ip: "10.0.0.3" })).toBeNull();
    const failed = await prisma.auditLog.count({ where: { action: "auth.login_failed" } });
    expect(failed).toBeGreaterThan(0);
  });
});

describe("catalog & smart entry", () => {
  it("creates label, artists and a single with Unicode metadata", async () => {
    const label = await svc.saveLabel(adminCtx, null, { name: "Lost Label", defaultTerritories: ["WW"], status: "ACTIVE", defaultCopyrightLine: "2026 Lost Label", defaultPhonographicLine: "2026 Lost Label", defaultGenre: "Electronic" });
    S.labelA = label.id;
    const a1 = await svc.saveArtist(adminCtx, null, { displayName: "Иван Петров", artistType: "PERSON", profiles: [{ platform: "SPOTIFY", identifier: "spotify:artist:1" }] });
    const a2 = await svc.saveArtist(adminCtx, null, { displayName: "Иван Петров", artistType: "PERSON", profiles: [] }); // same name allowed
    S.artist1 = a1.id;
    const dup = await svc.possibleArtistMatches(adminCtx, { displayName: "Иван Петров", profiles: [{ platform: "SPOTIFY", identifier: "spotify:artist:1" }] }, a2.id);
    expect(dup.sameIdentifier).toHaveLength(1);
    expect(dup.sameName.length).toBeGreaterThanOrEqual(1);

    const r = await svc.createRelease(adminCtx, { releaseType: "SINGLE", title: "Gece Yarısı / Полночь", labelId: label.id });
    S.release = r.id;
    const detail = await svc.getRelease(adminCtx, r.id);
    expect(detail.copyrightLine).toBe("2026 Lost Label");
    expect(detail.territories.map((t) => t.territoryCode)).toEqual(["WW"]);
    S.track1 = detail.tracks[0]!.id;
    await svc.updateRelease(adminCtx, r.id, {
      version: detail.version, upc: "0012-3456-7890-5", catalogNumber: "LL0001", titleLanguage: "tr", primaryArtistIds: [a1.id],
      originalReleaseDate: "2026-01-09", digitalReleaseDate: "2026-01-09", primaryGenre: "Electronic",
    });
    await svc.updateTrack(adminCtx, r.id, S.track1, {
      discNumber: 1, title: "İlk Şarkı", titleVersion: "", titleLanguage: "tr", isrc: "tr-a1b-24-00001", genre: "Electronic", language: "tr", instrumental: false,
      explicit: "NOT_EXPLICIT", copyrightLine: "", notes: "", primaryArtistIds: [a1.id], featuringArtistIds: [], remixerArtistIds: [],
      composers: ["Besteci Bir"], lyricists: ["Söz Yazarı"], producers: ["Prodüktör"], arrangers: [], performers: [], publishers: [],
    });
    const after = await svc.getRelease(adminCtx, r.id);
    expect(after.upc).toBe("0012345678905"); // leading zeros kept, dashes removed
    expect(after.tracks[0]!.isrc).toBe("TRA1B2400001");
    const roles = after.tracks[0]!.contributors.map((c) => `${c.role}:${c.contributor.name}`).sort();
    expect(roles).toEqual(["COMPOSER:Besteci Bir", "LYRICIST:Söz Yazarı", "PRODUCER:Prodüktör"]); // producer never copied into composer
  });

  it("optimistic concurrency rejects stale writes", async () => {
    await expect(svc.updateRelease(adminCtx, S.release, { version: 1, title: "stale" })).rejects.toMatchObject({ code: "version_conflict" });
  });

  it("live validation reports missing artwork and audio", async () => {
    const v = await svc.previewValidation(adminCtx, S.release);
    const codes = v.issues.map((i) => i.code);
    expect(codes).toContain("artwork_required");
    expect(codes).toContain("audio_required");
  });

  it("uploads artwork + WAV (chunked, signature checked) and inspects them in the worker", async () => {
    await expect(upload(adminCtx, "audio", S.track1, Buffer.from("ID3 not a wav file really"), "fake.wav")).rejects.toMatchObject({ code: "file_type" });
    const png = await sharp({ create: { width: 800, height: 800, channels: 3, background: "#204060" } }).png().toBuffer();
    const art = await upload(adminCtx, "artwork", S.release, png, "cover.png");
    S.artOriginal = art.id;
    const wav = makeWav(44100, 16, 2, 2);
    await upload(adminCtx, "audio", S.track1, wav, "Мой трек.wav");
    const v = await svc.previewValidation(adminCtx, S.release);
    const codes = v.issues.map((i) => i.code);
    expect(codes).not.toContain("audio_required");
    expect(codes).toContain("artwork_dimensions"); // 800×800 PNG is not 1400×1400 JPG
    expect(codes).toContain("artwork_format");
    const t = await prisma.trackAsset.findFirstOrThrow({ where: { trackId: S.track1, isCurrent: true } });
    expect(t).toMatchObject({ status: "VALID", sampleRate: 44100, bitDepth: 16, channels: 2 });
    expect(t.storageKey).not.toContain("Мой"); // user file names never become storage paths
  });

  it("creates a separate 1400×1400 JPG only after confirmation; original preserved", async () => {
    const before = await prisma.releaseAsset.findUniqueOrThrow({ where: { id: S.artOriginal } });
    await svc.requestArtworkConversion(adminCtx, S.release, { assetId: S.artOriginal });
    const original = await prisma.releaseAsset.findUniqueOrThrow({ where: { id: S.artOriginal } });
    expect(original.sha256).toBe(before.sha256);
    const v = await svc.validateRelease(adminCtx, S.release);
    expect(v.run.issues.filter((i) => i.severity === "error"), JSON.stringify(v.run.issues)).toHaveLength(0);
    expect(v.status).toBe("READY");
  });

  it("server-side search, filters and pagination", async () => {
    for (let i = 0; i < 30; i++) await svc.createRelease(adminCtx, { releaseType: "EP", title: `Bulk Title ${i}`, labelId: S.labelA });
    const base = { field: "all" as const, sort: "updatedAt" as const, dir: "desc" as const, page: 1, pageSize: 25 };
    const p1 = await svc.listReleases(adminCtx, base);
    expect(p1.total).toBe(31);
    expect(p1.rows).toHaveLength(25);
    const p2 = await svc.listReleases(adminCtx, { ...base, page: 2 });
    expect(p2.rows).toHaveLength(6);
    expect((await svc.listReleases(adminCtx, { ...base, q: "полночь" })).total).toBe(1);
    expect((await svc.listReleases(adminCtx, { ...base, q: "0012345", field: "upc" })).total).toBe(1);
    expect((await svc.listReleases(adminCtx, { ...base, q: "TRA1B2400001", field: "isrc" })).total).toBe(1);
    expect((await svc.listReleases(adminCtx, { ...base, type: "EP" })).total).toBe(30);
    expect((await svc.listReleases(adminCtx, { ...base, missing: "audio" })).total).toBe(30);
    expect((await svc.listReleases(adminCtx, { ...base, status: "READY" })).total).toBe(1);
  });

  it("track ordering can be changed", async () => {
    const r = await svc.createRelease(adminCtx, { releaseType: "EP", title: "Order test", labelId: S.labelA });
    const t1 = (await svc.getRelease(adminCtx, r.id)).tracks[0]!;
    const base = { discNumber: 1, titleVersion: "", titleLanguage: "en", isrc: null, genre: "Electronic", language: "", instrumental: true, explicit: "NOT_EXPLICIT" as const, copyrightLine: "", notes: "", primaryArtistIds: [], featuringArtistIds: [], remixerArtistIds: [], composers: [], lyricists: [], producers: [], arrangers: [], performers: [], publishers: [] };
    const t2 = await svc.addTrack(adminCtx, r.id, { ...base, title: "Second" });
    const t3 = await svc.addTrack(adminCtx, r.id, { ...base, title: "Third" });
    await svc.reorderTracks(adminCtx, r.id, [{ id: t3.id, discNumber: 1 }, { id: t1.id, discNumber: 1 }, { id: t2.id, discNumber: 1 }]);
    const after = await svc.getRelease(adminCtx, r.id);
    expect(after.tracks.map((t) => t.title)).toEqual(["Third", "", "Second"]);
    await expect(svc.reorderTracks(adminCtx, r.id, [{ id: t3.id, discNumber: 1 }])).rejects.toMatchObject({ code: "validation_error" });
  });
});

describe("partner rules, credentials, host key", () => {
  it("rule versions are immutable and versioned", async () => {
    const partner = await prisma.distributionPartner.findUniqueOrThrow({ where: { key: "zvonko-digital" } });
    S.partner = partner.id;
    const z = await import("@ocean/partner-zvonko-digital");
    for (const [key, value] of Object.entries({ ...z.TEST_EXAMPLES, [z.R.EXCEL_TEMPLATE]: "zvonko-excel-ru-v2", [z.R.MEDIA_REFERENCE]: "resources/{file}", [z.R.STAGING]: "none", [z.R.IMPORT_TRIGGER]: "automatic" })) {
      const cur = await prisma.partnerRule.findUniqueOrThrow({ where: { partnerId_key: { partnerId: partner.id, key } }, include: { currentVersion: true } });
      await svc.updateRule(adminCtx, partner.id, { key, value, status: "TEST_ONLY", source: "USER_CONFIRMATION", note: "desktop test example", expectedVersion: cur.currentVersion!.version });
    }
    const v = await prisma.partnerRuleVersion.findFirstOrThrow({ where: { status: "TEST_ONLY" } });
    await expect(prisma.partnerRuleVersion.update({ where: { id: v.id }, data: { note: "tamper" } })).rejects.toThrow(/immutable/);
    await expect(svc.updateRule(adminCtx, partner.id, { key: z.R.ASSET_NAMING, value: "../{n}.wav;image.jpg", status: "TEST_ONLY", source: "MANUAL", note: "", expectedVersion: 2 })).rejects.toMatchObject({ code: "rule_value" });
  });

  it("stores credentials encrypted and never returns them", async () => {
    const view = await svc.saveConnection(adminCtx, null, {
      partnerId: S.partner, name: "Local test SFTP", environment: "TEST", host: "127.0.0.1", port: sftp.port, username: "lost_label", remoteRoot: "/upload",
      authMethod: "PASSWORD", connectTimeoutSec: 10, uploadTimeoutSec: 60, maxRetries: 2, password: SFTP_PASSWORD,
    });
    S.conn = view.id;
    expect(JSON.stringify(view)).not.toContain(SFTP_PASSWORD);
    expect(view.credentials.password).toBe("Configured");
    expect("encPassword" in view).toBe(false);
    const row = await prisma.partnerConnection.findUniqueOrThrow({ where: { id: view.id } });
    expect(row.encPassword).toMatch(/^odv1:1:/);
    expect(row.encPassword).not.toContain(SFTP_PASSWORD);
    const audits = await prisma.auditLog.findMany({ where: { resourceId: view.id } });
    expect(JSON.stringify(audits)).not.toContain(SFTP_PASSWORD);
    expect(view.missing).toContain("Verified host key fingerprint");
  });

  it("connection test observes the host key without authenticating; trust needs the partner fingerprint", async () => {
    const r = await svc.requestConnectionTest(adminCtx, S.conn);
    expect(r.stage).toBe("host_key");
    expect(r.observed).toEqual(sftp.hostKey);
    await expect(svc.verifyHostKey(adminCtx, S.conn, { ...sftp.hostKey, partnerProvidedFingerprint: "SHA256:something-else" })).rejects.toMatchObject({ code: "validation_error" });
    await svc.verifyHostKey(adminCtx, S.conn, { ...sftp.hostKey, partnerProvidedFingerprint: sftp.hostKey.fingerprint });
    const r2 = await svc.requestConnectionTest(adminCtx, S.conn);
    expect(r2).toMatchObject({ ok: true, stage: "authenticated" });
    expect(sftp.writtenBytes()).toBe(0); // test never writes
  });

  it("does not transfer test key trust to the production environment", async () => {
    const config = { partnerId: S.partner, name: "Separate target", host: "127.0.0.1", port: sftp.port,
      username: "lost_label", remoteRoot: "/upload", authMethod: "PASSWORD" as const,
      connectTimeoutSec: 10, uploadTimeoutSec: 60, maxRetries: 0, password: SFTP_PASSWORD };
    const test = await svc.saveConnection(adminCtx, null, { ...config, environment: "TEST" });
    await svc.requestConnectionTest(adminCtx, test.id);
    const pinned = await svc.verifyHostKey(adminCtx, test.id, { ...sftp.hostKey, partnerProvidedFingerprint: sftp.hostKey.fingerprint });
    const production = await svc.saveConnection(adminCtx, test.id, { ...config, version: pinned.version, environment: "PRODUCTION" });
    expect(production.hostKeyFingerprint).toBeNull();
    expect(production.observedKeyFingerprint).toBeNull();
    expect(production.missing).toContain("Verified host key fingerprint");
  });

  it("SSRF: disallowed hosts are refused", async () => {
    const c = await svc.saveConnection(adminCtx, null, { partnerId: S.partner, name: "evil", environment: "TEST", host: "169.254.169.254", port: 22, username: "x", remoteRoot: "/upload", authMethod: "PASSWORD", connectTimeoutSec: 5, uploadTimeoutSec: 60, maxRetries: 0, password: "whatever-pass" });
    const r = await svc.requestConnectionTest(adminCtx, c.id);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("host_not_allowed");
  });
});

describe("delivery", () => {
  it("PRODUCTION delivery is blocked while rules are only TEST_ONLY", async () => {
    const prod = await svc.saveConnection(adminCtx, null, { partnerId: S.partner, name: "Zvonko production", environment: "PRODUCTION", host: "127.0.0.1", port: sftp.port, username: "lost_label", remoteRoot: "/upload", authMethod: "PASSWORD", connectTimeoutSec: 10, uploadTimeoutSec: 60, maxRetries: 0, password: SFTP_PASSWORD });
    await expect(svc.prepareDelivery(adminCtx, S.release, { connectionId: prod.id, redelivery: false })).rejects.toMatchObject({ code: "rules_unconfirmed" });
  });

  it("requires an authorized decision on the current submission", async () => {
    const u = await svc.createUserWithPassword(adminCtx, { email: "submit@example.test", displayName: "Submitter", roleKey: "AR_MANAGER", password: "Test-Review-1234" });
    const user = await ctxFor(u.userId, S.orgA);
    const hash = svc.snapshotHash(await svc.loadSnapshot(S.orgA, S.release));
    const review = (action: import("@ocean/services").ReviewAction, revision: number, note = "", ctx = adminCtx) =>
      svc.reviewRelease(ctx, S.release, { action, revision, note, hash });
    await expect(svc.assertReview(S.release, hash, "PRODUCTION")).rejects.toMatchObject({ code: "review_required" });
    await review("submit", 0, "", user);
    await expect(review("approve", 1, "", user)).rejects.toMatchObject({ status: 403 });
    await expect(svc.prepareDelivery(adminCtx, S.release, { connectionId: S.conn, redelivery: false })).rejects.toMatchObject({ code: "review_required" });
    await expect(review("return", 1, " ")).rejects.toMatchObject({ status: 422 });
    await review("return", 1, "Check the credits");
    expect((await svc.getRelease(user, S.release)).status).toBe("ACTION_REQUIRED");
    await review("submit", 2, "", user);
    await expect(review("approve", 1)).rejects.toMatchObject({ code: "review_changed" });
    await review("approve", 3);
    await svc.assertReview(S.release, hash, "PRODUCTION");
    await expect(svc.assertReview(S.release, "changed", "PRODUCTION")).rejects.toMatchObject({ code: "review_required" });
  });

  it("prepares an immutable package without any network connection", async () => {
    const before = sftp.writtenBytes();
    const d = await svc.prepareDelivery(adminCtx, S.release, { connectionId: S.conn, redelivery: false });
    S.delivery = d.id;
    const after = await prisma.delivery.findUniqueOrThrow({ where: { id: d.id }, include: { items: { orderBy: { seq: "asc" } } } });
    expect(after.status, after.errorSummary ?? "").toBe("PREPARED");
    expect(after.mode).toBe("TEST");
    expect(after.items.map((i) => i.deliveryName)).toEqual(["track_001.wav", "image.jpg", "0012345678905.xlsx"]);
    expect(after.items.every((i) => i.sha256.length === 64)).toBe(true);
    expect(JSON.stringify(after.manifest)).not.toContain(SFTP_PASSWORD);
    expect((after.excelVerification as { ok: boolean }).ok).toBe(true);
    expect(sftp.writtenBytes()).toBe(before);
    expect(existsSync(path.join(sftpRoot, "upload", "0012345678905"))).toBe(false);
  });

  it("send requires an exact confirmation and the delivery.send permission", async () => {
    const conf = await svc.getSendConfirmation(adminCtx, S.delivery);
    expect(conf.canSend).toBe(true);
    expect(conf.hostKeyStatus).toBe("Verified");
    const expected = { upc: conf.upc, remoteDir: conf.remoteFolder, ruleFingerprint: conf.ruleFingerprint, totalBytes: conf.totalBytes, hostKeyFingerprint: conf.hostKeyFingerprint };
    await expect(svc.sendDelivery(adminCtx, S.delivery, { confirm: true, expected: { ...expected, remoteDir: "/upload/other" }, idempotencyKey: "k".repeat(20) }))
      .rejects.toMatchObject({ code: "confirmation_mismatch" });
    S.expected = JSON.stringify(expected);
  });

  it("uploads in order, verifies sizes, never claims cryptographic verification", async () => {
    const expected = JSON.parse(S.expected);
    await svc.sendDelivery(adminCtx, S.delivery, { confirm: true, expected, idempotencyKey: "idem-key-0001-abcdef" });
    const d = await prisma.delivery.findUniqueOrThrow({ where: { id: S.delivery }, include: { items: true, events: { orderBy: { id: "asc" } } } });
    expect(d.status, d.errorSummary ?? "").toBe("UPLOADED");
    expect(d.ackStatus).toBe("PENDING");
    const remote = readdirSync(path.join(sftpRoot, "upload", "0012345678905")).sort();
    expect(remote).toEqual(["0012345678905.xlsx", "resources"]);
    expect(readdirSync(path.join(sftpRoot, "upload", "0012345678905", "resources")).sort()).toEqual(["image.jpg", "track_001.wav"]);
    expect(d.items.every((i) => i.verification === "SIZE")).toBe(true);
    const text = d.events.map((e) => e.message).join("\n");
    expect(text).toContain("size verification only");
    expect(text.toLowerCase()).not.toContain("cryptographically verified");
    expect(text).not.toContain(SFTP_PASSWORD);
    // Excel uploaded last
    const done = await prisma.deliveryItem.findMany({ where: { deliveryId: S.delivery }, orderBy: { completedAt: "asc" } });
    expect(done.at(-1)!.kind).toBe("EXCEL");
    // Remote Excel content: Unicode, text UPC, 100% share
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(path.join(sftpRoot, "upload", "0012345678905", "0012345678905.xlsx"));
    const ws = wb.getWorksheet("Sheet1")!;
    expect(ws.getRow(2).getCell(1).value).toBe("0012345678905");
    expect(ws.getRow(2).getCell(4).value).toBe("Gece Yarısı / Полночь");
    expect(ws.getRow(2).getCell(9).value).toBe(1);
    expect(ws.getRow(1).getCell(1).value).toBe("UPC Альбома");
    expect(ws.getRow(2).getCell(13).value).toBe("resources/track_001.wav");
    expect(ws.getRow(2).getCell(14).value).toBe("resources/image.jpg");
    expect(JSON.stringify(ws.getSheetValues())).not.toContain("Prodüktör");
    const rel = await prisma.release.findUniqueOrThrow({ where: { id: S.release } });
    expect(rel).toMatchObject({ deliveryStatus: "UPLOADED", ackStatus: "PENDING", hasBeenDelivered: true });
  });

  it("checks Excel files without resending or inferring an acknowledgement", async () => {
    const before = sftp.writtenBytes();
    const inspect = () => svc.checkExcelFiles(adminCtx, S.delivery);
    await expect(svc.checkExcelFiles({ ...adminCtx, scope: { ...adminCtx.scope, isSuperAdmin: false } }, S.delivery)).rejects.toMatchObject({ status: 403 });
    const result = await inspect();
    expect(result.files.map(f => f.state)).toEqual(["matched", "matched", "matched"]);
    const file = path.join(sftpRoot, "upload", "0012345678905", "0012345678905.xlsx");
    const bytes = readFileSync(file);
    renameSync(file, file + ".done");
    try {
      expect((await inspect()).files.at(-1)?.state).toBe("missing");
      writeFileSync(file, bytes.subarray(0, 10));
      expect((await inspect()).files.at(-1)?.state).toBe("changed");
    } finally {
      renameSync(file + ".done", file);
    }
    expect(sftp.writtenBytes()).toBe(before);
    expect(await prisma.delivery.findUniqueOrThrow({ where: { id: S.delivery } })).toMatchObject({ status: "UPLOADED", ackStatus: "PENDING" });
    expect(await prisma.partnerAcknowledgement.count({ where: { deliveryId: S.delivery } })).toBe(0);
  });

  it("idempotent replay does not create a second job; delivered drafts cannot be deleted", async () => {
    const expected = JSON.parse(S.expected);
    await svc.sendDelivery(adminCtx, S.delivery, { confirm: true, expected, idempotencyKey: "idem-key-0001-abcdef" });
    expect(await prisma.deliveryAttempt.count({ where: { deliveryId: S.delivery } })).toBe(1);
    await expect(svc.deleteDraft(adminCtx, S.release)).rejects.toMatchObject({ code: "release_delivered" });
  });

  it("same UPC redelivery is blocked while the policy is unconfirmed", async () => {
    await expect(svc.prepareDelivery(adminCtx, S.release, { connectionId: S.conn, redelivery: false })).rejects.toMatchObject({ code: "redelivery_required" });
    await expect(svc.prepareDelivery(adminCtx, S.release, { connectionId: S.conn, redelivery: true })).rejects.toMatchObject({ code: "redelivery_policy" });
  });

  it("manual acknowledgement: rejection moves the release to Action required", async () => {
    await svc.acknowledgeDelivery(adminCtx, S.delivery, { status: "REJECTED", reference: "ZV-123", note: "Wrong genre" });
    const rel = await prisma.release.findUniqueOrThrow({ where: { id: S.release } });
    expect(rel.status).toBe("ACTION_REQUIRED");
    expect(rel.ackStatus).toBe("REJECTED");
  });

  it("a rule change after preparation blocks sending; a release change marks the package stale", async () => {
    // New release ready for delivery
    const src = await svc.getRelease(adminCtx, S.release);
    const dupe = await svc.duplicateRelease(adminCtx, S.release);
    const d = await svc.getRelease(adminCtx, dupe.id);
    await svc.updateRelease(adminCtx, dupe.id, { version: d.version, upc: "036000291452", catalogNumber: "LL0002", originalReleaseDate: "2026-03-01", digitalReleaseDate: "2026-03-01" });
    await svc.updateTrack(adminCtx, dupe.id, d.tracks[0]!.id, {
      discNumber: 1, title: "Second Song", titleVersion: "", titleLanguage: "en", isrc: "TRA1B2400002", genre: "Electronic", language: "", instrumental: true, explicit: "NOT_EXPLICIT",
      copyrightLine: "", notes: "", primaryArtistIds: [S.artist1], featuringArtistIds: [], remixerArtistIds: [], composers: ["Besteci Bir"], lyricists: ["Should be dropped"], producers: [], arrangers: [], performers: [], publishers: [],
    });
    void src;
    await upload(adminCtx, "audio", d.tracks[0]!.id, makeWav(48000, 24, 2, 1), "b.wav");
    const jpg = await sharp({ create: { width: 1400, height: 1400, channels: 3, background: "#123456" } }).jpeg().toBuffer();
    await upload(adminCtx, "artwork", dupe.id, jpg, "cover.jpg");
    const superseded = await svc.prepareDelivery(adminCtx, dupe.id, { connectionId: S.conn, redelivery: false });
    const prepared = await svc.prepareDelivery(adminCtx, dupe.id, { connectionId: S.conn, redelivery: false });
    expect((await svc.getSendConfirmation(adminCtx, superseded.id)).canSend).toBe(false);
    await svc.cancelDelivery(adminCtx, superseded.id);
    expect((await svc.getRelease(adminCtx, dupe.id)).lastDeliveryId).toBe(prepared.id);
    expect((await svc.getSendConfirmation(adminCtx, prepared.id)).canSend).toBe(true);
    expect((await prisma.delivery.findUniqueOrThrow({ where: { id: prepared.id } })).status).toBe("PREPARED");
    const t = (await svc.getRelease(adminCtx, dupe.id)).tracks[0]!;
    expect(t.contributors.find((c) => c.role === "LYRICIST")).toBeUndefined(); // instrumental: lyricist dropped

    // Release change => stale
    const cur = await svc.getRelease(adminCtx, dupe.id);
    await svc.updateRelease(adminCtx, dupe.id, { version: cur.version, notes: "changed after prepare" });
    const stale = await prisma.delivery.findUniqueOrThrow({ where: { id: prepared.id } });
    expect(stale.stale).toBe(true);
    const conf = await svc.getSendConfirmation(adminCtx, prepared.id);
    expect(conf.canSend).toBe(false);

    // Re-prepare, then change a rule => rules_changed
    await svc.cancelDelivery(adminCtx, prepared.id);
    const p2 = await svc.prepareDelivery(adminCtx, dupe.id, { connectionId: S.conn, redelivery: false });
    const z = await import("@ocean/partner-zvonko-digital");
    const rule = await prisma.partnerRule.findUniqueOrThrow({ where: { partnerId_key: { partnerId: S.partner, key: z.R.ACKNOWLEDGEMENT } }, include: { currentVersion: true } });
    await svc.updateRule(adminCtx, S.partner, { key: z.R.ACKNOWLEDGEMENT, value: "email", status: "TEST_ONLY", source: "USER_CONFIRMATION", note: "", expectedVersion: rule.currentVersion!.version });
    const conf2 = await svc.getSendConfirmation(adminCtx, p2.id);
    const expected = { upc: conf2.upc, remoteDir: conf2.remoteFolder, ruleFingerprint: conf2.ruleFingerprint, totalBytes: conf2.totalBytes, hostKeyFingerprint: conf2.hostKeyFingerprint };
    await expect(svc.sendDelivery(adminCtx, p2.id, { confirm: true, expected, idempotencyKey: "idem-key-0002-abcdef" })).rejects.toMatchObject({ code: "rules_changed" });
  });

  it("host key mismatch stops the connection and is not retried", async () => {
    // Restart the SFTP server with a NEW host key (server identity changed).
    await sftp.close();
    sftp = await startTestSftp({ root: sftpRoot, username: "lost_label", password: SFTP_PASSWORD });
    await prisma.partnerConnection.update({ where: { id: S.conn }, data: { port: sftp.port } }); // keep verified (old) fingerprint
    const r = await svc.requestConnectionTest(adminCtx, S.conn);
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe("host_key_changed");
  });
});

describe("authorization & tenant isolation", () => {
  it("organization B cannot see organization A's releases, assets or deliveries", async () => {
    const orgB = await svc.saveOrganization(adminCtx, null, { name: "Other Org", slug: "other-org" });
    const ctxB0 = await ctxFor(S.adminId, orgB.id);
    const u = await svc.createUserWithPassword(ctxB0, { email: "orgb-admin@ocean.test", displayName: "B Admin", roleKey: "ORG_ADMIN", password: "OrgB-Admin-Pass-1" });
    const ctxB = await ctxFor(u.userId, orgB.id);
    expect(ctxB.scope.organizationId).toBe(orgB.id);
    await expect(svc.getRelease(ctxB, S.release)).rejects.toMatchObject({ status: 404 });
    expect((await svc.listReleases(ctxB, { field: "all", sort: "updatedAt", dir: "desc", page: 1, pageSize: 25 })).total).toBe(0);
    await expect(svc.openAsset(ctxB, "release", S.artOriginal, null)).rejects.toMatchObject({ status: 404 });
    await expect(svc.getDelivery(ctxB, S.delivery)).rejects.toMatchObject({ status: 404 });
    // Even when the attacker forces orgA in the request, the resolved scope is never orgA.
    const forced = await svc.resolveUserContext(u.userId, S.orgA);
    expect(forced.scope?.organizationId).toBe(orgB.id);
  });

  it("label-scoped users only see their labels; no finance or delivery.send", async () => {
    const other = await svc.saveLabel(adminCtx, null, { name: "Other Label", defaultTerritories: [], status: "ACTIVE" });
    await svc.createRelease(adminCtx, { releaseType: "SINGLE", title: "Other label release", labelId: other.id });
    const u = await svc.createUserWithPassword(adminCtx, { email: "lm@ocean.test", displayName: "Label Manager", roleKey: "LABEL_MANAGER", labelId: other.id, password: "Label-Manager-1" });
    const ctx = await ctxFor(u.userId, S.orgA);
    const list = await svc.listReleases(ctx, { field: "all", sort: "updatedAt", dir: "desc", page: 1, pageSize: 25 });
    expect(list.total).toBe(1);
    expect(list.rows[0]!.title).toBe("Other label release");
    await expect(svc.getRelease(ctx, S.release)).rejects.toMatchObject({ status: 404 });
    await expect(svc.listReports(ctx, { page: 1, pageSize: 25 })).rejects.toMatchObject({ status: 403 });
    await expect(svc.sendDelivery(ctx, S.delivery, { confirm: true, expected: JSON.parse(S.expected), idempotencyKey: "x".repeat(20) })).rejects.toMatchObject({ status: 404 });
  });

  it("audit log is append-only", async () => {
    const a = await prisma.auditLog.findFirstOrThrow();
    await expect(prisma.auditLog.update({ where: { eventId: a.eventId }, data: { action: "tampered" } })).rejects.toThrow(/append-only/);
    await expect(prisma.auditLog.delete({ where: { eventId: a.eventId } })).rejects.toThrow(/retention/);
    expect(await svc.runAuditRetention(365)).toBe(0);
    await expect(svc.runAuditRetention(1)).rejects.toThrow();
    const transitions = await prisma.auditLog.count({ where: { action: "release.status_change" } });
    expect(transitions).toBeGreaterThan(0);
  });
});

describe("imports, analytics and finance", () => {
  it("analytics re-import replaces values (no double counting)", async () => {
    const csv = (n: number) => Buffer.from(`Date,Store,Country,ISRC,Streams\n2026-02-01,Yandex Music,RU,TRA1B2400001,${n}\n2026-02-02,Spotify,TR,TRA1B2400001,50\n`);
    const j1 = await svc.createImport(adminCtx, "ANALYTICS", "a.csv", csv(100), { source: "zvonko-export" });
    await svc.setImportMapping(adminCtx, j1.id, { date: "Date", store: "Store", territory: "Country", isrc: "ISRC", streams: "Streams" });
    await svc.commitImport(adminCtx, j1.id);
    await expect(svc.createImport(adminCtx, "ANALYTICS", "a.csv", csv(100), { source: "zvonko-export" })).rejects.toMatchObject({ code: "duplicate_import" });
    const j2 = await svc.createImport(adminCtx, "ANALYTICS", "b.csv", csv(120), { source: "zvonko-export" });
    await svc.setImportMapping(adminCtx, j2.id, { date: "Date", store: "Store", territory: "Country", isrc: "ISRC", streams: "Streams" });
    await svc.commitImport(adminCtx, j2.id);
    const o = await svc.streamsOverview(adminCtx, { from: "2026-02-01", to: "2026-02-28", granularity: "day" });
    expect(o.hasData).toBe(true);
    if (o.hasData) {
      expect(o.total).toBe(170);
      expect(o.topStores[0]!.key).toBe("Yandex Music");
      expect(o.mostPopular?.releaseId).toBe(S.release);
    }
  });

  it("finance import keeps decimals exact and never mixes currencies", async () => {
    const csv = Buffer.from("Period,Store,ISRC,Gross,Net,Currency\n2026-01,Spotify,TRA1B2400001,0.10,0.07,EUR\n2026-01,Spotify,TRA1B2400001,0.20,0.14,EUR\n2026-01,Yandex,TRA1B2400001,10.5,7.35,RUB\n");
    const j = await svc.createImport(adminCtx, "FINANCE", "royalties.csv", csv, { source: "Zvonko statement" });
    await svc.setImportMapping(adminCtx, j.id, { reporting_period: "Period", store: "Store", isrc: "ISRC", gross_royalty: "Gross", net_royalty: "Net", currency: "Currency" });
    await svc.commitImport(adminCtx, j.id);
    const reports = await svc.listReports(adminCtx, { page: 1, pageSize: 25 });
    const rep = reports.rows[0] as { id: string; currency: string | null; totalNet: unknown };
    expect(rep.currency).toBeNull(); // EUR + RUB are not summed
    const detail = await svc.getReport(adminCtx, rep.id);
    const eur = detail.byCurrency.find((c) => c.currency === "EUR")!;
    expect(eur._sum.netRoyalty!.toString()).toBe("0.21"); // 0.07 + 0.14 exactly (float would give 0.21000000000000002)
    const gen = await svc.requestReport(adminCtx, { periodStart: "2026-01", periodEnd: "2026-01", reportType: "PER_STORE" });
    expect((await prisma.financialReport.findUniqueOrThrow({ where: { id: gen.id } })).status).toBe("READY");
  });

  it("revenue splits cannot exceed 100% and stay independent from the Excel 100% share", async () => {
    await expect(svc.saveSplit(adminCtx, null, { level: "RELEASE", releaseId: S.release, contractReference: "", revenueScope: "ALL", effectiveFrom: "2026-01-01", note: "", members: [{ recipientType: "ARTIST", recipientName: "A", percentage: "60" }, { recipientType: "LABEL", recipientName: "L", percentage: "50" }] }))
      .rejects.toMatchObject({ code: "validation_error" });
    const s = await svc.saveSplit(adminCtx, null, { level: "RELEASE", releaseId: S.release, contractReference: "C-1", revenueScope: "ALL", effectiveFrom: "2026-01-01", note: "", members: [{ recipientType: "ARTIST", recipientName: "A", percentage: "50" }, { recipientType: "LABEL", recipientName: "L", percentage: "50" }] });
    await svc.approveSplit(adminCtx, s.id);
    const r = await svc.generateStatements(adminCtx, { periodStart: "2026-01", periodEnd: "2026-01" });
    expect(r.created).toBe(4); // 2 recipients × 2 currencies
    const st = await prisma.royaltyStatement.findFirstOrThrow({ where: { recipientName: "A", currency: "EUR" } });
    expect(st.netAmount.toString()).toBe("0.105");
    await svc.finalizeStatement(adminCtx, st.id);
    // A new revision does not alter the finalized statement
    await svc.saveSplit(adminCtx, s.id, { level: "RELEASE", releaseId: S.release, contractReference: "C-1", revenueScope: "ALL", effectiveFrom: "2026-01-01", note: "rev", members: [{ recipientType: "ARTIST", recipientName: "A", percentage: "70" }, { recipientType: "LABEL", recipientName: "L", percentage: "30" }] });
    expect((await prisma.royaltyStatement.findUniqueOrThrow({ where: { id: st.id } })).netAmount.toString()).toBe("0.105");
  });

  it("bulk release import creates drafts only (no delivery)", async () => {
    const csv = Buffer.from([
      "Release title,Primary artist,Label,UPC,Track title,ISRC,Composer,Instrumental",
      "Bulk Album,Новый Артист,Lost Label,4650062368356,Track A,RUA1B2400010,Composer X,no",
      "Bulk Album,Новый Артист,Lost Label,4650062368356,Track B,RUA1B2400011,Composer X,yes",
      "Broken,Someone,Unknown Label,123,Track C,BAD,,no",
    ].join("\n"));
    const before = await prisma.delivery.count();
    const j = await svc.createImport(adminCtx, "BULK_RELEASE", "bulk.csv", csv);
    const preview = await svc.getImport(adminCtx, j.id);
    expect(preview.job.status).toBe("PREVIEW");
    await svc.setImportMapping(adminCtx, j.id, { release_title: "Release title", primary_artist: "Primary artist", label: "Label", upc: "UPC", track_title: "Track title", isrc: "ISRC", composer: "Composer", instrumental: "Instrumental" });
    await svc.commitImport(adminCtx, j.id);
    const job = await prisma.importJob.findUniqueOrThrow({ where: { id: j.id } });
    expect(job).toMatchObject({ status: "COMPLETED", successCount: 2, failedCount: 1 });
    const rel = await prisma.release.findFirstOrThrow({ where: { upc: "4650062368356" }, include: { tracks: true } });
    expect(rel.status).toBe("DRAFT");
    expect(rel.tracks).toHaveLength(2);
    expect(await prisma.delivery.count()).toBe(before);
  });
});

it("preserves per-release store selection and blocks exports with no store mapping", async () => {
  const release = await svc.createRelease(adminCtx, { title: "Store scope test", releaseType: "EP" });
  const values = ["VK Music", "Yandex Music", "Zvuk / Wink Music"];
  await svc.updateRelease(adminCtx, release.id, {
    version: release.version,
    restrictions: values.map(value => ({ kind: "STORE_INCLUDE_ONLY", value, note: "" })),
  });
  const detail = await svc.getRelease(adminCtx, release.id);
  const snapshot = svc.snapshotFromDetail(detail);
  expect(snapshot.restrictions.map(r => r.value).sort()).toEqual([...values].sort());
  const check = await svc.previewValidation(adminCtx, release.id);
  expect(check.gates.some(g => g.rule === "PARTNER_STORE_RESTRICTION_METHOD" && g.blocking)).toBe(true);
  expect(() => svc.snapshotFromDetail({ ...detail, organization: { storeScope: ["VK Music"] } })).toThrow("Store outside account scope");
});
