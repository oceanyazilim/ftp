import { prisma, type Tx } from "@ocean/database";
import { AppError } from "@ocean/shared";
import { assertReleaseAccess, audit, orgId, requirePermission, type ServiceContext } from "./core";
import { loadSnapshot, previewValidation, snapshotHash } from "./releases";
import { notifyOrg } from "./notifications";

export type ReviewAction = "submit" | "approve" | "return";

// A previously unreviewed TEST package remains usable for administrator testing.
// Production and all submissions are bound to the reviewed content.
export async function assertReview(releaseId: string, hash: string, mode: string, db: Tx | typeof prisma = prisma) {
  const review = await db.releaseReview.findUnique({ where: { releaseId } });
  if (!review && mode === "TEST") return;
  if (review?.state !== "APPROVED" || review.snapshotHash !== hash) {
    throw AppError.conflict("This version needs approval before distribution.", "review_required");
  }
}

export async function reviewRelease(ctx: ServiceContext, releaseId: string, input: {
  action: ReviewAction; revision: number; hash: string; note?: string;
}) {
  const submit = input.action === "submit";
  if (submit) requirePermission(ctx, "release.update", "release.validate");
  else requirePermission(ctx, "release.review");
  const org = orgId(ctx);
  const actor = ctx.scope.userId;
  const note = input.action === "return" ? input.note?.trim() ?? "" : "";
  if (input.action === "return" && !note) throw AppError.validation("Describe the changes needed.");
  await assertReleaseAccess(ctx, releaseId);
  if (input.action !== "return") {
    const result = await previewValidation(ctx, releaseId);
    if (result.errorCount) throw new AppError("validation_failed", "Fix validation errors before submitting.", 422);
  }
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM releases WHERE id = ${releaseId}::uuid AND "organizationId" = ${org}::uuid FOR UPDATE`;
    const release = await assertReleaseAccess(ctx, releaseId, tx);
    const active = await tx.delivery.count({ where: { releaseId, OR: [
      { status: { in: ["PREPARING", "QUEUED", "UPLOADING"] } },
      { status: "UPLOADED", ackStatus: { in: ["PENDING", "ACCEPTED"] } },
    ] } });
    if (active || release.status === "ARCHIVED") throw AppError.conflict("This release is not open for review.", "review_closed");
    const snap = await loadSnapshot(org, releaseId, tx);
    const hash = snapshotHash(snap);
    const prev = await tx.releaseReview.findUnique({ where: { releaseId } });
    const current = prev?.snapshotHash === hash;
    if (input.hash !== hash || input.revision !== (prev?.revision ?? 0) ||
        (submit ? current && prev?.state !== "CHANGES_REQUESTED" : !current || prev?.state !== "IN_REVIEW")) {
      throw AppError.conflict("The release or review changed. Refresh the page.", "review_changed");
    }
    const now = new Date();
    const row = submit
      ? await tx.releaseReview.upsert({
        where: { releaseId },
        create: { releaseId, organizationId: org, state: "IN_REVIEW", submittedById: actor, snapshotHash: hash },
        update: { state: "IN_REVIEW", submittedById: actor, submittedAt: now, snapshotHash: hash,
          revision: { increment: 1 }, decidedAt: null, decidedById: null, note: "" },
      })
      : await tx.releaseReview.update({
        where: { releaseId, revision: input.revision },
        data: { state: input.action === "approve" ? "APPROVED" : "CHANGES_REQUESTED",
          decidedById: actor, decidedAt: now, note, revision: { increment: 1 } },
      });
    await tx.release.update({ where: { id: releaseId }, data: {
      status: row.state === "CHANGES_REQUESTED" ? "ACTION_REQUIRED" : "READY",
    } });
    const link = "/catalog/releases/" + releaseId;
    if (submit) {
      await notifyOrg(org, "release.review", { type: "release.review", title: "Submitted for review", body: snap.title,
        labelId: release.labelId, link }, tx);
    } else {
      await tx.notification.create({ data: { organizationId: org, userId: row.submittedById, type: "release.review",
        title: row.state === "APPROVED" ? "Approved for distribution" : "Changes requested", body: snap.title, link } });
    }
    await audit(ctx, { action: "release.review." + input.action, resourceType: "release", resourceId: releaseId,
      after: { state: row.state, revision: row.revision, hash, note } }, tx);
    return { state: row.state, revision: row.revision };
  });
}
