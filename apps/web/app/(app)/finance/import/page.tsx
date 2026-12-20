import Link from "next/link";
import { requirePage } from "@/lib/server/session";
import { Banner, PageHeader } from "@/components/ui/primitives";
import { ImportWizard } from "@/features/imports/ImportWizard";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Import reports") };
}

export default async function FinanceImportPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const s = await requirePage("finance.import");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <PageHeader title={t("Import financial reports")} subtitle={t("XLSX / CSV")} />
      <Banner tone="info">{t("Amounts are stored as exact decimals. Reporting period and statement period are kept separately. The same file cannot be imported twice. Amounts in different currencies are never added together.")}</Banner>
      <ImportWizard key={sp.job ?? "new"} kind="FINANCE" jobId={sp.job} extraOptions={[{ key: "source", label: t("Source"), placeholder: t("CSV"), required: true }, { key: "statementPeriod", label: t("Statement period"), placeholder: t("e.g. 2026-Q1") }]} onCompletedHint={<Link className="link" href="/finance/reports">{t("Open financial reports")}</Link>} />
    </div>
  );
}
