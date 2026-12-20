import Link from "next/link";
import { prisma } from "@ocean/database";
import { releaseScopeWhere } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { translator } from "@/lib/i18n";
import { pageParams } from "@/lib/server/api";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination, SearchBox } from "@/components/ui/table";
import { AckPill, ReleaseStatus, DeliveryStatusPill } from "@/components/ui/status";

export async function CatalogSummary({ ownership, params }: { ownership: boolean; params: Record<string, string> }) {
  const s = await requirePage(ownership ? "rights.read" : "delivery.read");
  const t = translator(s.prefs.locale);
  const { page, pageSize } = pageParams(params);
  const q = typeof params.q === "string" ? params.q.trim() : "";
  const where = {
    ...releaseScopeWhere(s.ctx.scope),
    ...(q ? { AND: [{ OR: [{ title: { contains: q, mode: "insensitive" as const } }, { upc: { contains: q } }] }] } : {}),
  };
  const [total, rows] = await Promise.all([
    prisma.release.count({ where }),
    prisma.release.findMany({
      where, skip: (page - 1) * pageSize, take: pageSize, orderBy: [{ updatedAt: "desc" }, { id: "asc" }],
      select: { id: true, title: true, upc: true, status: true, deliveryStatus: true, ackStatus: true,
        copyrightYear: true, copyrightLine: true, phonographicYear: true, phonographicLine: true },
    }),
  ]);
  return <>
    <PageHeader title={t(ownership ? "Ownership" : "Distribution status")}
      subtitle={t(ownership ? "Rights notices declared in release metadata" : "Acceptance does not confirm store publication.")} />
    <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
      <SearchBox placeholder={t("Release title or UPC")} />
      <Pagination page={page} pageSize={pageSize} total={total} />
    </div>
    <div className="panel overflow-x-auto">
      {!rows.length ? <EmptyState title={t("No releases")} /> :
        <table className="tbl">
          <thead><tr><th>{t("Release")}</th><th>UPC</th>
            {ownership ? <><th>℗</th><th>©</th></> : <><th>{t("Status")}</th><th>{t("Delivery")}</th><th>{t("Acknowledgement")}</th></>}
          </tr></thead>
          <tbody>{rows.map(r => (
            <tr key={r.id}>
              <td><Link className="link font-medium" href={"/catalog/releases/" + r.id}>{r.title || t("Untitled release")}</Link></td>
              <td className="mono">{r.upc || "—"}</td>
              {ownership ? <>
                <td>{r.phonographicYear} {r.phonographicLine || "—"}</td>
                <td>{r.copyrightYear} {r.copyrightLine || "—"}</td>
              </> : <>
                <td><ReleaseStatus status={r.status} /></td>
                <td><DeliveryStatusPill status={r.deliveryStatus} /></td>
                <td><AckPill ack={r.ackStatus} /></td>
              </>}
            </tr>
          ))}</tbody>
        </table>}
    </div>
  </>;
}
