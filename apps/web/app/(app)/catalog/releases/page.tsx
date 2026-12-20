import { ReleaseList } from "@/features/releases/ReleaseList";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("All releases") };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ReleaseList searchParams={await searchParams} title="All releases" emptyTitle="No releases found" />;
}
