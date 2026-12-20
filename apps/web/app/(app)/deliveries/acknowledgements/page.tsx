import { listDeliveries } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { pageParams } from "@/lib/server/api";
import { Banner, PageHeader } from "@/components/ui/primitives";
import { LinkTabs, Pagination } from "@/components/ui/table";
import { DeliveryTable, type DeliveryListRow } from "@/features/deliveries/DeliveryTable";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Acknowledgements") };
}

export default async function AckPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("delivery.read");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const tab = sp.tab ?? "PENDING";
  const page = await listDeliveries(s.ctx, { ...pageParams(sp), status: "UPLOADED", ack: tab });
  return (
    <div>
      <PageHeader title={t("Acknowledgements")} />
      <LinkTabs active="ack" tabs={[{ key: "queue", label: "Queue", href: "/deliveries/queue" }, { key: "history", label: "History", href: "/deliveries/history" }, { key: "ack", label: "Acknowledgements", href: "/deliveries/acknowledgements" }]} />
      <LinkTabs active={tab} tabs={[{ key: "PENDING", label: t("Awaiting acknowledgement"), href: "?tab=PENDING" }, { key: "ACCEPTED", label: t("Accepted"), href: "?tab=ACCEPTED" }, { key: "REJECTED", label: t("Rejected"), href: "?tab=REJECTED" }]} />
      <div className="mb-2 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      <DeliveryTable rows={(page.rows as DeliveryListRow[]).map(row => ({ ...row, partner: { name: "" }, remoteDir: "", errorCode: null }))} prefs={s.prefs} density={s.prefs.tableDensity} showProgress={false} emptyTitle={tab === "PENDING" ? t("No deliveries awaiting acknowledgement") : t("None")} />
    </div>
  );
}
