import { listDeliveries } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { pageParams } from "@/lib/server/api";
import { PageHeader } from "@/components/ui/primitives";
import { Pagination, LinkTabs } from "@/components/ui/table";
import { AutoRefresh } from "@/features/deliveries/AutoRefresh";
import { DeliveryTable, type DeliveryListRow } from "@/features/deliveries/DeliveryTable";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Delivery queue") };
}

export default async function QueuePage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("delivery.read");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const page = await listDeliveries(s.ctx, { ...pageParams(sp), status: "PREPARING,PREPARED,QUEUED,UPLOADING,INTERRUPTED,FAILED" });
  const active = (page.rows as DeliveryListRow[]).some((r) => ["PREPARING", "QUEUED", "UPLOADING"].includes(r.status));
  return (
    <div>
      <PageHeader title={t("Delivery queue")} subtitle={t("Packages being prepared, queued, uploading, interrupted or failed. Nothing is sent without explicit confirmation.")} />
      <LinkTabs active="queue" tabs={[{ key: "queue", label: "Queue", href: "/deliveries/queue" }, { key: "history", label: "History", href: "/deliveries/history" }, { key: "ack", label: "Acknowledgements", href: "/deliveries/acknowledgements" }]} />
      {active && <AutoRefresh seconds={3} />}
      <div className="mb-2 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      <DeliveryTable rows={(page.rows as DeliveryListRow[]).map(row => ({ ...row, partner: { name: "" }, remoteDir: "", errorCode: null }))} prefs={s.prefs} density={s.prefs.tableDensity} emptyTitle={t("The delivery queue is empty")} />
    </div>
  );
}
