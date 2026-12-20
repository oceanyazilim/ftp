import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { prisma } from "@ocean/database";
import { convertArtwork, ffprobe, getStaging, getStorage, keys, probeArtwork, probeWav, sniffType } from "@ocean/storage";
import { AppError, newId } from "@ocean/shared";
import { QUEUES } from "@ocean/delivery";
import { assertReleaseAccess, audit, orgId, requirePermission, type ServiceContext } from "./core";
import { enqueue, enqueueAndWait } from "./queue";
import { recomputeDerived } from "./releases";

export const CHUNK_SIZE = 8 * 1024 * 1024;
const MB = 1024 * 1024;

type Purpose = "artwork" | "audio" | "release-document" | "rights-document" | "legal-document" | "promo-asset" | "import" | "label-logo" | "artist-image";

const ALLOWED: Record<Purpose, { types: string[]; maxMb: () => number }> = {
  artwork: { types: ["jpeg", "png"], maxMb: () => Number(process.env.MAX_ARTWORK_UPLOAD_MB || 50) },
  audio: { types: ["wav"], maxMb: () => Number(process.env.MAX_AUDIO_UPLOAD_MB || 2048) },
  "release-document": { types: ["pdf", "jpeg", "png"], maxMb: () => Number(process.env.MAX_DOCUMENT_UPLOAD_MB || 100) },
  "rights-document": { types: ["pdf", "jpeg", "png", "zip"], maxMb: () => Number(process.env.MAX_DOCUMENT_UPLOAD_MB || 100) },
  "legal-document": { types: ["pdf", "jpeg", "png"], maxMb: () => Number(process.env.MAX_DOCUMENT_UPLOAD_MB || 100) },
  "promo-asset": { types: ["jpeg", "png", "webp", "mp4", "pdf"], maxMb: () => Number(process.env.MAX_PROMO_UPLOAD_MB || 1024) },
  import: { types: ["zip", "unknown"], maxMb: () => Number(process.env.MAX_IMPORT_UPLOAD_MB || 50) },
  "label-logo": { types: ["jpeg", "png"], maxMb: () => 10 },
  "artist-image": { types: ["jpeg", "png"], maxMb: () => 20 },
};

const MIME: Record<string, string> = { jpeg: "image/jpeg", png: "image/png", webp: "image/webp", wav: "audio/wav", pdf: "application/pdf", zip: "application/zip", mp4: "video/mp4", unknown: "text/csv" };
const EXT: Record<string, string> = { jpeg: "jpg", png: "png", webp: "webp", wav: "wav", pdf: "pdf", zip: "zip", mp4: "mp4", unknown: "csv" };

async function orgUsageBytes(organizationId: string): Promise<bigint> {
  const [a, b, c, d, e] = await Promise.all([
    prisma.releaseAsset.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
    prisma.trackAsset.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
    prisma.legalDocument.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
    prisma.promotionalAsset.aggregate({ where: { organizationId }, _sum: { sizeBytes: true } }),
    prisma.delivery.aggregate({ where: { organizationId }, _sum: { totalBytes: true } }),
  ]);
  return (a._sum.sizeBytes ?? 0n) + (b._sum.sizeBytes ?? 0n) + (c._sum.sizeBytes ?? 0n) + (d._sum.sizeBytes ?? 0n) + (e._sum.totalBytes ?? 0n);
}

export async function storageUsage(ctx: ServiceContext) {
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId(ctx) }, select: { storageQuotaBytes: true } });
  return { usedBytes: (await orgUsageBytes(orgId(ctx))).toString(), quotaBytes: org.storageQuotaBytes?.toString() ?? null };
}

async function assertTargetAccess(ctx: ServiceContext, purpose: Purpose, targetId: string) {
  switch (purpose) {
    case "artwork":
    case "release-document":
      requirePermission(ctx, "release.update");
      await assertReleaseAccess(ctx, targetId);
      return;
    case "audio": {
      requirePermission(ctx, "release.update");
      const t = await prisma.track.findFirst({ where: { id: targetId, organizationId: orgId(ctx) }, select: { releaseId: true } });
      if (!t) throw AppError.notFound("Track");
      await assertReleaseAccess(ctx, t.releaseId);
      return;
    }
    case "rights-document": {
      requirePermission(ctx, "rights.manage");
      if (!(await prisma.rightsCase.findFirst({ where: { id: targetId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Rights case");
      return;
    }
    case "legal-document": requirePermission(ctx, "documents.manage"); return;
    case "promo-asset": requirePermission(ctx, "promotion.manage"); return;
    case "import": return; // permission checked by the import service per kind
    case "label-logo": {
      requirePermission(ctx, "label.manage");
      if (!(await prisma.label.findFirst({ where: { id: targetId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Label");
      return;
    }
    case "artist-image": {
      requirePermission(ctx, "artist.manage");
      if (!(await prisma.artist.findFirst({ where: { id: targetId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Artist");
      return;
    }
  }
}

export async function initUpload(ctx: ServiceContext, input: { purpose: Purpose; targetId: string; filename: string; size: number }) {
  await assertTargetAccess(ctx, input.purpose, input.targetId);
  const max = ALLOWED[input.purpose].maxMb() * MB;
  if (input.size > max) throw new AppError("file_too_large", `File exceeds the ${Math.round(max / MB)} MB limit.`, 413);
  const org = await prisma.organization.findUniqueOrThrow({ where: { id: orgId(ctx) }, select: { storageQuotaBytes: true } });
  if (org.storageQuotaBytes !== null && (await orgUsageBytes(orgId(ctx))) + BigInt(input.size) > org.storageQuotaBytes) {
    throw new AppError("quota_exceeded", "The organization's storage quota would be exceeded.", 413);
  }
  const id = newId();
  const session = await prisma.uploadSession.create({
    data: {
      id, organizationId: orgId(ctx), userId: ctx.scope.userId, purpose: input.purpose, targetId: input.targetId,
      originalFilename: input.filename.slice(0, 255), expectedSize: BigInt(input.size), stagingKey: keys.uploadStaging(id),
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    },
  });
  return { id: session.id, chunkSize: CHUNK_SIZE, receivedBytes: 0 };
}

async function ownedSession(ctx: ServiceContext, id: string) {
  const s = await prisma.uploadSession.findFirst({ where: { id, organizationId: orgId(ctx), userId: ctx.scope.userId } });
  if (!s) throw AppError.notFound("Upload");
  if (s.status !== "OPEN") throw AppError.conflict(`Upload is ${s.status.toLowerCase()}.`, "upload_closed");
  if (s.expiresAt < new Date()) {
    await prisma.uploadSession.update({ where: { id }, data: { status: "EXPIRED" } });
    throw new AppError("upload_expired", "The upload session expired. Start the upload again.", 410);
  }
  return s;
}

export async function uploadStatus(ctx: ServiceContext, id: string) {
  const s = await prisma.uploadSession.findFirst({ where: { id, organizationId: orgId(ctx), userId: ctx.scope.userId } });
  if (!s) throw AppError.notFound("Upload");
  return { id: s.id, status: s.status, receivedBytes: Number(s.receivedBytes), expectedSize: Number(s.expectedSize), chunkSize: CHUNK_SIZE };
}

export async function appendChunk(ctx: ServiceContext, id: string, offset: number, chunk: Buffer) {
  const s = await ownedSession(ctx, id);
  if (chunk.length === 0 || chunk.length > CHUNK_SIZE) throw AppError.validation(`Chunks must be 1..${CHUNK_SIZE} bytes.`);
  if (offset + chunk.length > Number(s.expectedSize)) throw AppError.validation("Chunk exceeds the declared file size.");
  if (offset === 0) {
    const type = sniffType(chunk.subarray(0, 64));
    if (!ALLOWED[s.purpose as Purpose].types.includes(type)) {
      throw new AppError("file_type", `The file content does not match an accepted type for ${s.purpose} (detected: ${type}). The extension is not trusted.`, 415);
    }
  }
  const received = await getStaging().append!(s.stagingKey, chunk, offset);
  await prisma.uploadSession.update({ where: { id }, data: { receivedBytes: BigInt(received) } });
  return { receivedBytes: received };
}

export async function cancelUpload(ctx: ServiceContext, id: string) {
  const s = await prisma.uploadSession.findFirst({ where: { id, organizationId: orgId(ctx), userId: ctx.scope.userId } });
  if (!s) throw AppError.notFound("Upload");
  await getStaging().delete(s.stagingKey).catch(() => undefined);
  await prisma.uploadSession.update({ where: { id }, data: { status: "CANCELLED" } });
}

/** Finalizes: verifies size + type, hashes, moves into private storage, creates the asset row. */
export async function completeUpload(ctx: ServiceContext, id: string, extra: { title?: string; category?: string; campaignId?: string | null; releaseId?: string | null } = {}) {
  const s = await ownedSession(ctx, id);
  const staging = getStaging();
  const st = await staging.stat(s.stagingKey);
  if (!st || st.sizeBytes !== Number(s.expectedSize)) throw AppError.validation("The upload is incomplete.");
  const head = await staging.read(s.stagingKey, 0, 64);
  const type = sniffType(head);
  const purpose = s.purpose as Purpose;
  if (!ALLOWED[purpose].types.includes(type)) throw new AppError("file_type", "The file content does not match an accepted type.", 415);
  const h = createHash("sha256");
  for await (const c of await staging.get(s.stagingKey)) h.update(c as Buffer);
  const sha256 = h.digest("hex");
  const assetId = newId();
  const org = orgId(ctx);
  const ext = EXT[type]!;
  let storageKey: string;
  let releaseIdForDerived: string | null = null;
  switch (purpose) {
    case "artwork": storageKey = keys.releaseArtwork(org, s.targetId, assetId, ext); releaseIdForDerived = s.targetId; break;
    case "audio": {
      const t = await prisma.track.findUniqueOrThrow({ where: { id: s.targetId }, select: { releaseId: true } });
      storageKey = keys.releaseAudio(org, t.releaseId, assetId);
      releaseIdForDerived = t.releaseId;
      break;
    }
    case "release-document": storageKey = keys.releaseDocument(org, s.targetId, assetId, ext); break;
    case "rights-document": storageKey = keys.rightsDocument(org, s.targetId, assetId, ext); break;
    case "legal-document": storageKey = keys.legalDocument(org, assetId, ext); break;
    case "promo-asset": storageKey = keys.promoAsset(org, assetId, ext); break;
    case "import": storageKey = keys.importFile(org, assetId, ext === "zip" ? "xlsx" : "csv"); break;
    case "label-logo": storageKey = keys.labelLogo(org, s.targetId, ext); break;
    case "artist-image": storageKey = keys.artistImage(org, s.targetId, ext); break;
  }
  const storage = getStorage();
  await storage.put(storageKey, await staging.get(s.stagingKey), st.sizeBytes, MIME[type]);
  await staging.delete(s.stagingKey).catch(() => undefined);
  const base = { originalFilename: s.originalFilename, mimeType: MIME[type]!, sizeBytes: BigInt(st.sizeBytes), sha256 };
  let result: { kind: string; id: string; storageKey: string; sha256: string };

  if (purpose === "artwork") {
    await prisma.$transaction(async (tx) => {
      await tx.releaseAsset.updateMany({ where: { releaseId: s.targetId, kind: { in: ["ARTWORK_ORIGINAL", "ARTWORK_DERIVED"] }, isCurrent: true }, data: { isCurrent: false } });
      await tx.releaseAsset.create({ data: { id: assetId, releaseId: s.targetId, organizationId: org, kind: "ARTWORK_ORIGINAL", status: "INSPECTING", storageKey, ...base, createdById: ctx.scope.userId } });
    });
    await enqueue(QUEUES.media, "inspect", { kind: "artwork", assetId, organizationId: org });
  } else if (purpose === "audio") {
    await prisma.$transaction(async (tx) => {
      await tx.trackAsset.updateMany({ where: { trackId: s.targetId, isCurrent: true }, data: { isCurrent: false } });
      await tx.trackAsset.create({ data: { id: assetId, trackId: s.targetId, organizationId: org, kind: "AUDIO_ORIGINAL", status: "INSPECTING", storageKey, ...base, createdById: ctx.scope.userId } });
    });
    await enqueue(QUEUES.media, "inspect", { kind: "audio", assetId, organizationId: org });
  } else if (purpose === "release-document") {
    await prisma.releaseAsset.create({ data: { id: assetId, releaseId: s.targetId, organizationId: org, kind: "DOCUMENT", status: "VALID", storageKey, ...base, createdById: ctx.scope.userId } });
  } else if (purpose === "rights-document") {
    await prisma.rightsCaseDocument.create({ data: { id: assetId, caseId: s.targetId, storageKey, ...base, uploadedById: ctx.scope.userId } });
    await prisma.rightsCaseEvent.create({ data: { caseId: s.targetId, type: "DOCUMENT", body: `Document uploaded: ${s.originalFilename}`, createdById: ctx.scope.userId } });
  } else if (purpose === "legal-document") {
    await prisma.legalDocument.create({
      data: { id: assetId, organizationId: org, category: (extra.category as "CONTRACT") ?? "OTHER", title: extra.title || s.originalFilename, releaseId: extra.releaseId ?? null, storageKey, ...base, uploadedById: ctx.scope.userId },
    });
  } else if (purpose === "promo-asset") {
    const kind = type === "mp4" ? "VIDEO" : type === "pdf" ? "DOCUMENT" : "IMAGE";
    await prisma.promotionalAsset.create({
      data: { id: assetId, organizationId: org, campaignId: extra.campaignId ?? null, releaseId: extra.releaseId ?? null, kind, title: extra.title || s.originalFilename, storageKey, ...base, uploadedById: ctx.scope.userId },
    });
  } else if (purpose === "label-logo") {
    await prisma.label.update({ where: { id: s.targetId }, data: { logoKey: storageKey } });
  } else if (purpose === "artist-image") {
    await prisma.artist.update({ where: { id: s.targetId }, data: { imageKey: storageKey } });
  }
  result = { kind: purpose, id: assetId, storageKey, sha256 };
  await prisma.uploadSession.update({ where: { id }, data: { status: "COMPLETED", resultAssetId: assetId } });
  if (releaseIdForDerived) await prisma.$transaction(async (tx) => recomputeDerived(tx, releaseIdForDerived!));
  await audit(ctx, { action: "asset.upload", resourceType: purpose, resourceId: assetId, after: { targetId: s.targetId, sizeBytes: st.sizeBytes, sha256, filename: s.originalFilename } });
  return { ...result, filename: s.originalFilename, sizeBytes: st.sizeBytes };
}

// ───────────────────────────── Worker: inspection ─────────────────────────────

export async function inspectAsset(job: { kind: "audio" | "artwork"; assetId: string }) {
  const storage = getStorage();
  if (job.kind === "audio") {
    const a = await prisma.trackAsset.findUnique({ where: { id: job.assetId }, include: { track: { select: { releaseId: true } } } });
    if (!a) return;
    const size = Number(a.sizeBytes);
    try {
      const info = await probeWav((o, l) => storage.read(a.storageKey, o, l), size);
      const local = storage.localPath(a.storageKey);
      const ff = local ? await ffprobe(local) : null;
      const problems: string[] = [];
      if (ff && ff.durationMs && Math.abs(ff.durationMs - info.durationMs) > 1000) problems.push("ffprobe and header disagree on duration; the file may be damaged.");
      await prisma.trackAsset.update({
        where: { id: a.id },
        data: {
          status: problems.length ? "INVALID" : "VALID", container: "wav", codec: info.codec, formatTag: info.formatTag, sampleRate: info.sampleRate,
          bitDepth: info.bitDepth, channels: info.channels, durationMs: info.durationMs, problems, inspection: { header: { ...info }, ffprobe: ff ?? null } as object,
        },
      });
      await prisma.track.update({ where: { id: a.trackId }, data: { durationMs: info.durationMs, sampleRate: info.sampleRate, bitDepth: info.bitDepth, channelCount: info.channels } });
    } catch (e) {
      await prisma.trackAsset.update({ where: { id: a.id }, data: { status: "INVALID", problems: [(e as Error).message], container: null } });
    }
    await prisma.$transaction((tx) => recomputeDerived(tx, a.track.releaseId));
    return;
  }
  const a = await prisma.releaseAsset.findUnique({ where: { id: job.assetId } });
  if (!a) return;
  try {
    const buf = await storage.read(a.storageKey, 0, Number(a.sizeBytes));
    const info = await probeArtwork(buf);
    const notes: string[] = [];
    if (info.orientation !== 1) notes.push("EXIF orientation is set; a converted copy is needed for correct display.");
    if (info.hasAlpha) notes.push("The image has transparency.");
    await prisma.releaseAsset.update({
      where: { id: a.id },
      data: { status: info.orientation !== 1 ? "INVALID" : "VALID", format: info.format, width: info.width, height: info.height, problems: info.orientation !== 1 ? notes : [], inspection: { ...info, notes } as object },
    });
  } catch (e) {
    await prisma.releaseAsset.update({ where: { id: a.id }, data: { status: "INVALID", problems: [(e as Error).message] } });
  }
  await prisma.$transaction((tx) => recomputeDerived(tx, a.releaseId));
}

/** WORKER: creates a separate N×N JPG derived from the (square) original. The original is kept unchanged. */
export async function convertArtworkJob(job: { assetId: string; px: number; background?: string; actorId: string }) {
  const storage = getStorage();
  const a = await prisma.releaseAsset.findUnique({ where: { id: job.assetId } });
  if (!a || a.kind !== "ARTWORK_ORIGINAL") throw new AppError("not_found", "Original artwork not found.", 404);
  const out = await convertArtwork(await storage.read(a.storageKey, 0, Number(a.sizeBytes)), job.px, job.background);
  const id = newId();
  const key = keys.releaseArtwork(a.organizationId, a.releaseId, id, "jpg");
  await storage.put(key, out, out.length, "image/jpeg");
  const info = await probeArtwork(out);
  await prisma.$transaction(async (tx) => {
    await tx.releaseAsset.updateMany({ where: { releaseId: a.releaseId, kind: "ARTWORK_DERIVED", isCurrent: true }, data: { isCurrent: false } });
    await tx.releaseAsset.create({
      data: {
        id, releaseId: a.releaseId, organizationId: a.organizationId, kind: "ARTWORK_DERIVED", status: "VALID", storageKey: key,
        originalFilename: `derived-${job.px}.jpg`, mimeType: "image/jpeg", sizeBytes: BigInt(out.length), sha256: createHash("sha256").update(out).digest("hex"),
        format: info.format, width: info.width, height: info.height, derivedFromId: a.id, createdById: job.actorId, inspection: { ...info } as object,
      },
    });
    await recomputeDerived(tx, a.releaseId);
  });
  await audit(null, { action: "asset.artwork_derived", resourceType: "release_asset", resourceId: id, organizationId: a.organizationId, after: { from: a.id, px: job.px, actorId: job.actorId } });
  return { id };
}

/** Web: user explicitly confirmed creating a separate 1400×1400 JPG. */
export async function requestArtworkConversion(ctx: ServiceContext, releaseId: string, input: { assetId: string; background?: string }) {
  requirePermission(ctx, "release.update");
  await assertReleaseAccess(ctx, releaseId);
  const a = await prisma.releaseAsset.findFirst({ where: { id: input.assetId, releaseId, kind: "ARTWORK_ORIGINAL" } });
  if (!a) throw AppError.notFound("Artwork");
  if (input.background && !/^#[0-9a-fA-F]{6}$/.test(input.background)) throw AppError.validation("Background must be a #RRGGBB colour.");
  return enqueueAndWait<{ id: string }>(QUEUES.media, "convert-artwork", { assetId: a.id, px: 1400, background: input.background, actorId: ctx.scope.userId }, 120000);
}

// ───────────────────────────── Private streaming ─────────────────────────────

export interface AssetStream {
  stream: Readable;
  size: number;
  start: number;
  end: number;
  partial: boolean;
  mime: string;
  filename: string;
}

function parseRange(header: string | null, size: number): { start: number; end: number } | null {
  if (!header) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  let start = m[1] ? Number(m[1]) : NaN;
  let end = m[2] ? Number(m[2]) : NaN;
  if (Number.isNaN(start)) {
    start = size - end;
    end = size - 1;
  } else if (Number.isNaN(end) || end >= size) end = size - 1;
  if (start < 0 || start > end || start >= size) throw new AppError("range_not_satisfiable", "Requested range not satisfiable.", 416, { size });
  return { start, end };
}

/** Streams a private asset after an authorization check. No public URLs are ever created. */
export async function openAsset(ctx: ServiceContext, kind: "release" | "track" | "delivery-item" | "rights" | "legal" | "promo" | "label-logo" | "artist-image" | "report", id: string, rangeHeader: string | null): Promise<AssetStream> {
  let key: string, mime: string, filename: string;
  if (kind === "release") {
    const a = await prisma.releaseAsset.findFirst({ where: { id, organizationId: orgId(ctx) } });
    if (!a) throw AppError.notFound("File");
    requirePermission(ctx, "release.read");
    await assertReleaseAccess(ctx, a.releaseId);
    [key, mime, filename] = [a.storageKey, a.mimeType, a.originalFilename];
  } else if (kind === "track") {
    const a = await prisma.trackAsset.findFirst({ where: { id, organizationId: orgId(ctx) }, include: { track: { select: { releaseId: true } } } });
    if (!a) throw AppError.notFound("File");
    requirePermission(ctx, "release.read");
    await assertReleaseAccess(ctx, a.track.releaseId);
    [key, mime, filename] = [a.storageKey, a.mimeType, a.originalFilename];
  } else if (kind === "delivery-item") {
    const i = await prisma.deliveryItem.findFirst({ where: { id, delivery: { organizationId: orgId(ctx) } }, include: { delivery: { select: { releaseId: true } } } });
    if (!i) throw AppError.notFound("File");
    requirePermission(ctx, "delivery.read");
    await assertReleaseAccess(ctx, i.delivery.releaseId);
    [key, mime, filename] = [i.storageKey, i.kind === "EXCEL" ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" : i.kind === "AUDIO" ? "audio/wav" : i.kind === "ARTWORK" ? "image/jpeg" : i.kind === "METADATA" ? "application/xml" : "text/plain; charset=utf-8", i.deliveryName];
  } else if (kind === "rights") {
    const d = await prisma.rightsCaseDocument.findFirst({ where: { id, case: { organizationId: orgId(ctx) } } });
    if (!d) throw AppError.notFound("File");
    requirePermission(ctx, "rights.read");
    [key, mime, filename] = [d.storageKey, d.mimeType, d.originalFilename];
  } else if (kind === "legal") {
    const d = await prisma.legalDocument.findFirst({ where: { id, organizationId: orgId(ctx), deletedAt: null } });
    if (!d) throw AppError.notFound("File");
    requirePermission(ctx, "documents.read");
    [key, mime, filename] = [d.storageKey, d.mimeType, d.originalFilename];
  } else if (kind === "promo") {
    const d = await prisma.promotionalAsset.findFirst({ where: { id, organizationId: orgId(ctx) } });
    if (!d) throw AppError.notFound("File");
    requirePermission(ctx, "promotion.read");
    [key, mime, filename] = [d.storageKey, d.mimeType, d.originalFilename];
  } else if (kind === "label-logo") {
    const l = await prisma.label.findFirst({ where: { id, organizationId: orgId(ctx) } });
    if (!l?.logoKey) throw AppError.notFound("File");
    [key, mime, filename] = [l.logoKey, l.logoKey.endsWith(".png") ? "image/png" : "image/jpeg", "logo"];
  } else if (kind === "artist-image") {
    const a = await prisma.artist.findFirst({ where: { id, organizationId: orgId(ctx) } });
    if (!a?.imageKey) throw AppError.notFound("File");
    [key, mime, filename] = [a.imageKey, a.imageKey.endsWith(".png") ? "image/png" : "image/jpeg", "image"];
  } else {
    const r = await prisma.financialReport.findFirst({ where: { id, organizationId: orgId(ctx) } });
    if (!r) throw AppError.notFound("File");
    requirePermission(ctx, "finance.read");
    const k = r.generatedKey ?? r.originalKey;
    if (!k) throw AppError.notFound("File");
    [key, mime, filename] = [k, k.endsWith(".csv") ? "text/csv" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", `${r.reportType}-${r.id}${k.slice(k.lastIndexOf("."))}`];
  }
  const storage = getStorage();
  const st = await storage.stat(key);
  if (!st) throw AppError.notFound("File");
  const range = parseRange(rangeHeader, st.sizeBytes);
  const start = range?.start ?? 0;
  const end = range?.end ?? st.sizeBytes - 1;
  const stream = st.sizeBytes === 0 ? Readable.from([]) : await storage.get(key, range ?? undefined);
  return { stream, size: st.sizeBytes, start, end, partial: !!range, mime, filename };
}

export async function openReportFile(ctx: ServiceContext, id: string, which: "original" | "generated") {
  requirePermission(ctx, "finance.read");
  const r = await prisma.financialReport.findFirst({ where: { id, organizationId: orgId(ctx) } });
  const key = which === "original" ? r?.originalKey : r?.generatedKey;
  if (!r || !key) throw AppError.notFound("File");
  const storage = getStorage();
  const st = await storage.stat(key);
  if (!st) throw AppError.notFound("File");
  return { stream: await storage.get(key), size: st.sizeBytes, filename: `${which}-${r.reportType.toLowerCase()}-${r.periodStart.toISOString().slice(0, 7)}${key.slice(key.lastIndexOf("."))}`, mime: key.endsWith(".csv") ? "text/csv" : "application/octet-stream" };
}
