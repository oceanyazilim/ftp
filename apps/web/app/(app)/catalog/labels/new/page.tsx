import { prisma } from "@ocean/database";
import { COUNTRIES, countryName, GENRES } from "@ocean/metadata";
import { permitted, requirePage } from "@/lib/server/session";
import { PageHeader, Section } from "@/components/ui/primitives";
import { LabelForm } from "@/features/catalog/LabelForm";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() { const t = await cookieT(); return { title: t("Add label") }; }

export default async function NewLabelPage() {
  const s = await requirePage("label.manage");
  const t = translator(s.prefs.locale);
  const partners = s.ctx.scope.isSuperAdmin ? await prisma.distributionPartner.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }) : [];
  return (
    <div className="max-w-[960px]">
      <PageHeader title={t("Add label")} />
      <Section><LabelForm label={null} genres={GENRES} partners={s.ctx.scope.isSuperAdmin ? partners : []} countries={COUNTRIES.map((c) => ({ code: c, name: countryName(c) }))} organizationName={s.organization.name} prefs={s.prefs} canViewSplits={permitted(s, "finance.read")} /></Section>
    </div>
  );
}
