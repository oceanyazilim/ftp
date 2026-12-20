import { prisma } from "@ocean/database";
import { requirePage } from "@/lib/server/session";
import { translator } from "@/lib/i18n";
import { Field, KeyValues, PageHeader, Section } from "@/components/ui/primitives";
import { LanguageSelect } from "@/features/settings/LanguageSelect";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const s = await requirePage();
  const t = translator(s.prefs.locale);
  const grants = await prisma.userRole.findMany({ where: { userId: s.user.id, OR: [{ organizationId: s.organization.id }, { organizationId: null }] }, include: { role: true, label: { select: { name: true } }, artist: { select: { displayName: true } } } });
  const pref = await prisma.userPreference.findUnique({ where: { userId: s.user.id } });
  return (
    <div className="max-w-[900px]">
      <PageHeader title={t("Profile")} />
      <div className="mb-4 max-w-[420px]">
        <Field label={t("Language")} htmlFor="language"><LanguageSelect /></Field>
      </div>
      <Section>
        <KeyValues cols={2} items={[
          [t("Display name"), s.user.displayName], [t("Account ID"), <span key="a" className="mono">{s.organization.accountNumber}</span>],
          [t("User ID"), <span key="u" className="mono text-[12px]">{s.user.id}</span>], [t("Primary email"), s.user.email],
          [t("Organization"), s.organization.name], [t("Role"), grants.map((g) => `${g.role.name}${g.label ? ` (${g.label.name})` : ""}${g.artist ? ` (${g.artist.displayName})` : ""}${g.organizationId === null ? ` — ${t("global")}` : ""}`).join(", ")],
          [t("Timezone"), pref?.timezone ?? "UTC"],
          [t("Table density"), pref?.tableDensity === "compact" ? t("Compact") : t("Standard")],
        ]} />
        <div className="mt-4 flex gap-2"><a className="btn" href="/settings/preferences">{t("Edit preferences")}</a><a className="btn" href="/settings/security">{t("Security")}</a></div>
      </Section>
    </div>
  );
}
