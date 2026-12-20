"use client";
import Link from "next/link";
import { CheckCircle2, CircleDashed, XCircle } from "lucide-react";
import type { CalendarRelease } from "@ocean/services";
import { useT } from "@/components/shell/I18n";
import { Artwork } from "@/components/ui/primitives";
import { DeliveryStatusPill, Pill, RELEASE_TYPE_LABEL, ReleaseStatus } from "@/components/ui/status";
import { fmtDate, type FormatPrefs } from "@/lib/format";

/**
 * Publication state. Only a manual partner acknowledgement (ACCEPTED) counts
 * as confirmation; a past release date or a completed upload never does.
 */
export function PublicationPill({ ack }: { ack: string }) {
  const t = useT();
  if (ack === "ACCEPTED") return <Pill tone="neutral" icon={<CheckCircle2 className="h-3.5 w-3.5 text-success" />}>{t("Accepted")}</Pill>;
  if (ack === "REJECTED") return <Pill tone="error" icon={<XCircle className="h-3.5 w-3.5" />}>{t("Rejected")}</Pill>;
  return <Pill tone="muted" icon={<CircleDashed className="h-3.5 w-3.5" />}>{t("Not confirmed")}</Pill>;
}

export function ValidationText({ r }: { r: Pick<CalendarRelease, "status" | "validationErrors" | "validationWarnings" | "lastValidatedAt"> }) {
  const t = useT();
  if (!r.lastValidatedAt && r.validationErrors === null) return <span className="text-ink-3">{t("Not validated yet")}</span>;
  const e = r.validationErrors ?? 0, w = r.validationWarnings ?? 0;
  if (e > 0) return <span className="text-error">{t("{count} validation errors", { count: e })}</span>;
  return <span className="text-ink-2">{w > 0 ? t("No errors, {count} warnings", { count: w }) : t("No validation errors")}</span>;
}

export function artistLine(r: Pick<CalendarRelease, "artists">, fallback: string): string {
  return r.artists.length ? r.artists.map((a) => a.displayName).join(", ") : fallback;
}

/** Full release card for the calendar day panel and agenda. */
export function ReleaseCard({ r, prefs, showDate = true }: { r: CalendarRelease; prefs: FormatPrefs; showDate?: boolean }) {
  const t = useT();
  const title = r.title || t("Untitled release");
  return (
    <div className="flex gap-3 py-3">
      <Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={56} alt="" />
      <div className="min-w-0 flex-1">
        <Link href={`/catalog/releases/${r.id}`} className="block truncate text-[14px] font-semibold text-ink hover:underline">
          {title}{r.titleVersion ? <span className="font-normal text-ink-2"> ({r.titleVersion})</span> : null}
        </Link>
        <div className="truncate text-[12.5px] text-ink-2">{artistLine(r, t("No primary artist"))}</div>
        <div className="mt-0.5 truncate text-[12px] text-ink-3">
          {[r.label?.name ?? t("No label"), t(RELEASE_TYPE_LABEL[r.releaseType] ?? r.releaseType), showDate ? fmtDate(r.releaseDate, prefs) : null].filter(Boolean).join(" · ")}
        </div>
        <dl className="mt-2 grid grid-cols-[auto_1fr] items-center gap-x-3 gap-y-1.5 text-[12px]">
          <dt className="text-ink-3">{t("Release status")}</dt>
          <dd className="min-w-0"><ReleaseStatus status={r.status} /></dd>
          <dt className="text-ink-3">{t("Validation")}</dt>
          <dd className="min-w-0"><ValidationText r={r} /></dd>
          <dt className="text-ink-3">{t("Delivery")}</dt>
          <dd className="min-w-0">{r.deliveryStatus === "NOT_PREPARED" ? <span className="text-ink-3">{t("Not prepared")}</span> : <DeliveryStatusPill status={r.deliveryStatus} />}</dd>
          <dt className="text-ink-3">{t("Publication")}</dt>
          <dd className="min-w-0"><PublicationPill ack={r.ackStatus} /></dd>
        </dl>
        <div className="mt-2">
          <Link href={`/catalog/releases/${r.id}/edit`} className="act">{t("Open release editor")}</Link>
        </div>
      </div>
    </div>
  );
}
