/**
 * Finance. All amounts use Decimal (PostgreSQL NUMERIC) — never JS floats.
 * Reports use only real imported rows; streams are never multiplied by an
 * estimated rate. Different currencies are never summed together.
 *
 * NOTE: the partner Excel "Share of Copyrights = 100%" is a delivery metadata
 * field and is completely independent from the internal revenue splits here.
 */
import Decimal from "decimal.js";
import { Prisma, prisma } from "@ocean/database";
import { toCsv } from "@ocean/excel";
import { getStorage, keys } from "@ocean/storage";
import { AppError, fromIsoDate, newId } from "@ocean/shared";
import { QUEUES } from "@ocean/delivery";
import { audit, orgId, requirePermission, type Page, type ServiceContext } from "./core";
import { enqueue } from "./queue";

export async function listReports(ctx: ServiceContext, q: { page: number; pageSize: number; includeArchived?: boolean }): Promise<Page<unknown>> {
  requirePermission(ctx, "finance.read");
  const where: Prisma.FinancialReportWhereInput = { organizationId: orgId(ctx), ...(q.includeArchived ? {} : { status: { not: "ARCHIVED" } }) };
  const [total, rows] = await prisma.$transaction([
    prisma.financialReport.count({ where }),
    prisma.financialReport.findMany({ where, orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }], skip: (q.page - 1) * q.pageSize, take: q.pageSize }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows };
}

export async function getReport(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "finance.read");
  const r = await prisma.financialReport.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!r) throw AppError.notFound("Report");
  const sourceWhere: Prisma.FinancialReportRowWhereInput = r.kind === "IMPORTED"
    ? { reportId: r.id }
    : { organizationId: r.organizationId, reportingPeriod: { gte: r.periodStart, lte: r.periodEnd }, report: { kind: "IMPORTED", status: { not: "ARCHIVED" } } };
  const [byCurrency, byStore, byTerritory, sample] = await Promise.all([
    prisma.financialReportRow.groupBy({ by: ["currency"], where: sourceWhere, _sum: { netRoyalty: true, grossRoyalty: true, deductions: true, units: true }, _count: true }),
    prisma.financialReportRow.groupBy({ by: ["store", "currency"], where: sourceWhere, _sum: { netRoyalty: true }, orderBy: { _sum: { netRoyalty: "desc" } }, take: 15 }),
    prisma.financialReportRow.groupBy({ by: ["territory", "currency"], where: sourceWhere, _sum: { netRoyalty: true }, orderBy: { _sum: { netRoyalty: "desc" } }, take: 15 }),
    prisma.financialReportRow.findMany({ where: sourceWhere, orderBy: { id: "asc" }, take: 50 }),
  ]);
  return { report: r, byCurrency, byStore, byTerritory, sample: sample.map((s) => ({ ...s, id: s.id.toString() })) };
}

export async function archiveReport(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "finance.import");
  const r = await prisma.financialReport.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!r) throw AppError.notFound("Report");
  await prisma.financialReport.update({ where: { id }, data: { status: "ARCHIVED", archivedAt: new Date() } });
  await audit(ctx, { action: "finance.report_archive", resourceType: "financial_report", resourceId: id });
}

const monthStart = (ym: string) => fromIsoDate(`${ym}-01`)!;
const monthEnd = (ym: string) => {
  const d = monthStart(ym);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
};

const GROUPING: Record<string, (keyof Prisma.FinancialReportRowGroupByOutputType)[]> = {
  FULL_CATALOG: ["labelName", "artistName", "releaseTitle", "trackTitle", "upc", "isrc", "store", "territory"],
  PER_LABEL: ["labelName"],
  PER_ARTIST: ["artistName"],
  PER_RELEASE: ["releaseTitle", "upc"],
  PER_TRACK: ["trackTitle", "isrc"],
  PER_STORE: ["store"],
  PER_TERRITORY: ["territory"],
};

/** Fields a report can be restricted to (Believe "Label seç", "Sanatçı seç", …). */
export const REPORT_FILTER_FIELDS = ["labelName", "artistName", "releaseTitle", "trackTitle", "store", "territory"] as const;
export type ReportFilterField = (typeof REPORT_FILTER_FIELDS)[number];
type ReportFilter = { field: ReportFilterField; values: string[] };

const monthsBetween = (a: string, b: string) => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7)) + 1;

/** Distinct non-empty values of one field in the imported rows of a period (for the report filter picker). */
export async function reportFilterValues(ctx: ServiceContext, q: { field: string; periodStart: string; periodEnd: string; q?: string }) {
  requirePermission(ctx, "finance.read");
  if (!(REPORT_FILTER_FIELDS as readonly string[]).includes(q.field)) throw AppError.validation("Unknown field.");
  if (!/^\d{4}-\d{2}$/.test(q.periodStart) || !/^\d{4}-\d{2}$/.test(q.periodEnd)) throw AppError.validation("Invalid period.");
  const field = q.field as ReportFilterField;
  const search = q.q?.trim().slice(0, 100);
  const rows = await prisma.financialReportRow.findMany({
    where: {
      organizationId: orgId(ctx), reportingPeriod: { gte: monthStart(q.periodStart), lte: monthEnd(q.periodEnd) }, report: { kind: "IMPORTED", status: { not: "ARCHIVED" } },
      AND: [{ [field]: { not: "" } }, ...(search ? [{ [field]: { contains: search, mode: "insensitive" } }] : [])],
    } as Prisma.FinancialReportRowWhereInput,
    distinct: [field], select: { [field]: true }, orderBy: { [field]: "asc" }, take: 100,
  } as never) as unknown as Record<string, string | null>[];
  return { values: rows.map((r) => r[field]).filter((v): v is string => !!v) };
}

export async function requestReport(ctx: ServiceContext, input: { periodStart: string; periodEnd: string; reportType: string; labelId?: string | null; groupBy?: string[]; scope?: string; filter?: ReportFilter }) {
  requirePermission(ctx, "finance.export");
  if (input.periodEnd < input.periodStart) throw AppError.validation("The end month must not be before the start month.");
  if (monthsBetween(input.periodStart, input.periodEnd) > 3) throw AppError.validation("The period can be at most 3 months.");
  const available = await prisma.financialReportRow.count({ where: { organizationId: orgId(ctx), reportingPeriod: { gte: monthStart(input.periodStart), lte: monthEnd(input.periodEnd) }, report: { kind: "IMPORTED", status: { not: "ARCHIVED" } } } });
  if (available === 0) throw new AppError("no_financial_data", "There are no imported financial records for this period. Import a report first.", 422);
  const r = await prisma.financialReport.create({
    data: {
      organizationId: orgId(ctx), kind: "GENERATED", reportType: input.reportType, periodStart: monthStart(input.periodStart), periodEnd: monthEnd(input.periodEnd),
      source: "Generated from imported records", status: "PROCESSING", createdById: ctx.scope.userId, params: { labelId: input.labelId ?? null, groupBy: input.groupBy ?? null, scope: input.scope ?? null, filter: input.filter ?? null },
    },
  });
  await audit(ctx, { action: "finance.report_generate", resourceType: "financial_report", resourceId: r.id, after: input });
  await enqueue(QUEUES.reports, "generate", { reportId: r.id, organizationId: orgId(ctx) });
  return r;
}

/** WORKER: aggregates real imported rows per currency into a CSV. */
export async function generateReport(reportId: string) {
  const r = await prisma.financialReport.findUnique({ where: { id: reportId } });
  if (!r || r.status !== "PROCESSING") return;
  try {
    const params = (r.params ?? {}) as { labelId?: string | null; groupBy?: string[] | null; scope?: string | null; filter?: ReportFilter | null };
    const filter = params.filter && (REPORT_FILTER_FIELDS as readonly string[]).includes(params.filter.field) && params.filter.values?.length ? params.filter : null;
    const by = (r.reportType === "CUSTOM" ? (params.groupBy?.length ? params.groupBy : ["store"]) : GROUPING[r.reportType] ?? ["store"]) as (keyof Prisma.FinancialReportRowGroupByOutputType)[];
    const where: Prisma.FinancialReportRowWhereInput = {
      organizationId: r.organizationId, reportingPeriod: { gte: r.periodStart, lte: r.periodEnd }, report: { kind: "IMPORTED", status: { not: "ARCHIVED" } },
      ...(params.labelId ? { labelId: params.labelId } : {}),
      ...(filter ? { [filter.field]: { in: filter.values } } : {}),
    };
    const groups = await prisma.financialReportRow.groupBy({
      by: [...by, "currency"] as Prisma.FinancialReportRowScalarFieldEnum[], where,
      _sum: { units: true, grossRoyalty: true, deductions: true, netRoyalty: true }, orderBy: [{ currency: "asc" }],
    } as never) as unknown as (Record<string, string> & { _sum: { units: bigint | null; grossRoyalty: Prisma.Decimal | null; deductions: Prisma.Decimal | null; netRoyalty: Prisma.Decimal | null } })[];
    const headers = [...by.map(String), "currency", "units", "gross_royalty", "deductions", "net_royalty"];
    const totals = new Map<string, Decimal>();
    const rows = groups.map((g) => {
      const net = new Decimal(g._sum.netRoyalty?.toString() ?? "0");
      totals.set(g.currency, (totals.get(g.currency) ?? new Decimal(0)).plus(net));
      return [...by.map((k) => g[k as string] ?? ""), g.currency, (g._sum.units ?? 0n).toString(), g._sum.grossRoyalty?.toString() ?? "0", g._sum.deductions?.toString() ?? "0", net.toFixed(8)];
    });
    const csv = toCsv(headers, rows);
    const key = keys.report(r.organizationId, r.id, "csv");
    await getStorage().put(key, Buffer.from(`﻿${csv}`, "utf8"), undefined, "text/csv");
    const single = totals.size === 1 ? [...totals.entries()][0]! : null;
    await prisma.financialReport.update({
      where: { id: r.id },
      data: { status: "READY", generatedKey: key, rowCount: rows.length, currency: single?.[0] ?? null, totalNet: single ? new Prisma.Decimal(single[1].toFixed(8)) : null, params: { ...params, totals: Object.fromEntries([...totals].map(([c, v]) => [c, v.toFixed(8)])) } },
    });
  } catch (e) {
    await prisma.financialReport.update({ where: { id: r.id }, data: { status: "FAILED", error: (e as Error).message } });
  }
}

// ───────────────────────────── Revenue splits ─────────────────────────────

export function splitTotals(members: { percentage: string }[]) {
  const total = members.reduce((s, m) => s.plus(new Decimal(m.percentage)), new Decimal(0));
  return { total: total.toFixed(6), remaining: new Decimal(100).minus(total).toFixed(6), exceeds: total.greaterThan(100), complete: total.equals(100) };
}

export async function listSplits(ctx: ServiceContext, q: { level?: string; status?: string; page: number; pageSize: number }): Promise<Page<unknown>> {
  requirePermission(ctx, "finance.read");
  const where: Prisma.RoyaltySplitWhereInput = { organizationId: orgId(ctx), ...(q.level ? { level: q.level as "LABEL" } : {}), ...(q.status ? { status: q.status as "APPROVED" } : { status: { not: "SUPERSEDED" } }) };
  const [total, rows] = await prisma.$transaction([
    prisma.royaltySplit.count({ where }),
    prisma.royaltySplit.findMany({ where, orderBy: { createdAt: "desc" }, skip: (q.page - 1) * q.pageSize, take: q.pageSize, include: { members: true, label: { select: { name: true } }, release: { select: { title: true } }, track: { select: { title: true } } } }),
  ]);
  return { total, page: q.page, pageSize: q.pageSize, rows: rows.map((r) => ({ ...r, totals: splitTotals(r.members.map((m) => ({ percentage: m.percentage.toString() }))) })) };
}

type SplitInput = {
  level: "LABEL" | "RELEASE" | "TRACK" | "CONTRACT"; labelId?: string | null; releaseId?: string | null; trackId?: string | null; contractReference: string;
  revenueScope: string; effectiveFrom: string; effectiveTo?: string | null; note: string;
  members: { recipientType: "LABEL" | "ARTIST" | "CONTRIBUTOR" | "OTHER"; recipientName: string; artistId?: string | null; contributorId?: string | null; percentage: string }[];
};

async function checkSplitTargets(ctx: ServiceContext, input: SplitInput) {
  if (input.level === "LABEL" && !input.labelId) throw AppError.validation("Select a label.");
  if (input.level === "RELEASE" && !input.releaseId) throw AppError.validation("Select a release.");
  if (input.level === "TRACK" && !input.trackId) throw AppError.validation("Select a track.");
  if (input.level === "CONTRACT" && !input.contractReference) throw AppError.validation("Enter a contract reference.");
  if (input.labelId && !(await prisma.label.findFirst({ where: { id: input.labelId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Label");
  if (input.releaseId && !(await prisma.release.findFirst({ where: { id: input.releaseId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Release");
  if (input.trackId && !(await prisma.track.findFirst({ where: { id: input.trackId, organizationId: orgId(ctx) } }))) throw AppError.notFound("Track");
  if (input.effectiveTo && input.effectiveTo < input.effectiveFrom) throw AppError.validation("End date must be after the effective date.");
  const t = splitTotals(input.members);
  if (t.exceeds) throw AppError.validation(`The split totals ${t.total}% — it must not exceed 100%.`);
}

/** Creates a draft split, or a new revision of an existing split (history is kept). */
export async function saveSplit(ctx: ServiceContext, previousId: string | null, input: SplitInput) {
  requirePermission(ctx, "finance.splits");
  await checkSplitTargets(ctx, input);
  return prisma.$transaction(async (tx) => {
    const prev = previousId ? await tx.royaltySplit.findFirst({ where: { id: previousId, organizationId: orgId(ctx) }, include: { members: true } }) : null;
    if (previousId && !prev) throw AppError.notFound("Split");
    if (prev && prev.status === "DRAFT") {
      await tx.royaltySplitMember.deleteMany({ where: { splitId: prev.id } });
      const s = await tx.royaltySplit.update({
        where: { id: prev.id },
        data: {
          level: input.level, labelId: input.labelId ?? null, releaseId: input.releaseId ?? null, trackId: input.trackId ?? null, contractReference: input.contractReference,
          revenueScope: input.revenueScope, effectiveFrom: fromIsoDate(input.effectiveFrom)!, effectiveTo: fromIsoDate(input.effectiveTo ?? null), note: input.note,
          members: { create: input.members.map((m) => ({ ...m, artistId: m.artistId ?? null, contributorId: m.contributorId ?? null, percentage: new Prisma.Decimal(m.percentage) })) },
        },
      });
      await audit(ctx, { action: "finance.split_update", resourceType: "royalty_split", resourceId: s.id, before: prev, after: input }, tx);
      return s;
    }
    const s = await tx.royaltySplit.create({
      data: {
        organizationId: orgId(ctx), level: input.level, labelId: input.labelId ?? null, releaseId: input.releaseId ?? null, trackId: input.trackId ?? null,
        contractReference: input.contractReference, revenueScope: input.revenueScope, effectiveFrom: fromIsoDate(input.effectiveFrom)!,
        effectiveTo: fromIsoDate(input.effectiveTo ?? null), note: input.note, status: "DRAFT", revision: (prev?.revision ?? 0) + 1,
        previousRevisionId: prev?.id ?? null, createdById: ctx.scope.userId,
        members: { create: input.members.map((m) => ({ ...m, artistId: m.artistId ?? null, contributorId: m.contributorId ?? null, percentage: new Prisma.Decimal(m.percentage) })) },
      },
    });
    await audit(ctx, { action: prev ? "finance.split_revision" : "finance.split_create", resourceType: "royalty_split", resourceId: s.id, before: prev ?? undefined, after: input }, tx);
    return s;
  });
}

/** Approval: an existing approved revision is superseded; finalized statements keep their frozen copy. */
export async function approveSplit(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "finance.splits");
  await prisma.$transaction(async (tx) => {
    const s = await tx.royaltySplit.findFirst({ where: { id, organizationId: orgId(ctx) }, include: { members: true } });
    if (!s) throw AppError.notFound("Split");
    if (s.status !== "DRAFT") throw AppError.conflict("Only draft splits can be approved.", "bad_state");
    const t = splitTotals(s.members.map((m) => ({ percentage: m.percentage.toString() })));
    if (t.exceeds) throw AppError.validation("Split exceeds 100%.");
    if (s.previousRevisionId) await tx.royaltySplit.update({ where: { id: s.previousRevisionId }, data: { status: "SUPERSEDED" } });
    await tx.royaltySplit.update({ where: { id }, data: { status: "APPROVED", approvedById: ctx.scope.userId, approvedAt: new Date() } });
    await audit(ctx, { action: "finance.split_approve", resourceType: "royalty_split", resourceId: id, after: { total: t.total, unallocated: t.remaining } }, tx);
  });
}

/**
 * Proposes a default split (e.g. label/artist 50/50) for a label. Only creates
 * a DRAFT — it never replaces an existing approved contract split.
 */
export async function proposeDefaultSplit(ctx: ServiceContext, labelId: string, artistShare = "50") {
  requirePermission(ctx, "finance.splits");
  const label = await prisma.label.findFirst({ where: { id: labelId, organizationId: orgId(ctx) } });
  if (!label) throw AppError.notFound("Label");
  const labelShare = new Decimal(100).minus(artistShare).toFixed(6);
  return saveSplit(ctx, null, {
    level: "LABEL", labelId, contractReference: "", revenueScope: "ALL", effectiveFrom: new Date().toISOString().slice(0, 10), note: "Proposed default split — review before approval.",
    members: [{ recipientType: "LABEL", recipientName: label.name, percentage: labelShare }, { recipientType: "ARTIST", recipientName: "Artist (assign)", percentage: new Decimal(artistShare).toFixed(6) }],
  });
}

// ───────────────────────────── Statements ─────────────────────────────

export async function listStatements(ctx: ServiceContext, page = 1) {
  requirePermission(ctx, "finance.read");
  const where: Prisma.RoyaltyStatementWhereInput = { organizationId: orgId(ctx), ...(ctx.scope.artistIds ? { artistId: { in: ctx.scope.artistIds } } : {}) };
  const [rows, total] = await Promise.all([
    prisma.royaltyStatement.findMany({ where, orderBy: { periodStart: "desc" }, skip: (page - 1) * 25, take: 25 }),
    prisma.royaltyStatement.count({ where }),
  ]);
  return { rows, total, page, pageSize: 25 };
}

/**
 * Builds DRAFT statements from imported rows and APPROVED release/track splits
 * effective in the period. The split and line detail is frozen into the
 * statement; later split changes never alter a finalized statement.
 */
export async function generateStatements(ctx: ServiceContext, input: { periodStart: string; periodEnd: string }) {
  requirePermission(ctx, "finance.export");
  const start = monthStart(input.periodStart), end = monthEnd(input.periodEnd);
  const splits = await prisma.royaltySplit.findMany({
    where: { organizationId: orgId(ctx), status: "APPROVED", level: { in: ["RELEASE", "TRACK"] }, effectiveFrom: { lte: end }, OR: [{ effectiveTo: null }, { effectiveTo: { gte: start } }] },
    include: { members: true },
  });
  if (!splits.length) throw new AppError("no_splits", "No approved release or track splits are effective in this period.", 422);
  type Rec = { type: string; name: string; artistId: string | null; perCurrency: Map<string, Decimal>; lines: Record<string, unknown>[] };
  const recipients = new Map<string, Rec>();
  for (const s of splits) {
    const rows = await prisma.financialReportRow.groupBy({
      by: ["currency"], where: { organizationId: orgId(ctx), reportingPeriod: { gte: start, lte: end }, report: { kind: "IMPORTED", status: { not: "ARCHIVED" } }, ...(s.trackId ? { trackId: s.trackId } : { releaseId: s.releaseId }) },
      _sum: { netRoyalty: true },
    });
    for (const r of rows) {
      const net = new Decimal(r._sum.netRoyalty?.toString() ?? "0");
      for (const m of s.members) {
        const key = `${m.recipientType}|${m.artistId ?? m.recipientName}`;
        const rec: Rec = recipients.get(key) ?? { type: m.recipientType, name: m.recipientName, artistId: m.artistId, perCurrency: new Map(), lines: [] };
        const amount = net.times(m.percentage.toString()).dividedBy(100).toDecimalPlaces(8, Decimal.ROUND_HALF_EVEN);
        rec.perCurrency.set(r.currency, (rec.perCurrency.get(r.currency) ?? new Decimal(0)).plus(amount));
        rec.lines.push({ splitId: s.id, revision: s.revision, level: s.level, releaseId: s.releaseId, trackId: s.trackId, currency: r.currency, net: net.toFixed(8), percentage: m.percentage.toString(), amount: amount.toFixed(8) });
        recipients.set(key, rec);
      }
    }
  }
  let created = 0;
  for (const rec of recipients.values()) {
    for (const [currency, amount] of rec.perCurrency) {
      await prisma.royaltyStatement.create({
        data: {
          organizationId: orgId(ctx), recipientType: rec.type as "ARTIST", recipientName: rec.name, artistId: rec.artistId, periodStart: start, periodEnd: end, currency,
          grossAmount: new Prisma.Decimal(amount.toFixed(8)), netAmount: new Prisma.Decimal(amount.toFixed(8)), status: "DRAFT",
          detail: { lines: (rec.lines as { currency: string }[]).filter((l) => l.currency === currency) } as Prisma.InputJsonValue, createdById: ctx.scope.userId,
        },
      });
      created++;
    }
  }
  await audit(ctx, { action: "finance.statements_generate", resourceType: "royalty_statement", after: { ...input, created } });
  return { created };
}

export async function finalizeStatement(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "finance.export");
  const s = await prisma.royaltyStatement.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!s) throw AppError.notFound("Statement");
  if (s.status === "FINALIZED") return s;
  const r = await prisma.royaltyStatement.update({ where: { id }, data: { status: "FINALIZED", finalizedAt: new Date(), finalizedById: ctx.scope.userId } });
  await audit(ctx, { action: "finance.statement_finalize", resourceType: "royalty_statement", resourceId: id, after: { netAmount: s.netAmount.toString(), currency: s.currency } });
  return r;
}

export async function exportStatementCsv(ctx: ServiceContext, id: string) {
  requirePermission(ctx, "finance.export");
  const s = await prisma.royaltyStatement.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!s) throw AppError.notFound("Statement");
  const lines = ((s.detail as { lines?: Record<string, string>[] }).lines ?? []);
  await audit(ctx, { action: "finance.export", resourceType: "royalty_statement", resourceId: id });
  return toCsv(["split_id", "revision", "level", "release_id", "track_id", "currency", "net", "percentage", "amount"], lines.map((l) => [l.splitId, l.revision, l.level, l.releaseId, l.trackId, l.currency, l.net, l.percentage, l.amount]));
}

export const _id = newId;
