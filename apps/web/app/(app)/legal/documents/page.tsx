import Link from "next/link";
import { listDocuments } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtBytes, fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { DocumentActions, DocumentUpload } from "@/features/legal/LegalClients";
import { legalRefs } from "@/features/legal/refs";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Documents") };
}

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("documents.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const page = await listDocuments(s.ctx, { ...pageParams(sp), category: sp.category, q: sp.q });
  const rows = page.rows as { id: string; title: string; category: string; originalFilename: string; sizeBytes: bigint; createdAt: Date; effectiveDate: Date | null; release: { id: string; title: string } | null }[];
  const canManage = permitted(s, "documents.manage");
  return (
    <div>
      <PageHeader title={t("Documents")} subtitle={t("Contracts, licenses and evidence in private storage.")} actions={canManage && <DocumentUpload releases={(await legalRefs(s.ctx)).releases} />} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox placeholder={t("Title")} />
        <FilterSelect param="category" label="Category" options={[["CONTRACT", "Contract"], ["LICENSE", "License"], ["LABEL_COPY", "Label copy"], ["RIGHTS_EVIDENCE", "Rights evidence"], ["INVOICE", "Invoice"], ["OTHER", "Other"]].map(([value, label]) => ({ value, label }))} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No documents")} /></div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>{t("Title")}</th><th>{t("Category")}</th><th>{t("Release")}</th><th>{t("File")}</th><th className="text-right">{t("Size")}</th><th>{t("Uploaded")}</th><th></th></tr></thead>
          <tbody>{rows.map((d) => (
            <tr key={d.id} className="[&>td]:h-12"><td className="font-medium">{d.title}</td><td>{t(d.category.replace("_", " ").toLowerCase())}</td><td>{d.release ? <Link className="link" href={`/catalog/releases/${d.release.id}`}>{d.release.title}</Link> : "—"}</td>
              <td className="max-w-[220px] truncate text-ink-2">{d.originalFilename}</td><td className="text-right">{fmtBytes(Number(d.sizeBytes))}</td><td>{fmtDate(d.createdAt, s.prefs)}{d.effectiveDate ? ` · ${t("eff. {date}", { date: fmtDate(toIsoDate(d.effectiveDate), s.prefs) })}` : ""}</td>
              <td>{canManage ? <DocumentActions id={d.id} /> : <a className="btn btn-sm" href={`/api/assets/legal/${d.id}?download=1`}>{t("Download")}</a>}</td></tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
