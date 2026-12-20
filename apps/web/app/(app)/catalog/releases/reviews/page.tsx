import { ReleaseList } from "@/features/releases/ReleaseList";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  return { title: (await cookieT())("In review") };
}

export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <ReleaseList searchParams={await searchParams} title="In review" emptyTitle="No releases awaiting review" />;
}
