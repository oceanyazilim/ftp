"use client";
import { SlidersHorizontal, Download, Search, X } from "lucide-react";
import { useState } from "react";
import { useUrlParams } from "@/components/ui/table";
import { useT } from "@/components/shell/I18n";

const SEARCH_FIELDS = [
  { value: "all", label: "Quick search" }, { value: "title", label: "Release title" }, { value: "track", label: "Track title" },
  { value: "artist", label: "Artist" }, { value: "label", label: "Label" }, { value: "upc", label: "UPC" }, { value: "isrc", label: "ISRC" },
  { value: "catalog", label: "Catalog number" }, { value: "releaseId", label: "Release ID" }, { value: "deliveryId", label: "Delivery ID" },
];

const STATUSES = [["DRAFT", "Draft"], ["VALIDATION_FAILED", "Validation failed"], ["READY", "Ready for delivery"], ["ACTION_REQUIRED", "Action required"], ["ARCHIVED", "Archived"]];
const DSTATUS = [["NOT_PREPARED", "Not prepared"], ["PREPARING", "Preparing"], ["PREPARED", "Package prepared"], ["QUEUED", "Queued"], ["UPLOADING", "Uploading"], ["INTERRUPTED", "Interrupted"], ["FAILED", "Failed"], ["UPLOADED", "Uploaded"], ["CANCELLED", "Cancelled"]];

/** Status tabs — each one is a plain URL filter the list query already understands. */
const TABS: { key: string; label: string; patch: Record<string, string | null> }[] = [
  { key: "all", label: "All", patch: { status: null, deliveryStatus: null } },
  { key: "drafts", label: "Drafts", patch: { status: "DRAFT,VALIDATION_FAILED", deliveryStatus: null } },
  { key: "correction", label: "Correction requested", patch: { status: "ACTION_REQUIRED", deliveryStatus: null } },
  { key: "ready", label: "Ready", patch: { status: "READY", deliveryStatus: null } },
  { key: "delivered", label: "Delivered", patch: { status: null, deliveryStatus: "UPLOADED" } },
];

export function ReleaseFilters({ labels, artists, partners, genres, countries, presetStatus }: {
  labels: { id: string; name: string }[]; artists: { id: string; displayName: string }[]; partners: { id: string; name: string }[]; genres: readonly string[];
  countries: { code: string; name: string }[]; presetStatus?: boolean;
}) {
  const { sp, set } = useUrlParams();
  const t = useT();
  const inlineKeys = ["status", "labelId", "artistId", "type", "from", "to"];
  const advancedKeys = ["deliveryStatus", "ackStatus", "genre", "territory", "partnerId", "explicit", "missing"];
  const activeAdvanced = advancedKeys.filter((k) => sp.get(k)).length;
  const activeCount = [...inlineKeys, ...advancedKeys].filter((k) => sp.get(k)).length;
  const status = sp.get("status") ?? "";
  const dstatus = sp.get("deliveryStatus") ?? "";
  const activeTab = TABS.find((tab) => (tab.patch.status ?? "") === status && (tab.patch.deliveryStatus ?? "") === dstatus)?.key;
  const [open, setOpen] = useState(advancedKeys.some((k) => sp.get(k) && !(k === "deliveryStatus" && activeTab === "delivered")));

  /** Compact select; a URL value that is not one of the options (e.g. a combined status) stays visible. */
  const compact = (param: string, label: string, anyLabel: string, opts: [string, string][], disabled?: boolean) => {
    const v = sp.get(param) ?? "";
    const known = !v || opts.some(([o]) => o === v);
    const custom = v.split(",").map((x) => opts.find(([o]) => o === x)?.[1] ?? x).join(", ");
    return (
      <select className="input h-[34px] w-auto max-w-[200px] text-[13px]" aria-label={t(label)} value={v} disabled={disabled} onChange={(e) => set({ [param]: e.target.value || null })}>
        <option value="">{t(anyLabel)}</option>
        {!known && <option value={v}>{custom}</option>}
        {opts.map(([o, l]) => <option key={o} value={o}>{l}</option>)}
      </select>
    );
  };
  const sel = (param: string, label: string, opts: [string, string][]) => (
    <label className="block">
      <span className="label">{t(label)}</span>
      <select className="input" value={sp.get(param) ?? ""} onChange={(e) => set({ [param]: e.target.value || null })}>
        <option value="">{t("Any")}</option>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );

  return (
    <div className="mb-4 space-y-3">
      {!presetStatus && (
        <div className="flex gap-1 border-b border-line" role="tablist" aria-label={t("Release status")}>
          {TABS.map((tab) => (
            <button key={tab.key} type="button" role="tab" aria-selected={activeTab === tab.key} onClick={() => set(tab.patch)}
              className={`-mb-px border-b-2 px-3 pb-2.5 pt-1 text-[13.5px] ${activeTab === tab.key ? "border-ink font-medium text-ink" : "border-transparent text-ink-2 hover:text-ink"}`}>
              {t(tab.label)}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <form className="flex items-center" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget); set({ q: String(f.get("q") ?? ""), field: String(f.get("field") ?? "all") }); }}>
          <select name="field" defaultValue={sp.get("field") ?? "all"} className="input h-[34px] w-auto rounded-r-none border-r-0 text-[13px]" aria-label={t("Search in")}>
            {SEARCH_FIELDS.map((f) => <option key={f.value} value={f.value}>{t(f.label)}</option>)}
          </select>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-3" />
            <input name="q" defaultValue={sp.get("q") ?? ""} placeholder={t("Title, artist, UPC, ISRC, catalog number…")} className="input h-[34px] w-[300px] rounded-l-none pl-8" aria-label={t("Search releases")} />
          </div>
          <button className="btn ml-2 h-[34px]" type="submit">{t("Search")}</button>
        </form>
        <div className="flex-1" />
        <a className="btn h-[34px]" href={`/api/releases/export?${sp.toString()}`}><Download className="h-4 w-4" />{t("Export")}</a>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {compact("status", "Release status", "All statuses", (STATUSES as [string, string][]).map(([v, l]) => [v, t(l)]), presetStatus)}
        {compact("labelId", "Label", "All labels", labels.map((l) => [l.id, l.name]))}
        {compact("artistId", "Artist", "All artists", artists.map((a) => [a.id, a.displayName]))}
        {compact("type", "Release type", "All types", [["SINGLE", t("Single")], ["EP", "EP"], ["ALBUM", t("Album")]])}
        <div className="flex items-center gap-1">
          <input type="date" className="input h-[34px] w-[150px] text-[13px]" aria-label={t("Release date from")} title={t("Release date from")} value={sp.get("from") ?? ""} onChange={(e) => set({ from: e.target.value || null })} />
          <span className="text-ink-3">–</span>
          <input type="date" className="input h-[34px] w-[150px] text-[13px]" aria-label={t("Release date to")} title={t("Release date to")} value={sp.get("to") ?? ""} onChange={(e) => set({ to: e.target.value || null })} />
        </div>
        <button type="button" className={`btn h-[34px] ${open ? "border-ink-3 bg-subtle" : ""}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <SlidersHorizontal className="h-4 w-4" />{t("Advanced search")}{activeAdvanced ? ` (${activeAdvanced})` : ""}
        </button>
        {(activeCount > 0 || sp.get("q")) && (
          <button type="button" className="btn btn-ghost h-[34px]" onClick={() => set(Object.fromEntries([...inlineKeys.filter((k) => !(presetStatus && k === "status")), ...advancedKeys, "q"].map((k) => [k, null])))}>
            <X className="h-4 w-4" />{t("Clear filters")}
          </button>
        )}
      </div>

      {open && (
        <div className="panel grid grid-cols-2 gap-3 p-4 md:grid-cols-4 xl:grid-cols-7">
          {sel("deliveryStatus", "Delivery status", (DSTATUS as [string, string][]).map(([v, l]) => [v, t(l)]))}
          {sel("ackStatus", "Acknowledgement", [["PENDING", t("Awaiting")], ["ACCEPTED", t("Accepted")], ["REJECTED", t("Rejected")]])}
          {sel("genre", "Genre", genres.map((g) => [g, g]))}
          {sel("territory", "Territory", countries.map((c) => [c.code, `${c.code} — ${c.name}`]))}
          {partners.length > 0 && sel("partnerId", "Distribution partner", partners.map((p) => [p.id, p.name]))}
          {sel("explicit", "Explicit content", [["EXPLICIT", t("Explicit")], ["CLEAN", t("Clean")], ["NOT_EXPLICIT", t("Not explicit")]])}
          {sel("missing", "Missing", [["metadata", t("Missing metadata")], ["artwork", t("Missing artwork")], ["audio", t("Missing audio")]])}
        </div>
      )}
    </div>
  );
}
