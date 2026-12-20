"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { useToast } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";

/** Believe "Rapor tipi" options → our report type (+ optional row filter field). */
const SCOPES = [
  { key: "allCatalog", label: "Full catalog", type: "FULL_CATALOG" },
  { key: "atLeastLabel", label: "Select label", type: "FULL_CATALOG", field: "labelName" },
  { key: "atLeastArtist", label: "Select artist", type: "FULL_CATALOG", field: "artistName" },
  { key: "atLeastRelease", label: "Select album", type: "FULL_CATALOG", field: "releaseTitle" },
  { key: "atLeastTrack", label: "Select track", type: "FULL_CATALOG", field: "trackTitle" },
  { key: "atLeastStore", label: "Select platform", type: "FULL_CATALOG", field: "store" },
  { key: "atLeastCountry", label: "Select country", type: "FULL_CATALOG", field: "territory" },
  { key: "perLabels", label: "Per label", type: "PER_LABEL" },
  { key: "perArtists", label: "Per artist", type: "PER_ARTIST" },
  { key: "perReleases", label: "Per album", type: "PER_RELEASE" },
  { key: "perStores", label: "Per store", type: "PER_STORE" },
  { key: "perCountries", label: "Per country", type: "PER_TERRITORY" },
] as const satisfies readonly { key: string; label: string; type: string; field?: string }[];
type Scope = (typeof SCOPES)[number];

/** Content types as Believe lists them. Only audio exists in our data; the choice does not change the query. */
const CONTENT = [
  { key: "audio", label: "Audio", enabled: true },
  { key: "classical", label: "Western Classical Music", enabled: true },
  { key: "video", label: "Video", enabled: false },
  { key: "ringtone", label: "Ringtone", enabled: false },
] as const;

/** Short month = first three letters of the month name (Oca, Şub, … / Jan, Feb, … / Янв, Фев, …). */
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const STEPS = [{ label: "Select period", sub: "At most 3 months" }, { label: "Report type" }, { label: "Generate" }];

type YM = { y: number; m: number };
const ymStr = (v: YM) => `${v.y}-${String(v.m + 1).padStart(2, "0")}`;
const idx = (v: YM) => v.y * 12 + v.m;

const NAV = "inline-flex h-[37px] items-center gap-1.5 rounded-[3px] bg-primary px-[15px] text-[12px] text-white hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-50";

function MonthPicker({ title, value, onChange }: { title: string; value: YM; onChange: (v: YM) => void }) {
  const t = useT();
  const [year, setYear] = useState(value.y);
  return (
    <div>
      <div className="mb-2 text-[12px] font-bold uppercase">{title}</div>
      <div className="w-[356px]">
        <div className="flex h-[34px] items-center justify-between text-[12px] font-bold">
          <button type="button" className="h-full w-[54px] rounded-[4px] hover:bg-subtle" onClick={() => setYear(year - 1)} aria-label={t("Previous year")}>«</button>
          <span>{year}</span>
          <button type="button" className="h-full w-[54px] rounded-[4px] hover:bg-subtle" onClick={() => setYear(year + 1)} aria-label={t("Next year")}>»</button>
        </div>
        <div className="grid grid-cols-4">
          {LONG.map((k, i) => {
            const sel = value.y === year && value.m === i;
            return <button key={k} type="button" aria-pressed={sel} className={`h-[54px] w-[89px] rounded-[4px] text-[12px] ${sel ? "bg-primary text-white" : "hover:bg-subtle"}`} onClick={() => onChange({ y: year, m: i })}>{t(k).slice(0, 3)}</button>;
          })}
        </div>
      </div>
    </div>
  );
}

function ValuesPicker({ field, start, end, values, onChange }: { field: string; start: string; end: string; values: string[]; onChange: (v: string[]) => void }) {
  const t = useT();
  const [q, setQ] = useState("");
  const [opts, setOpts] = useState<string[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    const ac = new AbortController();
    const h = setTimeout(async () => {
      try {
        const r = await api<{ values: string[] }>(`/api/finance/report-values?${new URLSearchParams({ field, periodStart: start, periodEnd: end, q })}`, { signal: ac.signal });
        setOpts(r.values); setErr(null);
      } catch (e) { if (!ac.signal.aborted) setErr((e as Error).message); }
    }, 250);
    return () => { clearTimeout(h); ac.abort(); };
  }, [field, start, end, q]);
  const list = [...values.filter((v) => !opts?.includes(v)), ...(opts ?? [])];
  return (
    <div className="w-[356px]">
      <input className="input" placeholder={t("Search")} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="mt-2 max-h-[240px] overflow-y-auto rounded-[4px] border border-line py-1">
        {err ? <div className="px-2 py-1 text-[12px] text-error">{t(err)}</div>
          : opts === null ? <div className="px-2 py-1 text-[12px] text-ink-2">{t("Loading…")}</div>
          : list.length === 0 ? <div className="px-2 py-1 text-[12px] text-ink-2">{t("No results")}</div>
          : list.map((v) => {
            const on = values.includes(v);
            return (
              <label key={v} className="flex items-center gap-2 px-2 py-1 text-[12px]">
                <input type="checkbox" checked={on} disabled={!on && values.length >= 100} onChange={() => onChange(on ? values.filter((x) => x !== v) : [...values, v])} />
                <span className="truncate">{v}</span>
              </label>
            );
          })}
      </div>
      <div className="hint">{t("{count} selected", { count: values.length })}</div>
    </div>
  );
}

/** Believe "RAPORUNUZU OLUŞTURUN": 1 Dönem seç → 2 Rapor tipi → 3 Oluştur. */
export function ReportWizard({ hasData }: { hasData: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [initial] = useState<YM>(() => { const d = new Date(); const p = new Date(d.getFullYear(), d.getMonth() - 1, 1); return { y: p.getFullYear(), m: p.getMonth() }; });
  const [step, setStep] = useState(0);
  const [start, setStart] = useState<YM>(initial);
  const [end, setEnd] = useState<YM>(initial);
  const [scope, setScope] = useState<Scope>(SCOPES[0]);
  const [values, setValues] = useState<string[]>([]);
  const [content, setContent] = useState<string>("audio");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const field = "field" in scope ? scope.field : null;
  const periodError = idx(end) < idx(start) ? "The end month must not be before the start month." : idx(end) - idx(start) + 1 > 3 ? "The period can be at most 3 months." : null;
  const canNext = step === 0 ? !periodError : !field || values.length > 0;
  const month = (v: YM) => `${t(LONG[v.m]!)} ${v.y}`;
  const periodText = idx(start) === idx(end) ? month(start) : t("From {from} To {to}", { from: month(start), to: month(end) });
  const setPeriod = (s: YM, e: YM) => { setStart(s); setEnd(e); setValues([]); };

  async function create() {
    setBusy(true); setErr(null);
    try {
      await api("/api/finance/reports", { body: { periodStart: ymStr(start), periodEnd: ymStr(end), reportType: scope.type, scope: scope.key, ...(field ? { filter: { field, values } } : {}) } });
      toast("success", t("Report generation started"));
      setStep(0); setScope(SCOPES[0]); setValues([]);
      router.refresh();
    } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
  }

  return (
    <div>
      <ol className="flex">
        {STEPS.map((s, i) => (
          <li key={s.label} className="flex-1">
            <div className="flex items-center gap-2 py-3">
              <span className={`inline-flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-full text-[16.8px] font-bold ${i === step ? "bg-primary text-white" : "bg-subtle text-ink-3"}`}>{i + 1}</span>
              <span className={`text-[12px] ${i === step ? "font-bold text-ink" : "text-ink-3"}`}>{t(s.label)}{s.sub && <span className="ml-1.5 font-normal">{t(s.sub)}</span>}</span>
            </div>
          </li>
        ))}
      </ol>

      <div className="pt-3">
        {step === 0 && (
          <div>
            <div className="flex flex-wrap gap-10">
              <MonthPicker title={t("From this date")} value={start} onChange={(v) => setPeriod(v, end)} />
              <MonthPicker title={t("To this date")} value={end} onChange={(v) => setPeriod(start, v)} />
            </div>
            {periodError && <div className="mt-3 text-[12px] text-error">{t(periodError)}</div>}
          </div>
        )}

        {step === 1 && (
          <div className="flex flex-wrap gap-10">
            <div>
              <div role="radiogroup" aria-label={t("Report type")}>
                {SCOPES.map((o) => (
                  <label key={o.key} className="flex h-[24px] items-center gap-2 text-[12px]">
                    <input type="radio" name="report-scope" checked={scope.key === o.key} onChange={() => { setScope(o); setValues([]); }} />{t(o.label)}
                  </label>
                ))}
              </div>
              <div role="radiogroup" className="mt-4">
                {CONTENT.map((c) => (
                  <label key={c.key} className={`flex h-[24px] items-center gap-2 text-[12px] ${c.enabled ? "" : "cursor-not-allowed text-ink-3"}`} title={c.enabled ? undefined : t("Unavailable")}>
                    <input type="radio" name="report-content" disabled={!c.enabled} checked={content === c.key} onChange={() => setContent(c.key)} />{t(c.label)}
                  </label>
                ))}
              </div>
            </div>
            {field && <ValuesPicker key={field} field={field} start={ymStr(start)} end={ymStr(end)} values={values} onChange={setValues} />}
          </div>
        )}

        {step === 2 && (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1 text-[12px]">
            <dt className="text-ink-2">{t("Period")}</dt><dd>{periodText}</dd>
            <dt className="text-ink-2">{t("Report type")}</dt><dd>{t(scope.label)}{field && values.length > 0 && `: ${values.join(", ")}`}</dd>
          </dl>
        )}
      </div>

      <div className="mt-4 flex items-center justify-end gap-2">
        {!hasData && <span className="mr-2 text-[12px] text-ink-2">{t("Import a financial report first.")}</span>}
        {err && <span className="mr-2 text-[12px] text-error">{err}</span>}
        {step > 0 && <button type="button" className={NAV} onClick={() => setStep(step - 1)}><span aria-hidden>‹‹</span>{t("Previous")}</button>}
        {step < 2
          ? <button type="button" className={NAV} disabled={!canNext} onClick={() => setStep(step + 1)}><span aria-hidden>››</span>{t("Next")}</button>
          : <button type="button" className={NAV} disabled={busy || !hasData} onClick={create}>{busy ? t("Generating…") : t("Generate")}</button>}
      </div>
    </div>
  );
}
