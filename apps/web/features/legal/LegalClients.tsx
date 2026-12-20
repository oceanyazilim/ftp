"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { Modal, RowActions, useToast } from "@/components/ui/overlay";
import { FileDrop } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";
import { ACTIONS, CATEGORIES, PLATFORMS, STATUSES } from "./constants";
export { ACTIONS, CATEGORIES, PLATFORMS, STATUSES };


type CaseV = {
  externalClaimId: string; claimant: string; platform: string; category: string; action: string; labelId: string; artistId: string; releaseId: string; upc: string; isrc: string;
  territories: string; receivedDate: string; responseDeadline: string; status: string; assignedToId: string; notes: string; resolution: string;
};

export function CaseForm({ initial, caseId, version, refs }: {
  initial?: Partial<CaseV>; caseId?: string; version?: number;
  refs: { labels: { id: string; name: string }[]; artists: { id: string; displayName: string }[]; releases: { id: string; title: string }[]; users: { id: string; displayName: string }[] };
}) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [err, setErr] = useState<string | null>(null);
  const { register, handleSubmit, formState: { isSubmitting, isDirty } } = useForm<CaseV>({
    defaultValues: { externalClaimId: "", claimant: "", platform: "YOUTUBE", category: "SOUND_RECORDING_CLAIM", action: "REVIEW", labelId: "", artistId: "", releaseId: "", upc: "", isrc: "", territories: "", receivedDate: new Date().toISOString().slice(0, 10), responseDeadline: "", status: "OPEN", assignedToId: "", notes: "", resolution: "", ...initial },
  });
  return (
    <form className="space-y-4" onSubmit={handleSubmit(async (v) => {
      setErr(null);
      const n = (x: string) => x || null;
      const body = { version, ...v, labelId: n(v.labelId), artistId: n(v.artistId), releaseId: n(v.releaseId), assignedToId: n(v.assignedToId), responseDeadline: n(v.responseDeadline), territories: v.territories.split(/[;, ]+/).filter(Boolean).map((x) => x.toUpperCase()) };
      try {
        if (caseId) { await api(`/api/rights/cases/${caseId}`, { method: "PUT", body }); toast("success", t("Case saved")); router.refresh(); }
        else { const r = await api<{ id: string }>("/api/rights/cases", { body }); router.push(`/legal/cases/${r.id}`); }
      } catch (e) { setErr(t((e as Error).message)); }
    })}>
      <div className="grid gap-4 md:grid-cols-3">
        <Field label={t("Platform")} required><select className="input" {...register("platform")}>{PLATFORMS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t("Category")} required><select className="input" {...register("category")}>{CATEGORIES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t("Status")}><select className="input" {...register("status")}>{STATUSES.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t("Claimant")}><input className="input" {...register("claimant")} /></Field>
        <Field label={t("External claim ID")}><input className="input mono" {...register("externalClaimId")} /></Field>
        <Field label={t("Action")}><select className="input" {...register("action")}>{ACTIONS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t("Release")}><select className="input" {...register("releaseId")}><option value="">—</option>{refs.releases.map((r) => <option key={r.id} value={r.id}>{r.title || t("Untitled")}</option>)}</select></Field>
        <Field label={t("Label")}><select className="input" {...register("labelId")}><option value="">—</option>{refs.labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select></Field>
        <Field label={t("Artist")}><select className="input" {...register("artistId")}><option value="">—</option>{refs.artists.map((a) => <option key={a.id} value={a.id}>{a.displayName}</option>)}</select></Field>
        <Field label="UPC"><input className="input mono" {...register("upc")} /></Field>
        <Field label="ISRC"><input className="input mono" {...register("isrc")} /></Field>
        <Field label={t("Territories")} hint={t("Comma-separated ISO codes")}><input className="input mono" {...register("territories")} /></Field>
        <Field label={t("Received date")} required><input type="date" className="input" {...register("receivedDate")} /></Field>
        <Field label={t("Response deadline")} hint={t("In-app reminders 3 days before")}><input type="date" className="input" {...register("responseDeadline")} /></Field>
        <Field label={t("Assigned user")}><select className="input" {...register("assignedToId")}><option value="">{t("Unassigned")}</option>{refs.users.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}</select></Field>
      </div>
      <Field label={t("Internal notes")}><textarea className="input" rows={3} {...register("notes")} /></Field>
      <Field label={t("Resolution")}><textarea className="input" rows={2} {...register("resolution")} /></Field>
      {err && <Banner tone="error">{err}</Banner>}
      <button className="btn btn-primary" disabled={isSubmitting || (!!caseId && !isDirty)}>{isSubmitting ? t("Saving…") : caseId ? t("Save case") : t("Create case")}</button>
    </form>
  );
}

export function CaseEventForm({ caseId }: { caseId: string }) {
  const router = useRouter();
  const t = useT();
  const [type, setType] = useState<"NOTE" | "CORRESPONDENCE_IN" | "CORRESPONDENCE_OUT">("NOTE");
  const [body, setBody] = useState("");
  return (
    <div className="space-y-2">
      <div className="flex gap-2"><select className="input w-auto" value={type} onChange={(e) => setType(e.target.value as typeof type)}><option value="NOTE">{t("Internal note")}</option><option value="CORRESPONDENCE_IN">{t("Correspondence received")}</option><option value="CORRESPONDENCE_OUT">{t("Correspondence sent")}</option></select></div>
      <textarea className="input" rows={3} value={body} onChange={(e) => setBody(e.target.value)} placeholder={t("Record what happened. Nothing is sent to the platform from here.")} />
      <button className="btn btn-sm" disabled={!body.trim()} onClick={async () => { await api(`/api/rights/cases/${caseId}/events`, { body: { type, body } }); setBody(""); router.refresh(); }}>{t("Add entry")}</button>
    </div>
  );
}

export function EvidenceUpload({ caseId }: { caseId: string }) {
  const router = useRouter();
  const t = useT();
  return <FileDrop purpose="rights-document" targetId={caseId} accept=".pdf,.jpg,.jpeg,.png,.zip" label={t("Upload evidence")} hint={t("Stored in private storage; never publicly accessible.")} onDone={() => router.refresh()} />;
}

export function DocumentUpload({ releases }: { releases: { id: string; title: string }[] }) {
  const router = useRouter();
  const t = useT();
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState({ title: "", category: "CONTRACT", releaseId: "" });
  return (
    <>
      <button className="btn btn-primary" onClick={() => setOpen(true)}>{t("Upload document")}</button>
      <Modal open={open} onOpenChange={setOpen} title={t("Upload legal document")} width={520}>
        <div className="space-y-3">
          <Field label={t("Title")}><input className="input" value={meta.title} onChange={(e) => setMeta({ ...meta, title: e.target.value })} /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label={t("Category")}><select className="input" value={meta.category} onChange={(e) => setMeta({ ...meta, category: e.target.value })}>{[["CONTRACT", "Contract"], ["LICENSE", "License"], ["LABEL_COPY", "Label copy"], ["RIGHTS_EVIDENCE", "Rights evidence"], ["INVOICE", "Invoice"], ["OTHER", "Other"]].map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
            <Field label={t("Release (optional)")}><select className="input" value={meta.releaseId} onChange={(e) => setMeta({ ...meta, releaseId: e.target.value })}><option value="">—</option>{releases.map((r) => <option key={r.id} value={r.id}>{r.title || t("Untitled")}</option>)}</select></Field>
          </div>
          <FileDrop purpose="legal-document" targetId="00000000-0000-4000-8000-000000000000" accept=".pdf,.jpg,.jpeg,.png" label={t("Choose file")} extra={{ title: meta.title || undefined, category: meta.category, releaseId: meta.releaseId || null }} onDone={() => { setOpen(false); router.refresh(); }} />
        </div>
      </Modal>
    </>
  );
}

export function DocumentActions({ id }: { id: string }) {
  const router = useRouter();
  const t = useT();
  return <RowActions actions={[{ label: t("Download"), href: `/api/assets/legal/${id}?download=1` }, { label: t("Delete"), danger: true, onSelect: async () => { await api(`/api/documents/${id}`, { method: "DELETE" }); router.refresh(); } }]} />;
}
