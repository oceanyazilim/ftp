import { ReleaseList } from "@/features/releases/ReleaseList";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Validation") };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ReleaseList searchParams={await searchParams} title="Validation" preset={{ status: "ACTION_REQUIRED,VALIDATION_FAILED" }} emptyTitle="Nothing requires action" />;
}
