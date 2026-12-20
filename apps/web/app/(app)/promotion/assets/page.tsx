import { prisma } from "@ocean/database";
import { listPromoAssets } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtBytes, fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/table";
import { PromoAssetActions, PromoUpload } from "@/features/promotion/PromotionClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Promotional assets") };
}

export default async function AssetsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("promotion.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const [page, campaigns] = await Promise.all([listPromoAssets(s.ctx, { ...pageParams(sp), campaignId: sp.campaignId }), prisma.promotionalCampaign.findMany({ where: { organizationId: s.organization.id }, select: { id: true, title: true }, orderBy: { createdAt: "desc" } })]);
  const rows = page.rows as { id: string; title: string; kind: string; mimeType: string; sizeBytes: bigint; createdAt: Date; campaign: { title: string } | null }[];
  return (
    <div>
      <PageHeader title={t("Promotional assets")} subtitle={t("Images, videos and documents for campaigns, stored privately.")} />
      {permitted(s, "promotion.manage") && <PromoUpload campaigns={campaigns} />}
      <div className="mb-2 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No promotional assets")} /></div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>{t("Preview")}</th><th>{t("Title")}</th><th>{t("Type")}</th><th>{t("Campaign")}</th><th className="text-right">{t("Size")}</th><th>{t("Uploaded")}</th><th></th></tr></thead>
          <tbody>{rows.map((a) => (
            <tr key={a.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <td>{a.kind === "IMAGE" ? <img src={`/api/assets/promo/${a.id}`} alt="" className="h-10 w-10 rounded-[3px] border border-line object-cover" /> : <span className="text-[12px] text-ink-3">{t(a.kind.toLowerCase())}</span>}</td>
              <td className="font-medium">{a.title}</td><td>{a.mimeType}</td><td>{a.campaign?.title ?? "—"}</td><td className="text-right">{fmtBytes(Number(a.sizeBytes))}</td><td>{fmtDate(a.createdAt, s.prefs)}</td>
              <td>{permitted(s, "promotion.manage") ? <PromoAssetActions id={a.id} /> : <a className="btn btn-sm" href={`/api/assets/promo/${a.id}?download=1`}>{t("Download")}</a>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
