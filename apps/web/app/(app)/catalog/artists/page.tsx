import { COUNTRIES, countryName } from "@ocean/metadata";
import { allLabels, listArtists } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { ArtistCreateButton, ArtistsTable, type ArtistRow } from "@/features/catalog/ArtistsClient";

export async function generateMetadata() { const t = await cookieT(); return { title: t("Artists") }; }

export default async function ArtistsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("artist.read");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const canManage = permitted(s, "artist.manage");
  const [page, labels] = await Promise.all([
    listArtists(s.ctx, { q: sp.q, ...pageParams(sp), sort: sp.sort, dir: sp.dir === "asc" ? "asc" : sp.dir === "desc" ? "desc" : undefined, status: sp.status, labelId: sp.labelId }),
    canManage && permitted(s, "label.read") ? allLabels(s.ctx) : Promise.resolve([]),
  ]);
  const rows = JSON.parse(JSON.stringify(page.rows)) as ArtistRow[];
  return (
    <div>
      <PageHeader title={t("Artists")} subtitle={t("{organization} artist database", { organization: s.organization.name })}
        actions={canManage && <ArtistCreateButton canLegal={permitted(s, "artist.legal_name")} countries={COUNTRIES.map((c) => ({ code: c, name: countryName(c) }))} labels={labels.filter((l) => l.status === "ACTIVE").map((l) => ({ id: l.id, name: l.name }))} />} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox placeholder={t("Name, artist ID, Spotify / Apple Music ID or label")} />
        <FilterSelect param="status" label={t("Status")} options={[{ value: "ACTIVE", label: t("Active") }, { value: "INACTIVE", label: t("Inactive") }]} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      <ArtistsTable rows={rows} prefs={s.prefs} density={s.prefs.tableDensity} canManage={canManage}
        empty={sp.q ? <EmptyState title={t("No matching artists")}>{t("Deal search is not available yet. Try an artist name, ID or label.")}</EmptyState> : <EmptyState title={t("No artists yet")}>{t("Artists are created here or directly while editing a release.")}</EmptyState>} />
    </div>
  );
}
