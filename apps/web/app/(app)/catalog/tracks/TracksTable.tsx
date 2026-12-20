"use client";
import Link from "next/link";
import type { CatalogTrackRow, TrackAudioState } from "@ocean/services";
import { fmtDate, fmtDuration, type FormatPrefs } from "@/lib/format";
import { EmptyState } from "@/components/ui/primitives";
import { Pill } from "@/components/ui/status";
import { SortTh } from "@/features/releases/ReleasesTable";
import { useT } from "@/components/shell/I18n";

const AUDIO: Record<TrackAudioState, { label: string; tone: "muted" | "warning" | "success" | "error" }> = {
  MISSING: { label: "Missing", tone: "muted" },
  INSPECTING: { label: "Inspecting", tone: "warning" },
  VALID: { label: "Valid", tone: "success" },
  INVALID: { label: "Invalid", tone: "error" },
};
const EXPLICIT: Record<string, string> = { EXPLICIT: "Explicit", CLEAN: "Clean", NOT_EXPLICIT: "Not explicit" };

export function TracksTable({ rows, prefs, density, perms, emptyTitle, emptyBody }: {
  rows: CatalogTrackRow[]; prefs: FormatPrefs; density: string; perms: string[]; emptyTitle: string; emptyBody: string;
}) {
  const t = useT();
  const canEdit = perms.includes("release.update");
  if (!rows.length) return <div className="panel"><EmptyState title={emptyTitle}>{emptyBody}</EmptyState></div>;
  return (
    <div className={`panel overflow-x-auto density-${density}`}>
      <table className="tbl min-w-[1100px]">
        <thead>
          <tr>
            <SortTh label={t("Track title")} sortKey="title" />
            <th>{t("Release")}</th>
            <SortTh label="ISRC" sortKey="isrc" />
            <th className="text-right">{t("Duration")}</th>
            <th>{t("Audio")}</th>
            <th>{t("Genre")}</th>
            <th>{t("Explicit")}</th>
            <SortTh label={t("Last updated")} sortKey="updatedAt" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const href = canEdit && r.release.status !== "ARCHIVED" ? `/catalog/releases/${r.release.id}/edit` : `/catalog/releases/${r.release.id}`;
            const a = AUDIO[r.audioState];
            return (
              <tr key={r.id}>
                <td className="max-w-[320px]">
                  <div className="truncate font-medium">
                    {r.title || <span className="italic text-ink-3">{t("Untitled track")}</span>}
                    {r.titleVersion ? <span className="font-normal text-ink-2"> ({r.titleVersion})</span> : null}
                  </div>
                  <div className="truncate text-[12.5px] text-ink-2">{r.artists.map((x) => x.displayName).join(", ") || "—"}</div>
                </td>
                <td className="max-w-[260px]">
                  <Link href={href} className="block truncate text-ink hover:underline">{r.release.title || <span className="italic text-ink-3">{t("Untitled release")}</span>}</Link>
                  {r.release.label ? <div className="truncate text-[12px] text-ink-3">{r.release.label.name}</div> : null}
                </td>
                <td>{r.isrc ? <span className="mono">{r.isrc}</span> : <span className="text-faint">—</span>}</td>
                <td className="num text-right">{r.audio?.durationMs ? fmtDuration(r.audio.durationMs) : <span className="text-faint">—</span>}</td>
                <td>
                  <Pill tone={a.tone} title={r.audio ? [r.audio.filename, ...r.audio.problems.map((p) => t(p))].join("\n") : undefined}>{t(a.label)}</Pill>
                </td>
                <td className="text-ink-2">{r.genre || <span className="text-faint">—</span>}</td>
                <td className="text-ink-2">{t(EXPLICIT[r.explicit] ?? r.explicit)}</td>
                <td className="num whitespace-nowrap text-ink-2">{fmtDate(r.updatedAt, prefs)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
