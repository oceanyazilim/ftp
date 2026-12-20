"use client";
/**
 * Generic import wizard: upload → (worker parses; formulas are never
 * evaluated) → column mapping → row validation preview → commit (worker).
 * Successful, failed and skipped rows are reported separately.
 */
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Upload } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field, Spinner } from "@/components/ui/primitives";
import { useT } from "@/components/shell/I18n";

export type ImportKind = "BULK_RELEASE" | "ANALYTICS" | "FINANCE";
interface FieldDef { key: string; label: string; required: boolean }
interface JobView {
  job: { id: string; kind: string; status: string; sourceFilename: string; headers: string[]; columnMapping: Record<string, string> | null; rowCount: number; validCount: number; successCount: number; failedCount: number; skippedCount: number; error: string | null };
  rows: { id: string; rowNumber: number; status: string; data: Record<string, string>; issues: { severity: string; message: string }[]; createdEntityId: string | null }[];
  total: number; counts: Record<string, number>; fields: FieldDef[];
}

export function ImportWizard({ kind, jobId, extraOptions, onCompletedHint }: { kind: ImportKind; jobId?: string; extraOptions?: { key: string; label: string; placeholder?: string; required?: boolean }[]; onCompletedHint?: React.ReactNode }) {
  const router = useRouter();
  const t = useT();
  const [id, setId] = useState<string | null>(jobId ?? null);
  const [view, setView] = useState<JobView | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [filter, setFilter] = useState<string>("");
  const [page, setPage] = useState(1);

  const load = useCallback(async () => {
    if (!id) return;
    const v = await api<JobView>(`/api/imports/${id}?page=${page}${filter ? `&status=${filter}` : ""}`);
    setView(v);
    if (v.job.columnMapping && !Object.keys(mapping).length) setMapping(v.job.columnMapping);
    return v;
  }, [id, page, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!id) return;
    let stop = false;
    const tick = async () => {
      try {
        const v = await load();
        if (!stop && v && ["UPLOADED", "PARSING", "IMPORTING"].includes(v.job.status)) setTimeout(tick, 1500);
        if (v && v.job.status === "COMPLETED") router.refresh();
      } catch (e) { setErr((e as Error).message); }
    };
    void tick();
    return () => { stop = true; };
  }, [id, load, router]);

  if (!id) {
    return (
      <form className="space-y-4" onSubmit={async (e) => {
        e.preventDefault(); setErr(null); setBusy(true);
        try {
          const fd = new FormData(e.currentTarget);
          const res = await fetch(`/api/imports?kind=${kind}`, { method: "POST", body: fd, headers: { "x-ocean-csrf": "1" } });
          const j = await res.json();
          if (!res.ok) throw new Error(j.error?.message ?? "Upload failed");
          setId(j.id);
          router.replace(`?job=${j.id}`);
        } catch (x) { setErr((x as Error).message); } finally { setBusy(false); }
      }}>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={t("File (.xlsx or .csv)")} htmlFor="file" required hint={t("Excel formulas are never executed. Large or malformed workbooks are rejected safely.")}><input id="file" name="file" type="file" accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required className="input py-1.5" /></Field>
          {extraOptions?.map((o) => <Field key={o.key} label={t(o.label)} htmlFor={o.key} required={o.required}><input id={o.key} name={o.key} className="input" placeholder={o.placeholder && t(o.placeholder)} required={o.required} /></Field>)}
        </div>
        {err && <Banner tone="error">{t(err)}</Banner>}
        <button className="btn btn-primary" disabled={busy}><Upload className="h-4 w-4" />{busy ? t("Uploading…") : t("Upload and preview")}</button>
      </form>
    );
  }
  if (!view) return <div className="flex items-center gap-2 text-ink-2"><Spinner />{t("Loading import…")}</div>;
  const j = view.job;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3 text-[13px]">
        <span className="font-medium">{j.sourceFilename}</span>
        <span className="pill bg-[#eef0f2]">{j.status.toLowerCase()}</span>
        <span className="text-ink-2">{t("{count} rows read", { count: j.rowCount })}</span>
        <button className="link text-[12.5px]" onClick={() => { setId(null); setView(null); setMapping({}); router.replace("?"); }}>{t("Start a new import")}</button>
      </div>
      {j.error && <Banner tone={j.status === "FAILED" ? "error" : "warning"}>{t(j.error)}</Banner>}
      {["UPLOADED", "PARSING"].includes(j.status) && <div className="flex items-center gap-2 text-ink-2"><Spinner />{t("Reading the file in the worker…")}</div>}
      {j.status === "IMPORTING" && <div className="flex items-center gap-2 text-ink-2"><Spinner />{t("Importing valid rows…")}</div>}

      {j.status === "PREVIEW" && (
        <div className="panel p-4">
          <div className="h-section mb-3">{t("Column mapping")}</div>
          <div className="grid gap-3 md:grid-cols-3 xl:grid-cols-4">
            {view.fields.map((f) => (
              <Field key={f.key} label={t(f.label)} required={f.required}>
                <select className={`input ${f.required && !mapping[f.key] ? "input-error" : ""}`} value={mapping[f.key] ?? ""} onChange={(e) => setMapping({ ...mapping, [f.key]: e.target.value })}>
                  <option value="">{t("— not mapped —")}</option>{j.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                </select>
              </Field>
            ))}
          </div>
          {err && <div className="mt-3"><Banner tone="error">{t(err)}</Banner></div>}
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button className="btn" disabled={busy} onClick={async () => {
              setBusy(true); setErr(null);
              try { setView(await api<JobView>(`/api/imports/${id}/mapping`, { method: "PUT", body: { mapping: Object.fromEntries(Object.entries(mapping).filter(([, v]) => v)) } })); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
            }}>{t("Validate rows")}</button>
            <button className="btn btn-primary" disabled={busy || !j.columnMapping || !(view.counts.VALID > 0)} onClick={async () => {
              setBusy(true); setErr(null);
              try { await api(`/api/imports/${id}/commit`, { method: "POST" }); await load(); setTimeout(() => void load(), 1200); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
            }}>{t("Import {count} valid row(s)", { count: view.counts.VALID ?? 0 })}</button>
            <button className="btn btn-ghost" onClick={async () => { await api(`/api/imports/${id}/cancel`, { method: "POST" }); void load(); }}>{t("Cancel import")}</button>
            {kind === "BULK_RELEASE" && <span className="text-[12.5px] text-ink-2">{t("Releases are created as drafts. Nothing is delivered.")}</span>}
          </div>
        </div>
      )}

      {j.status === "COMPLETED" && (
        <Banner tone="success" title={t("Import completed")}>{t("{imported} imported · {failed} failed · {skipped} skipped.", { imported: j.successCount, failed: j.failedCount, skipped: j.skippedCount })} {onCompletedHint}</Banner>
      )}

      <div>
        <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
          {[["", "All", view.total], ["VALID", "Valid"], ["INVALID", "Invalid"], ["IMPORTED", "Imported"], ["FAILED", "Failed"], ["SKIPPED", "Skipped"]].map(([k, l]) => (
            <button key={String(k)} className={`btn btn-sm ${filter === k ? "border-primary text-primary" : ""}`} onClick={() => { setFilter(String(k)); setPage(1); }}>{t(String(l))} {k ? view.counts[String(k)] ?? 0 : ""}</button>
          ))}
        </div>
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl text-[12.5px]">
            <thead><tr><th>{t("Row")}</th><th>{t("Status")}</th><th>{t("Issues")}</th>{j.headers.slice(0, 8).map((h) => <th key={h}>{h}</th>)}</tr></thead>
            <tbody>{view.rows.map((r) => (
              <tr key={r.id} className="[&>td]:h-9 align-top">
                <td className="tabular-nums text-ink-2">{r.rowNumber}</td>
                <td className={r.status === "INVALID" || r.status === "FAILED" ? "text-error" : r.status === "IMPORTED" ? "text-success" : ""}>{r.status.toLowerCase()}</td>
                <td className="max-w-[320px]">{r.issues.map((i, k) => <div key={k} className={i.severity === "error" ? "text-error" : "text-warning"}>{t(i.message)}</div>)}</td>
                {j.headers.slice(0, 8).map((h) => <td key={h} className="max-w-[180px] truncate">{r.data[h]}</td>)}
              </tr>
            ))}</tbody>
          </table>
        </div>
        {view.total > 50 && <div className="mt-2 flex items-center gap-2 text-[13px]"><button className="btn btn-sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>{t("Previous")}</button><span>{t("Page {page} / {pages}", { page, pages: Math.ceil(view.total / 50) })}</span><button className="btn btn-sm" disabled={page * 50 >= view.total} onClick={() => setPage(page + 1)}>{t("Next")}</button></div>}
      </div>
    </div>
  );
}
