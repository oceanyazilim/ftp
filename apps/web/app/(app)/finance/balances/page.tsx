import { StatementSummary } from "@/features/finance/StatementSummary";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Artist royalties") };
}

export default function Page() {
  return <StatementSummary view="balances" title="Artist royalties" />;
}
