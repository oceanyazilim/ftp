"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import Decimal from "decimal.js";
import { Download, Plus, Trash2 } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { ConfirmButton, Modal, RowActions, useToast } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";

/** Believe "Eylemler" column: download (generated CSV, or the original imported file) and delete (= archive). */
export function ReportRowActions({ id, hasOriginal, hasGenerated, canArchive }: { id: string; hasOriginal: boolean; hasGenerated: boolean; canArchive: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  return (
    <div className="flex items-center gap-3">
      {(hasGenerated || hasOriginal) && (
        <a href={`/api/finance/reports/${id}/download?which=${hasGenerated ? "generated" : "original"}`} className="text-ink hover:text-primary" title={t("Download")} aria-label={t("Download")}><Download className="h-3.5 w-3.5" /></a>
      )}
      {canArchive && (
        <ConfirmButton className="text-ink hover:text-primary" label={<><Trash2 className="h-3.5 w-3.5" aria-hidden /><span className="sr-only">{t("Delete")}</span></>} title="Delete this report?" body={t("The report is archived and removed from the list.")} confirmLabel="Delete" danger
          onConfirm={async () => { try { await api(`/api/finance/reports/${id}`, { method: "DELETE" }); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } }} />
      )}
    </div>
  );
}

interface Member { recipientType: "LABEL" | "ARTIST" | "CONTRIBUTOR" | "OTHER"; recipientName: string; percentage: string }

export function SplitEditor({ labels, releases, initial, splitId, onClose }: {
  labels: { id: string; name: string }[]; releases: { id: string; title: string }[];
  initial?: { level: string; labelId: string | null; releaseId: string | null; contractReference: string; revenueScope: string; effectiveFrom: string; effectiveTo: string | null; note: string; members: Member[] };
  splitId?: string; onClose: () => void;
}) {
  const router = useRouter();
  const t = useT();
  const [v, setV] = useState(initial ?? { level: "RELEASE", labelId: null, releaseId: null, contractReference: "", revenueScope: "ALL", effectiveFrom: new Date().toISOString().slice(0, 10), effectiveTo: null, note: "", members: [{ recipientType: "LABEL", recipientName: "", percentage: "50" }, { recipientType: "ARTIST", recipientName: "", percentage: "50" }] as Member[] });
  const [err, setErr] = useState<string | null>(null);
  const total = useMemo(() => {
    try { return v.members.reduce((s, m) => s.plus(new Decimal(m.percentage || "0")), new Decimal(0)); } catch { return null; }
  }, [v.members]);
  const setM = (i: number, patch: Partial<Member>) => setV({ ...v, members: v.members.map((m, j) => (j === i ? { ...m, ...patch } : m)) });
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={splitId ? t("Edit split / new revision") : t("New revenue split")} width={760}
      footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" disabled={!total || total.greaterThan(100)} onClick={async () => {
        setErr(null);
        try {
          const body = { ...v, labelId: v.level === "LABEL" ? v.labelId : null, releaseId: v.level === "RELEASE" ? v.releaseId : null, trackId: null, effectiveTo: v.effectiveTo || null };
          if (splitId) await api(`/api/finance/splits/${splitId}`, { method: "PUT", body }); else await api("/api/finance/splits", { body });
          onClose(); router.refresh();
        } catch (e) { setErr(t((e as Error).message)); }
      }}>{t("Save draft")}</button></>}>
      <div className="space-y-4">
        <Banner tone="info">{t("Splits apply after approval. Finalized statements stay unchanged.")}</Banner>
        <div className="grid gap-3 md:grid-cols-3">
          <Field label={t("Level")}><select className="input" value={v.level} onChange={(e) => setV({ ...v, level: e.target.value })}><option value="LABEL">{t("Label")}</option><option value="RELEASE">{t("Release")}</option><option value="CONTRACT">{t("Contract")}</option></select></Field>
          {v.level === "LABEL" && <Field label={t("Label")}><select className="input" value={v.labelId ?? ""} onChange={(e) => setV({ ...v, labelId: e.target.value || null })}><option value="">{t("Select…")}</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>}
          {v.level === "RELEASE" && <Field label={t("Release")}><select className="input" value={v.releaseId ?? ""} onChange={(e) => setV({ ...v, releaseId: e.target.value || null })}><option value="">{t("Select…")}</option>{releases.map((r) => <option key={r.id} value={r.id}>{r.title || t("Untitled")}</option>)}</select></Field>}
          <Field label={t("Contract reference")}><input className="input" value={v.contractReference} onChange={(e) => setV({ ...v, contractReference: e.target.value })} /></Field>
          <Field label={t("Revenue scope")}><select className="input" value={v.revenueScope} onChange={(e) => setV({ ...v, revenueScope: e.target.value })}><option value="ALL">{t("All revenue")}</option><option value="STREAMING">{t("Streaming")}</option><option value="DOWNLOAD">{t("Downloads")}</option><option value="UGC">{t("UGC / video")}</option></select></Field>
          <Field label={t("Effective from")}><input type="date" className="input" value={v.effectiveFrom} onChange={(e) => setV({ ...v, effectiveFrom: e.target.value })} /></Field>
          <Field label={t("End date")}><input type="date" className="input" value={v.effectiveTo ?? ""} onChange={(e) => setV({ ...v, effectiveTo: e.target.value || null })} /></Field>
        </div>
        <div>
          <div className="label">{t("Recipients")}</div>
          {v.members.map((m, i) => (
            <div key={i} className="mb-2 grid grid-cols-[150px_1fr_120px_auto] gap-2">
              <select className="input" value={m.recipientType} onChange={(e) => setM(i, { recipientType: e.target.value as Member["recipientType"] })}><option value="LABEL">{t("Label")}</option><option value="ARTIST">{t("Artist")}</option><option value="CONTRIBUTOR">{t("Contributor")}</option><option value="OTHER">{t("Other")}</option></select>
              <input className="input" placeholder={t("Recipient name")} value={m.recipientName} onChange={(e) => setM(i, { recipientName: e.target.value })} />
              <div className="relative"><input className="input pr-6 text-right tabular-nums" inputMode="decimal" value={m.percentage} onChange={(e) => setM(i, { percentage: e.target.value.replace(",", ".") })} /><span className="absolute right-2 top-2 text-ink-3">%</span></div>
              <button className="btn btn-icon" aria-label={t("Remove recipient")} onClick={() => setV({ ...v, members: v.members.filter((_, j) => j !== i) })}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
          <button className="btn btn-sm" onClick={() => setV({ ...v, members: [...v.members, { recipientType: "ARTIST", recipientName: "", percentage: "0" }] })}><Plus className="h-3.5 w-3.5" />{t("Add recipient")}</button>
          <div className={`mt-2 text-[13px] ${total && total.greaterThan(100) ? "text-error" : "text-ink-2"}`}>
            {t("Total {value}%", { value: total ? total.toFixed(2) : t("invalid") })}{total && total.lessThan(100) && ` · ${t("{value}% unallocated", { value: new Decimal(100).minus(total).toFixed(2) })}`}{total && total.greaterThan(100) && ` — ${t("must not exceed 100%")}`}
          </div>
        </div>
        <Field label={t("Note")}><input className="input" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} /></Field>
        {err && <Banner tone="error">{err}</Banner>}
      </div>
    </Modal>
  );
}

export function SplitsToolbar({ labels, releases }: { labels: { id: string; name: string }[]; releases: { id: string; title: string }[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return <>{open && <SplitEditor labels={labels} releases={releases} onClose={() => setOpen(false)} />}<button className="btn btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{t("New split")}</button></>;
}

export function SplitActions({ split, labels, releases }: { split: { id: string; status: string; level: string; labelId: string | null; releaseId: string | null; contractReference: string; revenueScope: string; effectiveFrom: string; effectiveTo: string | null; note: string; members: Member[] }; labels: { id: string; name: string }[]; releases: { id: string; title: string }[] }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [edit, setEdit] = useState(false);
  return (
    <>
      <RowActions actions={[
        { label: split.status === "DRAFT" ? t("Edit draft") : t("Create new revision"), onSelect: () => setEdit(true) },
        { label: t("Approve"), hidden: split.status !== "DRAFT", onSelect: async () => { try { await api(`/api/finance/splits/${split.id}`, { method: "POST" }); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } } },
      ]} />
      {edit && <SplitEditor splitId={split.id} labels={labels} releases={releases} initial={{ ...split, effectiveFrom: split.effectiveFrom.slice(0, 10), effectiveTo: split.effectiveTo?.slice(0, 10) ?? null }} onClose={() => setEdit(false)} />}
    </>
  );
}

export function StatementsToolbar() {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const m = new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() - 1, 1)).toISOString().slice(0, 7);
  const [start, setStart] = useState(m);
  const [end, setEnd] = useState(m);
  return (
    <div className="flex items-end gap-2">
      <Field label={t("From")}><input type="month" className="input" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
      <Field label={t("To")}><input type="month" className="input" value={end} onChange={(e) => setEnd(e.target.value)} /></Field>
      <button className="btn btn-primary" onClick={async () => { try { const r = await api<{ created: number }>("/api/finance/statements", { body: { periodStart: start, periodEnd: end } }); toast("success", t("{count} draft statement(s) created", { count: r.created })); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } }}>{t("Generate draft statements")}</button>
    </div>
  );
}

export function FinalizeButton({ id }: { id: string }) {
  const router = useRouter();
  const t = useT();
  return <button className="btn btn-sm" onClick={async () => { await api(`/api/finance/statements/${id}`, { method: "POST" }); router.refresh(); }}>{t("Finalize")}</button>;
}
