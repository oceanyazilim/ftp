import Link from "next/link";
import { prisma } from "@ocean/database";
import { requirePage } from "@/lib/server/session";
import { translator } from "@/lib/i18n";
import { fmtMoney } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";

export async function StatementSummary({ view, title }: { view: "overview" | "balances" | "payments"; title: string }) {
  const s = await requirePage("finance.read");
  const { organizationId, artistIds, labelIds } = s.ctx.scope;
  const t = translator(s.prefs.locale);
  const summary = view === "overview";
  const rows = await prisma.royaltyStatement.groupBy({
    by: summary ? ["currency", "status"] : ["recipientType", "recipientName", "artistId", "currency", "status"],
    where: {
      organizationId,
      ...(artistIds !== null || labelIds !== null ? { artistId: { in: artistIds ?? [] } } : {}),
      ...(!summary ? { status: "FINALIZED" } : {}),
      ...(view === "balances" ? { recipientType: "ARTIST" } : {}),
    },
    _sum: { netAmount: true }, _count: { _all: true },
    orderBy: summary ? [{ currency: "asc" }, { status: "asc" }] : [{ recipientName: "asc" }, { currency: "asc" }],
  });
  return <>
    <PageHeader title={t(title)} subtitle={t(summary ? "Statement totals by currency" : "Finalized royalties only. Payments are not tracked here.")}
      actions={<Link href="/finance/statements" className="btn">{t("Statements")}</Link>} />
    <div className="panel">
      {!rows.length ? <EmptyState title={t("No statements")} /> :
        <table className="tbl">
          <thead><tr><th>{t(summary ? "Status" : "Recipient")}</th><th>{t("Currency")}</th><th>{t("Statements")}</th><th className="text-right">{t("Net amount")}</th></tr></thead>
          <tbody>{rows.map((r, i) => (
            <tr key={i}>
              <td>{summary ? t(r.status.toLowerCase()) : r.recipientName}</td>
              <td>{r.currency}</td><td>{r._count._all}</td>
              <td className="text-right tabular-nums">{fmtMoney(r._sum.netAmount?.toString() ?? "0", r.currency, s.prefs)}</td>
            </tr>
          ))}</tbody>
        </table>}
    </div>
  </>;
}
