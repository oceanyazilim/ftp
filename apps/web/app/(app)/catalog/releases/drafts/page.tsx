import { ReleaseList } from "@/features/releases/ReleaseList";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Drafts") };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ReleaseList searchParams={await searchParams} title="Drafts" preset={{ status: "DRAFT,VALIDATION_FAILED" }} emptyTitle="No drafts" />;
}
