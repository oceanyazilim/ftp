-- Phase 1: artist primary label + status, label internal identifier. Additive only.
CREATE TYPE "ArtistStatus" AS ENUM ('ACTIVE', 'INACTIVE');
ALTER TABLE "artists" ADD COLUMN "primaryLabelId" UUID;
ALTER TABLE "artists" ADD COLUMN "status" "ArtistStatus" NOT NULL DEFAULT 'ACTIVE';
ALTER TABLE "artists" ADD CONSTRAINT "artists_primaryLabelId_fkey" FOREIGN KEY ("primaryLabelId") REFERENCES "labels"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "artists_primaryLabelId_idx" ON "artists"("primaryLabelId");
ALTER TABLE "labels" ADD COLUMN "code" TEXT;
CREATE UNIQUE INDEX "labels_organizationId_code_key" ON "labels"("organizationId", "code");
