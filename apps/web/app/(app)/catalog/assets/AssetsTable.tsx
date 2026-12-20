"use client";
import Link from "next/link";
import { Download, FileAudio, FileText } from "lucide-react";
import type { CatalogAssetRow } from "@ocean/services";
import { fmtBytes, fmtDate, fmtDuration, type FormatPrefs } from "@/lib/format";
import { Artwork, EmptyState } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/status";
import { useT } from "@/components/shell/I18n";

const KIND: Record<string, string> = {
  ARTWORK_ORIGINAL: "Artwork (original)",
  ARTWORK_DERIVED: "Artwork (converted copy)",
  AUDIO_ORIGINAL: "Audio (original)",
  AUDIO_DERIVED: "Audio (derived copy)",
  DOCUMENT: "Document",
};
const STATUS: Record<string, { label: string; tone: "muted" | "warning" | "success" | "error" }> = {
  UPLOADED: { label: "Awaiting inspection", tone: "muted" },
  INSPECTING: { label: "Inspecting", tone: "warning" },
  VALID: { label: "Valid", tone: "success" },
  INVALID: { label: "Invalid", tone: "error" },
};

function details(a: CatalogAssetRow, locale: string): string {
  if (a.kind.startsWith("ARTWORK")) {
    return [a.width && a.height ? `${a.width} × ${a.height}` : null, a.format?.toUpperCase()].filter(Boolean).join(" · ");
  }
  if (a.kind.startsWith("AUDIO")) {
    return [
      (a.format ?? a.codec)?.toUpperCase(),
      a.sampleRate ? `${(a.sampleRate / 1000).toLocaleString(locale, { maximumFractionDigits: 1 })} kHz` : null,
      a.bitDepth ? `${a.bitDepth}-bit` : null,
      a.channels === 1 ? "mono" : a.channels === 2 ? "stereo" : a.channels ? `${a.channels} ch` : null,
      a.durationMs ? fmtDuration(a.durationMs) : null,
    ].filter(Boolean).join(" · ");
  }
  return a.mimeType;
}

export function AssetsTable({ rows, prefs, density, perms, emptyTitle, emptyBody }: {
  rows: CatalogAssetRow[]; prefs: FormatPrefs; density: string; perms: string[]; emptyTitle: string; emptyBody: string;
}) {
  const t = useT();
  const canEdit = perms.includes("release.update");
  if (!rows.length) return <div className="panel"><EmptyState title={emptyTitle}>{emptyBody}</EmptyState></div>;
  return (
    <div className={`panel overflow-x-auto density-${density}`}>
      <table className="tbl min-w-[1100px]">
        <thead>
          <tr>
            <th style={{ width: 64 }}><span className="sr-only">{t("Preview")}</span></th>
            <th>{t("File")}</th>
            <th>{t("Linked to")}</th>
            <th className="text-right">{t("Size")}</th>
            <th>{t("Format")}</th>
            <th>{t("Inspection")}</th>
            <th>{t("Uploaded")}</th>
            <th style={{ width: 52 }}><span className="sr-only">{t("Download")}</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => {
            const url = `/api/assets/${a.source}/${a.id}`;
            const href = canEdit && a.release.status !== "ARCHIVED" ? `/catalog/releases/${a.release.id}/edit` : `/catalog/releases/${a.release.id}`;
            const st = STATUS[a.status] ?? { label: a.status, tone: "muted" as const };
            return (
              <tr key={`${a.source}:${a.id}`}>
                <td className="pr-0">
                  {a.kind.startsWith("ARTWORK")
                    ? <Artwork src={url} size={40} />
                    : <span className="flex h-10 w-10 items-center justify-center rounded-[3px] border border-line bg-subtle text-ink-3">{a.kind.startsWith("AUDIO") ? <FileAudio className="h-4 w-4" /> : <FileText className="h-4 w-4" />}</span>}
                </td>
                <td className="max-w-[300px]">
                  <div className="truncate font-medium" title={a.filename}>{a.filename}</div>
                  <div className="truncate text-[12.5px] text-ink-2">{t(KIND[a.kind] ?? a.kind)}{!a.isCurrent ? ` · ${t("Replaced")}` : ""}</div>
                </td>
                <td className="max-w-[280px]">
                  <Link href={href} className="block truncate text-ink hover:underline">{a.release.title || <span className="italic text-ink-3">{t("Untitled release")}</span>}</Link>
                  {a.track ? <div className="truncate text-[12px] text-ink-3">{t("Track {position}", { position: a.track.position })} · {a.track.title || t("Untitled track")}</div> : null}
                </td>
                <td className="num text-right whitespace-nowrap">{fmtBytes(a.sizeBytes)}</td>
                <td className="whitespace-nowrap text-ink-2">{details(a, prefs.locale) || <span className="text-faint">—</span>}</td>
                <td>
                  <Pill tone={st.tone} title={a.problems.length ? a.problems.map((p) => t(p)).join("\n") : undefined}>{t(st.label)}</Pill>
                  {a.problems.length > 0 && <div className="mt-0.5 max-w-[220px] truncate text-[12px] text-error" title={a.problems.map((p) => t(p)).join("\n")}>{t(a.problems[0]!)}</div>}
                </td>
                <td className="num whitespace-nowrap text-ink-2">{fmtDate(a.createdAt, prefs)}</td>
                <td>
                  <a className="btn btn-sm btn-icon btn-ghost" href={`${url}?download=1`} aria-label={t("Download {file}", { file: a.filename })} title={t("Download")}>
                    <Download className="h-4 w-4" />
                  </a>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
