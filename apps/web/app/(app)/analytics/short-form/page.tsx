import { requirePage } from "@/lib/server/session";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Short-form videos") };
}

export default async function Page() {
  const s = await requirePage("analytics.read");
  const t = translator(s.prefs.locale);
  return (
    <div>
      <PageHeader title={t("Short-form videos")} />
      <div className="panel">
        <EmptyState title={t("No analytics data available")}>
          {t("No verified data source for short-form video usage (e.g. TikTok, Reels, Shorts) is connected. Ocean Delivery does not have store or platform API access and does not estimate figures. This view stays empty until an authorized partner export format for this data is confirmed and imported.")}
        </EmptyState>
      </div>
    </div>
  );
}
