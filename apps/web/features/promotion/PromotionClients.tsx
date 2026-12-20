"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Plus } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { Modal, RowActions } from "@/components/ui/overlay";
import { FileDrop } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";

interface Campaign { id?: string; releaseId: string; title: string; platform: string; startDate: string; endDate: string; budget: string; currency: string; creativeNotes: string; externalLinks: string; status: string }
const EMPTY: Campaign = { releaseId: "", title: "", platform: "", startDate: "", endDate: "", budget: "", currency: "", creativeNotes: "", externalLinks: "", status: "PLANNED" };

export function CampaignEditor({ initial, releases, onClose }: { initial?: Campaign; releases: { id: string; title: string }[]; onClose: () => void }) {
  const router = useRouter();
  const t = useT();
  const [v, setV] = useState<Campaign>(initial ?? EMPTY);
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={v.id ? t("Edit campaign") : t("New campaign")} width={680}
      footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" onClick={async () => {
        setErr(null);
        const body = { releaseId: v.releaseId || null, title: v.title, platform: v.platform, startDate: v.startDate || null, endDate: v.endDate || null, budget: v.budget || null, currency: v.currency || null, creativeNotes: v.creativeNotes, externalLinks: v.externalLinks.split(/\s+/).filter(Boolean), status: v.status };
        try { if (v.id) await api(`/api/promotion/campaigns/${v.id}`, { method: "PUT", body }); else await api("/api/promotion/campaigns", { body }); onClose(); router.refresh(); } catch (e) { setErr(t((e as Error).message)); }
      }}>{t("Save")}</button></>}>
      <div className="space-y-3">
        <Banner tone="info">{t("Campaigns are internal planning records. Ocean Delivery does not create ads or start paid campaigns on any platform; changing the status only updates this record.")}</Banner>
        <div className="grid gap-3 md:grid-cols-2">
          <Field label={t("Campaign title")} required><input className="input" value={v.title} onChange={(e) => setV({ ...v, title: e.target.value })} /></Field>
          <Field label={t("Release")}><select className="input" value={v.releaseId} onChange={(e) => setV({ ...v, releaseId: e.target.value })}><option value="">—</option>{releases.map((r) => <option key={r.id} value={r.id}>{r.title || t("Untitled")}</option>)}</select></Field>
          <Field label={t("Platform")} required><input className="input" value={v.platform} onChange={(e) => setV({ ...v, platform: e.target.value })} placeholder={t("e.g. VK, Yandex Music, TikTok")} /></Field>
          <Field label={t("Status")}><select className="input" value={v.status} onChange={(e) => setV({ ...v, status: e.target.value })}>{[["PLANNED", "Planned"], ["ACTIVE", "Active (internal)"], ["PAUSED", "Paused"], ["COMPLETED", "Completed"], ["CANCELLED", "Cancelled"]].map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
          <Field label={t("Start date")}><input type="date" className="input" value={v.startDate} onChange={(e) => setV({ ...v, startDate: e.target.value })} /></Field>
          <Field label={t("End date")}><input type="date" className="input" value={v.endDate} onChange={(e) => setV({ ...v, endDate: e.target.value })} /></Field>
          <Field label={t("Budget")}><input className="input text-right" inputMode="decimal" value={v.budget} onChange={(e) => setV({ ...v, budget: e.target.value.replace(",", ".") })} /></Field>
          <Field label={t("Currency")}><input className="input uppercase" maxLength={3} value={v.currency} onChange={(e) => setV({ ...v, currency: e.target.value.toUpperCase() })} placeholder="EUR" /></Field>
        </div>
        <Field label={t("Creative notes")}><textarea className="input" rows={3} value={v.creativeNotes} onChange={(e) => setV({ ...v, creativeNotes: e.target.value })} /></Field>
        <Field label={t("External links")} hint={t("One URL per line. Links are stored only; nothing is fetched.")}><textarea className="input" rows={2} value={v.externalLinks} onChange={(e) => setV({ ...v, externalLinks: e.target.value })} /></Field>
        {err && <Banner tone="error">{err}</Banner>}
      </div>
    </Modal>
  );
}

export function NewCampaignButton({ releases }: { releases: { id: string; title: string }[] }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return <>{open && <CampaignEditor releases={releases} onClose={() => setOpen(false)} />}<button className="btn btn-primary" onClick={() => setOpen(true)}><Plus className="h-4 w-4" />{t("New campaign")}</button></>;
}

export function CampaignActions({ c, releases }: { c: Campaign & { id: string }; releases: { id: string; title: string }[] }) {
  const router = useRouter();
  const t = useT();
  const [open, setOpen] = useState(false);
  const setStatus = async (status: string) => {
    await api(`/api/promotion/campaigns/${c.id}`, { method: "PUT", body: { releaseId: c.releaseId || null, title: c.title, platform: c.platform, startDate: c.startDate || null, endDate: c.endDate || null, budget: c.budget || null, currency: c.currency || null, creativeNotes: c.creativeNotes, externalLinks: c.externalLinks.split(/\s+/).filter(Boolean), status } });
    router.refresh();
  };
  return (
    <>
      <RowActions actions={[
        { label: t("Edit"), onSelect: () => setOpen(true) },
        { label: t("Start campaign (internal status)"), hidden: c.status !== "PLANNED" && c.status !== "PAUSED", onSelect: () => setStatus("ACTIVE"), title: t("Only changes the status in Ocean Delivery") },
        { label: t("Pause"), hidden: c.status !== "ACTIVE", onSelect: () => setStatus("PAUSED") },
        { label: t("Mark completed"), hidden: c.status === "COMPLETED" || c.status === "CANCELLED", onSelect: () => setStatus("COMPLETED") },
      ]} />
      {open && <CampaignEditor initial={c} releases={releases} onClose={() => setOpen(false)} />}
    </>
  );
}

export function PromoUpload({ campaigns }: { campaigns: { id: string; title: string }[] }) {
  const router = useRouter();
  const t = useT();
  const [campaignId, setCampaignId] = useState("");
  const [title, setTitle] = useState("");
  return (
    <div className="panel mb-4 grid gap-3 p-4 md:grid-cols-[1fr_1fr_2fr]">
      <Field label={t("Title")}><input className="input" value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
      <Field label={t("Campaign")}><select className="input" value={campaignId} onChange={(e) => setCampaignId(e.target.value)}><option value="">—</option>{campaigns.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}</select></Field>
      <div className="self-end"><FileDrop purpose="promo-asset" targetId="00000000-0000-4000-8000-000000000000" accept="image/jpeg,image/png,image/webp,video/mp4,application/pdf" label={t("Upload image, video or PDF")} extra={{ title: title || undefined, campaignId: campaignId || null }} onDone={() => { setTitle(""); router.refresh(); }} compact /></div>
    </div>
  );
}

export function PromoAssetActions({ id }: { id: string }) {
  const router = useRouter();
  const t = useT();
  return <RowActions actions={[{ label: t("Download"), href: `/api/assets/promo/${id}?download=1` }, { label: t("Delete"), danger: true, onSelect: async () => { await api(`/api/promotion/assets/${id}`, { method: "DELETE" }); router.refresh(); } }]} />;
}
