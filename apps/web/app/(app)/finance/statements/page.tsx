import { listStatements } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtDate, fmtMoney } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FinalizeButton, StatementsToolbar } from "@/features/finance/FinanceClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Royalty statements") };
}

export default async function StatementsPage({ searchParams }: { searchParams: Promise<{ page?: string }> }) {
  const s = await requirePage("finance.read");
  const t = translator(s.prefs.locale);
  const page = await listStatements(s.ctx, Number((await searchParams).page ?? 1));
  return (
    <div>
      <PageHeader title={t("Royalty statements")} subtitle={t("Calculated from imported royalty rows and APPROVED release/track splits. Finalized statements are frozen.")} actions={permitted(s, "finance.export") && <StatementsToolbar />} />
      {page.rows.length === 0 ? <div className="panel"><EmptyState title={t("No statements")}>{t("Approve release splits and import royalty reports, then generate draft statements.")}</EmptyState></div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>{t("Recipient")}</th><th>{t("Period")}</th><th className="text-right">{t("Net amount")}</th><th>{t("Status")}</th><th>{t("Created")}</th><th></th></tr></thead>
          <tbody>{page.rows.map((r) => (
            <tr key={r.id}>
              <td>{r.recipientName}<div className="text-[12px] text-ink-2">{t(r.recipientType.toLowerCase())}</div></td>
              <td>{fmtDate(toIsoDate(r.periodStart), s.prefs)} – {fmtDate(toIsoDate(r.periodEnd), s.prefs)}</td>
              <td className="text-right tabular-nums">{fmtMoney(r.netAmount.toString(), r.currency, s.prefs)}</td>
              <td className={r.status === "FINALIZED" ? "text-success" : "text-warning"}>{t(r.status.toLowerCase())}</td>
              <td>{fmtDate(r.createdAt, s.prefs)}</td>
              <td className="whitespace-nowrap">{permitted(s, "finance.export") && <><a className="btn btn-sm" href={`/api/finance/statements/${r.id}`}>CSV</a>{r.status === "DRAFT" && <span className="ml-1"><FinalizeButton id={r.id} /></span>}</>}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
    </div>
  );
}
