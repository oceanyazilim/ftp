import { allLabels, listCatalogTracks } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { TracksTable } from "./TracksTable";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Tracks") };
}

type SP = Record<string, string | string[] | undefined>;

export default async function TracksPage({ searchParams }: { searchParams: Promise<SP> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const raw = await searchParams;
  const sp = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, Array.isArray(v) ? v[0] : v])) as Record<string, string | undefined>;
  const density = sp.density ?? s.prefs.tableDensity;
  const [page, labels] = await Promise.all([
    listCatalogTracks(s.ctx, {
      q: sp.q, missing: sp.missing, audio: sp.audio, labelId: sp.labelId, sort: sp.sort, dir: sp.dir === "asc" ? "asc" : "desc",
      ...pageParams(sp, { pageSize: s.prefs.tableDensity === "compact" ? 50 : 25 }),
    }),
    allLabels(s.ctx),
  ]);
  const filtered = !!(sp.q || sp.missing || sp.audio || sp.labelId);
  const [resultsPre, resultsPost] = t("{count} results").split("{count}");
  return (
    <div>
      <PageHeader title={t("Tracks")} subtitle={t("Every track in the releases you can access. Edit tracks in the release editor.")} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <SearchBox placeholder="Title, artist or ISRC" />
        <FilterSelect param="missing" label="Missing" options={[{ value: "audio", label: "Missing audio" }, { value: "isrc", label: "Missing ISRC" }]} allLabel="Any" />
        <FilterSelect param="audio" label="Audio status" options={[{ value: "MISSING", label: "No audio file" }, { value: "INSPECTING", label: "Inspecting" }, { value: "VALID", label: "Valid" }, { value: "INVALID", label: "Invalid" }]} allLabel="Any" />
        <FilterSelect param="labelId" label="Label" options={labels.map((l) => ({ value: l.id, label: l.name }))} allLabel="All" />
      </div>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <div className="text-[13px] text-ink-2">{resultsPre}<span className="num font-medium text-ink">{page.total.toLocaleString()}</span>{resultsPost}</div>
        <Pagination total={page.total} page={page.page} pageSize={page.pageSize} showDensity density={density} />
      </div>
      <TracksTable rows={page.rows} prefs={s.prefs} density={density} perms={[...s.ctx.scope.permissions]}
        emptyTitle={filtered ? t("No tracks match these filters") : t("No tracks yet")}
        emptyBody={filtered ? t("Adjust the search or filters.") : t("Tracks appear here once they are added to a release.")} />
      {page.total > page.pageSize && <div className="mt-3 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>}
    </div>
  );
}
