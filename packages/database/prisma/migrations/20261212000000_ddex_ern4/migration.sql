-- DDEX ERN 4.3.2 delivery: AI disclosure, lyrics and generated XML/text package files.
CREATE TYPE "AiUsage" AS ENUM ('UNSPECIFIED', 'NONE', 'PARTLY', 'ALL');
ALTER TYPE "DeliveryItemKind" ADD VALUE 'METADATA';
ALTER TYPE "DeliveryItemKind" ADD VALUE 'TEXT';
ALTER TABLE "releases" ADD COLUMN "containsAi" "AiUsage" NOT NULL DEFAULT 'UNSPECIFIED';
ALTER TABLE "releases" ADD COLUMN "artworkContainsAi" "AiUsage" NOT NULL DEFAULT 'UNSPECIFIED';
ALTER TABLE "tracks" ADD COLUMN "containsAi" "AiUsage" NOT NULL DEFAULT 'UNSPECIFIED';
ALTER TABLE "tracks" ADD COLUMN "aiRoles" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
ALTER TABLE "tracks" ADD COLUMN "lyrics" TEXT NOT NULL DEFAULT '';
