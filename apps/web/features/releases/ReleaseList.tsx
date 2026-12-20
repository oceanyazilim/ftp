import Link from "next/link";
import { UploadCloud } from "lucide-react";
import { prisma } from "@ocean/database";
import { COUNTRIES, countryName, GENRES } from "@ocean/metadata";
import { listQuerySchema } from "@ocean/validation";
import { allLabels, listReleases, releaseScopeWhere } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/table";
import { ReleaseFilters } from "./ReleaseFilters";
import { ReleasesTable, type ReleaseRow } from "./ReleasesTable";
import { translator } from "@/lib/i18n";

type SP = Record<string, string | string[] | undefined>;

export async function ReleaseList({ searchParams, title, preset, emptyTitle }: { searchParams: SP; title: string; preset?: { status: string }; emptyTitle: string }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const flat = Object.fromEntries(Object.entries(searchParams).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v]).filter(([, v]) => v !== undefined && v !== ""));
  const q = listQuerySchema.parse({ ...flat, ...(preset ?? {}), pageSize: flat.pageSize ?? (s.prefs.tableDensity === "compact" ? "50" : "25") });
  const density = (flat.density as string) ?? s.prefs.tableDensity;
  const [page, labels, artists] = await Promise.all([
    listReleases(s.ctx, q, title === "In review"),
    allLabels(s.ctx),
    prisma.artist.findMany({ where: { organizationId: s.ctx.scope.organizationId, deletedAt: null }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 500 }),
  ]);
  const drafts = await prisma.release.count({ where: { AND: [releaseScopeWhere(s.ctx.scope), { status: { in: ["DRAFT", "VALIDATION_FAILED"] } }] } });
  const tabs = [{ href: "/catalog/releases", label: "All releases", on: !preset }, { href: "/catalog/releases/drafts", label: "Drafts", on: title === "Drafts", count: drafts }, { href: "/catalog/releases/action-required", label: "Action required", on: title === "Action required" }];
  const countries = COUNTRIES.map((c) => ({ code: c, name: countryName(c) }));
  const pending = await prisma.release.count({ where: { ...releaseScopeWhere(s.ctx.scope), status: { not: "ARCHIVED" }, review: { is: { state: "IN_REVIEW" } } } });
  if (title === "In review") tabs[0]!.on = false;
  tabs.splice(2, 0, { href: "/catalog/releases/reviews", label: "In review", on: title === "In review", count: pending });
  const [resultsPre, resultsPost] = t("{count} results").split("{count}");
  return (
    <div>
      <PageHeader
        title={t(title === "Validation" ? title : "My releases")}
        actions={permitted(s, "release.create") && <><Link href="/catalog/releases/bulk" className="btn">{t("Bulk release creation")}</Link><Link href="/catalog/releases/new" className="btn btn-primary"><UploadCloud className="h-4 w-4" />{t("Upload your music")}</Link></>}
      />
      <nav aria-label={t("Releases")} className="mb-6 flex flex-wrap gap-x-6 gap-y-2">
        {tabs.map((x) => (
          <Link key={x.href} href={x.href} aria-current={x.on ? "page" : undefined} className={`flex items-center gap-1.5 border-b-[3px] pb-3 text-[15px] ${x.on ? "border-ink font-bold text-ink" : "border-transparent font-medium text-ink-2 hover:text-ink"}`}>
            {t(x.label)}{x.count ? <span className={`rounded-full px-1.5 py-px text-[12px] font-semibold tabular-nums text-white ${x.on ? "bg-ink" : "bg-ink-3"}`}>{x.count}</span> : null}
          </Link>
        ))}
      </nav>
      <ReleaseFilters labels={labels} artists={artists} partners={[]} genres={GENRES} countries={countries} presetStatus={!!preset} />
      <div className="mb-2 flex items-center justify-between">
        <div className="text-[13px] text-ink-2">{resultsPre}<span className="font-medium text-ink tabular-nums">{page.total.toLocaleString()}</span>{resultsPost}</div>
        <Pagination total={page.total} page={page.page} pageSize={page.pageSize} showDensity density={density} />
      </div>
      <ReleasesTable rows={(page.rows as ReleaseRow[]).map(row => ({ ...row, partner: null, inReview: title === "In review" }))} prefs={s.prefs} density={density} perms={[...s.ctx.scope.permissions]} emptyTitle={t(emptyTitle)} />
      {page.total > page.pageSize && (
        <div className="mt-3 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      )}
    </div>
  );
}
