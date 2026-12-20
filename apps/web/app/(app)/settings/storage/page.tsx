import { storageUsage, findMissingAssets } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { fmtBytes } from "@/lib/format";
import { Banner, KeyValues, PageHeader, Section } from "@/components/ui/primitives";
import { redirect } from "next/navigation";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Storage") };
}

export default async function StoragePage({ searchParams }: { searchParams: Promise<{ check?: string }> }) {
  const s = await requirePage();
  if (!permitted(s, "system.manage") && !permitted(s, "organization.manage")) redirect("/forbidden");
  const t = translator(s.prefs.locale);
  const usage = await storageUsage(s.ctx);
  const check = (await searchParams).check === "1" && permitted(s, "system.manage") ? await findMissingAssets(2000) : null;
  const provider = process.env.STORAGE_PROVIDER ?? "local";
  return (
    <div className="max-w-[1000px]">
      <PageHeader title={t("Storage")} />
      <div className="space-y-5">
        <Section title={t("Private object storage")}>
          <KeyValues items={[
            [t("Provider"), provider === "s3" ? t("S3-compatible (MinIO)") : t("Persistent local volume")],
            [t("Bucket / root"), provider === "s3" ? process.env.S3_BUCKET : t("Configured (path not shown)")],
            [t("Public access"), t("None — files are only served through authorized, range-capable API routes")],
            [t("Usage — {organization}", { organization: s.organization.name }), fmtBytes(Number(usage.usedBytes))],
            [t("Quota"), usage.quotaBytes ? fmtBytes(Number(usage.quotaBytes)) : t("No quota set")],
            [t("Audio upload limit"), `${process.env.MAX_AUDIO_UPLOAD_MB || 2048} MB`], [t("Artwork upload limit"), `${process.env.MAX_ARTWORK_UPLOAD_MB || 50} MB`],
            [t("Document upload limit"), `${process.env.MAX_DOCUMENT_UPLOAD_MB || 100} MB`],
          ]} />
        </Section>
        {permitted(s, "system.manage") && (
          <Section title={t("Restore check")} actions={<a className="btn btn-sm" href="?check=1">{t("Check asset references")}</a>}>
            <div className="text-[13px] text-ink-2">{t("After restoring a backup, check that every database file reference exists in storage.")}</div>
            {check && (check.length === 0 ? <div className="mt-3"><Banner tone="success">{t("All checked references exist in storage.")}</Banner></div> : (
              <div className="mt-3"><Banner tone="error" title={t("{count} missing file(s)", { count: check.length })}>{check.slice(0, 50).map((m) => `${m.table}:${m.id}`).join(", ")}</Banner></div>
            ))}
          </Section>
        )}
      </div>
    </div>
  );
}
