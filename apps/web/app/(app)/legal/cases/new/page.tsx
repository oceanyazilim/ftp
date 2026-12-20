import { requirePage } from "@/lib/server/session";
import { PageHeader, Section } from "@/components/ui/primitives";
import { CaseForm } from "@/features/legal/LegalClients";
import { legalRefs } from "@/features/legal/refs";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Record a rights case") };
}

export default async function NewCasePage() {
  const s = await requirePage("rights.manage");
  const t = translator(s.prefs.locale);
  return (
    <div className="max-w-[1100px]">
      <PageHeader title={t("Record a rights case")} subtitle={t("Manual entry. Ocean Delivery never files disputes or sends emails to platforms automatically.")} />
      <Section><CaseForm refs={await legalRefs(s.ctx)} /></Section>
    </div>
  );
}
