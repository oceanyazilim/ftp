"use client";
/** Building blocks of the release wizard: cards, fields, choice lists, people and file pickers. */
import { useEffect, useId, useState, type ReactNode } from "react";
import { Lightbulb, Pencil, Plus, X } from "lucide-react";
import { api } from "@/lib/client";
import { Modal } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";
import type { ArtistRef } from "./types";

export function Card({ id, title, children }: { id?: string; title?: string; children: ReactNode }) {
  const t = useT();
  return (
    <section id={id} className="card scroll-mt-[92px]">
      {title && <h3 className="mb-5 text-[20px] font-bold tracking-[-0.01em] text-ink">{t(title)}</h3>}
      <div className="space-y-6">{children}</div>
    </section>
  );
}

export function F({ label, htmlFor, optional, tip, hint, error, children }: {
  label: string; htmlFor?: string; optional?: boolean; tip?: string; hint?: ReactNode; error?: string; children: ReactNode;
}) {
  const t = useT();
  return (
    <div>
      <div className="mb-2 flex items-center gap-1.5 text-[14px] font-semibold text-ink">
        <label htmlFor={htmlFor}>{t(label)}</label>
        {optional && <span className="font-medium text-ink-3">({t("Optional")})</span>}
        {tip && (
          <span className="group relative inline-flex cursor-help text-ink-3" tabIndex={0} aria-label={t(tip)}>
            <Lightbulb className="h-4 w-4" />
            <span role="tooltip" className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 hidden w-[260px] -translate-x-1/2 rounded-lg bg-surface px-3.5 py-3 text-[13px] font-normal leading-[18px] text-ink-2 shadow-[0_6px_24px_rgba(0,0,0,0.14)] group-hover:block group-focus:block">{t(tip)}</span>
          </span>
        )}
      </div>
      {children}
      {error ? <div className="mt-1.5 text-[13px] text-error" role="alert">{t(error)}</div> : hint ? <div className="mt-1.5 text-[13px] text-ink-3">{typeof hint === "string" ? t(hint) : hint}</div> : null}
    </div>
  );
}

export function Select({ id, value, onChange, options, error }: { id?: string; value: string; onChange: (v: string) => void; options: readonly (string | { value: string; label: string })[]; error?: boolean }) {
  return (
    <select id={id} className={`input ${error ? "input-error" : ""}`} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value=""></option>
      {options.map((o) => typeof o === "string" ? <option key={o} value={o}>{o}</option> : <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

export function Choice<V extends string>({ value, onChange, options, label }: { value: V | null; onChange: (v: V) => void; options: { value: V; label: string; hint?: string }[]; label: string }) {
  const t = useT();
  const name = useId();
  return (
    <div role="radiogroup" aria-label={t(label)} className="space-y-3">
      {options.map((o) => (
        <label key={o.value} className="flex cursor-pointer items-start gap-2.5 text-[14px] text-ink">
          <input type="radio" name={name} className="mt-[3px] h-4 w-4 accent-primary" checked={value === o.value} onChange={() => onChange(o.value)} />
          <span>{t(o.label)}{o.hint && <span className="mt-0.5 block text-[13px] text-ink-3">{t(o.hint)}</span>}</span>
        </label>
      ))}
    </div>
  );
}

const PRESET_VERSIONS = ["Cover", "Remix", "Live", "Acoustic", "Remastered"];

/** Version: the usual ones from a list, anything else as custom text. */
export function VersionField({ id, value, onChange }: { id: string; value: string; onChange: (v: string) => void }) {
  const t = useT();
  const [custom, setCustom] = useState(!!value && !PRESET_VERSIONS.includes(value));
  return (
    <div className="space-y-2">
      <select id={id} className="input" value={custom ? "__custom" : value} onChange={(e) => { const c = e.target.value === "__custom"; setCustom(c); onChange(c ? "" : e.target.value); }}>
        <option value=""></option>
        {PRESET_VERSIONS.map((v) => <option key={v} value={v}>{v}</option>)}
        <option value="__custom">{t("Custom")}</option>
      </select>
      {custom && <input className="input" aria-label={t("Custom version")} maxLength={200} value={value} onChange={(e) => onChange(e.target.value)} placeholder={t("Enter the version")} />}
    </div>
  );
}

// ───────────── People ─────────────

export interface RoleOption { key: string; label: string; /** Artist roles link to the artist database; the others store a name. */ artist: boolean }
export interface PersonRow { role: string; roleLabel: string; name: string; id?: string }

/** List of people with a dashed "Add" button that opens a role + name dialog. */
export function People({ rows, roles, title, hint, onAdd, onRemove, disabled, error, addId }: {
  rows: PersonRow[]; roles: RoleOption[]; title: string; hint?: string; disabled?: boolean; error?: boolean; addId: string;
  onAdd: (role: string, person: ArtistRef | string) => void; onRemove: (row: PersonRow) => void;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div>
      {hint && <p className="-mt-1 mb-2 text-[13px] text-ink-3">{t(hint)}</p>}
      {rows.length > 0 && (
        <ul className="mb-2 space-y-2">
          {rows.map((r) => (
            <li key={`${r.role}-${r.id ?? r.name}`} className="flex items-center gap-3 rounded-lg bg-subtle px-3 py-2">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-line text-[13px] font-semibold text-ink-2" aria-hidden>{r.name.slice(0, 1).toUpperCase()}</span>
              <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium">{r.name}</span>{roles.length !== 1 || roles[0]!.key !== r.role ? <span className="block text-[12.5px] text-ink-3">{t(r.roleLabel)}</span> : null}</span>
              {!disabled && <button type="button" className="rounded p-1 text-ink-3 hover:bg-black/5 hover:text-ink" aria-label={t("Remove {name}", { name: r.name })} onClick={() => onRemove(r)}><X className="h-4 w-4" /></button>}
            </li>
          ))}
        </ul>
      )}
      <button id={addId} type="button" disabled={disabled} onClick={() => setOpen(true)}
        className={`flex h-[46px] w-full items-center justify-center gap-2 rounded-lg border border-dashed text-[14px] font-semibold text-ink transition-colors hover:border-ink-3 hover:bg-subtle disabled:opacity-50 ${error ? "border-error" : "border-line"}`}>
        <Plus className="h-4 w-4" />{t("Add")}
      </button>
      {open && <PersonDialog title={title} roles={roles} onClose={() => setOpen(false)} onSubmit={(role, p) => { onAdd(role, p); setOpen(false); }} />}
    </div>
  );
}

function PersonDialog({ title, roles, onClose, onSubmit }: { title: string; roles: RoleOption[]; onClose: () => void; onSubmit: (role: string, p: ArtistRef | string) => void }) {
  const t = useT();
  const [role, setRole] = useState(roles.length === 1 ? roles[0]!.key : "");
  const [name, setName] = useState("");
  const [picked, setPicked] = useState<ArtistRef | null>(null);
  const [found, setFound] = useState<ArtistRef[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const uid = useId();
  const clean = name.trim().replace(/\s+/g, " ");
  useEffect(() => {
    if (!clean || picked) { setFound([]); return; }
    let live = true;
    const timer = setTimeout(() => api<ArtistRef[]>(`/api/artists?search=${encodeURIComponent(clean)}`).then((r) => live && setFound(r)).catch(() => live && setFound([])), 200);
    return () => { live = false; clearTimeout(timer); };
  }, [clean, picked]);

  const submit = async () => {
    if (!role) return setErr("Select a role.");
    if (!clean) return setErr("Enter a name.");
    if (clean.includes(";")) return setErr("Add each person separately; names cannot contain “;”.");
    if (!roles.find((r) => r.key === role)!.artist) return onSubmit(role, picked?.displayName ?? clean);
    if (picked) return onSubmit(role, picked);
    setBusy(true); setErr(null);
    try {
      // An exact match in the database is reused; otherwise the artist is created.
      const list = await api<ArtistRef[]>(`/api/artists?search=${encodeURIComponent(clean)}`);
      const same = list.filter((a) => a.displayName === clean);
      if (same.length > 1) { setFound(same); setErr("Several artists have this name. Pick one from the list."); return; }
      const a = same[0] ?? (await api<ArtistRef>("/api/artists", { body: { displayName: clean, artistType: "PERSON", profiles: [] } }));
      onSubmit(role, { id: a.id, displayName: a.displayName });
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t(title)} width={560}
      footer={<><button type="button" className="btn" onClick={onClose}>{t("Cancel")}</button><button type="button" className="btn btn-primary" disabled={busy} onClick={() => void submit()}>{t("Submit")}</button></>}>
      <div className="min-h-[190px] space-y-5 py-1">
        {roles.length > 1 && <F label="Role" htmlFor={`${uid}-r`}><Select id={`${uid}-r`} value={role} onChange={setRole} options={roles.map((r) => ({ value: r.key, label: t(r.label) }))} /></F>}
        <F label="Name" htmlFor={`${uid}-n`} error={err ?? undefined}>
          <input id={`${uid}-n`} autoFocus autoComplete="off" className="input" maxLength={300} value={name} placeholder={t("Enter or search a name")}
            onChange={(e) => { setName(e.target.value); setPicked(null); setErr(null); }} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void submit(); } }} />
        </F>
        {found.length > 0 && !picked && (
          <ul className="max-h-[180px] overflow-y-auto rounded-lg border border-line">
            {found.map((a) => <li key={a.id}><button type="button" className="flex w-full items-center gap-3 px-3 py-2 text-left text-[14px] hover:bg-subtle" onClick={() => { setPicked({ id: a.id, displayName: a.displayName }); setName(a.displayName); setErr(null); }}>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-line text-[12px] font-semibold text-ink-2" aria-hidden>{a.displayName.slice(0, 1).toUpperCase()}</span>{a.displayName}</button></li>)}
          </ul>
        )}
      </div>
    </Modal>
  );
}

// ───────────── Review ─────────────

export function ReviewCard({ title, rows, onEdit }: { title: string; rows: [string, ReactNode][]; onEdit: () => void }) {
  const t = useT();
  return (
    <section className="card">
      <div className="mb-4 flex items-center justify-between">
        <h3 className="text-[20px] font-bold tracking-[-0.01em]">{title}</h3>
        <button type="button" className="btn btn-sm" onClick={onEdit}><Pencil className="h-3.5 w-3.5" />{t("Edit")}</button>
      </div>
      <dl className="grid grid-cols-2 gap-x-6 gap-y-4">
        {rows.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[13px] text-ink-3">{t(k)}</dt><dd className="mt-0.5 break-words text-[14px] font-medium">{v || "--"}</dd></div>)}
      </dl>
    </section>
  );
}
