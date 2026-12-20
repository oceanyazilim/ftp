"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useChunkedUpload } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";

interface Rel { releaseId: string; title: string; expectedArtwork: string; hasArtwork: boolean; tracks: { id: string; title: string; expected: string; hasAudio: boolean }[] }
type Target = { kind: "audio" | "artwork"; targetId: string; label: string };

/** Matches dropped files to the imported drafts by the file names from the spreadsheet, then uploads each through the secure upload pipeline. */
export function BulkFileMatcher({ releases }: { releases: Rel[] }) {
  const router = useRouter();
  const up = useChunkedUpload();
  const t = useT();
  const [log, setLog] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const index = new Map<string, Target>();
  for (const r of releases) {
    if (r.expectedArtwork) index.set(r.expectedArtwork.toLowerCase(), { kind: "artwork", targetId: r.releaseId, label: `${r.title} — ${t("artwork")}` });
    for (const trk of r.tracks) if (trk.expected) index.set(trk.expected.toLowerCase(), { kind: "audio", targetId: trk.id, label: `${r.title} — ${trk.title}` });
  }
  const run = async (files: FileList) => {
    setBusy(true);
    const out: string[] = [];
    for (const f of Array.from(files)) {
      const target = index.get(f.name.toLowerCase());
      if (!target) { out.push(`✗ ${f.name}: ${t("no matching file name in the import")}`); setLog([...out]); continue; }
      const r = await up.run(f, target.kind, target.targetId);
      out.push(r ? `✓ ${f.name} → ${target.label}` : `✗ ${f.name}: ${t(up.state.error ?? "upload failed")}`);
      setLog([...out]);
    }
    setBusy(false);
    router.refresh();
  };
  return (
    <div className="space-y-3">
      <label className="btn btn-primary cursor-pointer">{busy ? t("Uploading…") : t("Select WAV and artwork files")}<input type="file" multiple accept=".wav,.jpg,.jpeg,.png" className="hidden" disabled={busy} onChange={(e) => e.target.files && run(e.target.files)} /></label>
      {log.length > 0 && <pre className="rounded-md bg-subtle p-3 text-[12px]">{log.join("\n")}</pre>}
      <table className="tbl"><thead><tr><th>{t("Release")}</th><th>{t("Expected artwork")}</th><th>{t("Tracks (expected audio file)")}</th></tr></thead>
        <tbody>{releases.map((r) => (
          <tr key={r.releaseId} className="align-top [&>td]:py-2">
            <td><Link className="link" href={`/catalog/releases/${r.releaseId}/edit`}>{r.title}</Link></td>
            <td className="text-[12.5px]">{r.expectedArtwork || "—"} {r.hasArtwork && <span className="text-success">✓</span>}</td>
            <td className="text-[12.5px]">{r.tracks.map((trk) => <div key={trk.id}>{trk.title}: {trk.expected || <span className="text-ink-3">{t("no file name")}</span>} {trk.hasAudio && <span className="text-success">✓</span>}</div>)}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
