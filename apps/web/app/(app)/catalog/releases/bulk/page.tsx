import { prisma } from "@ocean/database";
import { listImports } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { fmtDate } from "@/lib/format";
import { Banner, PageHeader, Section } from "@/components/ui/primitives";
import { ImportWizard } from "@/features/imports/ImportWizard";
import { BulkFileMatcher } from "@/features/imports/BulkFileMatcher";
import Link from "next/link";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Bulk release creation") };
}

export default async function BulkPage({ searchParams }: { searchParams: Promise<{ job?: string }> }) {
  const s = await requirePage("release.create");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const history = await listImports(s.ctx, "BULK_RELEASE");
  const job = sp.job ? await prisma.importJob.findFirst({ where: { id: sp.job, organizationId: s.organization.id } }) : null;
  let created: { releaseId: string; title: string; tracks: { id: string; title: string; expected: string; hasAudio: boolean }[]; expectedArtwork: string; hasArtwork: boolean }[] = [];
  if (job?.status === "COMPLETED") {
    const trackIds = (await prisma.importJobRow.findMany({ where: { jobId: job.id, status: "IMPORTED" }, select: { createdEntityId: true } })).map((r) => r.createdEntityId!).filter(Boolean);
    const tracks = await prisma.track.findMany({ where: { id: { in: trackIds } }, include: { release: { select: { id: true, title: true, notes: true, assets: { where: { isCurrent: true, kind: "ARTWORK_ORIGINAL" }, select: { id: true } } } }, assets: { where: { isCurrent: true }, select: { id: true } } } });
    const byRelease = new Map<string, (typeof created)[number]>();
    for (const trk of tracks) {
      const r = byRelease.get(trk.releaseId) ?? { releaseId: trk.releaseId, title: trk.release.title, tracks: [], expectedArtwork: /expected artwork file: (.+)$/.exec(trk.release.notes)?.[1] ?? "", hasArtwork: trk.release.assets.length > 0 };
      r.tracks.push({ id: trk.id, title: trk.title, expected: /^Expected audio file: (.+)$/.exec(trk.notes)?.[1] ?? "", hasAudio: trk.assets.length > 0 });
      byRelease.set(trk.releaseId, r);
    }
    created = [...byRelease.values()];
  }
  return (
    <div className="space-y-5">
      <PageHeader title={t("Bulk release creation")} subtitle={t("Import many releases from Excel or CSV. Valid rows become drafts; nothing is ever delivered automatically.")} />
      <Banner tone="info">{t("Formulas in spreadsheets are never executed. Rows are grouped into releases by UPC (or title + artist + label). Labels must already exist. Duplicate UPC/ISRC are reported as warnings so legitimate re-releases remain possible.")}</Banner>
      <Section title={t("Import")}><ImportWizard key={sp.job ?? "new"} kind="BULK_RELEASE" jobId={sp.job} onCompletedHint={<span>{t("Upload the audio and artwork files below; they are matched by file name.")}</span>} /></Section>
      {created.length > 0 && <Section title={t("Attach audio and artwork files")}><BulkFileMatcher releases={created} /></Section>}
      <Section title={t("Import history")}>
        {history.rows.length === 0 ? <div className="text-[13px] text-ink-2">{t("No bulk imports yet.")}</div> : (
          <table className="tbl"><thead><tr><th>{t("File")}</th><th>{t("Status")}</th><th className="text-right">{t("Rows")}</th><th className="text-right">{t("Imported")}</th><th className="text-right">{t("Failed")}</th><th className="text-right">{t("Skipped")}</th><th>{t("Created")}</th></tr></thead>
            <tbody>{history.rows.map((j) => <tr key={j.id} className="[&>td]:h-10"><td><Link className="link" href={`?job=${j.id}`}>{j.sourceFilename}</Link></td><td>{j.status.toLowerCase()}</td><td className="text-right">{j.rowCount}</td><td className="text-right">{j.successCount}</td><td className="text-right">{j.failedCount}</td><td className="text-right">{j.skippedCount}</td><td>{fmtDate(j.createdAt, s.prefs, { time: true })}</td></tr>)}</tbody>
          </table>
        )}
      </Section>
    </div>
  );
}
