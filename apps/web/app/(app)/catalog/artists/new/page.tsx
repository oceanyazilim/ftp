import { COUNTRIES, countryName } from "@ocean/metadata";
import { allLabels } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { PageHeader, Section } from "@/components/ui/primitives";
import { ArtistForm } from "@/features/catalog/ArtistForm";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() { const t = await cookieT(); return { title: t("New artist") }; }

export default async function NewArtistPage() {
  const s = await requirePage("artist.manage");
  const t = translator(s.prefs.locale);
  const labels = permitted(s, "label.read") ? await allLabels(s.ctx) : [];
  return (
    <div className="max-w-[900px]">
      <PageHeader title={t("New artist")} />
      <Section><ArtistForm artist={null} canLegal={permitted(s, "artist.legal_name")} countries={COUNTRIES.map((c) => ({ code: c, name: countryName(c) }))} labels={labels.filter((l) => l.status === "ACTIVE").map((l) => ({ id: l.id, name: l.name }))} /></Section>
    </div>
  );
}
