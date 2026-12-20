"use client";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { api } from "@/lib/client";
import { useT } from "@/components/shell/I18n";
import { Modal, useToast } from "@/components/ui/overlay";

/**
 * Platform administrators decide which stores an account distributes to.
 * "All stores" saves an empty scope, so stores added to the catalogue later are included automatically.
 * Account users only see the result ("store coverage is defined by contract").
 */
export function StoreScopeButton({ orgId, orgName, scope, stores }: { orgId: string; orgName: string; scope: string[]; stores: readonly string[] }) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const initial = useMemo(() => new Set(scope.length ? scope : stores), [scope, stores]);
  const auto = !scope.length || scope.length === stores.length;
  const [all, setAll] = useState(auto);
  const [picked, setPicked] = useState<Set<string>>(initial);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const shown = stores.filter((s) => s.toLowerCase().includes(q.trim().toLowerCase()));
  const label = auto ? t("All stores (new stores added automatically)") : t("{count} of {total} stores", { count: scope.length, total: stores.length });

  const save = async () => {
    if (!all && picked.size === stores.length) { toast("error", t("Every store is selected. Clear at least one, or choose All stores.")); return; }
    if (!all && !picked.size) { toast("error", t("Select at least one store.")); return; }
    setBusy(true);
    try {
      await api(`/api/organizations/${orgId}/stores`, { method: "PUT", body: { stores: all ? [] : [...picked] } });
      toast("success", t("Store coverage saved"));
      setOpen(false);
      router.refresh();
    } catch (e) { toast("error", t((e as Error).message)); } finally { setBusy(false); }
  };

  return (
    <>
      <button type="button" className="link text-left" onClick={() => { setAll(auto); setPicked(new Set(initial)); setQ(""); setOpen(true); }}>{label}</button>
      <Modal open={open} onOpenChange={setOpen} width={640} title={t("Distributed stores — {name}", { name: orgName })}
        description={t("The account can only distribute to the selected stores. Users of the account cannot change this.")}
        footer={<>
          <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>{t("Cancel")}</button>
          <button type="button" className="btn btn-primary" onClick={save} disabled={busy}>{busy ? t("Saving…") : t("Save")}</button>
        </>}>
        <div className="mb-3 space-y-2" role="radiogroup" aria-label={t("Distributed stores")}>
          <label className="flex items-start gap-2">
            <input type="radio" name={`store-scope-${orgId}`} className="mt-0.5" checked={all} onChange={() => setAll(true)} />
            <span>{t("All stores")}<span className="block text-[12px] text-ink-2">{t("Automatic distribution: stores added later are included without any change.")}</span></span>
          </label>
          <label className="flex items-start gap-2">
            <input type="radio" name={`store-scope-${orgId}`} className="mt-0.5" checked={!all} onChange={() => setAll(false)} />
            <span>{t("Only selected stores")}<span className="block text-[12px] text-ink-2">{t("Stores added later are not included until you select them.")}</span></span>
          </label>
        </div>
        {!all && <>
        <div className="mb-2 flex items-center gap-2">
          <input className="input" placeholder={t("Search stores")} value={q} onChange={(e) => setQ(e.target.value)} />
          <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set(stores))}>{t("Select all")}</button>
          <button type="button" className="btn btn-sm" onClick={() => setPicked(new Set())}>{t("Clear")}</button>
        </div>
        <div className="mb-2 text-[12px] text-ink-2">{t("{count} of {total} selected", { count: picked.size, total: stores.length })}</div>
        <div className="grid max-h-[50vh] grid-cols-2 gap-x-4 gap-y-1 overflow-y-auto bg-subtle px-3 py-2 text-[12px]">
          {shown.map((s) => (
            <label key={s} className="flex items-center gap-2 py-0.5">
              <input type="checkbox" checked={picked.has(s)} onChange={(e) => setPicked((p) => { const n = new Set(p); if (e.target.checked) n.add(s); else n.delete(s); return n; })} />{s}
            </label>
          ))}
        </div>
        </>}
      </Modal>
    </>
  );
}
