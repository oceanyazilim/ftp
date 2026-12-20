import Link from "next/link";
import { prisma } from "@ocean/database";
import { listCampaigns } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtDate, fmtMoney } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination } from "@/components/ui/table";
import { CampaignActions, NewCampaignButton } from "@/features/promotion/PromotionClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Release campaigns") };
}

export default async function CampaignsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("promotion.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const [page, releases] = await Promise.all([
    listCampaigns(s.ctx, { ...pageParams(sp), status: sp.status }),
    prisma.release.findMany({ where: { organizationId: s.organization.id, deletedAt: null }, select: { id: true, title: true }, orderBy: { updatedAt: "desc" }, take: 500 }),
  ]);
  const rows = page.rows as { id: string; title: string; platform: string; status: string; startDate: Date | null; endDate: Date | null; budget: { toString(): string } | null; currency: string | null; creativeNotes: string; externalLinks: string[]; releaseId: string | null; release: { id: string; title: string } | null; _count: { assets: number } }[];
  const canManage = permitted(s, "promotion.manage");
  return (
    <div>
      <PageHeader title={t("Release campaigns")} subtitle={t("Internal campaign planning. No external advertising integration is active.")} actions={canManage && <NewCampaignButton releases={releases} />} />
      <div className="mb-3 flex items-center gap-2"><FilterSelect param="status" label="Status" options={["PLANNED", "ACTIVE", "PAUSED", "COMPLETED", "CANCELLED"].map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() }))} /><div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No campaigns")} /></div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>{t("Campaign")}</th><th>{t("Release")}</th><th>{t("Platform")}</th><th>{t("Dates")}</th><th className="text-right">{t("Budget")}</th><th>{t("Assets")}</th><th>{t("Status")}</th><th></th></tr></thead>
          <tbody>{rows.map((c) => (
            <tr key={c.id}>
              <td className="font-medium">{c.title}</td><td>{c.release ? <Link className="link" href={`/catalog/releases/${c.release.id}`}>{c.release.title}</Link> : "—"}</td><td>{c.platform}</td>
              <td className="whitespace-nowrap">{fmtDate(toIsoDate(c.startDate), s.prefs)} – {fmtDate(toIsoDate(c.endDate), s.prefs)}</td>
              <td className="text-right tabular-nums">{c.budget ? fmtMoney(c.budget.toString(), c.currency, s.prefs) : "—"}</td><td>{c._count.assets}</td><td>{t(c.status.toLowerCase())}</td>
              <td>{canManage && <CampaignActions releases={releases} c={{ id: c.id, releaseId: c.releaseId ?? "", title: c.title, platform: c.platform, startDate: toIsoDate(c.startDate) ?? "", endDate: toIsoDate(c.endDate) ?? "", budget: c.budget?.toString() ?? "", currency: c.currency ?? "", creativeNotes: c.creativeNotes, externalLinks: c.externalLinks.join("\n"), status: c.status }} />}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
