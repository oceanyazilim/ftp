import { requirePage } from "@/lib/server/session";
import { Banner, PageHeader } from "@/components/ui/primitives";
import { ImportWizard } from "@/features/imports/ImportWizard";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Import analytics") };
}

export default async function AnalyticsImportPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const s = await requirePage("analytics.import");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  return (
    <div className="space-y-4">
      <PageHeader title={t("Import stream report")} subtitle={t("Daily stream exports (.xlsx or .csv) from an authorized source.")} />
      <Banner tone="info">{t("Each record is keyed by source, date, store, territory and ISRC/UPC. Re-importing overlapping data replaces the earlier values — streams are never counted twice. The exact same file cannot be imported twice.")}</Banner>
      <ImportWizard key={sp.job ?? "new"} kind="ANALYTICS" jobId={sp.job} extraOptions={[{ key: "source", label: t("Source"), placeholder: t("CSV"), required: true }, { key: "scope", label: t("Data scope (description)"), placeholder: t("e.g. All stores, daily") }]} />
    </div>
  );
}
