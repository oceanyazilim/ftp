import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { allLabels } from "@ocean/services";
import { ChooseType } from "@/features/publish/ChooseType";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Create a release") };
}

export default async function NewReleasePage() {
  const s = await requirePage("release.create");
  const labels = await allLabels(s.ctx);
  return <ChooseType labelId={labels.length === 1 ? labels[0]!.id : null} />;
}
