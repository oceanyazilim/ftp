-- Account-level store scope (set by administrators). Empty array = all eligible stores.
ALTER TABLE "organizations" ADD COLUMN "storeScope" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];
