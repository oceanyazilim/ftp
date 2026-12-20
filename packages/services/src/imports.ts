/**
 * Imports: bulk releases (drafts only — never triggers delivery), analytics
 * reports (re-imports replace, never double count) and financial reports
 * (Decimal arithmetic, currencies never summed together).
 */
import Decimal from "decimal.js";
import { Prisma, prisma } from "@ocean/database";
import { readTabular } from "@ocean/excel";
import { GENRES, isCountry, isValidIsrc, normalizeIsrc, normalizeUpc, upcProblem, WORLDWIDE } from "@ocean/metadata";
import { getStorage, keys } from "@ocean/storage";
import { AppError, fromIsoDate, isIsoDate, newId, sha256Hex } from "@ocean/shared";
import { QUEUES } from "@ocean/delivery";
import { audit, orgId, requirePermission, type ServiceContext } from "./core";
import { enqueue } from "./queue";
import { notifyOrg } from "./notifications";
import { recomputeDerived } from "./releases";

export type ImportKindKey = "BULK_RELEASE" | "ANALYTICS" | "FINANCE";

export const IMPORT_FIELDS: Record<ImportKindKey, { key: string; label: string; required: boolean; aliases: string[] }[]> = {
  BULK_RELEASE: [
    { key: "release_title", label: "Release title", required: true, aliases: ["release title", "release's name", "album", "release"] },
    { key: "release_version", label: "Release version", required: false, aliases: ["version"] },
    { key: "release_type", label: "Release type", required: false, aliases: ["type", "format"] },
    { key: "primary_artist", label: "Primary artist", required: true, aliases: ["artist", "release's artists", "release artist"] },
    { key: "featuring_artist", label: "Featuring artist", required: false, aliases: ["featuring", "feat"] },
    { key: "label", label: "Label", required: true, aliases: ["label name", "label"] },
    { key: "upc", label: "UPC/EAN", required: false, aliases: ["upc", "ean", "barcode"] },
    { key: "catalog_number", label: "Catalog number", required: false, aliases: ["internal catalogue code", "catalog", "cat no"] },
    { key: "original_release_date", label: "Original release date", required: false, aliases: ["original release date", "release date"] },
    { key: "digital_release_date", label: "Digital release date", required: false, aliases: ["digital release date", "sale date"] },
    { key: "primary_genre", label: "Primary genre", required: false, aliases: ["genre"] },
    { key: "copyright_line", label: "Copyright line", required: false, aliases: ["copyright", "c line"] },
    { key: "phonographic_line", label: "Phonographic line", required: false, aliases: ["p line", "phonographic"] },
    { key: "territories", label: "Territories", required: false, aliases: ["available countries", "territories", "countries"] },
    { key: "disc_number", label: "Disc number", required: false, aliases: ["disc", "volume"] },
    { key: "track_number", label: "Track number", required: false, aliases: ["serial track's number in the release", "track number", "track no"] },
    { key: "track_title", label: "Track title", required: true, aliases: ["track's name", "track title", "track"] },
    { key: "track_version", label: "Track version", required: false, aliases: ["track version", "mix"] },
    { key: "track_artist", label: "Track artist", required: false, aliases: ["track's artists", "track artist"] },
    { key: "isrc", label: "ISRC", required: false, aliases: ["isrc"] },
    { key: "composer", label: "Composer", required: false, aliases: ["track's composers", "composer", "composers"] },
    { key: "lyricist", label: "Lyricist", required: false, aliases: ["track's text author", "lyricist", "author"] },
    { key: "producer", label: "Producer", required: false, aliases: ["producer", "producers"] },
    { key: "instrumental", label: "Instrumental (yes/no)", required: false, aliases: ["instrumental"] },
    { key: "explicit", label: "Explicit (yes/no/clean)", required: false, aliases: ["explicit", "parental advisory"] },
    { key: "title_language", label: "Title language (ISO 639-1)", required: false, aliases: ["language", "title language"] },
    { key: "audio_filename", label: "Audio file name", required: false, aliases: ["wav", "audio file", "file"] },
    { key: "artwork_filename", label: "Artwork file name", required: false, aliases: ["artwork", "cover", "image"] },
  ],
  ANALYTICS: [
    { key: "date", label: "Date", required: true, aliases: ["date", "day", "report date"] },
    { key: "store", label: "Store", required: true, aliases: ["store", "dsp", "platform", "service"] },
    { key: "territory", label: "Territory", required: true, aliases: ["territory", "country", "country code"] },
    { key: "isrc", label: "ISRC", required: false, aliases: ["isrc"] },
    { key: "upc", label: "UPC", required: false, aliases: ["upc", "ean"] },
    { key: "streams", label: "Streams", required: true, aliases: ["streams", "plays", "quantity", "units"] },
    { key: "artist", label: "Artist", required: false, aliases: ["artist"] },
    { key: "release_title", label: "Release title", required: false, aliases: ["release", "album", "release title"] },
    { key: "track_title", label: "Track title", required: false, aliases: ["track", "track title", "title"] },
  ],
  FINANCE: [
    { key: "reporting_period", label: "Reporting period (YYYY-MM)", required: true, aliases: ["reporting period", "period", "sales period", "month"] },
    { key: "statement_period", label: "Statement period", required: false, aliases: ["statement period", "statement"] },
    { key: "store", label: "Store", required: false, aliases: ["store", "dsp", "platform", "service"] },
    { key: "territory", label: "Territory", required: false, aliases: ["territory", "country"] },
    { key: "label", label: "Label", required: false, aliases: ["label"] },
    { key: "artist", label: "Artist", required: false, aliases: ["artist"] },
    { key: "release_title", label: "Release title", required: false, aliases: ["release", "album", "release title"] },
    { key: "track_title", label: "Track title", required: false, aliases: ["track", "track title", "title"] },
    { key: "upc", label: "UPC", required: false, aliases: ["upc", "ean"] },
    { key: "isrc", label: "ISRC", required: false, aliases: ["isrc"] },
    { key: "units", label: "Units", required: false, aliases: ["units", "quantity", "streams", "plays"] },
    { key: "revenue_type", label: "Revenue type", required: false, aliases: ["revenue type", "type", "sale type"] },
    { key: "gross_royalty", label: "Gross royalty", required: true, aliases: ["gross", "gross royalty", "gross revenue"] },
    { key: "deductions", label: "Deductions", required: false, aliases: ["deductions", "fees", "commission"] },
    { key: "net_royalty", label: "Net royalty", required: true, aliases: ["net", "net royalty", "net revenue", "royalty"] },
    { key: "currency", label: "Currency (ISO 4217)", required: true, aliases: ["currency", "cur"] },
  ],
};

const PERM: Record<ImportKindKey, "release.create" | "analytics.import" | "finance.import"> = { BULK_RELEASE: "release.create", ANALYTICS: "analytics.import", FINANCE: "finance.import" };

export function suggestMapping(kind: ImportKindKey, headers: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  const norm = (s: string) => s.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
  for (const f of IMPORT_FIELDS[kind]) {
    const h = headers.find((x) => norm(x) === norm(f.label) || f.aliases.includes(norm(x)) || norm(x) === f.key);
    if (h) out[f.key] = h;
  }
  return out;
}

export async function createImport(ctx: ServiceContext, kind: ImportKindKey, filename: string, data: Buffer, options: Record<string, string> = {}) {
  requirePermission(ctx, PERM[kind]);
  if (data.length > Number(process.env.MAX_IMPORT_UPLOAD_MB || 50) * 1024 * 1024) throw new AppError("file_too_large", "The import file is too large.", 413);
  const sha256 = sha256Hex(data);
  if (kind === "ANALYTICS" && (await prisma.analyticsImport.findUnique({ where: { organizationId_fileSha256: { organizationId: orgId(ctx), fileSha256: sha256 } } }))) {
    throw AppError.conflict("This exact file was already imported. Re-importing it would not change the data.", "duplicate_import");
  }
  if (kind === "FINANCE" && (await prisma.financialReport.findUnique({ where: { organizationId_fileSha256: { organizationId: orgId(ctx), fileSha256: sha256 } } }))) {
    throw AppError.conflict("This exact report file was already imported.", "duplicate_import");
  }
  const id = newId();
  const isXlsx = data.subarray(0, 2).toString("latin1") === "PK";
  const key = keys.importFile(orgId(ctx), id, isXlsx ? "xlsx" : "csv");
  await getStorage().put(key, data, data.length);
  const job = await prisma.importJob.create({
    data: { id, organizationId: orgId(ctx), kind, sourceFilename: filename.slice(0, 255), storageKey: key, sha256, createdById: ctx.scope.userId, options },
  });
  await audit(ctx, { action: `import.${kind.toLowerCase()}.upload`, resourceType: "import_job", resourceId: id, after: { filename, sha256 } });
  await enqueue(QUEUES.imports, "parse", { importJobId: id, organizationId: orgId(ctx), phase: "parse" });
  return job;
}

/** WORKER: parse file (formulas never evaluated, zip-bomb guarded) and store raw rows for preview. */
export async function parseImport(importJobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: importJobId } });
  if (!job || job.status !== "UPLOADED") return;
  await prisma.importJob.update({ where: { id: job.id }, data: { status: "PARSING" } });
  try {
    const st = await getStorage().stat(job.storageKey);
    const buf = await getStorage().read(job.storageKey, 0, st!.sizeBytes);
    const sheet = await readTabular(buf, job.sourceFilename, { maxRows: 50000 });
    await prisma.importJobRow.deleteMany({ where: { jobId: job.id } });
    for (let i = 0; i < sheet.rows.length; i += 1000) {
      await prisma.importJobRow.createMany({
        data: sheet.rows.slice(i, i + 1000).map((r) => ({ jobId: job.id, rowNumber: r.rowNumber, status: r.problems.length ? "INVALID" as const : "VALID" as const, data: r.values, issues: r.problems.map((p) => ({ severity: "error", message: p })) })),
      });
    }
    await prisma.importJob.update({
      where: { id: job.id },
      data: { status: "PREVIEW", headers: sheet.headers.filter(Boolean), rowCount: sheet.rows.length, columnMapping: suggestMapping(job.kind as ImportKindKey, sheet.headers), error: sheet.truncated ? "Only the first 50,000 rows were read." : null },
    });
  } catch (e) {
    await prisma.importJob.update({ where: { id: job.id }, data: { status: "FAILED", error: (e as Error).message, finishedAt: new Date() } });
  }
}

export async function getImport(ctx: ServiceContext, id: string, page = 1, status?: string) {
  const job = await prisma.importJob.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!job) throw AppError.notFound("Import");
  requirePermission(ctx, PERM[job.kind as ImportKindKey] ?? "release.create");
  const where: Prisma.ImportJobRowWhereInput = { jobId: id, ...(status ? { status: status as "VALID" } : {}) };
  const [rows, total, counts] = await Promise.all([
    prisma.importJobRow.findMany({ where, orderBy: { rowNumber: "asc" }, skip: (page - 1) * 50, take: 50 }),
    prisma.importJobRow.count({ where }),
    prisma.importJobRow.groupBy({ by: ["status"], where: { jobId: id }, _count: true }),
  ]);
  return { job, rows: rows.map((r) => ({ ...r, id: r.id.toString() })), total, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])), fields: IMPORT_FIELDS[job.kind as ImportKindKey] ?? [] };
}

export async function listImports(ctx: ServiceContext, kind: ImportKindKey, page = 1) {
  requirePermission(ctx, PERM[kind]);
  const [rows, total] = await Promise.all([
    prisma.importJob.findMany({ where: { organizationId: orgId(ctx), kind }, orderBy: { createdAt: "desc" }, skip: (page - 1) * 25, take: 25 }),
    prisma.importJob.count({ where: { organizationId: orgId(ctx), kind } }),
  ]);
  return { rows, total, page, pageSize: 25 };
}

export async function setImportMapping(ctx: ServiceContext, id: string, mapping: Record<string, string>, options: Record<string, unknown> = {}) {
  const job = await prisma.importJob.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!job) throw AppError.notFound("Import");
  requirePermission(ctx, PERM[job.kind as ImportKindKey]);
  if (job.status !== "PREVIEW") throw AppError.conflict("Mapping can only be changed while previewing.", "bad_state");
  const fields = IMPORT_FIELDS[job.kind as ImportKindKey];
  const missing = fields.filter((f) => f.required && !mapping[f.key]);
  if (missing.length) throw AppError.validation(`Map the required columns: ${missing.map((f) => f.label).join(", ")}.`);
  for (const v of Object.values(mapping)) if (v && !job.headers.includes(v)) throw AppError.validation(`Unknown column '${v}'.`);
  await prisma.importJob.update({ where: { id }, data: { columnMapping: mapping, options: { ...(job.options as object), ...options } as Prisma.InputJsonValue } });
  await validateImportRows(id);
  return getImport(ctx, id);
}

export async function commitImport(ctx: ServiceContext, id: string) {
  const job = await prisma.importJob.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!job) throw AppError.notFound("Import");
  requirePermission(ctx, PERM[job.kind as ImportKindKey]);
  if (job.status !== "PREVIEW") throw AppError.conflict("This import was already committed or failed.", "bad_state");
  if (!job.columnMapping) throw AppError.validation("Confirm the column mapping first.");
  await prisma.importJob.update({ where: { id }, data: { status: "IMPORTING" } });
  await audit(ctx, { action: `import.${job.kind.toLowerCase()}.commit`, resourceType: "import_job", resourceId: id });
  await enqueue(QUEUES.imports, "commit", { importJobId: id, organizationId: job.organizationId, phase: "commit" });
}

export async function cancelImport(ctx: ServiceContext, id: string) {
  const job = await prisma.importJob.findFirst({ where: { id, organizationId: orgId(ctx) } });
  if (!job) throw AppError.notFound("Import");
  requirePermission(ctx, PERM[job.kind as ImportKindKey]);
  if (job.status !== "PREVIEW" && job.status !== "UPLOADED") throw AppError.conflict("This import cannot be cancelled now.", "bad_state");
  await prisma.importJob.update({ where: { id }, data: { status: "CANCELLED", finishedAt: new Date() } });
}

// ───────────────────────────── Row validation ─────────────────────────────

const yes = (v: string) => /^(1|y|yes|true|evet|да|x)$/i.test(v.trim());

export function parseDecimal(v: string): Decimal | null {
  let s = v.trim().replace(/\s/g, "");
  if (!s) return null;
  if (s.includes(",") && s.includes(".")) {
    // "1,234.56" or "1.234,56" — take the last separator as the decimal point.
    s = s.lastIndexOf(",") > s.lastIndexOf(".") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/,/g, "");
  } else if (s.includes(",")) s = s.replace(",", ".");
  if (!/^-?\d+(\.\d+)?$/.test(s)) return null;
  return new Decimal(s);
}

export function parsePeriod(v: string): string | null {
  const s = v.trim();
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s) && isIsoDate(s)) return `${s.slice(0, 7)}-01`;
  if (/^\d{2}\/\d{4}$/.test(s)) return `${s.slice(3)}-${s.slice(0, 2)}-01`;
  if (/^\d{6}$/.test(s)) return `${s.slice(0, 4)}-${s.slice(4)}-01`;
  return null;
}

function normDate(v: string): string | null {
  const s = v.trim();
  if (isIsoDate(s)) return s;
  const m = /^(\d{2})[./](\d{2})[./](\d{4})$/.exec(s);
  if (m && isIsoDate(`${m[3]}-${m[2]}-${m[1]}`)) return `${m[3]}-${m[2]}-${m[1]}`;
  return null;
}

export async function validateImportRows(id: string) {
  const job = await prisma.importJob.findUniqueOrThrow({ where: { id } });
  const map = (job.columnMapping ?? {}) as Record<string, string>;
  const get = (row: Record<string, string>, k: string) => (map[k] ? (row[map[k]!] ?? "").trim() : "");
  const rows = await prisma.importJobRow.findMany({ where: { jobId: id }, orderBy: { rowNumber: "asc" } });
  const labels = new Map((await prisma.label.findMany({ where: { organizationId: job.organizationId, deletedAt: null }, select: { id: true, name: true } })).map((l) => [l.name.toLowerCase(), l.id]));
  const seenIsrc = new Map<string, number>();
  const genreSet = new Set(GENRES);
  let valid = 0;
  for (const r of rows) {
    const d = r.data as Record<string, string>;
    const issues: { severity: "error" | "warning"; message: string }[] = [];
    if (job.kind === "BULK_RELEASE") {
      if (!get(d, "release_title")) issues.push({ severity: "error", message: "Release title is empty." });
      if (!get(d, "primary_artist")) issues.push({ severity: "error", message: "Primary artist is empty." });
      if (!get(d, "track_title")) issues.push({ severity: "error", message: "Track title is empty." });
      const label = get(d, "label");
      if (!label) issues.push({ severity: "error", message: "Label is empty." });
      else if (!labels.has(label.toLowerCase())) issues.push({ severity: "error", message: `Label '${label}' does not exist in this organization. Create it first.` });
      const upc = get(d, "upc");
      if (upc) {
        const p = upcProblem(normalizeUpc(upc));
        if (p) issues.push({ severity: "error", message: `UPC '${upc}' is invalid (${p}).` });
        else if (await prisma.release.findFirst({ where: { organizationId: job.organizationId, upc: normalizeUpc(upc), deletedAt: null } })) issues.push({ severity: "warning", message: `UPC ${upc} is already used by another release in this organization.` });
      }
      const isrc = get(d, "isrc");
      if (isrc) {
        const n = normalizeIsrc(isrc);
        if (!isValidIsrc(n)) issues.push({ severity: "error", message: `ISRC '${isrc}' is invalid.` });
        else {
          if (seenIsrc.has(n)) issues.push({ severity: "warning", message: `ISRC ${n} also appears in row ${seenIsrc.get(n)}.` });
          seenIsrc.set(n, r.rowNumber);
          if (await prisma.track.findFirst({ where: { organizationId: job.organizationId, isrc: n, release: { deletedAt: null } } })) issues.push({ severity: "warning", message: `ISRC ${n} is already used in the catalog (allowed for re-releases; please confirm).` });
        }
      }
      for (const k of ["original_release_date", "digital_release_date"]) {
        const v = get(d, k);
        if (v && !normDate(v)) issues.push({ severity: "error", message: `${k.replace(/_/g, " ")} '${v}' is not a valid date.` });
      }
      const genre = get(d, "primary_genre");
      if (genre && !genreSet.has(genre)) issues.push({ severity: "warning", message: `Genre '${genre}' is not in the partner genre list.` });
      const terr = get(d, "territories");
      if (terr) for (const t of terr.split(/[;, ]+/).filter(Boolean)) if (t.toUpperCase() !== WORLDWIDE && !isCountry(t.toUpperCase())) issues.push({ severity: "error", message: `Unknown territory '${t}'.` });
    } else if (job.kind === "ANALYTICS") {
      if (!normDate(get(d, "date"))) issues.push({ severity: "error", message: "Date is missing or invalid." });
      if (!get(d, "store")) issues.push({ severity: "error", message: "Store is empty." });
      const t = get(d, "territory").toUpperCase();
      if (!isCountry(t)) issues.push({ severity: "error", message: `Territory '${t}' is not an ISO country code.` });
      if (!get(d, "isrc") && !get(d, "upc")) issues.push({ severity: "error", message: "Either ISRC or UPC is required." });
      const s = get(d, "streams");
      if (!/^\d+$/.test(s.replace(/[\s,]/g, ""))) issues.push({ severity: "error", message: `Streams '${s}' is not a whole number.` });
    } else {
      if (!parsePeriod(get(d, "reporting_period"))) issues.push({ severity: "error", message: "Reporting period is missing or invalid (use YYYY-MM)." });
      if (!/^[A-Z]{3}$/.test(get(d, "currency").toUpperCase())) issues.push({ severity: "error", message: "Currency must be a 3-letter ISO code." });
      for (const k of ["gross_royalty", "net_royalty"]) if (!parseDecimal(get(d, k))) issues.push({ severity: "error", message: `${k.replace(/_/g, " ")} is not a number.` });
      const ded = get(d, "deductions");
      if (ded && !parseDecimal(ded)) issues.push({ severity: "error", message: "Deductions is not a number." });
      const u = get(d, "units");
      if (u && !/^-?\d+$/.test(u.replace(/[\s,]/g, ""))) issues.push({ severity: "error", message: "Units must be a whole number." });
    }
    const raw = (r.issues as { severity: string; message: string }[]).filter((x) => x.message.includes("formula"));
    const all = [...raw.map((x) => ({ severity: "error" as const, message: x.message })), ...issues];
    const status = all.some((x) => x.severity === "error") ? "INVALID" : "VALID";
    if (status === "VALID") valid++;
    await prisma.importJobRow.update({ where: { id: r.id }, data: { status, issues: all } });
  }
  await prisma.importJob.update({ where: { id }, data: { validCount: valid } });
}

// ───────────────────────────── Commit (worker) ─────────────────────────────

export async function commitImportJob(importJobId: string) {
  const job = await prisma.importJob.findUnique({ where: { id: importJobId } });
  if (!job || job.status !== "IMPORTING") return;
  try {
    await validateImportRows(job.id);
    if (job.kind === "BULK_RELEASE") await commitBulk(job);
    else if (job.kind === "ANALYTICS") await commitAnalytics(job);
    else await commitFinance(job);
    const counts = await prisma.importJobRow.groupBy({ by: ["status"], where: { jobId: job.id }, _count: true });
    const c = Object.fromEntries(counts.map((x) => [x.status, x._count])) as Record<string, number>;
    await prisma.importJob.update({ where: { id: job.id }, data: { status: "COMPLETED", finishedAt: new Date(), successCount: c.IMPORTED ?? 0, failedCount: (c.INVALID ?? 0) + (c.FAILED ?? 0), skippedCount: c.SKIPPED ?? 0 } });
    await notifyOrg(job.organizationId, job.kind === "FINANCE" ? "finance.read" : job.kind === "ANALYTICS" ? "analytics.read" : "release.read", {
      type: job.kind === "FINANCE" ? "finance.imported" : "import.completed", title: `Import completed: ${job.sourceFilename}`,
      body: `${c.IMPORTED ?? 0} imported, ${(c.INVALID ?? 0) + (c.FAILED ?? 0)} failed, ${c.SKIPPED ?? 0} skipped`,
      link: job.kind === "BULK_RELEASE" ? `/catalog/releases/bulk?job=${job.id}` : job.kind === "FINANCE" ? `/finance/import?job=${job.id}` : `/analytics/streams`,
    });
  } catch (e) {
    await prisma.importJob.update({ where: { id: job.id }, data: { status: "FAILED", error: (e as Error).message, finishedAt: new Date() } });
  }
}

type Job = NonNullable<Awaited<ReturnType<typeof prisma.importJob.findUnique>>>;

async function commitBulk(job: Job) {
  const map = (job.columnMapping ?? {}) as Record<string, string>;
  const get = (row: Record<string, string>, k: string) => (map[k] ? (row[map[k]!] ?? "").trim() : "");
  const rows = await prisma.importJobRow.findMany({ where: { jobId: job.id }, orderBy: { rowNumber: "asc" } });
  const labels = new Map((await prisma.label.findMany({ where: { organizationId: job.organizationId, deletedAt: null } })).map((l) => [l.name.toLowerCase(), l]));
  const partner = await prisma.distributionPartner.findFirst({ where: { key: "zvonko-digital" } });
  // Group rows into releases: by UPC when present, else by title + primary artist + label.
  const groups = new Map<string, typeof rows>();
  for (const r of rows) {
    if (r.status !== "VALID") continue;
    const d = r.data as Record<string, string>;
    const k = get(d, "upc") ? `upc:${normalizeUpc(get(d, "upc"))}` : `t:${get(d, "release_title").toLowerCase()}|${get(d, "primary_artist").toLowerCase()}|${get(d, "label").toLowerCase()}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const artistCache = new Map<string, string>();
  const artistId = async (tx: Prisma.TransactionClient, name: string) => {
    const k = name.toLowerCase();
    if (artistCache.has(k)) return artistCache.get(k)!;
    const found = await tx.artist.findFirst({ where: { organizationId: job.organizationId, deletedAt: null, displayName: { equals: name, mode: "insensitive" } } });
    const id = found?.id ?? (await tx.artist.create({ data: { organizationId: job.organizationId, displayName: name } })).id;
    artistCache.set(k, id);
    return id;
  };
  const splitNames = (v: string) => v.split(/[;|]/).map((s) => s.trim()).filter(Boolean);
  for (const [, group] of groups) {
    const first = group[0]!.data as Record<string, string>;
    try {
      const releaseId = await prisma.$transaction(async (tx) => {
        const label = labels.get(get(first, "label").toLowerCase())!;
        const typeRaw = get(first, "release_type").toUpperCase();
        const type = (["SINGLE", "EP", "ALBUM"].includes(typeRaw) ? typeRaw : group.length >= 7 ? "ALBUM" : group.length >= 2 ? "EP" : "SINGLE") as "SINGLE";
        const terr = get(first, "territories").split(/[;, ]+/).filter(Boolean).map((t) => t.toUpperCase());
        const rel = await tx.release.create({
          data: {
            organizationId: job.organizationId, labelId: label.id, partnerId: label.defaultPartnerId ?? partner?.id ?? null, releaseType: type,
            title: get(first, "release_title"), titleVersion: get(first, "release_version"), upc: get(first, "upc") ? normalizeUpc(get(first, "upc")) : null,
            catalogNumber: get(first, "catalog_number"), primaryGenre: get(first, "primary_genre") || label.defaultGenre || "",
            copyrightLine: get(first, "copyright_line") || label.defaultCopyrightLine || "", phonographicLine: get(first, "phonographic_line") || label.defaultPhonographicLine || "",
            originalReleaseDate: fromIsoDate(normDate(get(first, "original_release_date")) ?? undefined), digitalReleaseDate: fromIsoDate(normDate(get(first, "digital_release_date")) ?? undefined),
            titleLanguage: get(first, "title_language"), status: "DRAFT", createdById: job.createdById, updatedById: job.createdById,
            notes: `Imported from ${job.sourceFilename}${get(first, "artwork_filename") ? ` — expected artwork file: ${get(first, "artwork_filename")}` : ""}`,
            territories: { create: [...new Set(terr.length ? terr : label.defaultTerritories)].map((t) => ({ territoryCode: t })) },
          },
        });
        for (const [i, n] of splitNames(get(first, "primary_artist")).entries()) await tx.releaseArtist.create({ data: { releaseId: rel.id, artistId: await artistId(tx, n), role: "PRIMARY", position: i } });
        for (const [i, n] of splitNames(get(first, "featuring_artist")).entries()) await tx.releaseArtist.create({ data: { releaseId: rel.id, artistId: await artistId(tx, n), role: "FEATURING", position: i } });
        const sorted = [...group].sort((a, b) => Number(get(a.data as Record<string, string>, "track_number") || a.rowNumber) - Number(get(b.data as Record<string, string>, "track_number") || b.rowNumber));
        const pos = new Map<number, number>();
        for (const r of sorted) {
          const d = r.data as Record<string, string>;
          const disc = Number(get(d, "disc_number")) || 1;
          const p = (pos.get(disc) ?? 0) + 1;
          pos.set(disc, p);
          const instrumental = yes(get(d, "instrumental"));
          const ex = get(d, "explicit").toLowerCase();
          const track = await tx.track.create({
            data: {
              releaseId: rel.id, organizationId: job.organizationId, discNumber: disc, position: p, title: get(d, "track_title"), titleVersion: get(d, "track_version"),
              isrc: get(d, "isrc") ? normalizeIsrc(get(d, "isrc")) : null, genre: get(d, "primary_genre") || rel.primaryGenre, instrumental,
              explicit: ex === "clean" ? "CLEAN" : yes(ex) ? "EXPLICIT" : "NOT_EXPLICIT", titleLanguage: get(d, "title_language"),
              notes: get(d, "audio_filename") ? `Expected audio file: ${get(d, "audio_filename")}` : "",
            },
          });
          const tArtists = splitNames(get(d, "track_artist") || get(first, "primary_artist"));
          for (const [i, n] of tArtists.entries()) await tx.trackArtist.create({ data: { trackId: track.id, artistId: await artistId(tx, n), role: "PRIMARY", position: i } });
          const roles: [string, string][] = [["COMPOSER", get(d, "composer")], ["LYRICIST", instrumental ? "" : get(d, "lyricist")], ["PRODUCER", get(d, "producer")]];
          for (const [role, value] of roles) {
            for (const [i, n] of [...new Set(splitNames(value))].entries()) {
              const c = (await tx.contributor.findFirst({ where: { organizationId: job.organizationId, name: n, deletedAt: null } })) ?? (await tx.contributor.create({ data: { organizationId: job.organizationId, name: n } }));
              await tx.trackContributor.create({ data: { trackId: track.id, contributorId: c.id, role: role as "COMPOSER", position: i } });
            }
          }
          await tx.importJobRow.update({ where: { id: r.id }, data: { status: "IMPORTED", createdEntityId: track.id } });
        }
        await recomputeDerived(tx, rel.id);
        await audit(null, { action: "release.create", resourceType: "release", resourceId: rel.id, organizationId: job.organizationId, after: { source: "bulk_import", importJobId: job.id, actorId: job.createdById } }, tx);
        return rel.id;
      }, { timeout: 60000 });
      void releaseId;
    } catch (e) {
      await prisma.importJobRow.updateMany({ where: { id: { in: group.map((g) => g.id) } }, data: { status: "FAILED", issues: [{ severity: "error", message: (e as Error).message.slice(0, 500) }] } });
    }
  }
}

async function commitAnalytics(job: Job) {
  const map = (job.columnMapping ?? {}) as Record<string, string>;
  const opts = (job.options ?? {}) as Record<string, string>;
  const source = (opts.source || "manual-import").slice(0, 100);
  const get = (row: Record<string, string>, k: string) => (map[k] ? (row[map[k]!] ?? "").trim() : "");
  const rows = await prisma.importJobRow.findMany({ where: { jobId: job.id, status: "VALID" }, orderBy: { rowNumber: "asc" } });
  if (!rows.length) return;
  const dates = rows.map((r) => normDate(get(r.data as Record<string, string>, "date"))!).sort();
  const imp = await prisma.analyticsImport.create({
    data: { organizationId: job.organizationId, importJobId: job.id, source, periodStart: fromIsoDate(dates[0])!, periodEnd: fromIsoDate(dates[dates.length - 1])!, scope: opts.scope ?? "", fileSha256: job.sha256, rowCount: rows.length, createdById: job.createdById },
  });
  const trackByIsrc = new Map<string, { id: string; releaseId: string; labelId: string | null }>();
  for (const r of rows) {
    const d = r.data as Record<string, string>;
    const isrc = get(d, "isrc") ? normalizeIsrc(get(d, "isrc")) : "";
    const upc = get(d, "upc") ? normalizeUpc(get(d, "upc")) : "";
    let link = isrc ? trackByIsrc.get(isrc) : undefined;
    if (isrc && !link) {
      const t = await prisma.track.findFirst({ where: { organizationId: job.organizationId, isrc }, select: { id: true, releaseId: true, release: { select: { labelId: true } } } });
      if (t) trackByIsrc.set(isrc, (link = { id: t.id, releaseId: t.releaseId, labelId: t.release.labelId }));
    }
    let releaseId = link?.releaseId ?? null;
    if (!releaseId && upc) releaseId = (await prisma.release.findFirst({ where: { organizationId: job.organizationId, upc }, select: { id: true } }))?.id ?? null;
    const streams = BigInt(get(d, "streams").replace(/[\s,]/g, ""));
    const key = { organizationId: job.organizationId, source, date: fromIsoDate(normDate(get(d, "date"))!)!, store: get(d, "store").slice(0, 100), territory: get(d, "territory").toUpperCase(), isrc, upc };
    // UPSERT: overlapping re-imports REPLACE the value — streams are never added twice.
    await prisma.analyticsDailyRecord.upsert({
      where: { organizationId_source_date_store_territory_isrc_upc: key },
      create: { ...key, importId: imp.id, streams, trackId: link?.id ?? null, releaseId, labelId: link?.labelId ?? null, artistName: get(d, "artist"), releaseTitle: get(d, "release_title"), trackTitle: get(d, "track_title") },
      update: { importId: imp.id, streams, trackId: link?.id ?? null, releaseId, labelId: link?.labelId ?? null },
    });
    await prisma.importJobRow.update({ where: { id: r.id }, data: { status: "IMPORTED" } });
  }
  await audit(null, { action: "analytics.import", resourceType: "analytics_import", resourceId: imp.id, organizationId: job.organizationId, after: { rows: rows.length, source, actorId: job.createdById } });
}

async function commitFinance(job: Job) {
  const map = (job.columnMapping ?? {}) as Record<string, string>;
  const opts = (job.options ?? {}) as Record<string, string>;
  const get = (row: Record<string, string>, k: string) => (map[k] ? (row[map[k]!] ?? "").trim() : "");
  const rows = await prisma.importJobRow.findMany({ where: { jobId: job.id, status: "VALID" }, orderBy: { rowNumber: "asc" } });
  if (!rows.length) return;
  const periods = rows.map((r) => parsePeriod(get(r.data as Record<string, string>, "reporting_period"))!).sort();
  const currencies = new Set(rows.map((r) => get(r.data as Record<string, string>, "currency").toUpperCase()));
  let total = new Decimal(0);
  for (const r of rows) total = total.plus(parseDecimal(get(r.data as Record<string, string>, "net_royalty"))!);
  const end = new Date(`${periods[periods.length - 1]}T00:00:00Z`);
  const periodEnd = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0));
  const report = await prisma.financialReport.create({
    data: {
      organizationId: job.organizationId, kind: "IMPORTED", reportType: "IMPORTED_STATEMENT", periodStart: fromIsoDate(periods[0])!, periodEnd,
      statementPeriod: opts.statementPeriod || null,
      // Different currencies are never added together without a verified FX source.
      currency: currencies.size === 1 ? [...currencies][0]! : null, totalNet: currencies.size === 1 ? new Prisma.Decimal(total.toFixed(8)) : null,
      source: (opts.source || job.sourceFilename).slice(0, 200), originalKey: job.storageKey, fileSha256: job.sha256, status: "PROCESSING", createdById: job.createdById,
      params: { importJobId: job.id, currencies: [...currencies] },
    },
  });
  const tracks = new Map<string, { id: string; releaseId: string; labelId: string | null }>();
  for (let i = 0; i < rows.length; i += 500) {
    const batch = rows.slice(i, i + 500);
    const data: Prisma.FinancialReportRowCreateManyInput[] = [];
    for (const r of batch) {
      const d = r.data as Record<string, string>;
      const isrc = get(d, "isrc") ? normalizeIsrc(get(d, "isrc")) : "";
      let link = isrc ? tracks.get(isrc) : undefined;
      if (isrc && !link) {
        const t = await prisma.track.findFirst({ where: { organizationId: job.organizationId, isrc }, select: { id: true, releaseId: true, release: { select: { labelId: true } } } });
        if (t) tracks.set(isrc, (link = { id: t.id, releaseId: t.releaseId, labelId: t.release.labelId }));
      }
      const gross = parseDecimal(get(d, "gross_royalty"))!;
      const net = parseDecimal(get(d, "net_royalty"))!;
      const ded = parseDecimal(get(d, "deductions")) ?? gross.minus(net);
      data.push({
        reportId: report.id, organizationId: job.organizationId, reportingPeriod: fromIsoDate(parsePeriod(get(d, "reporting_period"))!)!,
        statementPeriod: get(d, "statement_period") || opts.statementPeriod || "", store: get(d, "store"), territory: get(d, "territory").toUpperCase().slice(0, 10),
        labelName: get(d, "label"), labelId: link?.labelId ?? null, artistName: get(d, "artist"), releaseTitle: get(d, "release_title"), trackTitle: get(d, "track_title"),
        upc: get(d, "upc") ? normalizeUpc(get(d, "upc")) : "", isrc, releaseId: link?.releaseId ?? null, trackId: link?.id ?? null,
        units: BigInt((get(d, "units") || "0").replace(/[\s,]/g, "")), revenueType: get(d, "revenue_type"),
        grossRoyalty: new Prisma.Decimal(gross.toFixed(8)), deductions: new Prisma.Decimal(ded.toFixed(8)), netRoyalty: new Prisma.Decimal(net.toFixed(8)),
        currency: get(d, "currency").toUpperCase(), sourceReport: job.sourceFilename.slice(0, 200),
      });
    }
    await prisma.financialReportRow.createMany({ data });
    await prisma.importJobRow.updateMany({ where: { id: { in: batch.map((b) => b.id) } }, data: { status: "IMPORTED" } });
  }
  await prisma.financialReport.update({ where: { id: report.id }, data: { status: "READY", rowCount: rows.length } });
  await audit(null, { action: "finance.import", resourceType: "financial_report", resourceId: report.id, organizationId: job.organizationId, after: { rows: rows.length, currencies: [...currencies], actorId: job.createdById } });
}
