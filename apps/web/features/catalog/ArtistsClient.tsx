"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, ChevronsUpDown, GitMerge, Plus } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDate, fmtNumber, type FormatPrefs } from "@/lib/format";
import { Banner, EmptyState, Spinner } from "@/components/ui/primitives";
import { Modal, RowActions, T, Tip, useToast } from "@/components/ui/overlay";
import { Pill } from "@/components/ui/status";
import { useUrlParams } from "@/components/ui/table";
import { useT } from "@/components/shell/I18n";
import { ArtistForm, useDuplicateReason, type DuplicateRow } from "./ArtistForm";

export function ArtistAvatar({ id, name, hasImage, size = 36 }: { id: string; name: string; hasImage: boolean; size?: number }) {
  if (hasImage) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/api/assets/artist-image/${id}`} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-full border border-line bg-subtle object-cover" style={{ width: size, height: size }} />;
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return <div aria-hidden className="flex shrink-0 items-center justify-center rounded-full border border-line bg-subtle font-semibold text-ink-2" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>{initial}</div>;
}

export function StatusPill({ status }: { status: string }) {
  return status === "INACTIVE" ? <Pill tone="muted"><T>Inactive</T></Pill> : <Pill tone="neutral"><T>Active</T></Pill>;
}

/** "Active deals" placeholder — deals arrive in a later phase; never a fabricated number. */
export function DealsUnavailable() {
  const t = useT();
  return <Tip content={t("Deals are not available yet")}><span className="cursor-help text-faint" tabIndex={0} aria-label={t("Deals are not available yet")}>—</span></Tip>;
}

// ───────────── Create modal ─────────────

export function ArtistCreateButton({ canLegal, countries, labels }: { canLegal: boolean; countries: { code: string; name: string }[]; labels: { id: string; name: string }[] }) {
  const t = useT();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [key, setKey] = useState(0);
  return (
    <>
      <button type="button" className="btn btn-primary" onClick={() => { setKey((k) => k + 1); setOpen(true); }}><Plus className="h-4 w-4" />{t("New artist")}</button>
      <Modal open={open} onOpenChange={setOpen} title={t("New artist")} description={t("Create an artist profile. Possible duplicates are shown after saving; nothing is merged automatically.")} width={760}>
        <ArtistForm key={key} variant="modal" artist={null} canLegal={canLegal} countries={countries} labels={labels}
          onCancel={() => setOpen(false)}
          onSaved={(id) => { setOpen(false); router.push(`/catalog/artists/${id}`); }} />
      </Modal>
    </>
  );
}

// ───────────── List table ─────────────

export interface ArtistRow {
  id: string; displayName: string; hasImage: boolean; status: string; country: string | null;
  labelRefs: { id: string; name: string }[]; releases: number; tracks: number; createdAt: string;
}

function SortHeader({ label, sortKey, align }: { label: string; sortKey: string; align?: "right" }) {
  const t = useT();
  const { sp, set } = useUrlParams();
  const active = sp.get("sort") === sortKey;
  const dir = sp.get("dir") ?? (sortKey === "name" ? "asc" : "desc");
  return (
    <th style={{ textAlign: align }}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => set({ sort: sortKey, dir: active && dir === "desc" ? "asc" : active ? "desc" : sortKey === "name" ? "asc" : "desc" })}>
        {t(label)}
        {active ? (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </th>
  );
}

export function ArtistsTable({ rows, prefs, density, canManage, empty }: { rows: ArtistRow[]; prefs: FormatPrefs; density: string; canManage: boolean; empty: React.ReactNode }) {
  const t = useT();
  if (!rows.length) return <div className="panel">{empty}</div>;
  return (
    <div className={`overflow-x-auto rounded-lg border border-line density-${density}`}>
      <table className="tbl min-w-[1080px]">
        <thead>
          <tr>
            <th style={{ width: 56 }}><span className="sr-only">{t("Artist image")}</span></th>
            <SortHeader label="Artist name" sortKey="name" />
            <th>{t("Associated labels")}</th>
            <SortHeader label="Releases" sortKey="releases" align="right" />
            <SortHeader label="Tracks" sortKey="tracks" align="right" />
            <th style={{ textAlign: "right" }}>{t("Active deals")}</th>
            <SortHeader label="Created" sortKey="createdAt" />
            <SortHeader label="Status" sortKey="status" />
            <th style={{ width: 56 }}><span className="sr-only">{t("Actions")}</span></th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id}>
              <td><ArtistAvatar id={a.id} name={a.displayName} hasImage={a.hasImage} /></td>
              <td className="max-w-[320px]">
                <Link href={`/catalog/artists/${a.id}`} className="link block truncate font-medium">{a.displayName}</Link>
                <div className="mono truncate text-[11.5px] text-ink-3" title={a.id}>{a.id.slice(0, 8)}</div>
              </td>
              <td className="max-w-[280px] truncate">
                {a.labelRefs.length ? a.labelRefs.map((l, i) => <span key={l.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/catalog/labels/${l.id}`}>{l.name}</Link></span>) : <span className="text-faint">—</span>}
              </td>
              <td className="num text-right">{fmtNumber(a.releases, prefs)}</td>
              <td className="num text-right">{fmtNumber(a.tracks, prefs)}</td>
              <td className="text-right"><DealsUnavailable /></td>
              <td>{fmtDate(a.createdAt, prefs)}</td>
              <td><StatusPill status={a.status} /></td>
              <td>
                <RowActions actions={[
                  { label: "Open profile", href: `/catalog/artists/${a.id}` },
                  { label: "Discography", href: `/catalog/artists/${a.id}?tab=discography` },
                  { label: "Edit artist", href: `/catalog/artists/${a.id}?tab=overview&edit=1`, hidden: !canManage },
                ]} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ───────────── Duplicates & merge ─────────────

interface MergePreview {
  source: { id: string; displayName: string }; target: { id: string; displayName: string };
  releaseCreditsMoved: number; releaseCreditsDropped: number; trackCreditsMoved: number; trackCreditsDropped: number;
  profilesMoved: number; profilesDropped: number; releasesAffected: number;
  untouched: { userGrants: number; splitMembers: number; statements: number; documents: number };
}

export function ArtistDuplicatesPanel({ artistId, artistName, rows, canManage }: { artistId: string; artistName: string; rows: DuplicateRow[]; canManage: boolean }) {
  const t = useT();
  const reason = useDuplicateReason();
  const [source, setSource] = useState<DuplicateRow | null>(null);
  return (
    <div>
      <div className="hint mb-3">{t("Suggested because of an identical name or a shared platform ID. Suggestions only — artists are never merged automatically.")}</div>
      <ul className="divide-y divide-line-soft rounded-md border border-line">
        {rows.map((d) => (
          <li key={d.id} className="flex min-h-[56px] items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <Link className="link font-medium" href={`/catalog/artists/${d.id}`}>{d.displayName}</Link>
              <div className="truncate text-[12px] text-ink-2">{d.reasons.map(reason).join(" · ")} · {t("{count} releases", { count: d.releases })} · {t("{count} tracks", { count: d.tracks })}{d.primaryLabel ? ` · ${d.primaryLabel}` : ""}</div>
            </div>
            {canManage && <button type="button" className="btn btn-sm" onClick={() => setSource(d)}><GitMerge className="h-3.5 w-3.5" />{t("Merge into this artist")}</button>}
          </li>
        ))}
      </ul>
      {source && <MergeDialog targetId={artistId} targetName={artistName} source={source} onClose={() => setSource(null)} />}
    </div>
  );
}

function MergeDialog({ targetId, targetName, source, onClose }: { targetId: string; targetName: string; source: DuplicateRow; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const [preview, setPreview] = useState<MergePreview | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let live = true;
    api<MergePreview>(`/api/artists/${targetId}/merge?sourceId=${source.id}`).then((p) => { if (live) setPreview(p); }).catch((e: Error) => { if (live) setErr(t(e.message)); });
    return () => { live = false; };
  }, [targetId, source.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const merge = async () => {
    setBusy(true); setErr(null);
    try {
      await api(`/api/artists/${targetId}/merge`, { body: { sourceId: source.id, confirm: true } });
      toast("success", t("Artists merged"));
      onClose();
      router.refresh();
    } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
  };
  return (
    <Modal open onOpenChange={(o) => { if (!o && !busy) onClose(); }} width={560}
      title={t("Merge “{source}” into “{target}”", { source: source.displayName, target: targetName })}
      footer={<>
        <button className="btn" onClick={onClose} disabled={busy}>{t("Cancel")}</button>
        <button className="btn btn-primary" disabled={!preview || !ack || busy} onClick={merge}>{busy ? t("Working…") : t("Merge artists")}</button>
      </>}>
      {!preview && !err && <div className="flex items-center gap-2 text-[13px] text-ink-2"><Spinner />{t("Checking what will move…")}</div>}
      {preview && (
        <div className="space-y-3 text-[13.5px]">
          <p className="text-ink-2">{t("This runs as a single transaction and cannot be undone automatically.")}</p>
          <ul className="list-disc space-y-1 pl-5">
            <li>{t("{count} release credits move to “{target}”", { count: preview.releaseCreditsMoved, target: preview.target.displayName })}{preview.releaseCreditsDropped > 0 && ` ${t("({count} already credited to the target are removed)", { count: preview.releaseCreditsDropped })}`}</li>
            <li>{t("{count} track credits move to “{target}”", { count: preview.trackCreditsMoved, target: preview.target.displayName })}{preview.trackCreditsDropped > 0 && ` ${t("({count} already credited to the target are removed)", { count: preview.trackCreditsDropped })}`}</li>
            <li>{t("{count} platform profiles move to “{target}”", { count: preview.profilesMoved, target: preview.target.displayName })}{preview.profilesDropped > 0 && ` ${t("({count} identical profiles are removed)", { count: preview.profilesDropped })}`}</li>
            <li>{t("“{source}” is archived (soft-deleted) and no longer appears in lists.", { source: preview.source.displayName })}</li>
            <li>{t("The target artist’s name, image, notes and other details are not changed.")}</li>
          </ul>
          {(preview.untouched.userGrants + preview.untouched.splitMembers + preview.untouched.statements + preview.untouched.documents) > 0 && (
            <Banner tone="warning" title={t("Not moved")}>
              {t("User access grants: {grants}, revenue split recipients: {splits}, royalty statements: {statements}, documents: {documents} stay linked to the archived artist. Review them manually.", { grants: preview.untouched.userGrants, splits: preview.untouched.splitMembers, statements: preview.untouched.statements, documents: preview.untouched.documents })}
            </Banner>
          )}
          <label className="flex items-start gap-2 text-[13px]">
            <input type="checkbox" className="mt-0.5" checked={ack} onChange={(e) => setAck(e.target.checked)} />
            <span>{t("I confirm that “{source}” and “{target}” are the same artist.", { source: preview.source.displayName, target: preview.target.displayName })}</span>
          </label>
        </div>
      )}
      {err && <div className="mt-3"><Banner tone="error">{err}</Banner></div>}
    </Modal>
  );
}

export function NoDuplicates() {
  const t = useT();
  return <EmptyState title={t("No suggested duplicates")}>{t("No other artist has the same name or shares a platform ID.")}</EmptyState>;
}
