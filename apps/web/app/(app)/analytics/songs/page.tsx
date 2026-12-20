import { Ranking } from "@/features/analytics/Ranking";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Top songs") };
}

export default async function Page({ searchParams }: { searchParams: Promise<{ from?: string; to?: string }> }) {
  return <Ranking dimension="songs" title="Top songs" dates={await searchParams} />;
}
