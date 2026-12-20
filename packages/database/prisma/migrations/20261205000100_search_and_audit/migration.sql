-- Search indexes (pg_trgm) for server-side catalog search at 100k+ releases.
CREATE INDEX IF NOT EXISTS "releases_search_trgm" ON "releases" USING GIN ("searchText" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "tracks_title_trgm" ON "tracks" USING GIN ("title" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "artists_name_trgm" ON "artists" USING GIN ("displayName" gin_trgm_ops);
CREATE INDEX IF NOT EXISTS "labels_name_trgm" ON "labels" USING GIN ("name" gin_trgm_ops);

-- Partial index for active (non-deleted) releases, most common list query.
CREATE INDEX IF NOT EXISTS "releases_active_org_updated" ON "releases" ("organizationId", "updatedAt" DESC) WHERE "deletedAt" IS NULL;

-- Only one delivery per release may be queued/uploading at any time (duplicate job prevention).
CREATE UNIQUE INDEX IF NOT EXISTS "deliveries_one_active_per_release"
  ON "deliveries" ("releaseId") WHERE "status" IN ('QUEUED', 'UPLOADING');

-- Partner rule versions are immutable.
CREATE OR REPLACE FUNCTION ocean_rule_version_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'partner_rule_versions rows are immutable';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER partner_rule_versions_no_update
  BEFORE UPDATE ON "partner_rule_versions"
  FOR EACH ROW EXECUTE FUNCTION ocean_rule_version_immutable();

-- Audit log is append-only. UPDATE is always rejected; DELETE only from the
-- retention routine, which sets the transaction-local flag `ocean.audit_retention`.
CREATE OR REPLACE FUNCTION ocean_audit_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'audit_logs is append-only';
  END IF;
  IF TG_OP = 'DELETE' AND coalesce(current_setting('ocean.audit_retention', true), '') <> 'on' THEN
    RAISE EXCEPTION 'audit_logs rows can only be removed by the retention routine';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER audit_logs_guard
  BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION ocean_audit_guard();

-- Retention routine: deletes audit rows older than the given number of days.
CREATE OR REPLACE FUNCTION ocean_audit_retention(days integer) RETURNS integer AS $$
DECLARE
  removed integer;
BEGIN
  IF days < 30 THEN
    RAISE EXCEPTION 'audit retention must be at least 30 days';
  END IF;
  PERFORM set_config('ocean.audit_retention', 'on', true);
  DELETE FROM "audit_logs" WHERE "timestamp" < now() - make_interval(days => days);
  GET DIAGNOSTICS removed = ROW_COUNT;
  PERFORM set_config('ocean.audit_retention', 'off', true);
  RETURN removed;
END;
$$ LANGUAGE plpgsql;
