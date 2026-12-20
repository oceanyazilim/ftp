import Link from "next/link";
import { Plus } from "lucide-react";
import { listLabels } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { LabelsTable, type LabelRow } from "@/features/catalog/LabelsClient";

export async function generateMetadata() { const t = await cookieT(); return { title: t("Labels") }; }

export default async function LabelsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("label.read");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const page = await listLabels(s.ctx, { q: sp.q, status: sp.status, sort: sp.sort, dir: sp.dir === "asc" ? "asc" : sp.dir === "desc" ? "desc" : undefined, ...pageParams(sp) });
  const rows = JSON.parse(JSON.stringify(page.rows)) as LabelRow[];
  return (
    <div>
      <PageHeader title={t("Labels")} subtitle={t("Labels of {organization}", { organization: s.organization.name })} actions={permitted(s, "label.manage") && s.ctx.scope.labelIds === null && <Link className="btn btn-primary" href="/catalog/labels/new"><Plus className="h-4 w-4" />{t("Add label")}</Link>} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox placeholder={t("Label name or internal identifier")} />
        <FilterSelect param="status" label={t("Status")} options={[{ value: "ACTIVE", label: t("Active") }, { value: "INACTIVE", label: t("Inactive") }]} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      <LabelsTable rows={rows.map(row => ({ ...row, defaultPartner: null }))} prefs={s.prefs} density={s.prefs.tableDensity} empty={<EmptyState title={sp.q ? t("No matching labels") : t("No labels yet")}>{sp.q ? null : t("Create a label before creating releases.")}</EmptyState>} />
    </div>
  );
}
