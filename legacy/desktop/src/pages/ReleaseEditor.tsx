import { useEffect, useMemo, useState } from "react";
import { api, errorText, resError, unwrap } from "../api";
import type { View } from "../App";
import { Badge, Field, Modal, NameList, PageHeader, ReadinessBadge, StatusBadge, useConfirm, useToast } from "../components/ui";
import { fmtBytes, fmtDate, fmtDuration, RULE_LABELS, t } from "../i18n";
import type { ArtworkInfo, Delivery, DeliveryPreview, Issue, Reference, Release, Res, Track, ValidationResult, WavInfo } from "../types";

type Tab = "info" | "tracks" | "artwork" | "deliver";

const EXCEL_HEADERS = [
  "UPC",
  "ISRC",
  "Release's artists",
  "Release's name",
  "Track's artists",
  "Track's name",
  "Track’s composers",
  "Track’s text author",
  "Share of Copyrights in Track (in %)",
  "Available countries",
  "Serial track’s number in the Release",
  "Original Release date",
  "Link to the Track’s file",
  "Link to the Artwork’s file",
  "Genre",
  "Label Name",
  "Internal catalogue code",
];

function blankRelease(): Release {
  return {
    id: "",
    upc: "",
    title: "",
    artists: [""],
    label: "",
    originalReleaseDate: "",
    territories: [],
    catalogCode: "",
    artworkPath: null,
    artworkConvertedPath: null,
    notes: "",
    createdAt: "",
    updatedAt: "",
    tracks: [],
  };
}

function blankTrack(genre: string, artists: string[]): Track {
  return {
    id: crypto.randomUUID(),
    position: 0,
    isrc: "",
    title: "",
    artists: artists.filter((a) => a.trim()).length ? [...artists] : [""],
    composers: [""],
    lyricists: [""],
    producers: [],
    instrumental: false,
    genre,
    wavPath: null,
  };
}

const fileName = (p: string | null) => (p ? p.split(/[\\/]/).pop() ?? p : "");

function fieldTab(f: string): Tab {
  if (f.startsWith("tracks")) return "tracks";
  if (f === "artwork") return "artwork";
  return "info";
}

export default function ReleaseEditor({
  id,
  initialTab,
  refData,
  go,
}: {
  id: string | null;
  initialTab?: string;
  refData: Reference;
  go: (v: View) => void;
}) {
  const [rel, setRel] = useState<Release | null>(id ? null : blankRelease());
  const [saved, setSaved] = useState<string>("");
  const [tab, setTab] = useState<Tab>((initialTab as Tab) ?? "info");
  const [val, setVal] = useState<ValidationResult | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();
  const { confirm, node: confirmNode } = useConfirm();

  const snapshot = (r: Release) => JSON.stringify({ ...r, updatedAt: "" });
  const dirty = rel ? snapshot(rel) !== saved : false;

  const revalidate = (rid: string) => api.validate(rid).then(setVal).catch(() => {});

  useEffect(() => {
    if (id) {
      api
        .getRelease(id)
        .then((r) => {
          if (!r.artists.length) r.artists = [""];
          setRel(r);
          setSaved(snapshot(r));
          revalidate(r.id);
        })
        .catch((e) => toast("error", errorText(e)));
    } else {
      setSaved(snapshot(blankRelease()));
    }
  }, [id]);

  const update = (patch: Partial<Release>) => setRel((r) => (r ? { ...r, ...patch } : r));
  const updateTrack = (tid: string, patch: Partial<Track>) =>
    setRel((r) => (r ? { ...r, tracks: r.tracks.map((x) => (x.id === tid ? { ...x, ...patch } : x)) } : r));

  const save = async (): Promise<Release | null> => {
    if (!rel) return null;
    setBusy(true);
    try {
      const out = await api.saveRelease(rel);
      if (!out.artists.length) out.artists = [""];
      setRel(out);
      setSaved(snapshot(out));
      toast("ok", t("common.saved"));
      revalidate(out.id);
      if (!id) go({ name: "editor", id: out.id, tab });
      return out;
    } catch (e) {
      toast("error", errorText(e));
      return null;
    } finally {
      setBusy(false);
    }
  };

  const del = async () => {
    if (!rel?.id) return;
    if (!(await confirm(t("editor.deleteConfirm"), true))) return;
    try {
      await api.deleteRelease(rel.id);
      go({ name: "releases" });
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  const gotoIssue = (i: Issue) => {
    setTab(fieldTab(i.field));
    setTimeout(() => {
      const fid = i.trackId ? `t-${i.trackId}-${i.field.split(".")[1]}` : `f-${i.field}`;
      const el = document.getElementById(fid) ?? (i.trackId ? document.getElementById(`t-${i.trackId}`) : null);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      el?.querySelector<HTMLElement>("input,select,textarea,button")?.focus();
    }, 60);
  };

  const issuesFor = (field: string, trackId?: string) =>
    (val?.issues ?? []).filter((i) => i.field === field && (trackId ? i.trackId === trackId : !i.trackId));
  const errOf = (field: string, trackId?: string) => {
    if (dirty) return undefined;
    const e = issuesFor(field, trackId).filter((i) => i.severity === "error");
    return e.length ? e.map((x) => x.message.replace(/^Parça \d+: /, "")).join(" ") : undefined;
  };

  if (!rel) return <p className="p-6 text-ink-400">{t("common.loading")}</p>;

  const errors = (val?.issues ?? []).filter((i) => i.severity === "error");
  const warnings = (val?.issues ?? []).filter((i) => i.severity === "warning");

  return (
    <div>
      {confirmNode}
      <PageHeader title={rel.title || (id ? "(adsız yayın)" : t("editor.newTitle"))}>
        {val && !dirty && <ReadinessBadge r={val.readiness} />}
        {dirty && <Badge color="amber">{t("common.unsaved")}</Badge>}
        {rel.id && (
          <button className="btn btn-ghost text-red-300" onClick={del}>
            {t("common.delete")}
          </button>
        )}
        <button className="btn btn-primary" disabled={busy || (!dirty && !!rel.id)} onClick={save}>
          {t("common.save")}
        </button>
      </PageHeader>

      <div className="flex gap-6 px-6 pt-4">
        <div className="min-w-0 flex-1">
          <div className="mb-4 flex gap-1 border-b border-ink-800">
            {(["info", "tracks", "artwork", "deliver"] as Tab[]).map((k) => (
              <button
                key={k}
                onClick={() => setTab(k)}
                className={`-mb-px border-b-2 px-3 py-2 text-sm ${tab === k ? "border-accent text-ink-100" : "border-transparent text-ink-400 hover:text-ink-200"}`}
              >
                {t(`editor.tab.${k}`)}
                {k === "tracks" && <span className="ml-1.5 text-ink-400">({rel.tracks.length})</span>}
              </button>
            ))}
          </div>

          {tab === "info" && <InfoTab rel={rel} update={update} errOf={errOf} refData={refData} />}
          {tab === "tracks" && (
            <TracksTab rel={rel} setRel={setRel} updateTrack={updateTrack} errOf={errOf} refData={refData} wav={val?.wav ?? {}} />
          )}
          {tab === "artwork" && <ArtworkTab rel={rel} update={update} dirty={dirty} save={save} onChanged={(r) => { setRel(r); setSaved(snapshot(r)); revalidate(r.id); }} errOf={errOf} />}
          {tab === "deliver" && (
            <DeliverTab rel={rel} dirty={dirty} save={save} validation={val} go={go} />
          )}
        </div>

        <aside className="sticky top-16 h-fit w-80 shrink-0">
          <div className="card">
            <div className="card-h flex items-center justify-between">
              <span>{t("validate.title")}</span>
              {rel.id && (
                <button className="btn btn-ghost btn-sm" onClick={() => revalidate(rel.id)}>
                  {t("validate.run")}
                </button>
              )}
            </div>
            <div className="max-h-[70vh] overflow-auto p-3 text-sm">
              {!rel.id ? (
                <p className="text-ink-400">Doğrulama için önce kaydedin.</p>
              ) : dirty ? (
                <p className="text-amber-300">Değişiklikleri kaydedince doğrulama güncellenir.</p>
              ) : !val ? (
                <p className="text-ink-400">{t("common.loading")}</p>
              ) : errors.length + warnings.length === 0 ? (
                <p className="text-emerald-300">✓ {t("validate.none")}</p>
              ) : (
                <>
                  {errors.length > 0 && <IssueList title={`${t("validate.errors")} (${errors.length})`} items={errors} onGo={gotoIssue} tone="red" />}
                  {warnings.length > 0 && <IssueList title={`${t("validate.warnings")} (${warnings.length})`} items={warnings} onGo={gotoIssue} tone="amber" />}
                </>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}

function IssueList({ title, items, onGo, tone }: { title: string; items: Issue[]; onGo: (i: Issue) => void; tone: "red" | "amber" }) {
  return (
    <div className="mb-3">
      <div className={`mb-1.5 text-xs font-semibold ${tone === "red" ? "text-red-300" : "text-amber-300"}`}>{title}</div>
      <ul className="flex flex-col gap-1">
        {items.map((i, k) => (
          <li key={k}>
            <button onClick={() => onGo(i)} className="w-full rounded px-2 py-1.5 text-left text-xs leading-4 text-ink-200 hover:bg-ink-800" title={t("validate.goto")}>
              <span className={tone === "red" ? "text-red-300" : "text-amber-300"}>●</span> {i.message}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ---------------- Yayın bilgileri ----------------
function InfoTab({
  rel,
  update,
  errOf,
  refData,
}: {
  rel: Release;
  update: (p: Partial<Release>) => void;
  errOf: (f: string) => string | undefined;
  refData: Reference;
}) {
  const catLen = [...rel.catalogCode].length;
  return (
    <div className="grid max-w-3xl grid-cols-2 gap-x-5 gap-y-4 pb-10">
      <Field id="f-upc" label={t("field.upc")} hint={t("hint.upc")} error={errOf("upc")}>
        <input className={`input mono ${errOf("upc") ? "input-error" : ""}`} inputMode="numeric" value={rel.upc} onChange={(e) => update({ upc: e.target.value })} />
      </Field>
      <Field id="f-originalReleaseDate" label={t("field.date")} hint="YYYY-MM-DD" error={errOf("originalReleaseDate")}>
        <input type="date" className="input" value={rel.originalReleaseDate} onChange={(e) => update({ originalReleaseDate: e.target.value })} />
      </Field>
      <div className="col-span-2">
        <Field id="f-title" label={t("field.title")} error={errOf("title")}>
          <input className={`input ${errOf("title") ? "input-error" : ""}`} value={rel.title} onChange={(e) => update({ title: e.target.value })} />
        </Field>
      </div>
      <div className="col-span-2">
        <Field id="f-artists" label={t("field.releaseArtists")} hint="Derleme için ör. Various Artists. Parça sanatçılarından bağımsızdır." error={errOf("artists")}>
          <NameList values={rel.artists} onChange={(v) => update({ artists: v })} invalid={!!errOf("artists")} />
        </Field>
      </div>
      <Field id="f-label" label={t("field.label")} hint={t("hint.label")} error={errOf("label")}>
        <input className={`input ${errOf("label") ? "input-error" : ""}`} value={rel.label} onChange={(e) => update({ label: e.target.value })} />
      </Field>
      <Field id="f-catalogCode" label={`${t("field.catalog")} (${catLen}/10)`} hint={t("hint.catalog")} error={errOf("catalogCode")}>
        <input className={`input ${catLen > 10 || errOf("catalogCode") ? "input-error" : ""}`} value={rel.catalogCode} onChange={(e) => update({ catalogCode: e.target.value })} />
      </Field>
      <div className="col-span-2">
        <Field id="f-territories" label={t("field.territories")} hint={t("hint.territories")} error={errOf("territories")}>
          <TerritoryPicker value={rel.territories} onChange={(v) => update({ territories: v })} countries={refData.countries} />
        </Field>
      </div>
      <div className="col-span-2">
        <Field label={t("field.notes")}>
          <textarea className="input min-h-20" value={rel.notes} onChange={(e) => update({ notes: e.target.value })} />
        </Field>
      </div>
      <p className="col-span-2 text-xs text-ink-400">{t("hint.share")}</p>
    </div>
  );
}

function TerritoryPicker({ value, onChange, countries }: { value: string[]; onChange: (v: string[]) => void; countries: string[] }) {
  const [input, setInput] = useState("");
  const ww = value.includes("WW");
  const names = useMemo(() => {
    try {
      const dn = new Intl.DisplayNames(["tr"], { type: "region" });
      return (c: string) => dn.of(c) ?? c;
    } catch {
      return (c: string) => c;
    }
  }, []);
  const add = (raw: string) => {
    const codes = raw.toUpperCase().split(/[\s;,]+/).filter(Boolean);
    const next = [...value.filter((v) => v !== "WW")];
    for (const c of codes) if (!next.includes(c)) next.push(c);
    onChange(next);
    setInput("");
  };
  return (
    <div className="rounded-md border border-ink-700 bg-ink-900 p-2.5">
      <label className="mb-2 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={ww} onChange={(e) => onChange(e.target.checked ? ["WW"] : [])} />
        Dünya geneli (Excel'de <span className="mono">WW</span>)
      </label>
      {!ww && (
        <>
          <div className="mb-2 flex flex-wrap gap-1.5">
            {value.map((c) => (
              <span key={c} className={`badge ${countries.includes(c) ? "bg-ink-700 text-ink-100" : "bg-red-500/20 text-red-200"}`}>
                <span className="mono">{c}</span> <span className="text-ink-300">{countries.includes(c) ? names(c) : "geçersiz"}</span>
                <button className="ml-1 text-ink-400 hover:text-ink-100" onClick={() => onChange(value.filter((v) => v !== c))}>
                  ✕
                </button>
              </span>
            ))}
            {!value.length && <span className="text-xs text-ink-400">Ülke seçilmedi.</span>}
          </div>
          <div className="flex gap-1.5">
            <input
              className="input mono"
              list="country-list"
              placeholder="Ülke kodu (ör. TR, RU, AZ) — birden fazla için boşlukla ayırın"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  add(input);
                }
              }}
            />
            <datalist id="country-list">
              {countries.map((c) => (
                <option key={c} value={c}>
                  {names(c)}
                </option>
              ))}
            </datalist>
            <button className="btn" onClick={() => add(input)} disabled={!input.trim()}>
              {t("common.add")}
            </button>
          </div>
        </>
      )}
    </div>
  );
}

// ---------------- Parçalar ----------------
function TracksTab({
  rel,
  setRel,
  updateTrack,
  errOf,
  refData,
  wav,
}: {
  rel: Release;
  setRel: React.Dispatch<React.SetStateAction<Release | null>>;
  updateTrack: (id: string, p: Partial<Track>) => void;
  errOf: (f: string, tid?: string) => string | undefined;
  refData: Reference;
  wav: Record<string, Res<WavInfo>>;
}) {
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  const [probe, setProbe] = useState<Record<string, Res<WavInfo>>>({});
  const toast = useToast();

  const setTracks = (tracks: Track[]) => setRel((r) => (r ? { ...r, tracks: tracks.map((x, i) => ({ ...x, position: i + 1 })) } : r));

  const addWavs = async () => {
    try {
      const picked = await api.pickWavFiles();
      if (!picked.length) return;
      const added = picked.map((p) => {
        const tr = blankTrack(refData.defaultGenre, rel.artists);
        tr.wavPath = p.path;
        tr.title = p.fileName.replace(/\.(wav|wave)$/i, "");
        return { tr, info: p.info };
      });
      setProbe((x) => ({ ...x, ...Object.fromEntries(added.map((a) => [a.tr.id, a.info])) }));
      setTracks([...rel.tracks, ...added.map((a) => a.tr)]);
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  const replaceWav = async (tid: string) => {
    try {
      const picked = await api.pickWavFiles();
      if (!picked.length) return;
      setProbe((x) => ({ ...x, [tid]: picked[0].info }));
      updateTrack(tid, { wavPath: picked[0].path });
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  const move = (from: string, to: string) => {
    if (from === to) return;
    const list = [...rel.tracks];
    const i = list.findIndex((x) => x.id === from);
    const j = list.findIndex((x) => x.id === to);
    const [it] = list.splice(i, 1);
    list.splice(j, 0, it);
    setTracks(list);
  };
  const step = (tid: string, d: number) => {
    const list = [...rel.tracks];
    const i = list.findIndex((x) => x.id === tid);
    const j = i + d;
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    setTracks(list);
  };

  return (
    <div className="pb-10">
      <div className="mb-3 flex items-center gap-2">
        <button className="btn btn-primary" onClick={addWavs}>
          + {t("tracks.add")}
        </button>
        <button className="btn" onClick={() => setTracks([...rel.tracks, blankTrack(refData.defaultGenre, rel.artists)])}>
          {t("tracks.addEmpty")}
        </button>
        <span className="text-xs text-ink-400">{t("tracks.drag")} · WAV dosyaları yeniden kodlanmaz, kaynak dosyaya dokunulmaz.</span>
      </div>
      {rel.tracks.length === 0 && <div className="rounded-lg border border-dashed border-ink-700 p-8 text-center text-ink-400">{t("tracks.empty")}</div>}
      <div className="flex flex-col gap-3">
        {rel.tracks.map((tr, idx) => {
          const info = probe[tr.id] ?? wav[tr.id];
          const wi = unwrap(info);
          const we = resError(info);
          return (
            <div
              key={tr.id}
              id={`t-${tr.id}`}
              className={`card scroll-mt-24 ${overId === tr.id && dragId !== tr.id ? "ring-1 ring-accent" : ""} ${dragId === tr.id ? "opacity-50" : ""}`}
              onDragOver={(e) => {
                if (!dragId) return;
                e.preventDefault();
                setOverId(tr.id);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (dragId) move(dragId, tr.id);
                setDragId(null);
                setOverId(null);
              }}
            >
              <div className="flex items-center gap-2 border-b border-ink-800 px-3 py-2">
                <span
                  draggable
                  onDragStart={(e) => {
                    setDragId(tr.id);
                    e.dataTransfer.effectAllowed = "move";
                    e.dataTransfer.setData("text/plain", tr.id);
                  }}
                  onDragEnd={() => {
                    setDragId(null);
                    setOverId(null);
                  }}
                  className="cursor-grab px-1 text-ink-400 select-none"
                  title={t("tracks.drag")}
                >
                  ⋮⋮
                </span>
                <span className="mono w-7 text-sm text-ink-300">{String(idx + 1).padStart(2, "0")}</span>
                <span className="flex-1 truncate font-medium">{tr.title || <span className="text-ink-400 italic">(adsız parça)</span>}</span>
                <button className="btn btn-ghost btn-sm" disabled={idx === 0} onClick={() => step(tr.id, -1)} title="Yukarı">
                  ↑
                </button>
                <button className="btn btn-ghost btn-sm" disabled={idx === rel.tracks.length - 1} onClick={() => step(tr.id, 1)} title="Aşağı">
                  ↓
                </button>
                <button className="btn btn-ghost btn-sm text-red-300" onClick={() => setTracks(rel.tracks.filter((x) => x.id !== tr.id))}>
                  {t("common.remove")}
                </button>
              </div>
              <div className="grid grid-cols-2 gap-x-4 gap-y-3 p-3">
                <Field id={`t-${tr.id}-isrc`} label={t("field.isrc")} error={errOf("tracks.isrc", tr.id)}>
                  <input className={`input mono ${errOf("tracks.isrc", tr.id) ? "input-error" : ""}`} value={tr.isrc} onChange={(e) => updateTrack(tr.id, { isrc: e.target.value })} placeholder="TRA1B2400001" />
                </Field>
                <Field id={`t-${tr.id}-title`} label={t("field.trackTitle")} error={errOf("tracks.title", tr.id)}>
                  <input className={`input ${errOf("tracks.title", tr.id) ? "input-error" : ""}`} value={tr.title} onChange={(e) => updateTrack(tr.id, { title: e.target.value })} />
                </Field>
                <Field id={`t-${tr.id}-artists`} label={t("field.trackArtists")} error={errOf("tracks.artists", tr.id)}>
                  <NameList values={tr.artists} onChange={(v) => updateTrack(tr.id, { artists: v })} />
                </Field>
                <Field id={`t-${tr.id}-composers`} label={t("field.composers")} hint={t("hint.composersVerify")} error={errOf("tracks.composers", tr.id)}>
                  <NameList values={tr.composers} onChange={(v) => updateTrack(tr.id, { composers: v })} />
                </Field>
                <div id={`t-${tr.id}-lyricists`}>
                  <label className="label flex items-center justify-between">
                    <span>{t("field.lyricists")}</span>
                    <span className="flex items-center gap-1.5 text-ink-200">
                      <input type="checkbox" checked={tr.instrumental} onChange={(e) => updateTrack(tr.id, { instrumental: e.target.checked })} />
                      {t("field.instrumental")}
                    </span>
                  </label>
                  {tr.instrumental ? (
                    <p className="rounded-md border border-ink-800 bg-ink-850 px-2.5 py-2 text-xs text-ink-400">Enstrümantal: Excel'de söz yazarı boş bırakılır.</p>
                  ) : (
                    <NameList values={tr.lyricists} onChange={(v) => updateTrack(tr.id, { lyricists: v })} />
                  )}
                  {errOf("tracks.lyricists", tr.id) && <p className="mt-1 text-xs text-red-300">{errOf("tracks.lyricists", tr.id)}</p>}
                </div>
                <Field label={t("field.producers")} hint={t("hint.producers")}>
                  <NameList values={tr.producers} onChange={(v) => updateTrack(tr.id, { producers: v })} />
                </Field>
                <Field id={`t-${tr.id}-genre`} label={t("field.genre")} error={errOf("tracks.genre", tr.id)}>
                  <select className="input" value={tr.genre} onChange={(e) => updateTrack(tr.id, { genre: e.target.value })}>
                    {!refData.genres.includes(tr.genre) && <option value={tr.genre}>{tr.genre || "— seçin —"}</option>}
                    {refData.genres.map((g) => (
                      <option key={g} value={g}>
                        {g}
                      </option>
                    ))}
                  </select>
                </Field>
                <div id={`t-${tr.id}-wav`}>
                  <label className="label">{t("field.wav")}</label>
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1 truncate rounded-md border border-ink-700 bg-ink-850 px-2.5 py-1.5 text-xs" title={tr.wavPath ?? ""}>
                      {tr.wavPath ? fileName(tr.wavPath) : <span className="text-ink-400">Seçilmedi</span>}
                    </div>
                    <button className="btn btn-sm" onClick={() => replaceWav(tr.id)}>
                      {tr.wavPath ? t("tracks.changeWav") : t("tracks.chooseWav")}
                    </button>
                  </div>
                  {wi && (
                    <p className="mt-1 text-xs text-ink-300">
                      {fmtDuration(wi.durationSecs)} · {(wi.sampleRate / 1000).toLocaleString("tr-TR")} kHz · {wi.bitsPerSample} bit · {wi.channels === 2 ? "stereo" : `${wi.channels} kanal`} · {wi.formatName} · {fmtBytes(wi.sizeBytes)}
                    </p>
                  )}
                  {we && <p className="mt-1 text-xs text-red-300">{we.message}</p>}
                  {errOf("tracks.wav", tr.id) && !we && <p className="mt-1 text-xs text-red-300">{errOf("tracks.wav", tr.id)}</p>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ---------------- Kapak ----------------
function ArtworkTab({
  rel,
  update,
  dirty,
  save,
  onChanged,
  errOf,
}: {
  rel: Release;
  update: (p: Partial<Release>) => void;
  dirty: boolean;
  save: () => Promise<Release | null>;
  onChanged: (r: Release) => void;
  errOf: (f: string) => string | undefined;
}) {
  const [src, setSrc] = useState<Res<ArtworkInfo> | null>(null);
  const [conv, setConv] = useState<Res<ArtworkInfo> | null>(null);
  const [bg, setBg] = useState("#000000");
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  useEffect(() => {
    setSrc(null);
    if (rel.artworkPath) api.probeArtwork(rel.artworkPath).then((i) => setSrc({ Ok: i })).catch((e) => setSrc({ Err: e }));
  }, [rel.artworkPath]);
  useEffect(() => {
    setConv(null);
    if (rel.artworkConvertedPath) api.probeArtwork(rel.artworkConvertedPath).then((i) => setConv({ Ok: i })).catch((e) => setConv({ Err: e }));
  }, [rel.artworkConvertedPath]);

  const choose = async () => {
    const r = await api.pickArtwork().catch((e) => {
      toast("error", errorText(e));
      return null;
    });
    if (!r) return;
    update({ artworkPath: r[0], artworkConvertedPath: null });
  };

  const convert = async () => {
    let r: Release | null = rel;
    if (dirty || !rel.id) r = await save();
    if (!r) return;
    setBusy(true);
    try {
      const out = await api.convertArtwork(r.id, si?.hasAlpha ? bg : null);
      onChanged(out);
      toast("ok", "Teslimat kopyası üretildi. Kaynak dosya değiştirilmedi.");
    } catch (e) {
      toast("error", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const si = unwrap(src);
  const se = resError(src);
  const ci = unwrap(conv);

  return (
    <div id="f-artwork" className="max-w-4xl pb-10">
      <div className="mb-4 flex items-center gap-2">
        <button className="btn btn-primary" onClick={choose}>
          {rel.artworkPath ? t("artwork.change") : t("artwork.choose")}
        </button>
        <span className="text-xs text-ink-400">Teslimat şartı: 1400 × 1400 piksel JPG (partner kılavuzu).</span>
      </div>
      {errOf("artwork") && <p className="mb-3 text-sm text-red-300">{errOf("artwork")}</p>}
      {rel.artworkPath && (
        <div className="grid grid-cols-2 gap-4">
          <div className="card p-3">
            <div className="mb-2 text-xs font-semibold text-ink-300">{t("artwork.source")}</div>
            {si && <img src={si.thumbnail} alt="" className="mb-2 aspect-square w-full rounded border border-ink-800 object-contain" />}
            <div className="truncate text-xs text-ink-300" title={rel.artworkPath}>
              {fileName(rel.artworkPath)}
            </div>
            {si && (
              <div className="mt-1 text-xs text-ink-400">
                {si.width} × {si.height} · {si.format} · {fmtBytes(si.sizeBytes)} {si.hasAlpha && "· şeffaf"}
              </div>
            )}
            {se && <p className="mt-2 text-xs text-red-300">{se.message}</p>}
            {si?.deliverableAsIs && <p className="mt-2 text-xs text-emerald-300">✓ {t("artwork.okAsIs")}</p>}
            {si && !si.deliverableAsIs && (
              <ul className="mt-2 list-disc pl-4 text-xs text-amber-300">
                {si.problems.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </div>
          <div className="card p-3">
            <div className="mb-2 text-xs font-semibold text-ink-300">{t("artwork.delivery")}</div>
            {si?.deliverableAsIs ? (
              <p className="text-xs text-ink-400">Kaynak dosya uygun; dönüştürme gerekmiyor.</p>
            ) : si && !si.isSquare ? (
              <p className="text-xs text-amber-300">{t("artwork.notSquare")}</p>
            ) : si ? (
              <>
                {ci ? (
                  <>
                    <img src={ci.thumbnail} alt="" className="mb-2 aspect-square w-full rounded border border-ink-800 object-contain" />
                    <div className="text-xs text-ink-400">
                      {ci.width} × {ci.height} · {ci.format} · {fmtBytes(ci.sizeBytes)}
                    </div>
                    {ci.deliverableAsIs && <p className="mt-1 text-xs text-emerald-300">✓ Teslimata uygun kopya (metadata yok).</p>}
                  </>
                ) : (
                  <p className="mb-2 text-xs text-ink-400">Henüz dönüştürülmüş kopya yok.</p>
                )}
                {si.hasAlpha && (
                  <label className="mt-3 flex items-center gap-2 text-xs">
                    {t("artwork.bg")}: <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} />
                    <span className="mono">{bg}</span>
                  </label>
                )}
                {si.width < 1400 && <p className="mt-2 text-xs text-amber-300">{t("artwork.upscaleWarn")}</p>}
                <button className="btn mt-3" disabled={busy} onClick={convert}>
                  {busy ? "Dönüştürülüyor…" : t("artwork.convert")}
                </button>
              </>
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------- Kontrol ve teslimat ----------------
function DeliverTab({
  rel,
  dirty,
  save,
  validation,
  go,
}: {
  rel: Release;
  dirty: boolean;
  save: () => Promise<Release | null>;
  validation: ValidationResult | null;
  go: (v: View) => void;
}) {
  const [pv, setPv] = useState<DeliveryPreview | null>(null);
  const [redelivery, setRedelivery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sendTarget, setSendTarget] = useState<Delivery | null>(null);
  const toast = useToast();

  const load = () => {
    if (rel.id) api.deliveryPreview(rel.id).then(setPv).catch((e) => toast("error", errorText(e)));
  };
  useEffect(load, [rel.id, rel.updatedAt]);

  if (!rel.id) return <p className="text-ink-400">Önce yayını kaydedin.</p>;
  if (dirty)
    return (
      <div className="card p-4 text-sm">
        <p className="mb-3 text-amber-300">Kaydedilmemiş değişiklikler var. Teslimat önizlemesi kayıtlı veriyle hazırlanır.</p>
        <button className="btn btn-primary" onClick={save}>
          {t("common.save")}
        </button>
      </div>
    );
  if (!pv) return <p className="text-ink-400">{t("common.loading")}</p>;

  const errors = pv.issues.filter((i) => i.severity === "error");
  const blocking = pv.plan?.gates.filter((g) => g.blocking) ?? [];
  const nonBlocking = pv.plan?.gates.filter((g) => !g.blocking) ?? [];
  const canPrepare = errors.length === 0 && blocking.length === 0 && !!pv.plan?.excelFinal && (!pv.needsRedelivery || (redelivery && pv.redeliveryAllowed));
  const t2 = pv.target;

  const prepare = async () => {
    setBusy(true);
    try {
      await api.prepareDelivery(rel.id, redelivery);
      toast("ok", "Teslimat paketi hazırlandı. Yükleme için Gönder'e basın.");
      load();
    } catch (e) {
      toast("error", errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const send = async (d: Delivery) => {
    try {
      await api.enqueue(d.id);
      toast("info", "Gönderim kuyruğa alındı.");
      go({ name: "queue" });
    } catch (e) {
      toast("error", errorText(e));
    } finally {
      setSendTarget(null);
    }
  };

  return (
    <div className="flex flex-col gap-4 pb-12">
      {sendTarget && (
        <Modal title="Teslimatı gönder" onClose={() => setSendTarget(null)}>
          <p className="mb-2 text-sm">
            <b>{sendTarget.files.filter((f) => f.upload).length}</b> dosya (<b>{fmtBytes(sendTarget.files.filter((f) => f.upload).reduce((a, f) => a + f.size, 0))}</b>) şu hedefe yüklenecek:
          </p>
          <p className="mono mb-3 rounded bg-ink-850 px-2 py-1.5 text-xs break-all">{sendTarget.target}</p>
          {sendTarget.isRedelivery && <p className="mb-3 text-sm text-amber-300">Bu bir yeniden teslimattır (deneme #{sendTarget.attemptNo}).</p>}
          <p className="mb-4 text-xs text-ink-400">{t("deliver.uploadedNote")} Uzak dosyalar hiçbir zaman otomatik silinmez.</p>
          <div className="flex justify-end gap-2">
            <button className="btn" onClick={() => setSendTarget(null)}>
              {t("common.cancel")}
            </button>
            <button className="btn btn-primary" onClick={() => send(sendTarget)}>
              {t("deliver.send")}
            </button>
          </div>
        </Modal>
      )}

      <div className="grid grid-cols-3 gap-4">
        <div className="card p-3">
          <div className="label">{t("deliver.target")}</div>
          <div className="mono text-xs break-all">
            sftp://{t2.user || "?"}@{t2.host || "?"}:{t2.port ?? "?"}
          </div>
          <div className="mono mt-1 text-xs break-all text-ink-300">{pv.plan?.remoteDir ?? t2.root}</div>
          {!pv.credentials.settingsComplete && <p className="mt-2 text-xs text-amber-300">Eksik: {pv.credentials.missing.join(", ")}</p>}
          {pv.credentials.settingsComplete && !pv.credentials.hostKeyTrusted && <p className="mt-2 text-xs text-amber-300">Sunucu kimliği henüz teyit edilmedi (Ayarlar → Bağlantıyı test et).</p>}
          {(!pv.credentials.settingsComplete || !pv.credentials.hostKeyTrusted) && (
            <button className="btn btn-sm mt-2" onClick={() => go({ name: "settings" })}>
              Ayarlara git
            </button>
          )}
        </div>
        <div className="card p-3">
          <div className="label">{t("deliver.total")}</div>
          <div className="text-lg font-semibold">{fmtBytes(pv.totalBytes)}</div>
          <div className="text-xs text-ink-400">{pv.plan?.files.filter((f) => f.upload).length ?? 0} dosya yüklenecek</div>
        </div>
        <div className="card p-3">
          <div className="label">{t("deliver.redelivery")}</div>
          {pv.prior.length === 0 ? (
            <div className="text-sm text-ink-300">Bu UPC için önceki teslimat yok (ilk teslimat).</div>
          ) : (
            <>
              <div className="flex flex-col gap-1 text-xs">
                {pv.prior.slice(0, 3).map((p) => (
                  <div key={p.id} className="flex items-center gap-2">
                    <span className="text-ink-400">#{p.attemptNo}</span> <StatusBadge s={p.status} /> <span className="text-ink-400">{fmtDate(p.createdAt)}</span>
                  </div>
                ))}
              </div>
              {pv.needsRedelivery && (
                <label className="mt-2 flex items-start gap-2 text-xs">
                  <input type="checkbox" checked={redelivery} onChange={(e) => setRedelivery(e.target.checked)} disabled={!pv.redeliveryAllowed} />
                  <span>
                    Yeniden teslimatı açıkça seçiyorum.
                    {!pv.redeliveryAllowed && <span className="block text-amber-300">Yeniden teslimat politikası partner teyidi bekliyor; aynı UPC tekrar gönderilemez.</span>}
                  </span>
                </label>
              )}
            </>
          )}
        </div>
      </div>

      {pv.diff.previousId && (pv.diff.metadataChanges.length > 0 || pv.diff.fileChanges.length > 0) && (
        <div className="card p-3 text-xs">
          <div className="label">Önceki teslimata göre değişiklikler (yerel manifest)</div>
          <ul className="list-disc pl-4 text-ink-200">
            {[...pv.diff.metadataChanges, ...pv.diff.fileChanges].map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </ul>
        </div>
      )}

      {(blocking.length > 0 || nonBlocking.length > 0 || pv.planError) && (
        <div className="card p-3">
          <div className="label">{t("deliver.missingRules")}</div>
          {pv.planError && <p className="text-xs text-red-300">{pv.planError.message}</p>}
          <ul className="flex flex-col gap-1 text-xs">
            {blocking.map((g) => (
              <li key={g.rule} className="text-red-300">
                ⛔ <b>{RULE_LABELS[g.rule]?.title ?? g.rule}:</b> {g.message}
              </li>
            ))}
            {nonBlocking.map((g) => (
              <li key={g.rule} className="text-amber-300">
                ⚠ <b>{RULE_LABELS[g.rule]?.title ?? g.rule}:</b> {g.message}
              </li>
            ))}
          </ul>
          {blocking.length > 0 && (
            <button className="btn btn-sm mt-2" onClick={() => go({ name: "settings", section: "rules" })}>
              Partner kurallarını düzenle
            </button>
          )}
        </div>
      )}

      {pv.plan && (
        <div className="card">
          <div className="card-h">{t("deliver.files")}</div>
          <table className="w-full text-xs">
            <thead>
              <tr className="text-left text-ink-400">
                <th className="px-3 py-1.5">Tür</th>
                <th className="px-3 py-1.5">Kaynak</th>
                <th className="px-3 py-1.5">Teslimat adı</th>
                <th className="px-3 py-1.5">Uzak yol</th>
                <th className="px-3 py-1.5 text-right">Boyut</th>
              </tr>
            </thead>
            <tbody>
              {pv.plan.files.map((f, i) => (
                <tr key={i} className="border-t border-ink-800">
                  <td className="px-3 py-1.5">{{ audio: "WAV", artwork: "Kapak", excel: "Excel", marker: "İşaret" }[f.kind] ?? f.kind}</td>
                  <td className="max-w-48 truncate px-3 py-1.5 text-ink-300" title={f.sourcePath ?? ""}>
                    {f.sourcePath ? fileName(f.sourcePath) : "(üretilecek)"}
                  </td>
                  <td className="mono px-3 py-1.5">{f.deliveryName}</td>
                  <td className="mono px-3 py-1.5 text-ink-300">{f.upload ? f.remotePath : <span className="text-amber-300">Yüklenmez (yerel)</span>}</td>
                  <td className="px-3 py-1.5 text-right tabular-nums">{f.size ? fmtBytes(f.size) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {pv.plan.namesAreDefaults && <p className="border-t border-ink-800 px-3 py-2 text-xs text-amber-300">Ad kuralları teyit edilmediği için varsayılan güvenli adlar gösteriliyor; canlı teslimat kapalı.</p>}
          <p className="border-t border-ink-800 px-3 py-2 text-xs text-ink-400">Paket manifesti yalnızca yerel kayıttır ve sunucuya gönderilmez. Anahtar, log ve ayar dosyaları hiçbir pakete girmez.</p>
        </div>
      )}

      {pv.plan && (
        <div className="card">
          <div className="card-h flex items-center justify-between">
            <span>{t("deliver.excel")}</span>
            {pv.plan.excelFinal ? <Badge color="green">Nihai Excel üretilebilir</Badge> : <Badge color="amber">Önizleme — nihai Excel üretilemez</Badge>}
          </div>
          <div className="overflow-x-auto">
            <table className="text-xs whitespace-nowrap">
              <thead>
                <tr className="text-left text-ink-400">
                  {EXCEL_HEADERS.map((h, i) => (
                    <th key={i} className="border-r border-ink-800 px-2 py-1.5 font-medium">
                      <span className="mr-1 text-ink-600">{String.fromCharCode(65 + i)}</span>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pv.plan.rows.map((r, i) => (
                  <tr key={i} className="border-t border-ink-800">
                    {[
                      r.upc,
                      r.isrc,
                      r.releaseArtists,
                      r.releaseName,
                      r.trackArtists,
                      r.trackName,
                      r.composers,
                      r.lyricists,
                      `${Math.round(r.share * 100)}%`,
                      r.countries,
                      String(r.position),
                      r.date,
                      r.trackLink,
                      r.artworkLink,
                      r.genre,
                      r.label,
                      r.catalog,
                    ].map((v, k) => (
                      <td key={k} className={`max-w-64 truncate border-r border-ink-800 px-2 py-1.5 ${k <= 1 ? "mono" : ""}`} title={v ?? ""}>
                        {v === null ? <span className="text-amber-300 italic">⟨{t("deliver.excelPending")}⟩</span> : v === "" ? <span className="text-ink-600">(boş)</span> : v}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="border-t border-ink-800 px-3 py-2 text-xs text-ink-400">
            Sütunlar ve başlıklar partner şablonuyla birebir aynı. Hak payı %100 (Excel'de sayısal 1, yüzde biçimi). Tarih YYYY-MM-DD. UPC/ISRC metin hücresi. Kullanıcı metinleri formül olarak yazılmaz.
          </p>
        </div>
      )}

      <div className="card p-4">
        <div className="mb-3 flex items-center gap-3">
          <button className="btn btn-primary" disabled={!canPrepare || busy} onClick={prepare}>
            {busy ? "Hazırlanıyor…" : t("deliver.prepare")}
          </button>
          <span className="text-xs text-ink-400">
            {errors.length > 0
              ? `Doğrulamada ${errors.length} hata var.`
              : blocking.length > 0
                ? "Teyit bekleyen zorunlu kurallar var."
                : pv.needsRedelivery && !redelivery
                  ? "Bu UPC daha önce gönderildi; yeniden teslimatı açıkça seçin."
                  : "Kaynak dosyalar kopyalanır, SHA-256 kaydedilir; yükleme başlamaz."}
          </span>
          {validation && validation.readiness !== "ready" && <ReadinessBadge r={validation.readiness} />}
        </div>
        {pv.readyPackages.length > 0 && (
          <div className="flex flex-col gap-2 border-t border-ink-800 pt-3">
            <div className="label">Hazırlanmış paketler</div>
            {pv.readyPackages.map((d) => {
              const stale = d.rulesFingerprint !== pv.rulesFingerprint;
              return (
                <div key={d.id} className="flex items-center gap-3 rounded border border-ink-800 px-3 py-2 text-xs">
                  <span className="text-ink-400">Paket v{d.packageVersion}</span>
                  <StatusBadge s={d.status} />
                  <span className="text-ink-400">{fmtDate(d.createdAt)}</span>
                  {stale && <Badge color="amber">Kurallar değişti — yeniden hazırlayın</Badge>}
                  <span className="flex-1" />
                  <button className="btn btn-sm" onClick={() => api.saveDeliveryExcel(d.id).then((n) => n && toast("ok", `Excel kaydedildi: ${n}`)).catch((e) => toast("error", errorText(e)))}>
                    Excel'i kaydet
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    disabled={stale || !pv.credentials.settingsComplete || !pv.credentials.hostKeyTrusted}
                    onClick={() => setSendTarget(d)}
                  >
                    {d.status === "ready" ? t("deliver.send") : t("queue.resume")}
                  </button>
                </div>
              );
            })}
            <p className="text-xs text-ink-400">{t("deliver.sendHint")}</p>
          </div>
        )}
      </div>
    </div>
  );
}
