import { CatalogSummary } from "@/features/releases/CatalogSummary";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Ownership") };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  return <CatalogSummary ownership={true} params={await searchParams} />;
}
