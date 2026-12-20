import { prisma } from "@ocean/database";
import { allLabels, listSplits } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination } from "@/components/ui/table";
import { SplitActions, SplitsToolbar } from "@/features/finance/FinanceClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Revenue splits") };
}

export default async function SplitsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("finance.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const [page, labels, releases] = await Promise.all([
    listSplits(s.ctx, { ...pageParams(sp), level: sp.level, status: sp.status }), allLabels(s.ctx),
    prisma.release.findMany({ where: { organizationId: s.organization.id, deletedAt: null }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 500 }),
  ]);
  const rows = JSON.parse(JSON.stringify(page.rows)) as { id: string; level: string; status: string; revision: number; labelId: string | null; releaseId: string | null; contractReference: string; revenueScope: string; effectiveFrom: string; effectiveTo: string | null; note: string; members: { recipientType: "LABEL"; recipientName: string; percentage: string }[]; label: { name: string } | null; release: { title: string } | null; totals: { total: string; remaining: string } }[];
  const canEdit = permitted(s, "finance.splits");
  return (
    <div>
      <PageHeader title={t("Revenue splits")} subtitle={t("Revenue splits")} actions={canEdit && <SplitsToolbar labels={labels} releases={releases} />} />
      <div className="mb-3 flex items-center gap-2">
        <FilterSelect param="level" label="Level" options={[{ value: "LABEL", label: "Label" }, { value: "RELEASE", label: "Release" }, { value: "CONTRACT", label: "Contract" }]} />
        <FilterSelect param="status" label="Status" allLabel="Current" options={[{ value: "DRAFT", label: "Draft" }, { value: "APPROVED", label: "Approved" }, { value: "SUPERSEDED", label: "Superseded" }]} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No revenue splits")}>{t("Splits are never created from defaults automatically. Create one per contract.")}</EmptyState></div> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl min-w-[1000px]">
            <thead><tr><th>{t("Scope")}</th><th>{t("Recipients")}</th><th className="text-right">{t("Allocated")}</th><th>{t("Effective")}</th><th>{t("Contract")}</th><th>{t("Status")}</th><th></th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td>{t(r.level.toLowerCase())}: {r.label?.name ?? r.release?.title ?? r.contractReference ?? "—"}<div className="text-[12px] text-ink-2">{t("Revision {n}", { n: r.revision })} · {t(r.revenueScope.toLowerCase())}</div></td>
                <td className="max-w-[360px]">{r.members.map((m) => `${m.recipientName} ${Number(m.percentage)}%`).join(" · ")}</td>
                <td className="text-right tabular-nums">{Number(r.totals.total).toFixed(2)}%{Number(r.totals.remaining) > 0 && <div className="text-[12px] text-warning">{t("{value}% unallocated", { value: Number(r.totals.remaining).toFixed(2) })}</div>}</td>
                <td className="whitespace-nowrap">{fmtDate(toIsoDate(new Date(r.effectiveFrom)), s.prefs)}{r.effectiveTo ? ` – ${fmtDate(toIsoDate(new Date(r.effectiveTo)), s.prefs)}` : ""}</td>
                <td>{r.contractReference || "—"}</td>
                <td className={r.status === "APPROVED" ? "text-success" : r.status === "DRAFT" ? "text-warning" : "text-ink-3"}>{t(r.status.toLowerCase())}</td>
                <td>{canEdit && r.status !== "SUPERSEDED" && <SplitActions split={r} labels={labels} releases={releases} />}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
