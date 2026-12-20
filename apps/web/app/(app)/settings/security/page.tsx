import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { PageHeader } from "@/components/ui/primitives";
import { SecurityForms } from "@/features/settings/ProfileForms";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Security") };
}

export default async function SecurityPage() {
  const s = await requirePage();
  const t = translator(s.prefs.locale);
  return (
    <div>
      <PageHeader title={t("Security")} subtitle={t("Sessions are stored server-side and can be revoked immediately. Cookies are HttpOnly and SameSite=Lax (Secure over HTTPS).")} />
      <SecurityForms />
    </div>
  );
}
