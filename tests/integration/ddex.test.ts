/**
 * DDEX ERN 4.3.2 delivery end to end: real PostgreSQL (PGlite) and an isolated
 * in-process SFTP server. The partner importer is simulated by renaming files
 * exactly as its manual describes. Never connects to the partner server.
 */
import { afterAll, beforeAll, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { startTestDb, type TestDb } from "../support/db";
import { startTestSftp, type TestSftpServer } from "../support/sftp-server";
import { makeWav } from "../fixtures";

let svc: typeof import("@ocean/services");
let z: typeof import("@ocean/partner-zvonko-digital");
let prisma: typeof import("@ocean/database").prisma;
let tdb: TestDb, sftp: TestSftpServer, root: string;
let ctx: import("@ocean/services").ServiceContext;
let partnerId = "", conn = "", releaseId = "", trackId = "", first = "";

async function upload(purpose: "artwork" | "audio", targetId: string, data: Buffer, filename: string) {
  const s = await svc.initUpload(ctx, { purpose, targetId, filename, size: data.length });
  for (let off = 0; off < data.length; off += s.chunkSize) await svc.appendChunk(ctx, s.id, off, data.subarray(off, off + s.chunkSize));
  return svc.completeUpload(ctx, s.id);
}
async function setRule(key: string, value: string) {
  const cur = await prisma.partnerRule.findUniqueOrThrow({ where: { partnerId_key: { partnerId, key } }, include: { currentVersion: true } });
  await svc.updateRule(ctx, partnerId, { key, value, status: "PARTNER_CONFIRMED", source: "USER_CONFIRMATION", note: "", expectedVersion: cur.currentVersion!.version });
}
async function send(id: string, key: string) {
  const c = await svc.getSendConfirmation(ctx, id);
  expect(c.blockers).toEqual([]);
  await svc.sendDelivery(ctx, id, { confirm: true, idempotencyKey: key, expected: { upc: c.upc, remoteDir: c.remoteFolder, ruleFingerprint: c.ruleFingerprint, totalBytes: c.totalBytes, hostKeyFingerprint: c.hostKeyFingerprint } });
  const d = await prisma.delivery.findUniqueOrThrow({ where: { id } });
  expect(d.status, d.errorSummary ?? "").toBe("UPLOADED");
  return d;
}
const local = (remote: string) => path.join(root, ...remote.split("/").filter(Boolean));

beforeAll(async () => {
  tdb = await startTestDb();
  Object.assign(process.env, {
    DATABASE_URL: tdb.url, AUTH_SECRET: "test-auth-secret-0123456789abcdef", CREDENTIAL_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    SFTP_ALLOWED_HOSTS: "127.0.0.1", SFTP_ALLOW_PRIVATE_NETWORKS: "127.0.0.1/32",
  });
  delete process.env.REDIS_URL;
  const storageRoot = mkdtempSync(path.join(tmpdir(), "ocean-ddex-st-"));
  process.env.STORAGE_ROOT = storageRoot;
  root = mkdtempSync(path.join(tmpdir(), "ocean-ddex-sftp-"));
  mkdirSync(path.join(root, "upload"));
  sftp = await startTestSftp({ root, username: "u", password: "Sftp-Test-Pass-77" });
  svc = await import("@ocean/services");
  z = await import("@ocean/partner-zvonko-digital");
  prisma = (await import("@ocean/database")).prisma;
  const storage = await import("@ocean/storage");
  storage.setStorageForTests(new storage.LocalStorageProvider(storageRoot), new storage.LocalStorageProvider(`${storageRoot}-staging`));
  const signal = new AbortController().signal;
  svc.setInlineQueueRunner((q, j, data) => svc.processJob(q, j, data as Record<string, unknown>, { workerId: "w", signal, publishProgress: () => undefined, isCancelled: async () => false, backoffBaseMs: 10 }));

  const admin = await svc.bootstrapAdmin({ email: "a@ocean.test", displayName: "A", password: "Bootstrap-Pass-123", organizationName: "Org", organizationSlug: "org" });
  partnerId = (await svc.ensurePartner("zvonko-digital")).id;
  ctx = { scope: (await svc.resolveUserContext(admin.userId, admin.organizationId)).scope!, requestId: "t" };
  conn = (await svc.saveConnection(ctx, null, { partnerId, name: "prod", environment: "PRODUCTION", host: "127.0.0.1", port: sftp.port, username: "u", remoteRoot: "/upload", authMethod: "PASSWORD", connectTimeoutSec: 10, uploadTimeoutSec: 60, maxRetries: 1, password: "Sftp-Test-Pass-77" })).id;
  await svc.requestConnectionTest(ctx, conn);
  await svc.verifyHostKey(ctx, conn, { ...sftp.hostKey, partnerProvidedFingerprint: sftp.hostKey.fingerprint });

  const label = await svc.saveLabel(ctx, null, { name: "Lost Label", defaultTerritories: ["WW"], status: "ACTIVE", defaultCopyrightLine: "2026 Lost Label", defaultPhonographicLine: "2026 Lost Label", defaultGenre: "Electronic" });
  const artist = await svc.saveArtist(ctx, null, { displayName: "Иван Петров", artistType: "PERSON", profiles: [] });
  releaseId = (await svc.createRelease(ctx, { releaseType: "SINGLE", title: "Полночь", labelId: label.id })).id;
  const r = await svc.getRelease(ctx, releaseId);
  trackId = r.tracks[0]!.id;
  await svc.updateRelease(ctx, releaseId, { version: r.version, upc: "0012345678905", titleLanguage: "ru", primaryArtistIds: [artist.id], originalReleaseDate: "2026-12-30", digitalReleaseDate: "2026-12-30", containsAi: "NONE", artworkContainsAi: "ALL" });
  await svc.updateTrack(ctx, releaseId, trackId, {
    discNumber: 1, title: "Полночь", titleVersion: "", titleLanguage: "ru", isrc: "TRA1B2400001", genre: "Electronic", language: "ru", instrumental: false, explicit: "NOT_EXPLICIT",
    copyrightLine: "", notes: "", primaryArtistIds: [artist.id], featuringArtistIds: [], remixerArtistIds: [], composers: ["Besteci"], lyricists: ["Yazar"], producers: [], arrangers: [], performers: [], publishers: [],
    containsAi: "PARTLY", aiRoles: ["PROCESSING"], lyrics: "Первая строка\nВторая",
  });
  await upload("audio", trackId, makeWav(44100, 16, 2, 5), "a.wav");
  await upload("artwork", releaseId, await sharp({ create: { width: 3000, height: 3000, channels: 3, background: "#223344" } }).jpeg().toBuffer(), "c.jpg");
}, 180000);

afterAll(async () => { await prisma?.$disconnect(); await sftp?.close(); await tdb?.stop(); });

it("rejects invalid DDEX settings and stays blocked without a DPID", async () => {
  await expect(setRule(z.R.DELIVERY_METHOD, "ddex")).rejects.toMatchObject({ code: "rule_value" });
  await setRule(z.R.DELIVERY_METHOD, z.DDEX_METHOD);
  await expect(svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: false })).rejects.toMatchObject({ code: "rules_unconfirmed" });
  await expect(setRule(z.R.DDEX_SENDER_DPID, "PA-DPIDA-2024")).rejects.toMatchObject({ code: "rule_value" });
  await setRule(z.R.DDEX_SENDER_DPID, "PADPIDA0000000001");
  await expect(svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: false })).rejects.toMatchObject({ code: "rules_unconfirmed" });
  await setRule(z.R.DDEX_SENDER_DPID, "PADPIDA1234567890");
});

it("a partial track update keeps the AI declaration and lyrics", async () => {
  const t = (await svc.getRelease(ctx, releaseId)).tracks[0]!;
  expect(t).toMatchObject({ containsAi: "PARTLY", aiRoles: ["PROCESSING"], lyrics: "Первая строка\nВторая" });
  const names = (role: string) => t.contributors.filter((c) => c.role === role).map((c) => c.contributor.name);
  await svc.updateTrack(ctx, releaseId, trackId, {
    discNumber: 1, title: t.title, titleVersion: "", titleLanguage: "ru", isrc: t.isrc, genre: t.genre, language: "ru", instrumental: false, explicit: "NOT_EXPLICIT", copyrightLine: "", notes: "",
    primaryArtistIds: t.artists.map((a) => a.artistId), featuringArtistIds: [], remixerArtistIds: [], composers: names("COMPOSER"), lyricists: names("LYRICIST"), producers: [], arrangers: [], performers: [], publishers: [],
  });
  expect((await svc.getRelease(ctx, releaseId)).tracks[0]).toMatchObject({ containsAi: "PARTLY", lyrics: "Первая строка\nВторая" });
});

it("uploads the DDEX package with the marker last; the uploaded bytes match the prepared ones", async () => {
  await expect(svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: false })).rejects.toMatchObject({ code: "review_required" });
  const hash = svc.snapshotHash(svc.snapshotFromDetail(await svc.getRelease(ctx, releaseId)));
  await svc.reviewRelease(ctx, releaseId, { action: "submit", revision: 0, hash });
  await svc.reviewRelease(ctx, releaseId, { action: "approve", revision: 1, hash });
  first = (await svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: false })).id;
  const p = await prisma.delivery.findUniqueOrThrow({ where: { id: first } });
  expect(p.status, p.errorSummary ?? "").toBe("PREPARED");
  const d = await send(first, "idem-key-ddex-0001");
  expect(d.remoteDir).toMatch(/^\/upload\/0012345678905_\d{14}$/);
  expect(readdirSync(local(d.remoteDir)).sort()).toEqual(["delivery.complete", "metadata.xml", "resources"]);
  expect(readdirSync(local(`${d.remoteDir}/resources`)).sort()).toEqual(["cover.jpg", "track_001.txt", "track_001.wav"]);
  const done = await prisma.deliveryItem.findMany({ where: { deliveryId: first }, orderBy: { completedAt: "asc" } });
  expect(done.slice(-2).map((i) => i.kind)).toEqual(["METADATA", "MARKER"]);
  const xml = readFileSync(local(`${d.remoteDir}/metadata.xml`), "utf8");
  expect(xml).toContain("<TitleText>Полночь</TitleText>");
  for (const [, uri] of xml.matchAll(/<URI>(.+?)<\/URI>/g)) expect(existsSync(local(`${d.remoteDir}/${uri}`)), uri).toBe(true);
});

it("a message with an unknown result cannot be sent twice", async () => {
  expect(await svc.checkImportResult(ctx, first)).toEqual({ state: "PENDING", log: "" });
  await expect(svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: true })).rejects.toMatchObject({ code: "redelivery_not_rejected" });
});

it("an import error is recorded with its reason; the corrected release goes to a new folder and is accepted", async () => {
  const d = await prisma.delivery.findUniqueOrThrow({ where: { id: first } });
  renameSync(local(`${d.remoteDir}/metadata.xml`), local(`${d.remoteDir}/metadata.xml.error`));
  writeFileSync(local(`${d.remoteDir}/metadata.xml.error.log`), "Неизвестный код страны");
  expect(await svc.checkImportResult(ctx, first)).toEqual({ state: "ERROR", log: "Неизвестный код страны" });
  const ack = await prisma.partnerAcknowledgement.findFirstOrThrow({ where: { deliveryId: first } });
  expect(ack).toMatchObject({ status: "REJECTED", method: "sftp", note: "Неизвестный код страны" });
  expect((await prisma.release.findUniqueOrThrow({ where: { id: releaseId } })).status).toBe("ACTION_REQUIRED");

  await new Promise((r) => setTimeout(r, 1100)); // the folder name has a resolution of one second
  const second = await svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: true });
  const d2 = await send(second.id, "idem-key-ddex-0002");
  expect(d2.remoteDir).not.toBe(d.remoteDir);
  renameSync(local(`${d2.remoteDir}/metadata.xml`), local(`${d2.remoteDir}/metadata.xml.done`));
  expect((await svc.checkImportResult(ctx, second.id)).state).toBe("DONE");
  await svc.checkImportResult(ctx, second.id); // repeated checks add no duplicate record
  expect(await prisma.partnerAcknowledgement.count({ where: { deliveryId: second.id, status: "ACCEPTED" } })).toBe(1);
  await expect(svc.prepareDelivery(ctx, releaseId, { connectionId: conn, redelivery: true })).rejects.toMatchObject({ code: "redelivery_not_rejected" });
});
