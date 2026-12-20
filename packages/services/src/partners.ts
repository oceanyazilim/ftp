import { prisma, type Tx, type PartnerConnection } from "@ocean/database";
import { getAdapter, RuleSet, type DistributionPartnerAdapter, type RuleValue } from "@ocean/partner-adapters";
import "@ocean/partner-zvonko-digital";
import {
  assertHostSyntax, checkPrivateKeyContent, decryptSecret, encryptSecret, outboundPolicyFromEnv, resolveAllowedTarget, vaultConfigured,
} from "./security-bridge";
import { AppError, validateRemoteRoot, type DeliveryMode } from "@ocean/shared";
import { QUEUES, testConnection, observeHostKey, type ConnParams, type TestReport } from "@ocean/delivery";
import { audit, assertVersion, requirePermission, type ServiceContext } from "./core";
import { enqueueAndWait } from "./queue";

// ───────────────────────────── Partners & rules ─────────────────────────────

/** Ensures every installed adapter has a partner row and a full rule set (idempotent). */
export async function ensurePartner(adapterKey: string, db: Tx | typeof prisma = prisma) {
  const adapter = getAdapter(adapterKey);
  let partner = await db.distributionPartner.findUnique({ where: { key: adapter.key } });
  if (!partner) {
    partner = await db.distributionPartner.create({
      data: { key: adapter.key, name: adapter.name, adapterKey: adapter.key, description: `Delivery via ${adapter.deliveryMethod}. Ocean Delivery does not deliver to stores directly.` },
    });
  }
  for (const def of adapter.defaultRules()) {
    const existing = await db.partnerRule.findUnique({ where: { partnerId_key: { partnerId: partner.id, key: def.key } } });
    if (existing) continue;
    const rule = await db.partnerRule.create({ data: { partnerId: partner.id, key: def.key } });
    const v = await db.partnerRuleVersion.create({
      data: { ruleId: rule.id, version: 1, value: def.value, status: def.status, source: def.source as "SYSTEM_DEFAULT" | "PARTNER_MESSAGE", note: def.note },
    });
    await db.partnerRule.update({ where: { id: rule.id }, data: { currentVersionId: v.id } });
  }
  return partner;
}

export async function getAdapterForPartner(partnerId: string | null): Promise<{ adapter: DistributionPartnerAdapter; partner: { id: string; key: string; name: string } }> {
  const partner = partnerId
    ? await prisma.distributionPartner.findUnique({ where: { id: partnerId } })
    : await prisma.distributionPartner.findFirst({ where: { key: "zvonko-digital" } }) ?? (await ensurePartner("zvonko-digital"));
  if (!partner) throw AppError.notFound("Distribution partner");
  return { adapter: getAdapter(partner.adapterKey), partner };
}

export async function loadRuleValues(partnerId: string, db: Tx | typeof prisma = prisma): Promise<RuleValue[]> {
  const rules = await db.partnerRule.findMany({ where: { partnerId }, include: { currentVersion: true } });
  return rules.filter((r) => r.currentVersion).map((r) => ({
    key: r.key, value: r.currentVersion!.value, status: r.currentVersion!.status, source: r.currentVersion!.source,
    version: r.currentVersion!.version, confirmedAt: r.currentVersion!.confirmedAt?.toISOString() ?? null,
    confirmedBy: r.currentVersion!.confirmedById, note: r.currentVersion!.note,
  }));
}

export async function loadRuleSet(partnerId: string, mode: DeliveryMode, db: Tx | typeof prisma = prisma): Promise<RuleSet> {
  return new RuleSet(await loadRuleValues(partnerId, db), mode);
}

export async function listPartners(ctx: ServiceContext) {
  requirePermission(ctx, "partner.read");
  return prisma.distributionPartner.findMany({ orderBy: { name: "asc" }, include: { _count: { select: { connections: true, deliveries: true } } } });
}

export async function getPartnerRules(ctx: ServiceContext, partnerId: string) {
  requirePermission(ctx, "partner.read");
  const partner = await prisma.distributionPartner.findUnique({ where: { id: partnerId } });
  if (!partner) throw AppError.notFound("Distribution partner");
  const adapter = getAdapter(partner.adapterKey);
  const rules = await prisma.partnerRule.findMany({
    where: { partnerId }, include: { currentVersion: true, versions: { orderBy: { version: "desc" }, take: 10 } },
  });
  const byKey = new Map(rules.map((r) => [r.key, r]));
  return {
    partner,
    definitions: adapter.ruleDefinitions,
    rules: adapter.ruleDefinitions.map((d) => ({ definition: d, rule: byKey.get(d.key) ?? null })),
    production: new RuleSet(await loadRuleValues(partnerId), "PRODUCTION"),
    gatesProduction: adapter.deliveryGates(await loadRuleSet(partnerId, "PRODUCTION")),
    gatesTest: adapter.deliveryGates(await loadRuleSet(partnerId, "TEST")),
  };
}

/**
 * Creates a NEW rule version (versions are immutable). Existing drafts are not
 * modified; prepared packages carry the old fingerprint and must be re-prepared.
 */
export async function updateRule(ctx: ServiceContext, partnerId: string, input: { key: string; value: string | null; status: RuleValue["status"]; source: "MANUAL" | "PARTNER_MESSAGE" | "USER_CONFIRMATION"; note: string; expectedVersion: number }) {
  requirePermission(ctx, "partner.manage");
  const partner = await prisma.distributionPartner.findUnique({ where: { id: partnerId } });
  if (!partner) throw AppError.notFound("Distribution partner");
  const adapter = getAdapter(partner.adapterKey);
  const def = adapter.ruleDefinitions.find((d) => d.key === input.key);
  if (!def) throw AppError.validation(`Unknown rule key: ${input.key}`);
  const value = input.value?.trim() || null;
  if ((input.status === "PARTNER_CONFIRMED" || input.status === "TEST_ONLY") && !value) {
    throw AppError.validation("A confirmed or test-only rule needs a value.");
  }
  if (input.status === "PARTNER_CONFIRMED" && input.source === "MANUAL") {
    throw AppError.validation("A partner-confirmed rule must state its source (partner message or user confirmation).");
  }
  // Validate value syntax with the adapter's own planner rules.
  await validateRuleValue(adapter, input.key, value);

  return prisma.$transaction(async (tx) => {
    const rule = await tx.partnerRule.upsert({
      where: { partnerId_key: { partnerId, key: input.key } }, create: { partnerId, key: input.key }, update: {},
      include: { currentVersion: true },
    });
    const currentVersion = rule.currentVersion?.version ?? 0;
    assertVersion(currentVersion, input.expectedVersion, "rule");
    const v = await tx.partnerRuleVersion.create({
      data: {
        ruleId: rule.id, version: currentVersion + 1, value, status: input.status, source: input.source, note: input.note,
        confirmedAt: input.status === "PARTNER_CONFIRMED" || input.status === "NOT_APPLICABLE" ? new Date() : null,
        confirmedById: input.status === "PARTNER_CONFIRMED" || input.status === "NOT_APPLICABLE" ? ctx.scope.userId : null,
        createdById: ctx.scope.userId,
      },
    });
    await tx.partnerRule.update({ where: { id: rule.id }, data: { currentVersionId: v.id } });
    await audit(ctx, {
      action: "partner_rule.update", resourceType: "partner_rule", resourceId: rule.id, organizationId: null,
      before: rule.currentVersion ? { key: input.key, value: rule.currentVersion.value, status: rule.currentVersion.status, version: currentVersion } : null,
      after: { key: input.key, value, status: input.status, source: input.source, version: v.version },
    }, tx);
    return v;
  });
}

async function validateRuleValue(adapter: DistributionPartnerAdapter, key: string, value: string | null) {
  if (!value) return;
  const z = await import("@ocean/partner-zvonko-digital");
  if (adapter.key !== "zvonko-digital") return;
  try {
    if (key === z.R.DELIVERY_METHOD && ![z.EXCEL_METHOD, z.DDEX_METHOD].includes(value)) throw new AppError("rule_value", `Use ${z.EXCEL_METHOD} or ${z.DDEX_METHOD}.`);
    if (key === z.R.DDEX_SENDER_DPID && !z.DPID_RE.test(value)) throw new AppError("rule_value", "A DPID starts with PADPIDA followed by letters and digits, without dashes.");
    if (key === z.R.RELEASE_FOLDER || key === z.R.EXCEL_FILENAME) z.renderSegment(value, { upc: "0000000000000", catalogNumber: "CAT001" });
    if (key === z.R.EXCEL_FILENAME && !value.toLowerCase().endsWith(".xlsx")) throw new AppError("rule_value", "Excel file name must end with .xlsx.");
    if (key === z.R.ASSET_NAMING) z.AssetNaming.parse(value);
    if (key === z.R.MEDIA_REFERENCE) z.validateLinkTemplate(value);
    if (key === z.R.EXCEL_SUBMISSION && !/^[a-z_]+$/.test(value)) throw new AppError("rule_value", "Use a single word such as 'sftp' or 'email'.");
    if (key === z.R.STAGING && !/^(none|temp_suffix(:\.[A-Za-z0-9_-]{1,10})?)$/.test(value)) throw new AppError("rule_value", "Use 'none' or 'temp_suffix:.part'.");
    if (key === z.R.IMPORT_TRIGGER && !["automatic", "notify", "marker_file"].includes(value)) throw new AppError("rule_value", "Use automatic, notify or marker_file.");
  } catch (e) {
    throw new AppError("rule_value", `Invalid value for ${key}: ${(e as Error).message}`, 422);
  }
}

// ───────────────────────────── Connections ─────────────────────────────

/** Public view of a connection: secrets are reduced to configured / not configured. */
export function connectionView(c: PartnerConnection) {
  const { encPassword, encPrivateKey, encPassphrase, ...rest } = c;
  return {
    ...rest,
    credentials: {
      password: encPassword ? "Configured" : "Not configured",
      privateKey: encPrivateKey ? "Configured" : "Not configured",
      passphrase: encPassphrase ? "Configured" : "Not configured",
      hostKey: c.hostKeyFingerprint ? "Verified" : c.observedKeyFingerprint ? "Observed — not verified" : "Unknown",
    },
    missing: [
      c.port === null ? "Port (must be confirmed by the partner; 22 is never assumed)" : null,
      !c.authMethod ? "Authentication method" : null,
      c.host.toLowerCase() === "sftp.zvonkodigital.ru" && c.authMethod !== "KEY_PASSWORD" ? "Private key and password required" : null,
      c.authMethod && c.authMethod !== "PASSWORD" && !encPrivateKey ? "Private key" : null,
      c.authMethod && c.authMethod !== "KEY" && !encPassword ? "Account password" : null,
      !c.hostKeyFingerprint ? "Verified host key fingerprint" : null,
    ].filter(Boolean) as string[],
  };
}

/** Only return ready distribution choices to the release workflow. */
export async function distributionTargets(ctx: ServiceContext) {
  requirePermission(ctx, "release.prepare");
  const rows = await prisma.partnerConnection.findMany({ where: { isActive: true }, orderBy: { name: "asc" } });
  return rows.filter(row => !connectionView(row).missing.length)
    .map(({ id, environment }) => ({ id, environment }));
}

export async function listConnections(ctx: ServiceContext) {
  requirePermission(ctx, "partner.read");
  const rows = await prisma.partnerConnection.findMany({ orderBy: [{ environment: "asc" }, { name: "asc" }], include: { partner: { select: { name: true, key: true } } } });
  return rows.map((r) => ({ ...connectionView(r), partner: r.partner }));
}

export async function getConnection(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "partner.read");
  const c = await prisma.partnerConnection.findUnique({ where: { id }, include: { partner: { select: { id: true, name: true, key: true } } } });
  if (!c) throw AppError.notFound("Connection");
  return { ...connectionView(c), partner: c.partner };
}

interface ConnInput {
  version?: number; partnerId: string; name: string; environment: "PRODUCTION" | "TEST"; host: string; port: number | null; username: string;
  remoteRoot: string; authMethod: "KEY" | "PASSWORD" | "KEY_PASSWORD" | null; connectTimeoutSec: number; uploadTimeoutSec: number; maxRetries: number;
  password?: string | null; privateKey?: string | null; passphrase?: string | null;
}

const aad = (id: string, field: string) => `partner_connection:${id}:${field}`;

export async function saveConnection(ctx: ServiceContext, id: string | null, input: ConnInput) {
  requirePermission(ctx, "partner.manage");
  assertHostSyntax(input.host);
  const remoteRoot = validateRemoteRoot(input.remoteRoot);
  const anySecret = [input.password, input.privateKey, input.passphrase].some((v) => typeof v === "string" && v.length > 0);
  if (anySecret && !vaultConfigured()) {
    throw new AppError("vault_not_configured", "CREDENTIAL_ENCRYPTION_KEY is not configured on the server; credentials cannot be stored.", 500);
  }
  let keyAlgorithm: string | null | undefined;
  if (input.privateKey) {
    const check = checkPrivateKeyContent(input.privateKey, input.passphrase ?? null);
    if (!check.ok && check.code !== "key_passphrase_needed") throw new AppError(check.code ?? "key_unsupported", check.message ?? "Invalid private key.", 422);
    keyAlgorithm = check.algorithm;
  }

  return prisma.$transaction(async (tx) => {
    const before = id ? await tx.partnerConnection.findUnique({ where: { id } }) : null;
    if (id && !before) throw AppError.notFound("Connection");
    if (before) assertVersion(before.version, input.version, "connection");
    const hostChanged = before && (before.host !== input.host || before.port !== input.port ||
      before.environment !== input.environment || before.partnerId !== input.partnerId ||
      before.username !== input.username || before.remoteRoot !== remoteRoot);
    const row = before ?? (await tx.partnerConnection.create({
      data: { partnerId: input.partnerId, name: input.name, environment: input.environment, host: input.host, port: input.port, username: input.username, remoteRoot },
    }));
    const secret = (field: "password" | "privateKey" | "passphrase", value: string | null | undefined, current: string | null) => {
      if (value === undefined || value === "") return current; // keep
      if (value === null) return null; // clear
      return encryptSecret(value, aad(row.id, field));
    };
    const updated = await tx.partnerConnection.update({
      where: { id: row.id },
      data: {
        partnerId: input.partnerId, name: input.name, environment: input.environment, host: input.host, port: input.port, username: input.username,
        remoteRoot, authMethod: input.authMethod, connectTimeoutSec: input.connectTimeoutSec, uploadTimeoutSec: input.uploadTimeoutSec, maxRetries: input.maxRetries,
        encPassword: secret("password", input.password, before?.encPassword ?? null),
        encPrivateKey: secret("privateKey", input.privateKey, before?.encPrivateKey ?? null),
        encPassphrase: secret("passphrase", input.passphrase, before?.encPassphrase ?? null),
        privateKeyAlgorithm: input.privateKey === null ? null : keyAlgorithm ?? before?.privateKeyAlgorithm ?? null,
        // A host/port change invalidates the verified host key.
        ...(hostChanged ? { hostKeyFingerprint: null, hostKeyAlgorithm: null, hostKeyVerifiedAt: null, hostKeyVerifiedById: null, observedKeyFingerprint: null, observedKeyAlgorithm: null } : {}),
        version: { increment: before ? 1 : 0 },
      },
    });
    const credChanged = ["password", "privateKey", "passphrase"].filter((f) => (input as unknown as Record<string, unknown>)[f] !== undefined && (input as unknown as Record<string, unknown>)[f] !== "");
    await audit(ctx, {
      action: before ? "connection.update" : "connection.create", resourceType: "partner_connection", resourceId: updated.id, organizationId: null,
      before: before ? connectionView(before) : null, after: { ...connectionView(updated), credentialFieldsChanged: credChanged },
    }, tx);
    if (credChanged.length) {
      await audit(ctx, { action: "credential.change", resourceType: "partner_connection", resourceId: updated.id, organizationId: null, after: { fields: credChanged } }, tx);
    }
    return connectionView(updated);
  });
}

// First seen by the local SFTP client on 2026-12-12. This is a previous
// observation, not a partner attestation. Never use it for production.
const previousTestKey = "SHA256:GnPr8DcweCvhVhaxi19nl7H7YEcK/EplScg9WNtkjbU";
export async function verifyHostKey(ctx: ServiceContext, id: string, input: { fingerprint: string; algorithm: string } &
  ({ partnerProvidedFingerprint: string } | { trustPreviousTestKey: true })) {
  requirePermission(ctx, "partner.manage");
  const c = await prisma.partnerConnection.findUnique({ where: { id } });
  if (!c) throw AppError.notFound("Connection");
  if (!c.observedKeyFingerprint || c.observedKeyFingerprint !== input.fingerprint || c.observedKeyAlgorithm !== input.algorithm) {
    throw AppError.conflict("The fingerprint does not match the one observed during the last connection test. Run the test again.", "fingerprint_mismatch");
  }
  const previous = "trustPreviousTestKey" in input;
  if (previous) {
    if (!ctx.scope.isSuperAdmin || c.environment !== "TEST" || c.host !== "sftp.zvonkodigital.ru" ||
        c.port !== 11022 || c.username !== "lost_label" || c.remoteRoot !== "/upload" ||
        c.hostKeyFingerprint || c.hostKeyVerifiedAt || input.algorithm !== "ssh-ed25519" ||
        input.fingerprint !== previousTestKey) {
      throw AppError.conflict("Previous test host key or destination does not match.", "fingerprint_mismatch");
    }
  } else if (input.partnerProvidedFingerprint.trim() !== input.fingerprint) {
    throw AppError.validation("The fingerprint provided by the partner does not match the server's fingerprint. Do not trust this server.");
  }
  const updated = await prisma.partnerConnection.update({
    where: { id, version: c.version, observedKeyFingerprint: input.fingerprint, observedKeyAlgorithm: input.algorithm },
    data: { hostKeyFingerprint: input.fingerprint, hostKeyAlgorithm: input.algorithm, hostKeyVerifiedAt: new Date(), hostKeyVerifiedById: ctx.scope.userId, version: { increment: 1 } },
  });
  await audit(ctx, { action: "connection.host_key_verified", resourceType: "partner_connection", resourceId: id, organizationId: null, after: { fingerprint: input.fingerprint, algorithm: input.algorithm, source: previous ? "prior_test_observation" : "partner" } });
  return connectionView(updated);
}

export async function revokeHostKey(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "partner.manage");
  const updated = await prisma.partnerConnection.update({ where: { id }, data: { hostKeyFingerprint: null, hostKeyAlgorithm: null, hostKeyVerifiedAt: null, hostKeyVerifiedById: null, version: { increment: 1 } } });
  await audit(ctx, { action: "connection.host_key_revoked", resourceType: "partner_connection", resourceId: id, organizationId: null });
  return connectionView(updated);
}

/** Builds connection parameters for the WORKER: decrypts secrets and resolves the SSRF-checked address. */
export async function buildConnParams(connectionId: string): Promise<{ params: ConnParams; connection: PartnerConnection }> {
  const c = await prisma.partnerConnection.findUnique({ where: { id: connectionId } });
  if (!c) throw new AppError("connection_missing", "The SFTP connection no longer exists.", 404);
  if (c.port === null) throw new AppError("port_missing", "The SFTP port is not configured. It must be confirmed by the partner.", 422);
  if (!c.authMethod) throw new AppError("auth_missing", "The authentication method is not configured.", 422);
  if (c.host.toLowerCase() === "sftp.zvonkodigital.ru" && c.authMethod !== "KEY_PASSWORD") {
    throw new AppError("auth_missing", "Private key and password required", 422);
  }
  const address = await resolveAllowedTarget(c.host, c.port, outboundPolicyFromEnv());
  const params: ConnParams = {
    host: c.host, address, port: c.port, username: c.username, auth: c.authMethod,
    privateKey: c.encPrivateKey ? decryptSecret(c.encPrivateKey, aad(c.id, "privateKey")) : null,
    passphrase: c.encPassphrase ? decryptSecret(c.encPassphrase, aad(c.id, "passphrase")) : null,
    password: c.encPassword ? decryptSecret(c.encPassword, aad(c.id, "password")) : null,
    connectTimeoutMs: c.connectTimeoutSec * 1000,
    trusted: c.hostKeyFingerprint && c.hostKeyAlgorithm ? { algorithm: c.hostKeyAlgorithm, fingerprint: c.hostKeyFingerprint } : null,
  };
  return { params, connection: c };
}

export interface ConnectionTestResult {
  ok: boolean;
  stage: "host_key" | "authenticated";
  observed: { algorithm: string; fingerprint: string } | null;
  verified: boolean;
  report: TestReport | null;
  error: { code: string; message: string } | null;
}

/** Runs inside the WORKER. Never uploads, deletes or renames anything. */
export async function runConnectionTest(connectionId: string, actorId: string): Promise<ConnectionTestResult> {
  const c = await prisma.partnerConnection.findUnique({ where: { id: connectionId } });
  if (!c) throw new AppError("connection_missing", "Connection not found.", 404);
  let result: ConnectionTestResult;
  try {
    if (c.port === null) throw new AppError("port_missing", "The SFTP port is not configured. It must be confirmed by the partner; 22 is never assumed.", 422);
    if (!c.hostKeyFingerprint) {
      // Not verified yet: only read the host key (no authentication attempt).
      const address = await resolveAllowedTarget(c.host, c.port, outboundPolicyFromEnv());
      const observed = await observeHostKey(address, c.port, c.connectTimeoutSec * 1000);
      await prisma.partnerConnection.update({ where: { id: c.id }, data: { observedKeyAlgorithm: observed.algorithm, observedKeyFingerprint: observed.fingerprint, observedAt: new Date() } });
      result = { ok: true, stage: "host_key", observed, verified: false, report: null, error: null };
    } else {
      const { params } = await buildConnParams(c.id);
      const report = await testConnection(params, c.remoteRoot);
      result = { ok: true, stage: "authenticated", observed: report.hostKey, verified: true, report, error: null };
    }
  } catch (e) {
    const err = e as { code?: string; message?: string; observed?: { algorithm: string; fingerprint: string } };
    if (err.observed) {
      await prisma.partnerConnection.update({ where: { id: c.id }, data: { observedKeyAlgorithm: err.observed.algorithm, observedKeyFingerprint: err.observed.fingerprint, observedAt: new Date() } });
    }
    result = { ok: false, stage: "host_key", observed: err.observed ?? null, verified: false, report: null, error: { code: err.code ?? "error", message: err.message ?? "Connection test failed." } };
  }
  await prisma.partnerConnection.update({ where: { id: c.id }, data: { lastTestAt: new Date(), lastTestResult: result.ok ? `OK (${result.stage})` : `${result.error?.code}: ${result.error?.message}`.slice(0, 500) } });
  await audit(null, {
    action: "connection.test", resourceType: "partner_connection", resourceId: c.id, organizationId: null, result: result.ok ? "SUCCESS" : "FAILURE",
    after: { stage: result.stage, observed: result.observed, error: result.error?.code ?? null, actorId },
  });
  return result;
}

/** Web side: the SFTP test runs in the worker; the request waits briefly for the result. */
export async function requestConnectionTest(ctx: ServiceContext, connectionId: string): Promise<ConnectionTestResult> {
  requirePermission(ctx, "partner.manage");
  if (!(await prisma.partnerConnection.findUnique({ where: { id: connectionId } }))) throw AppError.notFound("Connection");
  return enqueueAndWait<ConnectionTestResult>(QUEUES.delivery, "connection-test", { connectionId, actorId: ctx.scope.userId }, 60000);
}
