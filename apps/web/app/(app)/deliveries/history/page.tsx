import { listDeliveries } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { pageParams } from "@/lib/server/api";
import { PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox, LinkTabs } from "@/components/ui/table";
import { DeliveryTable, type DeliveryListRow } from "@/features/deliveries/DeliveryTable";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Delivery history") };
}

export default async function HistoryPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("delivery.read");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const page = await listDeliveries(s.ctx, { ...pageParams(sp), status: sp.status || undefined, ack: sp.ack || undefined, q: sp.q || undefined });
  return (
    <div>
      <PageHeader title={t("Delivery history")} subtitle={t("Every prepared package and upload attempt, with its real outcome.")} />
      <LinkTabs active="history" tabs={[{ key: "queue", label: "Queue", href: "/deliveries/queue" }, { key: "history", label: "History", href: "/deliveries/history" }, { key: "ack", label: "Acknowledgements", href: "/deliveries/acknowledgements" }]} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox placeholder={t("Release title or UPC")} />
        <FilterSelect param="status" label={t("Status")} options={["PREPARED", "QUEUED", "UPLOADING", "INTERRUPTED", "FAILED", "UPLOADED", "CANCELLED"].map((v) => ({ value: v, label: t(v.charAt(0) + v.slice(1).toLowerCase()) }))} />
        <FilterSelect param="ack" label={t("Acknowledgement")} options={[{ value: "PENDING", label: t("Awaiting") }, { value: "ACCEPTED", label: t("Accepted") }, { value: "REJECTED", label: t("Rejected") }]} />
        <div className="flex-1" />
        <Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      <DeliveryTable rows={(page.rows as DeliveryListRow[]).map(row => ({ ...row, partner: { name: "" }, remoteDir: "", errorCode: null }))} prefs={s.prefs} density={s.prefs.tableDensity} emptyTitle={t("No deliveries yet")} />
    </div>
  );
}
