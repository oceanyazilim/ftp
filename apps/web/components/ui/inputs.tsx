"use client";
import { X, Plus, Search } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/components/shell/I18n";

/** Structured multi-value input (one person per entry — never a comma-joined string). */
export function TagInput({ value, onChange, placeholder = "Add name and press Enter", disabled, id, invalid }: {
  value: string[]; onChange: (v: string[]) => void; placeholder?: string; disabled?: boolean; id?: string; invalid?: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState("");
  const add = () => {
    const v = draft.trim().replace(/\s+/g, " ");
    if (v && !value.includes(v)) onChange([...value, v]);
    setDraft("");
  };
  return (
    <div className={`picker flex min-h-[32px] flex-wrap items-center gap-1 rounded-md border bg-white px-1.5 py-1 ${invalid ? "border-error" : "border-line"} ${disabled ? "bg-subtle" : "focus-within:border-primary"}`}>
      {value.map((v, i) => (
        <span key={`${v}-${i}`} className="inline-flex items-center gap-1 rounded-[3px] bg-[#eef0f2] px-1.5 py-0.5 text-[12.5px]">
          {v}
          {!disabled && <button type="button" aria-label={t("Remove {name}", { name: v })} onClick={() => onChange(value.filter((_, j) => j !== i))}><X className="h-3 w-3 text-ink-2" /></button>}
        </span>
      ))}
      {!disabled && (
        <input
          id={id} value={draft} placeholder={value.length ? "" : t(placeholder)}
          onChange={(e) => setDraft(e.target.value.replace(";", ""))}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === "Tab" && draft) { e.preventDefault(); add(); }
            if (e.key === "Backspace" && !draft && value.length) onChange(value.slice(0, -1));
          }}
          onBlur={add}
          className="min-w-[140px] flex-1 bg-transparent px-1 py-0.5 text-[13.5px] outline-none placeholder:text-ink-3"
        />
      )}
    </div>
  );
}

export interface ArtistOption { id: string; displayName: string; country?: string | null }

/** Searches the organization's artist database; can create a new artist inline. */
export function ArtistPicker({ value, onChange, disabled, invalid, id, allowCreate = true }: {
  value: ArtistOption[]; onChange: (v: ArtistOption[]) => void; disabled?: boolean; invalid?: boolean; id?: string; allowCreate?: boolean;
}) {
  const t = useT();
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [results, setResults] = useState<ArtistOption[]>([]);
  const [busy, setBusy] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!q.trim()) { setResults([]); return; }
    const timer = setTimeout(async () => {
      try { setResults(await api<ArtistOption[]>(`/api/artists?search=${encodeURIComponent(q.trim())}`)); } catch { setResults([]); }
    }, 200);
    return () => clearTimeout(timer);
  }, [q]);
  useEffect(() => {
    const h = (e: MouseEvent) => { if (box.current && !box.current.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, []);
  const pick = (a: ArtistOption) => {
    if (!value.some((v) => v.id === a.id)) onChange([...value, a]);
    setQ(""); setOpen(false);
  };
  const create = async () => {
    setBusy(true);
    try {
      const a = await api<{ id: string; displayName: string }>(`/api/artists`, { body: { displayName: q.trim(), artistType: "PERSON", profiles: [] } });
      pick(a);
    } finally { setBusy(false); }
  };
  return (
    <div ref={box} className="relative">
      <div className={`picker flex min-h-[32px] flex-wrap items-center gap-1 rounded-md border bg-white px-1.5 py-1 ${invalid ? "border-error" : "border-line"} ${disabled ? "bg-subtle" : "focus-within:border-primary"}`}>
        {value.map((a, i) => (
          <span key={a.id} className="inline-flex items-center gap-1 rounded-[3px] bg-primary-soft px-1.5 py-0.5 text-[12.5px] text-ink">
            {i > 0 && <span className="sr-only">,</span>}{a.displayName}
            {!disabled && <button type="button" aria-label={t("Remove {name}", { name: a.displayName })} onClick={() => onChange(value.filter((x) => x.id !== a.id))}><X className="h-3 w-3 text-ink-2" /></button>}
          </span>
        ))}
        {!disabled && (
          <span className="flex flex-1 items-center">
            <Search className="ml-1 h-3.5 w-3.5 text-ink-3" />
            <input id={id} value={q} onChange={(e) => { setQ(e.target.value); setOpen(true); }} onFocus={() => setOpen(true)} placeholder={value.length ? "" : t("Search artists")} className="min-w-[120px] flex-1 bg-transparent px-1.5 py-0.5 text-[13.5px] outline-none placeholder:text-ink-3" />
          </span>
        )}
      </div>
      {open && q.trim() && (
        <div className="absolute z-30 mt-1 max-h-64 w-full overflow-auto rounded-md border border-line bg-white py-1 shadow-[0_4px_16px_rgba(0,0,0,0.10)]">
          {results.map((a) => (
            <button type="button" key={a.id} onClick={() => pick(a)} className="flex w-full items-center justify-between px-3 py-1.5 text-left text-[13px] hover:bg-subtle">
              <span>{a.displayName}</span><span className="text-[12px] text-ink-3">{a.country ?? ""}</span>
            </button>
          ))}
          {allowCreate && (
            <button type="button" disabled={busy} onClick={create} className="flex w-full items-center gap-1.5 border-t border-line-soft px-3 py-1.5 text-left text-[13px] text-primary hover:bg-subtle">
              <Plus className="h-3.5 w-3.5" />{t("Create artist “{name}”", { name: q.trim() })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Territory selector. Worldwide (WW) is explicit and exclusive; it is never assumed. */
export function TerritoryPicker({ value, onChange, countries, disabled }: { value: string[]; onChange: (v: string[]) => void; countries: { code: string; name: string }[]; disabled?: boolean }) {
  const t = useT();
  const [q, setQ] = useState("");
  const ww = value.includes("WW");
  const filtered = useMemo(() => countries.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.code.toLowerCase() === q.toLowerCase()), [countries, q]);
  const uid = useId();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-4 text-[13px]">
        <label className="flex items-center gap-2"><input type="radio" name={uid} checked={ww} disabled={disabled} onChange={() => onChange(["WW"])} />{t("Worldwide (WW)")}</label>
        <label className="flex items-center gap-2"><input type="radio" name={uid} checked={!ww} disabled={disabled} onChange={() => onChange([])} />{t("Selected countries")}</label>
        {!ww && <span className="text-ink-2">{t("{count} selected", { count: value.length })}</span>}
      </div>
      {!ww && (
        <div className="rounded-md border border-line">
          <div className="flex items-center gap-2 border-b border-line px-2 py-1.5">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter countries")} className="input h-[30px]" disabled={disabled} />
            <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onChange([...new Set([...value, ...filtered.map((c) => c.code)])])}>{t("Select shown")}</button>
            <button type="button" className="btn btn-sm" disabled={disabled} onClick={() => onChange([])}>{t("Clear")}</button>
          </div>
          <div className="grid max-h-56 grid-cols-2 gap-x-3 overflow-auto px-3 py-2 text-[13px] lg:grid-cols-3">
            {filtered.map((c) => (
              <label key={c.code} className="flex items-center gap-2 py-0.5">
                <input type="checkbox" disabled={disabled} checked={value.includes(c.code)} onChange={(e) => onChange(e.target.checked ? [...value, c.code] : value.filter((x) => x !== c.code))} />
                <span className="mono w-6 text-ink-2">{c.code}</span><span className="truncate">{c.name}</span>
              </label>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function SelectList({ id, value, onChange, options, placeholder, disabled, invalid }: {
  id?: string; value: string; onChange: (v: string) => void; options: { value: string; label: string }[]; placeholder?: string; disabled?: boolean; invalid?: boolean;
}) {
  const t = useT();
  return (
    <select id={id} className={`input ${invalid ? "input-error" : ""}`} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)}>
      <option value="">{placeholder ? t(placeholder) : t("Select…")}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
    </select>
  );
}
