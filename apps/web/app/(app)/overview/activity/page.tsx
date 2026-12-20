import { workspaceActivity } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { pageParams } from "@/lib/server/api";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination } from "@/components/ui/table";
import { ActivityList } from "@/features/overview/ActivityList";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Activity") };
}

export default async function ActivityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const page = await workspaceActivity(s.ctx, pageParams(await searchParams, { pageSize: 50 }));
  return (
    <div>
      <PageHeader title={t("Activity")} subtitle={t("Changes to releases, tracks, artists, labels and deliveries in this workspace, newest first.")} />
      <div className="mb-3 flex justify-end">
        <Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      <div className="panel overflow-hidden">
        {page.rows.length === 0
          ? <EmptyState title={t("No activity yet")}>{t("Changes to releases, tracks, artists, labels and deliveries will appear here.")}</EmptyState>
          : <ActivityList rows={page.rows} prefs={{ locale: s.prefs.locale, timezone: s.prefs.timezone }} />}
      </div>
      {page.total > page.pageSize && (
        <div className="mt-3 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      )}
    </div>
  );
}
