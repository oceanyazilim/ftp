import { notFound } from "next/navigation";
import { isAppError } from "@ocean/shared";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { PublishWizard } from "@/features/publish/PublishWizard";
import { loadPublishWizard } from "@/features/publish/load";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Edit release") };
}

export default async function EditReleasePage({ params }: { params: Promise<{ releaseId: string }> }) {
  const s = await requirePage("release.read");
  const { releaseId } = await params;
  let data;
  try {
    data = await loadPublishWizard(s.ctx, releaseId);
  } catch (e) {
    if (isAppError(e) && e.status === 404) notFound();
    throw e;
  }
  return (
    <PublishWizard key={releaseId} release={data.release} refs={data.refs} initialValidation={data.validation} perms={[...s.ctx.scope.permissions]} />
  );
}
