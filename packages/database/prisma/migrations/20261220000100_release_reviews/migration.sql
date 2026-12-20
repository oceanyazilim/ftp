CREATE TYPE "ReviewState" AS ENUM ('IN_REVIEW', 'CHANGES_REQUESTED', 'APPROVED');
CREATE TABLE "release_reviews" (
  "releaseId" UUID PRIMARY KEY REFERENCES "releases"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "organizationId" UUID NOT NULL,
  "state" "ReviewState" NOT NULL,
  "revision" INTEGER NOT NULL DEFAULT 1,
  "snapshotHash" TEXT NOT NULL,
  "submittedById" UUID NOT NULL,
  "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decidedById" UUID,
  "decidedAt" TIMESTAMP(3),
  "note" TEXT NOT NULL DEFAULT ''
);
CREATE INDEX "release_reviews_organizationId_state_submittedAt_idx"
  ON "release_reviews"("organizationId", "state", "submittedAt");
