import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { PageHeader, Section } from "@/components/ui/primitives";
import { PreferencesForm } from "@/features/settings/ProfileForms";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Preferences") };
}

const TZ = (() => { try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone"); } catch { return ["UTC"]; } })();

export default async function PreferencesPage() {
  const s = await requirePage();
  const t = translator(s.prefs.locale);
  return (
    <div>
      <PageHeader title={t("Preferences")} />
      <Section><PreferencesForm initial={{ displayName: s.user.displayName, locale: s.prefs.locale, timezone: s.prefs.timezone, tableDensity: s.prefs.tableDensity }} timezones={["UTC", ...TZ.filter((z) => z !== "UTC")]} /></Section>
    </div>
  );
}
