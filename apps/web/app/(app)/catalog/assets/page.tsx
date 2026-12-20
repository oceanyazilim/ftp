import { listCatalogAssets } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { AssetsTable } from "./AssetsTable";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Assets") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function AssetsPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const raw = await searchParams;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const density = sp.density ?? s.prefs.tableDensity;
  const page = await listCatalogAssets(s.ctx, {
    q: sp.q, type: sp.type, status: sp.status, versions: sp.versions,
    ...pageParams(sp, { pageSize: s.prefs.tableDensity === "compact" ? 50 : 25 }),
  });
  const filtered = !!(sp.q || sp.type || sp.status || sp.versions);
  const [resultsPre, resultsPost] = t("{count} results").split("{count}");
  return (
    <div>
      <PageHeader title={t("Assets")} subtitle={t("Artwork, audio and documents attached to releases you can access. Files are uploaded in the release editor.")} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox placeholder="File name" />
        <FilterSelect param="type" label="Type" options={[{ value: "artwork", label: "Artwork" }, { value: "audio", label: "Audio" }, { value: "document", label: "Document" }]} allLabel="All" />
        <FilterSelect param="status" label="Inspection" options={[{ value: "UPLOADED", label: "Awaiting inspection" }, { value: "INSPECTING", label: "Inspecting" }, { value: "VALID", label: "Valid" }, { value: "INVALID", label: "Invalid" }]} allLabel="Any" />
        <FilterSelect param="versions" label="Versions" options={[{ value: "all", label: "Include replaced files" }]} allLabel="Current files" />
      </div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] text-ink-2">{resultsPre}<span className="num font-medium text-ink">{page.total.toLocaleString()}</span>{resultsPost}</div>
        <Pagination total={page.total} page={page.page} pageSize={page.pageSize} showDensity density={density} />
      </div>
      <AssetsTable rows={page.rows} prefs={s.prefs} density={density} perms={[...s.ctx.scope.permissions]}
        emptyTitle={filtered ? t("No files match these filters") : t("No files yet")}
        emptyBody={filtered ? t("Adjust the search or filters.") : t("Artwork and audio appear here once they are uploaded in the release editor.")} />
      {page.total > page.pageSize && <div className="mt-3 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>}
    </div>
  );
}
