/**
 * Delivery lifecycle:
 *   Validate → Preview → Prepare package (NO network) → explicit user approval → Send (worker)
 *   → upload verification (size) → await acknowledgement → accepted / rejected.
 */
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import { Prisma, prisma, type Delivery } from "@ocean/database";
import { resolveScope, type RoleGrant } from "@ocean/auth";
import { getAdapter, type DeliveryPlan, type PackageItemKind } from "@ocean/partner-adapters";
import type { ReleaseSnapshot } from "@ocean/metadata";
import { getStorage, jpegDpi, keys, stripJpegMetadata } from "@ocean/storage";
import {
  QUEUES, runTransfer, SftpConnection, SftpError, verifyLocalPackage, isSftpError, type TransferItem, type TransferStore, type TransferProgress,
} from "@ocean/delivery";
import { AppError, redact, sha256Hex, stableStringify, toIsoDate, type DeliveryStatus } from "@ocean/shared";
import { assertReleaseAccess, audit, orgId, releaseScopeWhere, requirePermission, type Page, type ServiceContext } from "./core";
import { buildConnParams, getAdapterForPartner, loadRuleSet } from "./partners";
import { loadSnapshot, snapshotHash } from "./releases";
import { enqueue, enqueueAndWait, redisConnection } from "./queue";
import { notifyOrg } from "./notifications";
import { assertReview } from "./reviews";

const target = (c: { host: string; port: number | null; username: string; remoteRoot: string }) => ({ host: c.host, port: c.port, username: c.username, remoteRoot: c.remoteRoot });

async function event(deliveryId: string, level: "info" | "warn" | "error", message: string) {
  await prisma.deliveryEvent.create({ data: { deliveryId, level, message: redact(message).slice(0, 4000) } });
}

async function setReleaseDeliveryState(releaseId: string, deliveryId: string, status: DeliveryStatus, extra: Prisma.ReleaseUpdateInput = {}) {
  await prisma.release.updateMany({ where: { id: releaseId, lastDeliveryId: deliveryId }, data: { deliveryStatus: status, ...extra } });
}

// ───────────────────────────── Preview ─────────────────────────────

export async function previewDelivery(ctx: ServiceContext, releaseId: string, connectionId: string) {
  requirePermission(ctx, "release.read");
  await assertReleaseAccess(ctx, releaseId);
  const conn = await prisma.partnerConnection.findUnique({ where: { id: connectionId } });
  if (!conn) throw AppError.notFound("Connection");
  const snap = await loadSnapshot(orgId(ctx), releaseId);
  const release = await prisma.release.findUniqueOrThrow({ where: { id: releaseId }, select: { partnerId: true } });
  const { adapter, partner } = await getAdapterForPartner(release.partnerId);
  if (conn.partnerId !== partner.id) throw AppError.validation("The connection belongs to a different distribution partner.");
  const mode = conn.environment;
  const rules = await loadRuleSet(partner.id, mode);
  const actx = { rules, mode, target: target(conn) };
  const validation = await adapter.validateRelease(snap, actx);
  let plan: DeliveryPlan | null = null;
  let planError: string | null = null;
  try {
    plan = adapter.planDelivery(snap, actx);
  } catch (e) {
    planError = (e as Error).message;
  }
  return { mode, validation, plan, planError, preview: plan ? adapter.previewDelivery(plan) : null, ruleFingerprint: rules.fingerprint(), redelivery: adapter.redeliveryAllowed(rules) };
}

// ───────────────────────────── Prepare (no network) ─────────────────────────────

export async function prepareDelivery(ctx: ServiceContext, releaseId: string, input: { connectionId: string; redelivery: boolean }) {
  requirePermission(ctx, "release.prepare");
  await assertReleaseAccess(ctx, releaseId);
  const conn = await prisma.partnerConnection.findUnique({ where: { id: input.connectionId } });
  if (!conn || !conn.isActive) throw AppError.notFound("Connection");
  const release = await prisma.release.findUniqueOrThrow({ where: { id: releaseId } });
  if (release.status === "ARCHIVED") throw AppError.conflict("Archived releases cannot be delivered.", "release_archived");
  const { adapter, partner } = await getAdapterForPartner(release.partnerId);
  if (conn.partnerId !== partner.id) throw AppError.validation("The connection belongs to a different distribution partner.");
  const mode = conn.environment;
  const rules = await loadRuleSet(partner.id, mode);
  const snap = await loadSnapshot(orgId(ctx), releaseId);
  const actx = { rules, mode, target: target(conn), deliveryRef: new Date().toISOString().replace(/\D/g, "").slice(0, 14) };

  // Server-side re-validation — the browser result is never trusted.
  const validation = await adapter.validateRelease(snap, actx);
  if (validation.errorCount > 0) {
    throw new AppError("validation_failed", `Validation found ${validation.errorCount} error(s). Fix them before preparing a package.`, 422, { issues: validation.issues.filter((i) => i.severity === "error").slice(0, 50) });
  }
  const blocking = validation.gates.filter((g) => g.blocking);
  if (blocking.length) throw new AppError("rules_unconfirmed", blocking.map((g) => g.message).join(" "), 422, { gates: blocking });

  const active = await prisma.delivery.count({ where: { releaseId, status: { in: ["PREPARING", "QUEUED", "UPLOADING"] } } });
  if (active) throw AppError.conflict("A delivery of this release is already being prepared or sent.", "delivery_active");

  const prior = await prisma.delivery.findMany({
    where: { partnerId: partner.id, organizationId: orgId(ctx), attemptCount: { gt: 0 }, ...(release.upc ? { release: { upc: release.upc } } : { releaseId }) },
    select: { id: true, status: true, ackStatus: true },
  });
  if (prior.length) {
    if (!input.redelivery) {
      throw AppError.conflict("This UPC was already sent (or partially sent) to the partner. Redelivery must be chosen explicitly.", "redelivery_required");
    }
    const policy = adapter.redeliveryAllowed(rules);
    if (!policy.allowed) throw AppError.conflict(`Redelivery is blocked: ${policy.reason}`, "redelivery_policy");
    if (policy.onlyAfterRejection && prior.some((p) => p.status === "UPLOADED" && p.ackStatus !== "REJECTED")) {
      throw AppError.conflict("This UPC was already uploaded and its import did not fail. Check the import result first; sending it again could create a duplicate draft.", "redelivery_not_rejected");
    }
  }

  const plan = adapter.planDelivery(snap, actx);
  if (!plan.excelFinal || plan.namesAreDefaults) {
    throw new AppError("excel_incomplete", "Naming, media reference or template rules are not usable; the final metadata file cannot be generated.", 422);
  }
  const hash = snapshotHash(snap);
  const delivery = await prisma.$transaction(async (tx) => {
    await assertReview(releaseId, hash, mode, tx);
    const d = await tx.delivery.create({
      data: {
        organizationId: orgId(ctx), releaseId, partnerId: partner.id, connectionId: conn.id, mode, status: "PREPARING",
        releaseVersion: snap.version, snapshot: snap as unknown as Prisma.InputJsonValue, snapshotHash: hash,
        ruleFingerprint: rules.fingerprint(), ruleVersions: rules.versions(), templateVersion: plan.templateVersion,
        plan: plan as unknown as Prisma.InputJsonValue, remoteDir: plan.remoteDir, excelFilename: plan.excelFilename,
        targetSummary: `sftp://${conn.username}@${conn.host}:${conn.port ?? "?"}${plan.remoteDir}`,
        totalBytes: BigInt(plan.items.filter((i) => i.upload).reduce((s, i) => s + i.sizeBytes, 0)),
        isRedelivery: prior.length > 0, preparedById: ctx.scope.userId, createdById: ctx.scope.userId,
      },
    });
    const claimed = await tx.release.updateMany({
      where: { id: releaseId, version: snap.version, lastDeliveryId: release.lastDeliveryId,
        deliveryStatus: { notIn: ["PREPARING", "QUEUED", "UPLOADING"] } },
      data: { deliveryStatus: "PREPARING", lastDeliveryId: d.id },
    });
    if (!claimed.count) throw AppError.conflict("The release changed. Refresh before preparing.", "version_conflict");
    await tx.delivery.updateMany({
      where: { releaseId, id: { not: d.id }, status: "PREPARED", stale: false },
      data: { stale: true, staleReason: "A newer package was requested." },
    });
    await audit(ctx, { action: "delivery.prepare_requested", resourceType: "delivery", resourceId: d.id, after: { releaseId, mode, ruleFingerprint: d.ruleFingerprint, snapshotHash: hash, testOnlyRules: plan.testOnlyRules } }, tx);
    return d;
  });
  await event(delivery.id, "info", `Package preparation requested (${mode}). No network connection is made while preparing.`);
  if (plan.testOnlyRules.length) await event(delivery.id, "warn", `TEST delivery uses test-only rules: ${plan.testOnlyRules.join(", ")}.`);
  await enqueue(QUEUES.package, "build", { deliveryId: delivery.id, organizationId: delivery.organizationId, requestedBy: ctx.scope.userId }, { jobId: `pkg-${delivery.id}` });
  return delivery;
}

/** WORKER: builds the immutable package from the delivery snapshot. Never opens a network connection. */
export async function buildDeliveryPackage(deliveryId: string): Promise<void> {
  const d = await prisma.delivery.findUnique({ where: { id: deliveryId }, include: { connection: true } });
  if (!d || d.status !== "PREPARING") return;
  const storage = getStorage();
  try {
    if (!d.connection) throw new AppError("connection_missing", "The SFTP connection was removed.");
    const adapter = getAdapter((await prisma.distributionPartner.findUniqueOrThrow({ where: { id: d.partnerId } })).adapterKey);
    const rules = await loadRuleSet(d.partnerId, d.mode);
    if (rules.fingerprint() !== d.ruleFingerprint) throw new AppError("rules_changed", "Partner rules changed while the package was being prepared.");
    const snap = d.snapshot as unknown as ReleaseSnapshot;
    const assetHashes = new Map<string, string | null>([
      ...(snap.artwork ? [[snap.artwork.storageKey, snap.artwork.sha256] as [string, string | null]] : []),
      ...snap.tracks.filter((t) => t.audio).map((t) => [t.audio!.storageKey, t.audio!.sha256] as [string, string | null]),
    ]);
    const pkg = await adapter.buildPackage(snap, { rules, mode: d.mode, target: target(d.connection), deliveryRef: (d.plan as unknown as DeliveryPlan | null)?.deliveryRef }, {
      copyAsset: async (sourceKey: string, name: string, kind: PackageItemKind) => {
        const dest = keys.deliveryFile(d.organizationId, d.id, name);
        if (kind === "ARTWORK") {
          const chunks: Buffer[] = [];
          for await (const c of await storage.get(sourceKey)) chunks.push(Buffer.from(c as Uint8Array));
          const src = Buffer.concat(chunks);
          const expected = assetHashes.get(sourceKey);
          if (expected && sha256Hex(src) !== expected) throw new AppError("asset_changed", "The artwork file changed after it was inspected.");
          const clean = stripJpegMetadata(src);
          const dpi = (d.plan as unknown as DeliveryPlan | null)?.format === "DDEX" ? jpegDpi(clean) : null;
          if (dpi !== null && dpi < 72) throw new AppError("artwork_dpi", `The artwork file declares ${dpi} dpi; the partner requires at least 72 dpi.`, 422);
          await storage.put(dest, clean, clean.length, "image/jpeg");
          return { sizeBytes: clean.length, sha256: sha256Hex(clean) };
        }
        const h = createHash("sha256");
        let size = 0;
        const src = await storage.get(sourceKey);
        const pass = new PassThrough();
        src.on("data", (c: Buffer) => { h.update(c); size += c.length; });
        src.on("error", (e) => pass.destroy(e));
        src.pipe(pass);
        const info = await storage.stat(sourceKey);
        await storage.put(dest, pass, info?.sizeBytes, "audio/wav");
        const sha = h.digest("hex");
        const expected = assetHashes.get(sourceKey);
        if (expected && sha !== expected) throw new AppError("asset_changed", `Audio file ${name} changed after it was inspected.`);
        return { sizeBytes: size, sha256: sha };
      },
      writeGenerated: async (name: string, data: Buffer) => {
        await storage.put(keys.deliveryFile(d.organizationId, d.id, name), data, data.length);
        return { sizeBytes: data.length, sha256: sha256Hex(data) };
      },
    });
    const items = pkg.items.map((i) => ({
      seq: i.seq, kind: i.kind, trackId: i.trackId, deliveryName: i.deliveryName, remotePath: i.remotePath, upload: i.upload,
      sizeBytes: i.sizeBytes, sha256: i.sha256, storageKey: keys.deliveryFile(d.organizationId, d.id, i.deliveryName),
      sourceName: i.sourceStorageKey ? i.sourceStorageKey.split("/").pop()! : "(generated)",
    }));
    // Manifest: LOCAL record only — never uploaded to the partner.
    const manifest = {
      schema: 1, deliveryId: d.id, releaseId: d.releaseId, organizationId: d.organizationId, releaseVersion: d.releaseVersion,
      partnerProfileVersion: d.templateVersion, ruleFingerprint: d.ruleFingerprint, ruleVersions: d.ruleVersions, mode: d.mode,
      additionalSettingsOff: snap.restrictions.some(x => x.kind === "OTHER" && x.value === "ADDITIONAL_SETTINGS_OFF"),
      storeReview: snap.restrictions.filter(x => x.kind !== "OTHER").map(({ kind, value }) => ({ kind, value })),
      snapshotHash: d.snapshotHash, files: items.map((i) => ({ seq: i.seq, kind: i.kind, name: i.deliveryName, remotePath: i.remotePath, upload: i.upload, sizeBytes: i.sizeBytes, sha256: i.sha256 })),
      createdAt: new Date().toISOString(), createdBy: d.preparedById,
    };
    const manifestJson = JSON.stringify(manifest, null, 2);
    await storage.put(keys.deliveryManifest(d.organizationId, d.id), Buffer.from(manifestJson), undefined, "application/json");
    const updated = await prisma.$transaction(async (tx) => {
      const cur = await tx.delivery.findUniqueOrThrow({ where: { id: d.id }, select: { status: true, stale: true } });
      if (cur.status !== "PREPARING") return false;
      await tx.deliveryItem.createMany({
        data: items.map((i) => ({ deliveryId: d.id, seq: i.seq, kind: i.kind, trackId: i.trackId, sourceName: i.sourceName, deliveryName: i.deliveryName, storageKey: i.storageKey, remotePath: i.remotePath, upload: i.upload, sizeBytes: BigInt(i.sizeBytes), sha256: i.sha256 })),
      });
      await tx.delivery.update({
        where: { id: d.id },
        data: {
          status: "PREPARED", manifest: manifest as unknown as Prisma.InputJsonValue, manifestSha256: sha256Hex(manifestJson),
          excelVerification: pkg.excel.verification as unknown as Prisma.InputJsonValue, preparedAt: new Date(),
          totalBytes: BigInt(items.filter((i) => i.upload).reduce((s, i) => s + i.sizeBytes, 0)),
        },
      });
      await tx.release.update({ where: { id: d.releaseId }, data: { deliveryStatus: "PREPARED" } });
      await audit(null, { action: "delivery.package_created", resourceType: "delivery", resourceId: d.id, organizationId: d.organizationId, after: { files: items.length, manifestSha256: sha256Hex(manifestJson) } }, tx);
      return true;
    });
    if (updated) {
      await event(d.id, "info", `Package prepared: ${items.length} files; ${pkg.plan.format === "DDEX" ? "DDEX XML" : "Excel"} verified (${pkg.excel.verification.checks.length} checks). Rules ${d.ruleFingerprint}.`);
      await notifyOrg(d.organizationId, "delivery.send", { type: "delivery.package_ready", title: "Package ready for delivery", body: (d.snapshot as { title?: string }).title ?? "", link: `/deliveries/${d.id}`, dedupeKey: `pkg-ready-${d.id}` });
    }
  } catch (e) {
    const err = e as { code?: string; message?: string };
    await prisma.delivery.update({ where: { id: d.id }, data: { status: "FAILED", errorCode: err.code ?? "prepare_failed", errorSummary: redact(err.message ?? "Package preparation failed.").slice(0, 2000), finishedAt: new Date() } });
    await prisma.release.update({ where: { id: d.releaseId }, data: { deliveryStatus: "FAILED" } });
    await event(d.id, "error", `Package preparation failed: ${err.message ?? "unknown error"}`);
  }
}

// ───────────────────────────── Send (explicit confirmation) ─────────────────────────────

async function getScopedDelivery(ctx: ServiceContext, id: string) {
  const d = await prisma.delivery.findFirst({
    where: { id, organizationId: orgId(ctx), release: releaseScopeWhere(ctx.scope) },
    include: { connection: true, partner: true, release: { select: { id: true, title: true, upc: true, version: true, labelId: true, label: { select: { name: true } }, artists: { where: { role: "PRIMARY" }, include: { artist: { select: { displayName: true } } } } } } },
  });
  if (!d) throw AppError.notFound("Delivery");
  return d;
}

/** Checks that must pass immediately before a send — re-run by the worker before connecting. */
async function preSendChecks(d: Delivery & { connection: { host: string; username: string; remoteRoot: string; partnerId: string; hostKeyFingerprint: string | null; port: number | null; authMethod: string | null; encPassword: string | null; encPrivateKey: string | null; isActive: boolean; environment: string } | null }) {
  if (d.stale) throw new AppError("package_stale", d.staleReason ?? "The release changed after this package was prepared. Prepare it again.", 409);
  if (!d.connection || !d.connection.isActive) throw new AppError("connection_missing", "The SFTP connection is missing or inactive.", 422);
  if (d.connection.environment !== d.mode) throw new AppError("mode_mismatch", "The connection environment changed after preparation.", 409);
  const { username, host, port, remoteRoot, partnerId } = d.connection;
  if (partnerId !== d.partnerId || d.targetSummary !== `sftp://${username}@${host}:${port ?? "?"}${d.remoteDir}` ||
      !d.remoteDir.startsWith(remoteRoot.replace(/\/$/, "") + "/")) {
    throw AppError.conflict("The delivery destination changed. Prepare a new package.", "destination_changed");
  }
  const latest = await prisma.release.findUniqueOrThrow({ where: { id: d.releaseId }, select: { lastDeliveryId: true } });
  if (latest.lastDeliveryId !== d.id) throw AppError.conflict("A newer package was requested.", "package_stale");
  if (!d.connection.hostKeyFingerprint) throw new AppError("host_key_unverified", "The SFTP host key is not verified. Verify it in Settings → SFTP configuration first.", 422);
  if (d.connection.port === null) throw new AppError("port_missing", "The SFTP port is not configured.", 422);
  if (d.connection.host.toLowerCase() === "sftp.zvonkodigital.ru" && d.connection.authMethod !== "KEY_PASSWORD") {
    throw new AppError("auth_missing", "Private key and password required", 422);
  }
  if (!d.connection.authMethod) throw new AppError("auth_missing", "The authentication method is not configured.", 422);
  if (d.connection.authMethod !== "PASSWORD" && !d.connection.encPrivateKey) throw new AppError("credentials_missing", "The private key is not configured.", 422);
  if (d.connection.authMethod !== "KEY" && !d.connection.encPassword) throw new AppError("credentials_missing", "The account password is not configured.", 422);
  const adapter = getAdapter((await prisma.distributionPartner.findUniqueOrThrow({ where: { id: d.partnerId } })).adapterKey);
  const rules = await loadRuleSet(d.partnerId, d.mode);
  if (rules.fingerprint() !== d.ruleFingerprint) {
    throw new AppError("rules_changed", "Partner rules changed after the package was prepared. Prepare the package again with the current rules.", 409);
  }
  const blocking = adapter.deliveryGates(rules, d.snapshot as unknown as ReleaseSnapshot).filter((g) => g.blocking);
  if (blocking.length) throw new AppError("rules_unconfirmed", blocking.map((g) => g.message).join(" "), 422);
  const current = await loadSnapshot(d.organizationId, d.releaseId);
  await assertReview(d.releaseId, d.snapshotHash, d.mode);
  if (snapshotHash(current) !== d.snapshotHash) {
    await prisma.delivery.update({ where: { id: d.id }, data: { stale: true, staleReason: "The release changed after the package was prepared." } });
    throw new AppError("package_stale", "The release changed after this package was prepared. Prepare the package again.", 409);
  }
  return { adapter, rules };
}

export async function getSendConfirmation(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "delivery.read");
  const d = await getScopedDelivery(ctx, id);
  const items = await prisma.deliveryItem.findMany({ where: { deliveryId: id }, orderBy: { seq: "asc" } });
  const snap = d.snapshot as unknown as ReleaseSnapshot;
  let blockers: string[] = [];
  try {
    await preSendChecks(d);
  } catch (e) {
    blockers = [(e as Error).message];
  }
  return {
    deliveryId: d.id, status: d.status, mode: d.mode, releaseTitle: snap.title, artist: snap.primaryArtists.join(", "), label: snap.label?.name ?? "",
    upc: snap.upc, partner: d.partner.name, targetHost: d.connection?.host ?? "", targetPort: d.connection?.port ?? null, remoteFolder: d.remoteDir,
    trackCount: snap.tracks.length, totalBytes: d.totalBytes.toString(), excelFilename: d.excelFilename, ruleFingerprint: d.ruleFingerprint,
    ruleVersions: d.ruleVersions, hostKeyStatus: d.connection?.hostKeyFingerprint ? "Verified" : "Not verified",
    hostKeyFingerprint: d.connection?.hostKeyFingerprint ?? "", uploadOrder: items.filter((i) => i.upload).map((i) => ({ seq: i.seq, kind: i.kind, name: i.deliveryName, sizeBytes: i.sizeBytes.toString() })),
    canSend: blockers.length === 0 && ["PREPARED", "INTERRUPTED", "FAILED"].includes(d.status) && (d.status === "PREPARED" || d.attemptCount > 0),
    storeReview: snap.restrictions.filter(x => x.kind === "STORE_INCLUDE_ONLY").map(x => x.value),
    blockers, isRedelivery: d.isRedelivery,
  };
}

export async function sendDelivery(ctx: ServiceContext, id: string, body: { confirm: true; expected: { upc: string; remoteDir: string; ruleFingerprint: string; totalBytes: string; hostKeyFingerprint: string }; idempotencyKey: string }) {
  const d = await getScopedDelivery(ctx, id);
  const isRetry = d.status === "INTERRUPTED" || d.status === "FAILED";
  requirePermission(ctx, isRetry ? "delivery.retry" : "delivery.send");
  requirePermission(ctx, "delivery.send");
  if (d.idempotencyKey === body.idempotencyKey && ["QUEUED", "UPLOADING", "UPLOADED"].includes(d.status)) return d; // idempotent replay
  if (!["PREPARED", "INTERRUPTED", "FAILED"].includes(d.status)) throw AppError.conflict(`A delivery in status ${d.status} cannot be sent.`, "bad_state");
  if (d.status === "FAILED" && !d.preparedAt) throw AppError.conflict("Package preparation failed; prepare the package again.", "bad_state");
  await preSendChecks(d);
  const snap = d.snapshot as unknown as ReleaseSnapshot;
  const e = body.expected;
  if (e.upc !== snap.upc || e.remoteDir !== d.remoteDir || e.ruleFingerprint !== d.ruleFingerprint || e.totalBytes !== d.totalBytes.toString() || e.hostKeyFingerprint !== (d.connection?.hostKeyFingerprint ?? "")) {
    throw AppError.conflict("The delivery details changed since you opened the confirmation. Review them again.", "confirmation_mismatch");
  }
  const updated = await prisma.$transaction(async (tx) => {
    const res = await tx.delivery.updateMany({
      where: { id, status: d.status, version: d.version },
      data: { status: "QUEUED", idempotencyKey: body.idempotencyKey, sendRequestedAt: new Date(), sendRequestedById: ctx.scope.userId, errorCode: null, errorSummary: null, version: { increment: 1 } },
    });
    if (res.count !== 1) throw AppError.conflict("The delivery was changed concurrently. Reload and try again.", "version_conflict");
    const claimed = await tx.release.updateMany({
      where: { id: d.releaseId, lastDeliveryId: id, version: d.releaseVersion },
      data: { deliveryStatus: "QUEUED" },
    });
    if (!claimed.count) throw AppError.conflict("The release changed. Refresh before sending.", "package_stale");
    await audit(ctx, {
      action: isRetry ? "delivery.retry_requested" : "delivery.send_requested", resourceType: "delivery", resourceId: id,
      before: { status: d.status }, after: { status: "QUEUED", target: d.targetSummary, ruleFingerprint: d.ruleFingerprint, mode: d.mode },
    }, tx);
    return tx.delivery.findUniqueOrThrow({ where: { id } });
  }).catch((err) => {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      throw AppError.conflict("Another delivery of this release is already queued or uploading.", "delivery_active");
    }
    throw err;
  });
  await event(id, "info", isRetry ? "User confirmed resume/retry; queued. Upload resumes only from confirmed checkpoints." : "User explicitly confirmed sending; queued.");
  const jobId = await enqueue(QUEUES.delivery, "upload", { deliveryId: id, organizationId: d.organizationId, requestedBy: ctx.scope.userId, idempotencyKey: body.idempotencyKey }, { jobId: `dlv-${id}-${body.idempotencyKey}` });
  await prisma.delivery.update({ where: { id }, data: { jobId } });
  return updated;
}

export async function cancelDelivery(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "delivery.cancel");
  const d = await getScopedDelivery(ctx, id);
  if (d.status === "UPLOADING") {
    await redisConnection().set(`ocean:cancel:${id}`, "1", "EX", 3600);
    await event(id, "info", "Cancellation requested; the worker stops after the current write. Remote files are never deleted.");
    await audit(ctx, { action: "delivery.cancel_requested", resourceType: "delivery", resourceId: id });
    return;
  }
  if (!["PREPARING", "PREPARED", "QUEUED", "INTERRUPTED", "FAILED"].includes(d.status)) throw AppError.conflict(`A delivery in status ${d.status} cannot be cancelled.`, "bad_state");
  const res = await prisma.delivery.updateMany({ where: { id, status: d.status }, data: { status: "CANCELLED", finishedAt: new Date() } });
  if (res.count !== 1) throw AppError.conflict("The delivery changed concurrently.", "version_conflict");
  await setReleaseDeliveryState(d.releaseId, id, "CANCELLED");
  await event(id, "info", "Delivery cancelled. Files already on the server were not deleted.");
  await audit(ctx, { action: "delivery.cancel", resourceType: "delivery", resourceId: id, before: { status: d.status }, after: { status: "CANCELLED" } });
}

export async function acknowledgeDelivery(ctx: ServiceContext, id: string, input: { status: "ACCEPTED" | "REJECTED" | "PENDING"; reference: string; note: string; receivedAt?: string | null }, method: "manual" | "sftp" = "manual") {
  requirePermission(ctx, "delivery.acknowledge");
  const d = await getScopedDelivery(ctx, id);
  if (d.status !== "UPLOADED") throw AppError.conflict("Only uploaded deliveries can be acknowledged.", "bad_state");
  await prisma.$transaction(async (tx) => {
    await tx.partnerAcknowledgement.create({
      data: { deliveryId: id, status: input.status, method, reference: input.reference, note: input.note, receivedAt: input.receivedAt ? new Date(`${input.receivedAt}T00:00:00Z`) : null, recordedById: ctx.scope.userId },
    });
    await tx.delivery.update({ where: { id }, data: { ackStatus: input.status } });
    const rel = await tx.release.findUniqueOrThrow({ where: { id: d.releaseId }, select: { status: true, lastDeliveryId: true } });
    const relUpdate: Prisma.ReleaseUpdateInput = rel.lastDeliveryId === id ? { ackStatus: input.status } : {};
    if (rel.lastDeliveryId === id && input.status === "REJECTED" && rel.status !== "ARCHIVED") relUpdate.status = "ACTION_REQUIRED";
    await tx.release.update({ where: { id: d.releaseId }, data: relUpdate });
    if (relUpdate.status) await audit(ctx, { action: "release.status_change", resourceType: "release", resourceId: d.releaseId, before: { status: rel.status }, after: { status: relUpdate.status, reason: "partner rejection" } }, tx);
    await audit(ctx, { action: "delivery.acknowledge", resourceType: "delivery", resourceId: id, before: { ackStatus: d.ackStatus }, after: { ackStatus: input.status, reference: input.reference } }, tx);
  });
  await event(id, "info", `Partner acknowledgement recorded ${method === "sftp" ? "from the import result file" : "manually"}: ${input.status}${input.reference ? ` (ref ${input.reference})` : ""}.`);
  if (input.status === "REJECTED") {
    await notifyOrg(d.organizationId, "release.update", { type: "delivery.rejected", title: "Partner rejected a delivery", body: (d.snapshot as { title?: string }).title ?? "", link: `/catalog/releases/${d.releaseId}`, labelId: d.release.labelId });
  }
}

// ───────────────────────────── DDEX import result ─────────────────────────────

/** Excel has no documented receipt format. Only inspect the original upload paths. */
export async function inspectExcelFiles(deliveryId: string) {
  const d = await prisma.delivery.findUniqueOrThrow({
    where: { id: deliveryId },
    include: {
      items: { where: { upload: true }, orderBy: { seq: "asc" } },
      attempts: { where: { result: "UPLOADED" }, orderBy: { attemptNo: "desc" }, take: 1 },
    },
  });
  if (d.status !== "UPLOADED" || !d.connectionId || !d.items.some(i => i.kind === "EXCEL")) {
    throw AppError.conflict("Only uploaded Excel packages can be checked.", "bad_state");
  }
  const { params, connection } = await buildConnParams(d.connectionId);
  if (!connection.isActive || connection.environment !== d.mode || !params.trusted ||
      params.trusted.fingerprint !== d.attempts[0]?.hostKeyFingerprint ||
      d.targetSummary !== `sftp://${connection.username}@${connection.host}:${connection.port}${d.remoteDir}` ||
      !d.remoteDir.startsWith(connection.remoteRoot.replace(/\/$/, "") + "/")) {
    throw AppError.conflict("The original delivery destination has changed.", "destination_changed");
  }
  const conn = await SftpConnection.connect(params);
  try {
    const files = [];
    for (const item of d.items) {
      if (!item.remotePath.startsWith(d.remoteDir + "/") || item.remotePath.split("/").includes("..")) {
        throw AppError.validation("Invalid delivery path.");
      }
      const size = await conn.remoteSize(item.remotePath);
      files.push({ name: item.deliveryName, state: size === null ? "missing" : BigInt(size) === item.sizeBytes ? "matched" : "changed" });
    }
    return { files, checkedAt: new Date().toISOString() };
  } finally {
    conn.close();
  }
}

export async function checkExcelFiles(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "delivery.acknowledge");
  if (!ctx.scope.isSuperAdmin) throw AppError.forbidden();
  const d = await getScopedDelivery(ctx, id);
  if (d.status !== "UPLOADED") throw AppError.conflict("The upload is incomplete.", "bad_state");
  const result = await enqueueAndWait<Awaited<ReturnType<typeof inspectExcelFiles>>>(
    QUEUES.delivery, "check-excel-files", { deliveryId: id }, 60000);
  await audit(ctx, { action: "delivery.check_files", resourceType: "delivery", resourceId: id,
    after: { checkedAt: result.checkedAt, states: result.files.map(f => f.state) } });
  return result;
}

export interface ImportResult {
  /** DONE = the partner created a draft; ERROR = the message was refused; PENDING = not processed yet; MISSING = the XML is gone. */
  state: "DONE" | "ERROR" | "PENDING" | "MISSING";
  log: string;
}

/** WORKER: looks for metadata.xml.done / .error / .error.log. Read-only: nothing is written, renamed or deleted. */
export async function readImportResult(deliveryId: string): Promise<ImportResult> {
  const d = await prisma.delivery.findUnique({ where: { id: deliveryId }, include: { items: { where: { kind: "METADATA" } } } });
  const xml = d?.items[0]?.remotePath;
  if (!d?.connectionId || !xml) throw new AppError("no_import_result", "Import results are only available for DDEX deliveries.", 422);
  const { params } = await buildConnParams(d.connectionId);
  let conn: SftpConnection | null = null;
  try {
    conn = await SftpConnection.connect(params);
    if ((await conn.stat(`${xml}.done`)) !== null) return { state: "DONE", log: "" };
    const log = await conn.readSmall(`${xml}.error.log`);
    if (log !== null || (await conn.stat(`${xml}.error`)) !== null) return { state: "ERROR", log: redact((log ?? Buffer.alloc(0)).toString("utf8")).trim().slice(0, 4000) };
    return { state: (await conn.stat(xml)) !== null ? "PENDING" : "MISSING", log: "" };
  } catch (e) {
    if (isSftpError(e)) throw new AppError(e.code, e.message, 502);
    throw e;
  } finally {
    conn?.close();
  }
}

/** Web: checks the result in the worker and records it as the partner acknowledgement. */
export async function checkImportResult(ctx: ServiceContext, id: string): Promise<ImportResult> {
  requirePermission(ctx, "delivery.acknowledge");
  const d = await getScopedDelivery(ctx, id);
  if (d.status !== "UPLOADED") throw AppError.conflict("Only uploaded deliveries have an import result.", "bad_state");
  const r = await enqueueAndWait<ImportResult>(QUEUES.delivery, "import-result", { deliveryId: id }, 60000);
  const status = r.state === "DONE" ? "ACCEPTED" : r.state === "ERROR" ? "REJECTED" : null;
  if (status && status !== d.ackStatus) {
    await acknowledgeDelivery(ctx, id, { status, reference: "", note: r.log, receivedAt: new Date().toISOString().slice(0, 10) }, "sftp");
  }
  return r;
}

// ───────────────────────────── Worker: upload ─────────────────────────────

export interface UploadDeps {
  workerId: string;
  signal: AbortSignal;
  publishProgress: (deliveryId: string, p: TransferProgress & { attempt: number }) => void;
  isCancelled: (deliveryId: string) => Promise<boolean>;
  backoffBaseMs?: number;
}

/** Was the requester still authorized at send time? (permissions may be revoked after queueing) */
async function requesterStillAuthorized(userId: string, organizationId: string): Promise<boolean> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { status: true, deletedAt: true } });
  if (!user || user.status !== "ACTIVE" || user.deletedAt) return false;
  const grants = await prisma.userRole.findMany({ where: { userId }, include: { role: { include: { permissions: { include: { permission: true } } } } } });
  const g: RoleGrant[] = grants.map((x) => ({ roleKey: x.role.key, organizationId: x.organizationId, labelId: x.labelId, artistId: x.artistId, permissions: x.role.permissions.map((p) => p.permission.key) }));
  return resolveScope(userId, organizationId, g).permissions.has("delivery.send");
}

export async function processDeliveryJob(job: { deliveryId: string; requestedBy: string; idempotencyKey: string }, deps: UploadDeps): Promise<void> {
  // Database lock: only one worker may move QUEUED → UPLOADING.
  const lock = await prisma.delivery.updateMany({
    where: { id: job.deliveryId, status: "QUEUED", idempotencyKey: job.idempotencyKey },
    data: { status: "UPLOADING", workerLockId: deps.workerId, workerLockedAt: new Date(), startedAt: new Date() },
  });
  if (lock.count !== 1) return; // duplicate or stale job — nothing to do
  const d = await prisma.delivery.findUniqueOrThrow({ where: { id: job.deliveryId }, include: { connection: true } });
  await setReleaseDeliveryState(d.releaseId, d.id, "UPLOADING");
  const finish = async (status: DeliveryStatus, err?: { code: string; message: string }) => {
    await prisma.delivery.update({ where: { id: d.id }, data: { status, finishedAt: new Date(), workerLockId: null, errorCode: err?.code ?? null, errorSummary: err ? redact(err.message).slice(0, 2000) : null, ...(status === "UPLOADED" ? { ackStatus: "PENDING" } : {}) } });
    await setReleaseDeliveryState(d.releaseId, d.id, status, status === "UPLOADED" ? { ackStatus: "PENDING", hasBeenDelivered: true } : {});
  };

  try {
    if (!(await requesterStillAuthorized(job.requestedBy, d.organizationId))) throw new AppError("permission_revoked", "The user who requested this delivery no longer has the delivery.send permission.");
    const { adapter, rules } = await preSendChecks(d);
    const policy = adapter.redeliveryAllowed(rules);
    const z = await import("@ocean/partner-zvonko-digital");
    const staging = z.staging(rules);
    const storage = getStorage();
    const dbItems = await prisma.deliveryItem.findMany({ where: { deliveryId: d.id, upload: true }, orderBy: { seq: "asc" } });
    const items: TransferItem[] = await Promise.all(dbItems.map(async (i) => {
      const last = await prisma.deliveryCheckpoint.findFirst({ where: { deliveryItemId: i.id }, orderBy: { offset: "desc" } });
      return {
        id: i.id, seq: i.seq, kind: i.kind, deliveryName: i.deliveryName, remotePath: i.remotePath, sizeBytes: Number(i.sizeBytes), sha256: i.sha256,
        status: i.status, confirmedOffset: last ? Number(last.offset) : 0,
      };
    }));
    const byId = new Map(dbItems.map((i) => [i.id, i]));
    let attemptNo = d.attemptCount;
    const store = (attempt: number): TransferStore => ({
      openLocal: async (it, start = 0) => {
        const key = byId.get(it.id)!.storageKey;
        return start > 0 ? storage.get(key, { start, end: it.sizeBytes - 1 }) : storage.get(key);
      },
      markPartial: async (it) => { await prisma.deliveryItem.update({ where: { id: it.id }, data: { status: "PARTIAL" } }); it.status = "PARTIAL"; },
      checkpoint: async (it, offset) => {
        it.confirmedOffset = offset;
        await prisma.$transaction([
          prisma.deliveryCheckpoint.create({ data: { deliveryItemId: it.id, attemptNo: attempt, offset: BigInt(offset) } }),
          prisma.deliveryItem.update({ where: { id: it.id }, data: { bytesSent: BigInt(offset) } }),
        ]);
      },
      markDone: async (it, v) => {
        it.status = "DONE";
        await prisma.deliveryItem.update({ where: { id: it.id }, data: { status: "DONE", bytesSent: BigInt(it.sizeBytes), verification: v, completedAt: new Date() } });
      },
      event: (level, message) => event(d.id, level, message),
      progress: (p) => deps.publishProgress(d.id, { ...p, attempt }),
    });

    // Local package integrity: every file is re-hashed before any connection.
    await verifyLocalPackage(items, store(attemptNo + 1), deps.signal);
    const maxRetries = d.connection!.maxRetries;
    const base = deps.backoffBaseMs ?? 2000;
    let networkRetries = 0;
    for (;;) {
      attemptNo += 1;
      const attempt = await prisma.deliveryAttempt.create({ data: { deliveryId: d.id, attemptNo, workerId: deps.workerId } });
      await prisma.delivery.update({ where: { id: d.id }, data: { attemptCount: attemptNo } });
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      deps.signal.addEventListener("abort", onAbort, { once: true });
      const cancelPoll = setInterval(async () => {
        if (await deps.isCancelled(d.id).catch(() => false)) controller.abort();
      }, 1500);
      let conn: SftpConnection | null = null;
      try {
        const { params } = await buildConnParams(d.connection!.id);
        deps.publishProgress(d.id, { phase: "connecting", itemSeq: null, fileName: null, fileSent: 0, fileTotal: 0, totalSent: 0, totalBytes: Number(d.totalBytes), speedBps: null, etaSeconds: null, attempt: attemptNo });
        conn = await SftpConnection.connect(params, controller.signal);
        await prisma.deliveryAttempt.update({ where: { id: attempt.id }, data: { hostKeyFingerprint: conn.hostKey.fingerprint } });
        await event(d.id, "info", `Attempt ${attemptNo}: connected, host key verified (${conn.hostKey.fingerprint}).`);
        await runTransfer(conn, items, { remoteDir: d.remoteDir, staging, overwriteAllowed: d.isRedelivery && policy.overwrite, signal: controller.signal }, store(attemptNo));
        await prisma.deliveryAttempt.update({ where: { id: attempt.id }, data: { finishedAt: new Date(), result: "UPLOADED" } });
        await finish("UPLOADED");
        await event(d.id, "info", "All files uploaded and remote sizes match (size verification only — no cryptographic verification). This is NOT a partner acceptance or a store release.");
        await notifyOrg(d.organizationId, "delivery.acknowledge", { type: "delivery.ack_required", title: "Delivery uploaded — awaiting partner acknowledgement", body: (d.snapshot as { title?: string }).title ?? "", link: `/deliveries/${d.id}`, dedupeKey: `ack-${d.id}` });
        await audit(null, { action: "delivery.uploaded", resourceType: "delivery", resourceId: d.id, organizationId: d.organizationId, after: { attempts: attemptNo } });
        return;
      } catch (e) {
        const se: SftpError = isSftpError(e) ? e : new SftpError("protocol", (e as Error).message ?? String(e));
        await prisma.deliveryAttempt.update({ where: { id: attempt.id }, data: { finishedAt: new Date(), result: "ERROR", errorCode: se.code, errorMessage: redact(se.message).slice(0, 2000) } });
        if (se.code === "cancelled") {
          if (await deps.isCancelled(d.id).catch(() => false)) {
            await finish("CANCELLED");
            await event(d.id, "info", "Upload cancelled by the user. Files already on the server were not deleted.");
          } else {
            await finish("INTERRUPTED", { code: "interrupted", message: "The worker stopped during the upload. It will not resume automatically." });
            await event(d.id, "warn", "Upload interrupted (worker shutdown). Not resent automatically; an authorized user must resume it.");
          }
          return;
        }
        if (se.retryable && networkRetries < maxRetries) {
          networkRetries++;
          const wait = base * 2 ** (networkRetries - 1);
          await event(d.id, "warn", `${se.message} — retrying in ${(wait / 1000).toFixed(1)} s (${networkRetries}/${maxRetries}).`);
          await new Promise((r) => setTimeout(r, wait));
          if (deps.signal.aborted) {
            await finish("INTERRUPTED", { code: "interrupted", message: "Worker stopped while waiting to retry." });
            return;
          }
          continue;
        }
        await finish("FAILED", { code: se.code, message: se.message });
        await event(d.id, "error", `${se.message}${se.retryable ? "" : " (not retried automatically)"}`);
        await notifyOrg(d.organizationId, "delivery.send", { type: "delivery.failed", title: "Delivery failed", body: `${(d.snapshot as { title?: string }).title ?? ""}: ${se.code}`, link: `/deliveries/${d.id}` });
        return;
      } finally {
        clearInterval(cancelPoll);
        deps.signal.removeEventListener("abort", onAbort);
        conn?.close();
      }
    }
  } catch (e) {
    const err = e as { code?: string; message?: string };
    await finish("FAILED", { code: err.code ?? "error", message: err.message ?? String(e) });
    await event(d.id, "error", err.message ?? String(e));
  } finally {
    try {
      await redisConnection().del(`ocean:cancel:${d.id}`);
    } catch { /* Redis unavailable */ }
  }
}

/**
 * WORKER startup reconciliation. Jobs left UPLOADING by a crashed worker are
 * marked INTERRUPTED — they are never resent automatically.
 */
export async function reconcileDeliveries(workerId: string, jobExists: (jobId: string) => Promise<boolean>): Promise<number> {
  let n = 0;
  const stuck = await prisma.delivery.findMany({ where: { status: { in: ["UPLOADING", "QUEUED", "PREPARING"] } } });
  for (const d of stuck) {
    if (d.status === "UPLOADING" && d.workerLockId && d.workerLockId === workerId) continue;
    if (d.status === "QUEUED" && d.jobId && (await jobExists(d.jobId))) continue;
    if (d.status === "PREPARING" && (await jobExists(`pkg-${d.id}`))) continue;
    const next: DeliveryStatus = d.status === "PREPARING" ? "FAILED" : "INTERRUPTED";
    await prisma.delivery.update({ where: { id: d.id }, data: { status: next, workerLockId: null, errorCode: next === "FAILED" ? "prepare_interrupted" : "interrupted", errorSummary: "Worker restarted; state reconciled. Not resent automatically." } });
    await prisma.release.update({ where: { id: d.releaseId }, data: { deliveryStatus: next } });
    await event(d.id, "warn", `Worker restart reconciliation: ${d.status} → ${next}. Nothing is resent automatically.`);
    await audit(null, { action: "delivery.reconciled", resourceType: "delivery", resourceId: d.id, organizationId: d.organizationId, before: { status: d.status }, after: { status: next } });
    n++;
  }
  return n;
}

// ───────────────────────────── Queries ─────────────────────────────

export async function listDeliveries(ctx: ServiceContext, q: { status?: string; page: number; pageSize: number; ack?: string; partnerId?: string; q?: string }): Promise<Page<unknown>> {
  requirePermission(ctx, "delivery.read");
  const statuses = q.status ? (q.status.split(",") as DeliveryStatus[]) : undefined;
  const where: Prisma.DeliveryWhereInput = {
    organizationId: orgId(ctx), release: releaseScopeWhere(ctx.scope),
    ...(statuses ? { status: { in: statuses } } : {}),
    ...(q.ack ? { ackStatus: { in: q.ack.split(",") as Prisma.EnumAckStatusFilter["in"] } } : {}),
    ...(q.partnerId ? { partnerId: q.partnerId } : {}),
    ...(q.q ? { OR: [{ release: { title: { contains: q.q, mode: "insensitive" } } }, { release: { upc: { startsWith: q.q } } }] } : {}),
  };
  const [total, rows] = await prisma.$transaction([
    prisma.delivery.count({ where }),
    prisma.delivery.findMany({
      where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize,
      select: {
        id: true, status: true, ackStatus: true, mode: true, totalBytes: true, createdAt: true, startedAt: true, finishedAt: true, stale: true, errorCode: true,
        attemptCount: true, remoteDir: true, sendRequestedById: true, preparedById: true,
        release: { select: { id: true, title: true, upc: true, label: { select: { name: true } } } },
        partner: { select: { name: true } },
        items: { where: { upload: true }, select: { bytesSent: true, sizeBytes: true, status: true } },
      },
    }),
  ]);
  const userIds = [...new Set(rows.flatMap((r) => [r.sendRequestedById, r.preparedById]).filter(Boolean) as string[])];
  const users = new Map((await prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
  return {
    total, page: q.page, pageSize: q.pageSize,
    rows: rows.map((r) => ({
      ...r, totalBytes: r.totalBytes.toString(),
      uploadedBytes: r.items.reduce((s, i) => s + (i.status === "DONE" ? Number(i.sizeBytes) : Number(i.bytesSent)), 0),
      requestedBy: users.get(r.sendRequestedById ?? r.preparedById ?? "") ?? null,
      items: undefined,
    })),
  };
}

export async function getDelivery(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "delivery.read");
  const d = await getScopedDelivery(ctx, id);
  const [items, attempts, events, acks] = await Promise.all([
    prisma.deliveryItem.findMany({ where: { deliveryId: id }, orderBy: { seq: "asc" } }),
    prisma.deliveryAttempt.findMany({ where: { deliveryId: id }, orderBy: { attemptNo: "asc" } }),
    prisma.deliveryEvent.findMany({ where: { deliveryId: id }, orderBy: { id: "asc" }, take: 500 }),
    prisma.partnerAcknowledgement.findMany({ where: { deliveryId: id }, orderBy: { recordedAt: "desc" } }),
  ]);
  const { connection, ...rest } = d;
  return {
    ...rest,
    connection: connection ? { id: connection.id, name: connection.name, host: connection.host, port: connection.port, environment: connection.environment, hostKeyFingerprint: connection.hostKeyFingerprint } : null,
    items, attempts, events, acks,
  };
}

export async function getProgress(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "delivery.read");
  const d = await getScopedDelivery(ctx, id);
  let live: unknown = null;
  try {
    const raw = await redisConnection().get(`ocean:progress:${id}`);
    live = raw ? JSON.parse(raw) : null;
  } catch { /* Redis unavailable: fall back to DB values */ }
  const items = await prisma.deliveryItem.findMany({ where: { deliveryId: id, upload: true }, orderBy: { seq: "asc" }, select: { seq: true, deliveryName: true, sizeBytes: true, bytesSent: true, status: true, verification: true } });
  const lastEvent = await prisma.deliveryEvent.findFirst({ where: { deliveryId: id }, orderBy: { id: "desc" } });
  return {
    status: d.status, ackStatus: d.ackStatus, attemptCount: d.attemptCount, startedAt: d.startedAt, finishedAt: d.finishedAt,
    totalBytes: d.totalBytes.toString(), live, lastEventId: lastEvent ? lastEvent.id.toString() : null,
    items: items.map((i) => ({ ...i, sizeBytes: i.sizeBytes.toString(), bytesSent: i.bytesSent.toString() })),
  };
}

export async function releaseDeliveries(ctx: ServiceContext, releaseId: string) {
  requirePermission(ctx, "delivery.read");
  await assertReleaseAccess(ctx, releaseId);
  return prisma.delivery.findMany({
    where: { releaseId }, orderBy: { createdAt: "desc" },
    select: { id: true, status: true, ackStatus: true, mode: true, attemptCount: true, createdAt: true, finishedAt: true, stale: true, errorCode: true, remoteDir: true, ruleFingerprint: true, partner: { select: { name: true } } },
  });
}

export const deliveryDateLabel = (d: Date | null) => (d ? toIsoDate(d) : null);
export const stableHash = (v: unknown) => sha256Hex(stableStringify(v));
