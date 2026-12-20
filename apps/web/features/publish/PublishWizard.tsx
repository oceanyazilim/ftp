"use client";
/**
 * Release wizard. Single: track information → release settings → more options → review.
 * EP / album: album information → tracks → release settings → more options → review.
 * Every step saves the draft; sending always goes through package preparation and the
 * separate confirmation dialog.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, ArrowDown, ArrowUp, Check, ChevronDown, ImagePlus, Plus, Trash2 } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { fmtDuration } from "@/lib/format";
import { Banner, Spinner } from "@/components/ui/primitives";
import { ConfirmButton, Modal, useToast } from "@/components/ui/overlay";
import { useChunkedUpload } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";
import { Card, Choice, F, People, ReviewCard, Select, VersionField } from "./parts";
import { AudioField, IsrcField, TrackFields } from "./TrackFields";
import { SendRelease } from "./SendRelease";
import { blankTrack, releaseBody, rightsHolder, rightsYear, stepOf, stepsFor, storedBody, territoryMode, trackBody, visibleIssues, type StepKey, type TerritoryMode } from "./model";
import { AI_ROLES, AI_USAGE, type Issue, type RefData, type RefInput, type ReleaseData, type TrackData, type Validation } from "./types";

type Versions = { version: number; tracks: { id: string; version: number }[] };

export function PublishWizard({ release, refs: input, initialValidation, perms }: { release: ReleaseData; refs: RefInput; initialValidation: Validation | null; perms: string[] }) {
  const t = useT();
  const toast = useToast();
  const router = useRouter();
  const refs: RefData = useMemo(() => {
    const topGenres = Object.keys(input.genreTree);
    return { ...input, topGenres, genrePair: (name: string) => {
      const parent = !name || input.genreTree[name] ? undefined : topGenres.find((g) => input.genreTree[g]!.includes(name));
      return parent ? { genre: parent, subgenre: name } : { genre: name, subgenre: "" };
    } };
  }, [input]);

  const [r, setR] = useState(release);
  const [tracks, setTracks] = useState(release.tracks);
  const [validation, setValidation] = useState(initialValidation);
  const [attempted, setAttempted] = useState<Set<StepKey>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [convert, setConvert] = useState(false);
  const steps = stepsFor(r.releaseType);
  const [step, setStep] = useState<StepKey>(steps[0]!.key);
  const [openTrack, setOpenTrack] = useState<string | null>(release.tracks[0]?.id ?? null);
  const [ownUpc, setOwnUpc] = useState(!!release.upc);
  const disabled = !perms.includes("release.update") || !!release.locked;
  const single = r.releaseType === "SINGLE";
  const label = refs.labels.find((l) => l.id === r.labelId)?.name ?? "";

  const set = (p: Partial<ReleaseData>) => setR((x) => ({ ...x, ...p }));
  const setTrack = (id: string) => (p: Partial<TrackData>) => setTracks((all) => all.map((x) => (x.id === id ? { ...x, ...p } : x)));

  // ───── Saving ─────
  const version = useRef(release.version);
  const trackVersion = useRef(new Map(release.tracks.map((x) => [x.id, x.version])));
  const savedTracks = useRef(new Map(release.tracks.map((x) => [x.id, JSON.stringify({ ...trackBody(x), version: 0 })])));
  const savedRelease = useRef<Record<string, unknown>>(storedBody(release));
  /** What the user last loaded or saved; derived values that differ from the stored ones do not count as edits. */
  const cleanRelease = useRef(JSON.stringify(releaseBody(release, release.tracks, label)));
  const current = useRef({ r, tracks, label });
  current.current = { r, tracks, label };

  const releasePatch = () => {
    const body = releaseBody(current.current.r, current.current.tracks, current.current.label) as Record<string, unknown>;
    return { body, patch: Object.fromEntries(Object.entries(body).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(savedRelease.current[k]))) };
  };
  const dirtyTracks = () => current.current.tracks.filter((x) => JSON.stringify({ ...trackBody(x), version: 0 }) !== savedTracks.current.get(x.id));
  const dirty = !disabled && (dirtyTracks().length > 0 || JSON.stringify(releasePatch().body) !== cleanRelease.current);

  /** Uploads change versions on the server; read them back before the next save. */
  const syncVersions = useCallback(async () => {
    const v = await api<Versions>(`/api/releases/${release.id}`);
    version.current = v.version;
    for (const x of v.tracks) trackVersion.current.set(x.id, x.version);
  }, [release.id]);

  const chain = useRef<Promise<unknown>>(Promise.resolve());
  const save = (): Promise<Validation | null> => {
    const run = async () => {
      if (disabled) return validation;
      let v = validation;
      for (const x of dirtyTracks()) {
        const res = await api<{ track: { version: number }; releaseVersion: number; validation: Validation }>(`/api/releases/${release.id}/tracks/${x.id}`, { method: "PUT", body: { ...trackBody(x), version: trackVersion.current.get(x.id) } });
        trackVersion.current.set(x.id, res.track.version);
        version.current = res.releaseVersion;
        savedTracks.current.set(x.id, JSON.stringify({ ...trackBody(x), version: 0 }));
        v = res.validation;
      }
      const { body, patch } = releasePatch();
      if (Object.keys(patch).length) {
        const res = await api<{ version: number; validation: Validation }>(`/api/releases/${release.id}`, { method: "PATCH", body: { version: version.current, ...patch } });
        version.current = res.version;
        savedRelease.current = body;
        v = res.validation;
      }
      cleanRelease.current = JSON.stringify(body);
      setValidation(v);
      return v;
    };
    const p = chain.current.then(run, run);
    chain.current = p.catch(() => undefined);
    return p;
  };
  const guarded = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true); setError(null);
    try { return await fn(); } catch (e) {
      setError(e instanceof ApiError && e.code === "version_conflict" ? "Someone else changed this release. Reload the page to continue with the latest version." : (e as Error).message);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return undefined;
    } finally { setBusy(false); }
  };

  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => { if (dirty) { e.preventDefault(); e.returnValue = ""; } };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [dirty]);

  // Files and their inspection results come from the server; the text being edited stays as it is.
  useEffect(() => {
    setTracks((all) => all.map((x) => ({ ...x, audio: release.tracks.find((s) => s.id === x.id)?.audio ?? x.audio })));
    setR((x) => ({ ...x, artwork: release.artwork }));
  }, [release]);

  const afterUpload = useCallback(async () => {
    await syncVersions().catch(() => undefined);
    for (let i = 0; i < 20; i++) {
      router.refresh();
      const v = await api<Validation>(`/api/releases/${release.id}/validate`).catch(() => null);
      if (v) setValidation(v);
      if (!v || !v.issues.some((x) => x.code.endsWith("_unchecked"))) break;
      await new Promise((ok) => setTimeout(ok, 1500));
    }
    await syncVersions().catch(() => undefined);
    router.refresh();
  }, [release.id, router, syncVersions]);

  // ───── Validation messages ─────
  const issues = visibleIssues(validation?.issues ?? [], r);
  const errors = issues.filter((i) => i.severity === "error");
  const errorsOf = (k: StepKey) => errors.filter((i) => stepOf(i, r.releaseType) === k);
  const shown = (i: Issue) => attempted.has(stepOf(i, r.releaseType));
  const err = (field: string) => errors.find((i) => i.level === "release" && i.field === field && shown(i))?.message;
  const trackErr = (id: string) => (field: string) => errors.find((i) => i.trackId === id && i.field === field && shown(i))?.message;

  const go = (k: StepKey) => { setStep(k); window.scrollTo({ top: 0 }); };
  const leaveTo = async (k: StepKey) => {
    await guarded(async () => {
      await save();
      setAttempted((a) => new Set(k === "review" ? steps.map((s) => s.key) : [...a, step]));
      go(k);
    });
  };
  const next = () => guarded(async () => {
    const v = await save();
    setAttempted((a) => new Set([...a, step]));
    const open = visibleIssues(v?.issues ?? [], r).filter((i) => i.severity === "error" && stepOf(i, r.releaseType) === step);
    if (open.length) {
      const first = open.find((i) => i.trackId)?.trackId;
      if (first && !single) setOpenTrack(first);
      setError("Complete the highlighted fields to continue.");
      requestAnimationFrame(() => document.querySelector("[role=alert]")?.scrollIntoView({ block: "center", behavior: "smooth" }));
      return;
    }
    const i = steps.findIndex((s) => s.key === step);
    const to = steps[i + 1]!.key;
    if (to === "review") setAttempted(new Set(steps.map((s) => s.key)));
    go(to);
  });
  const saveDraft = () => guarded(async () => { await save(); toast("success", t("Saved to your drafts.")); router.push("/catalog/releases/drafts"); });

  // ───── Tracks ─────
  const addTrack = () => guarded(async () => {
    await save();
    const res = await api<{ track: { id: string; version: number; position: number; discNumber: number }; releaseVersion: number; validation: Validation }>(`/api/releases/${release.id}/tracks`, { body: blankTrack(current.current.tracks.at(-1), r.secondaryGenre || r.primaryGenre) });
    version.current = res.releaseVersion;
    const like = current.current.tracks.at(-1);
    const fresh: TrackData = {
      id: res.track.id, version: res.track.version, discNumber: res.track.discNumber, position: res.track.position, title: "", titleVersion: "", titleLanguage: like?.titleLanguage ?? "", isrc: "",
      genre: like?.genre || r.secondaryGenre || r.primaryGenre, language: like?.language ?? "", instrumental: false, explicit: "NOT_EXPLICIT", containsAi: "UNSPECIFIED", aiRoles: [], lyrics: "", copyrightLine: "", notes: "",
      primaryArtists: like?.primaryArtists ?? [], featuringArtists: [], remixers: [], composers: [], lyricists: [], producers: [], arrangers: [], performers: [], vocalists: [], publishers: [], audio: null,
    };
    trackVersion.current.set(fresh.id, fresh.version);
    savedTracks.current.set(fresh.id, JSON.stringify({ ...trackBody(fresh), version: 0 }));
    setTracks((all) => [...all, fresh]);
    setValidation(res.validation);
    setOpenTrack(fresh.id);
  });
  const removeTrack = async (id: string) => {
    await guarded(async () => {
      const res = await api<{ releaseVersion: number; validation: Validation }>(`/api/releases/${release.id}/tracks/${id}`, { method: "DELETE" });
      version.current = res.releaseVersion;
      setValidation(res.validation);
      setTracks((all) => all.filter((x) => x.id !== id));
      await syncVersions();
    });
  };
  const move = (i: number, by: number) => guarded(async () => {
    await save();
    const order = [...current.current.tracks];
    const [x] = order.splice(i, 1);
    order.splice(i + by, 0, x!);
    await api(`/api/releases/${release.id}/tracks/reorder`, { body: { order: order.map((y) => ({ id: y.id, discNumber: y.discNumber })) } });
    setTracks(order);
    await syncVersions();
  });

  // ───── Cards ─────
  const cover = useChunkedUpload();
  const coverInput = useRef<HTMLInputElement>(null);
  const art = r.artwork;
  const artIssue = issues.find((i) => i.field === "artwork" && i.severity === "error");
  const convertible = !!art && !art.derivedId && art.width !== null && art.width === art.height && !!artIssue && ["artwork_format", "artwork_dimensions"].includes(artIssue.code);
  const coverBusy = cover.state.phase === "uploading" || cover.state.phase === "finishing";
  const uploadCover = async (f?: File) => { if (f && !disabled && (await cover.run(f, "artwork", release.id))) void afterUpload(); };

  const coverCard = (
    <Card id="s-cover" title="Cover art">
      <div className="flex flex-wrap gap-6">
        <button type="button" id="f-artwork" disabled={disabled || coverBusy} onClick={() => coverInput.current?.click()} onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void uploadCover(e.dataTransfer.files[0]); }}
          className={`relative flex h-[200px] w-[200px] shrink-0 flex-col items-center justify-center gap-2 overflow-hidden rounded-lg border border-dashed bg-subtle text-[14px] font-semibold text-ink hover:border-ink-3 ${(artIssue && art) || err("artwork") ? "border-error" : "border-line"}`}>
          {art && !coverBusy
            // eslint-disable-next-line @next/next/no-img-element
            ? <img src={`/api/assets/release/${art.derivedId ?? art.id}`} alt={t("Cover art")} className="absolute inset-0 h-full w-full object-cover" />
            : coverBusy ? <><Spinner className="h-5 w-5" /><span className="tabular-nums">{Math.floor((cover.state.sent / (cover.state.total || 1)) * 100)}%</span></> : <><ImagePlus className="h-6 w-6 text-ink-3" />{t("Add image")}</>}
        </button>
        <input ref={coverInput} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void uploadCover(f); }} />
        <div className="min-w-[240px] flex-1 space-y-3 text-[13px] text-ink-3">
          <p>{t("Square JPG or PNG, from 1400 × 1400 to 6000 × 6000 px, at least 72 dpi. 3000 × 3000 px is recommended.")}</p>
          <div><div className="mb-1 font-semibold text-ink-2">{t("The cover must not contain")}</div>
            <ul className="list-disc space-y-0.5 pl-4"><li>{t("Text that differs from the release title, artists or label")}</li><li>{t("Logos or names of brands, stores and social networks")}</li><li>{t("Contact details, web addresses or advertising")}</li></ul></div>
          {art && <button type="button" className="btn btn-sm" disabled={disabled || coverBusy} onClick={() => coverInput.current?.click()}>{t("Replace image")}</button>}
        </div>
      </div>
      {((art && artIssue) || err("artwork") || cover.state.error) && <div className="text-[13px] text-error" role="alert">{t(cover.state.error ?? artIssue?.message ?? "")}{convertible && !disabled && <button type="button" className="btn btn-sm ml-3" onClick={() => setConvert(true)}>{t("Convert to JPG")}</button>}</div>}
    </Card>
  );

  const peopleOf = (k: "primaryArtists" | "featuringArtists", role: string, title: string, e?: boolean) => (
    <People rows={r[k].map((a) => ({ role, roleLabel: "", name: a.displayName, id: a.id }))} roles={[{ key: role, label: "", artist: true }]} title={title} disabled={disabled} error={e} addId={`f-add-${role}`}
      onAdd={(_, p) => { if (typeof p !== "string" && !r[k].some((a) => a.id === p.id)) set({ [k]: [...r[k], p] }); }} onRemove={(x) => set({ [k]: r[k].filter((a) => a.id !== x.id) })} />
  );

  const rights = (
    <>
      <F label="Record label" htmlFor="f-label" error={err("label")} hint={refs.labels.length ? undefined : <Link className="link" href="/catalog/labels/new">{t("Create a label")}</Link>}><Select id="f-label" value={r.labelId} onChange={(v) => set({ labelId: v })} options={refs.labels.map((l) => ({ value: l.id, label: l.name }))} error={!!err("label")} /></F>
      {([["P-line", "Ⓟ", "phonographicLine", "Owner of the sound recording"], ["C-line", "Ⓒ", "copyrightLine", "Owner of the cover and texts"]] as const).map(([l, s, k, ph]) => (
        <F key={k} label={l} htmlFor={`f-${k}`} optional hint="The year follows the release date. If left empty, the record label is used." error={err(k)}>
          <div className="relative"><span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-[14px] text-ink-2">{s} {rightsYear(r)}</span>
            <input id={`f-${k}`} className="input" style={{ paddingLeft: 76 }} maxLength={280} value={rightsHolder(r[k])} placeholder={t(ph)} onChange={(e) => set({ [k]: e.target.value })} /></div>
        </F>
      ))}
    </>
  );

  const distribution = (
    <Card id="s-distribution" title={single ? "Track distribution" : "Album distribution"}>
      <F label="Previously released?">
        <Choice label="Previously released?" value={r.previouslyReleased ? "yes" : "no"} onChange={(v) => { set({ previouslyReleased: v === "yes" }); if (v === "yes") setOwnUpc(true); }}
          options={[{ value: "yes", label: "Yes, I am moving it from another distributor" }, { value: "no", label: "No, this is a new release" }]} />
      </F>
      {r.previouslyReleased && (
        <>
          <Banner title={t("Moving a release")}>{t("Use exactly the same audio, cover, titles, artists, UPC and ISRC as before, with the same number of tracks. Ask your previous distributor to take the release down only after it is live here.")}</Banner>
          <F label="Original release date" htmlFor="f-originalReleaseDate" error={err("originalReleaseDate")}><input id="f-originalReleaseDate" type="date" className="input" value={r.originalReleaseDate} onChange={(e) => set({ originalReleaseDate: e.target.value })} /></F>
        </>
      )}
      <F label="UPC" htmlFor="f-upc" optional={refs.codesOptional && !r.previouslyReleased} error={ownUpc || !refs.codesOptional ? err("upc") : undefined} hint={refs.codesOptional && !r.previouslyReleased ? "Assigned automatically" : undefined}>
        {refs.codesOptional && !r.previouslyReleased && <label className="mb-2 flex items-center gap-2.5 text-[14px]"><input type="checkbox" className="h-4 w-4 accent-primary" checked={ownUpc} onChange={(e) => { setOwnUpc(e.target.checked); if (!e.target.checked) set({ upc: "" }); }} />{t("I want to use my existing UPC")}</label>}
        {(ownUpc || !refs.codesOptional || r.previouslyReleased) && <input id="f-upc" className={`input ${err("upc") ? "input-error" : ""}`} inputMode="numeric" maxLength={20} value={r.upc} onChange={(e) => set({ upc: e.target.value })} placeholder={t("12 or 13 digits")} />}
      </F>
      {single && tracks[0] && <IsrcField t={tracks[0]} set={setTrack(tracks[0].id)} refs={refs} err={trackErr(tracks[0].id)} required={r.previouslyReleased} />}
    </Card>
  );

  const codes = refs.countries.map((c) => c.code);
  const [mode, setMode] = useState<TerritoryMode | null>(() => territoryMode(release.territories, codes, refs.cis));
  const picked = mode === "except" ? codes.filter((c) => !r.territories.includes(c)) : r.territories;
  const pick = (list: string[]) => set({ territories: mode === "except" ? codes.filter((c) => !list.includes(c)) : list });
  const available = refs.storeScope.length ? refs.storeScope : refs.stores;
  const included = r.restrictions.filter(x => x.kind === "STORE_INCLUDE_ONLY").map(x => x.value);
  const excluded = r.restrictions.filter(x => x.kind === "STORE_EXCLUDE").map(x => x.value);
  const scoped = available.filter(name => (!included.length || included.includes(name)) && !excluded.includes(name));
  const countryNames = (list: string[]) => list.map((c) => refs.countries.find((x) => x.code === c)?.name ?? c).join(", ");

  const title = single ? tracks[0]?.title ?? "" : r.title;
  const ready = errors.length === 0;
  const gates = validation?.gates.filter((g) => g.blocking) ?? [];
  const [confirmed, setConfirmed] = useState(false);

  return (
    <div className="pb-[96px]">
      <div className="mx-auto grid max-w-[1120px] gap-8 lg:grid-cols-[250px_minmax(0,640px)] lg:gap-14">
        <nav aria-label={t("Steps")} className="hidden self-start lg:sticky lg:top-[92px] lg:block">
          <ol className="space-y-5">
            {steps.map((s, i) => {
              const on = s.key === step, bad = attempted.has(s.key) && errorsOf(s.key).length > 0, done = attempted.has(s.key) && !bad && s.key !== "review";
              return (
                <li key={s.key}>
                  <button type="button" disabled={busy} aria-current={on ? "step" : undefined} onClick={() => !on && void leaveTo(s.key)} className={`flex items-center gap-3 text-left text-[14px] font-semibold ${bad ? "text-error" : on ? "text-ink" : "text-ink-2 hover:text-ink"}`}>
                    <span className={`flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[12px] ${bad ? "bg-error text-white" : on ? "bg-ink text-white" : done ? "bg-success text-white" : "bg-line text-ink-2"}`}>{bad ? "!" : done && !on ? <Check className="h-3.5 w-3.5" /> : i + 1}</span>{t(s.label)}
                  </button>
                  {on && s.anchors.length > 0 && <ul className="ml-[10px] mt-3 space-y-3 border-l border-line pl-6">{s.anchors.map(([id, l]) => <li key={id}><a href={`#${id}`} className="text-[14px] text-ink-2 hover:text-ink">{t(l)}</a></li>)}</ul>}
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="min-w-0">
          <h1 className="mb-6 text-[28px] font-bold tracking-[-0.015em]">{t(steps.find((s) => s.key === step)!.label)}</h1>
          {release.locked && <div className="mb-4"><Banner tone="warning" title={t("Editing locked")}>{t(release.locked)}</Banner></div>}
          {error && <div className="mb-4"><Banner tone="error">{t(error)}</Banner></div>}

          <fieldset disabled={disabled} className="min-w-0 space-y-4">
            {step === "tracks" && single && tracks[0] && (
              <>
                <Card id="s-audio" title="Audio file"><AudioField t={tracks[0]} disabled={disabled} error={trackErr(tracks[0].id)("tracks.audio")} onDone={() => void afterUpload()} /></Card>
                <Card id="s-details" title="Track details"><TrackFields t={tracks[0]} set={(p) => { setTrack(tracks[0]!.id)(p); if (p.genre !== undefined) { const g = refs.genrePair(p.genre); set({ primaryGenre: g.genre, secondaryGenre: g.subgenre }); } }} refs={refs} err={trackErr(tracks[0].id)} disabled={disabled} />{rights}</Card>
                {coverCard}
                {distribution}
              </>
            )}

            {step === "album" && (
              <>
                <Card id="s-details" title="Album details">
                  <F label="Release type"><Choice label="Release type" value={r.releaseType as "EP" | "ALBUM"} onChange={(v) => set({ releaseType: v })} options={[{ value: "EP", label: "EP", hint: "2–6 tracks" }, { value: "ALBUM", label: "Album", hint: "5 tracks or more" }]} /></F>
                  <F label="Title" htmlFor="f-title" error={err("title")}><input id="f-title" className={`input ${err("title") ? "input-error" : ""}`} maxLength={300} value={r.title} onChange={(e) => set({ title: e.target.value })} /></F>
                  <F label="Title language" htmlFor="f-titleLanguage" error={err("titleLanguage")}><Select id="f-titleLanguage" value={r.titleLanguage} onChange={(v) => set({ titleLanguage: v })} options={refs.languages.map((l) => ({ value: l.code, label: l.name }))} error={!!err("titleLanguage")} /></F>
                  <F label="Version" htmlFor="f-titleVersion" optional><VersionField id="f-titleVersion" value={r.titleVersion} onChange={(v) => set({ titleVersion: v })} /></F>
                  <F label="Genre" htmlFor="f-primaryGenre" error={err("primaryGenre")}><Select id="f-primaryGenre" value={r.primaryGenre} onChange={(v) => set({ primaryGenre: v, secondaryGenre: "" })} options={refs.topGenres} error={!!err("primaryGenre")} /></F>
                  {(refs.genreTree[r.primaryGenre]?.length ?? 0) > 0 && <F label="Subgenre" htmlFor="f-secondaryGenre" optional><Select id="f-secondaryGenre" value={r.secondaryGenre} onChange={(v) => set({ secondaryGenre: v })} options={refs.genreTree[r.primaryGenre]!} /></F>}
                  <F label="Primary artists" error={err("primaryArtists")}>{peopleOf("primaryArtists", "artist", "Add primary artist", !!err("primaryArtists"))}</F>
                  <F label="Featured artists" optional>{peopleOf("featuringArtists", "feat", "Add featured artist")}</F>
                  {rights}
                </Card>
                {coverCard}
                {distribution}
              </>
            )}

            {step === "tracks" && !single && (
              <>
                {tracks.map((x, i) => {
                  const open = openTrack === x.id, bad = attempted.has("tracks") && errorsOf("tracks").some((e) => e.trackId === x.id);
                  return (
                    <section key={x.id} className="card !p-0">
                      <div className="flex items-center gap-2 px-6 py-4">
                        <button type="button" aria-expanded={open} onClick={() => setOpenTrack(open ? null : x.id)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <span className="w-6 text-[14px] tabular-nums text-ink-3">{i + 1}</span>
                          <span className="min-w-0 flex-1"><span className="block truncate text-[16px] font-bold">{x.title || t("Untitled track")}</span><span className="block truncate text-[13px] text-ink-3">{x.audio ? `${x.audio.filename}${x.audio.durationMs ? ` · ${fmtDuration(x.audio.durationMs)}` : ""}` : t("No file uploaded yet")}</span></span>
                          {bad && <AlertCircle className="h-5 w-5 text-error" aria-label={t("Incomplete")} />}
                          <ChevronDown className={`h-5 w-5 text-ink-3 transition-transform ${open ? "rotate-180" : ""}`} />
                        </button>
                        <button type="button" className="btn btn-ghost btn-icon" aria-label={t("Move up")} disabled={i === 0 || busy} onClick={() => void move(i, -1)}><ArrowUp className="h-4 w-4" /></button>
                        <button type="button" className="btn btn-ghost btn-icon" aria-label={t("Move down")} disabled={i === tracks.length - 1 || busy} onClick={() => void move(i, 1)}><ArrowDown className="h-4 w-4" /></button>
                        {tracks.length > 1 && !disabled && <ConfirmButton className="btn btn-ghost btn-icon" label={<><Trash2 className="h-4 w-4" /><span className="sr-only">{t("Delete track")}</span></>} title="Delete track" danger confirmLabel="Delete track" body={t("“{title}” and its audio file will be removed from this release.", { title: x.title || t("Untitled track") })} onConfirm={() => removeTrack(x.id)} />}
                      </div>
                      {open && <div className="space-y-6 border-t border-line-soft px-6 py-6"><AudioField t={x} disabled={disabled} error={trackErr(x.id)("tracks.audio")} onDone={() => void afterUpload()} /><TrackFields t={x} set={setTrack(x.id)} refs={refs} err={trackErr(x.id)} disabled={disabled} /><IsrcField t={x} set={setTrack(x.id)} refs={refs} err={trackErr(x.id)} required={r.previouslyReleased} /></div>}
                    </section>
                  );
                })}
                <button type="button" className="flex h-[52px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-line bg-surface text-[14px] font-semibold hover:border-ink-3 disabled:opacity-50" disabled={busy} onClick={() => void addTrack()}><Plus className="h-4 w-4" />{t("Add a track")}</button>
              </>
            )}

            {step === "settings" && (
              <>
                <Card id="s-time" title="Release date">
                  <F label="Release date" htmlFor="f-digitalReleaseDate" error={err("digitalReleaseDate")} hint="The date on which the release goes on sale."><input id="f-digitalReleaseDate" type="date" className={`input ${err("digitalReleaseDate") ? "input-error" : ""}`} value={r.digitalReleaseDate} onChange={(e) => set({ digitalReleaseDate: e.target.value })} /></F>
                </Card>
                <Card id="s-territories" title="Territories">
                  <F label="Where can the release be sold?" error={err("territories")}>
                    <Choice<TerritoryMode> label="Territories" value={mode} onChange={(m) => { setMode(m); set({ territories: m === "all" ? ["WW"] : m === "cis" ? [...refs.cis] : [] }); }}
                      options={[{ value: "all", label: "All countries" }, { value: "only", label: "Only in certain countries" }, { value: "except", label: "All except" }, { value: "cis", label: "CIS countries", hint: countryNames([...refs.cis]) }]} />
                  </F>
                  {(mode === "only" || mode === "except") && <CountryList key={mode} countries={refs.countries} value={mode === "except" && !r.territories.length ? [] : picked} onChange={pick} label={mode === "only" ? "Countries where the release is available" : "Countries where the release is not available"} />}
                </Card>
                <Card id="s-platforms" title="Music platforms">
                  <p className="text-[14px] text-ink-2">{scoped.length === refs.stores.length ? `${t("All {count} available platforms are selected.", { count: refs.stores.length })} ${t("New platforms are added automatically.")}` : t("{count} of {total} stores", { count: scoped.length, total: refs.stores.length })} {included.length ? t("Distribution") : t("Store coverage is defined by contract. It cannot be edited.")}</p>
                  <ul className="grid grid-cols-2 gap-x-4 gap-y-2.5 text-[14px] sm:grid-cols-3">{scoped.map((s) => <li key={s} className="flex items-center gap-2"><span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] bg-ink text-white"><Check className="h-3 w-3" /></span><span className="truncate" title={s}>{s}</span></li>)}</ul>
                </Card>
              </>
            )}

            {step === "options" && (
              <>
                <Card id="s-ai" title="AI use">
                  <p className="-mt-2 text-[13px] text-ink-3">{t("Declare whether artificial intelligence was used.")}</p>
                  {tracks.map((x, i) => (
                    <F key={x.id} label={single ? "AI use in the track" : `${i + 1}. ${x.title || t("Untitled track")}`} error={trackErr(x.id)("tracks.containsAi")}>
                      <Choice label="AI use in the track" value={x.containsAi} onChange={(v) => setTrack(x.id)({ containsAi: v })} options={AI_USAGE.map(([value, label]) => ({ value, label }))} />
                      {x.containsAi === "PARTLY" && <div className="mt-3 rounded-lg bg-subtle px-4 py-3"><div className="mb-2 text-[13px] font-semibold">{t("What was created with AI?")}</div><div className="flex flex-wrap gap-x-5 gap-y-2 text-[14px]">{AI_ROLES.map(([k, l]) => <label key={k} className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={x.aiRoles.includes(k)} onChange={(e) => setTrack(x.id)({ aiRoles: e.target.checked ? [...x.aiRoles, k] : x.aiRoles.filter((y) => y !== k) })} />{t(l)}</label>)}</div></div>}
                    </F>
                  ))}
                  <F label="AI use in the artwork"><Choice label="AI use in the artwork" value={r.artworkContainsAi} onChange={(v) => set({ artworkContainsAi: v })} options={AI_USAGE.map(([value, label]) => ({ value, label }))} /></F>
                </Card>
                <Card id="s-codes" title="Internal information">
                  <F label="Catalog number" htmlFor="f-catalogNumber" optional={refs.codesOptional} error={err("catalogNumber")} hint="Your own catalogue number, at most 10 characters."><input id="f-catalogNumber" className="input" maxLength={50} value={r.catalogNumber} onChange={(e) => set({ catalogNumber: e.target.value })} /></F>
                  <F label="Notes" htmlFor="f-notes" optional hint="Only visible in your workspace."><textarea id="f-notes" className="input" maxLength={5000} value={r.notes} onChange={(e) => set({ notes: e.target.value })} /></F>
                </Card>
              </>
            )}
          </fieldset>

          {step === "review" && (
            <div className="space-y-4">
              {errors.length > 0 && (
                <section className="card"><h3 className="mb-3 flex items-center gap-2 text-[18px] font-bold text-error"><AlertCircle className="h-5 w-5" />{t("Some required information is missing")}</h3>
                  <ul className="space-y-2 text-[14px]">{errors.map((i, n) => { const k = tracks.findIndex((x) => x.id === i.trackId); return <li key={n} className="flex items-start justify-between gap-4"><span>{k >= 0 && !single ? `${t("Track {position}", { position: k + 1 })}: ` : ""}{t(i.message)}</span><button type="button" className="link shrink-0 text-[13px]" onClick={() => { if (i.trackId) setOpenTrack(i.trackId); go(stepOf(i, r.releaseType)); }}>{t("Edit")}</button></li>; })}</ul></section>
              )}
              {!perms.includes("partner.manage") && gates.length > 0 ? <Banner tone="error">{t("Distribution unavailable")}</Banner> : gates.map((g) => <Banner key={g.rule} tone="error" title={t("Partner settings are incomplete")}>{t(g.message)} <Link className="link" href="/settings/partner-rules">{t("Partner rules")}</Link></Banner>)}
              {issues.filter((i) => i.severity === "warning").length > 0 && <Banner tone="warning" title={t("Please check")}><ul className="list-disc pl-4">{[...new Set(issues.filter((i) => i.severity === "warning").map((i) => t(i.message)))].map((m) => <li key={m}>{m}</li>)}</ul></Banner>}
              <section className="card flex items-center gap-5">
                {art ? /* eslint-disable-next-line @next/next/no-img-element */ <img src={`/api/assets/release/${art.derivedId ?? art.id}`} alt="" className="h-[96px] w-[96px] rounded-lg object-cover" /> : <div className="h-[96px] w-[96px] rounded-lg bg-subtle" />}
                <div className="min-w-0"><div className="truncate text-[22px] font-bold">{title || t("Untitled release")}</div><div className="truncate text-[14px] text-ink-2">{(single ? tracks[0]?.primaryArtists ?? [] : r.primaryArtists).map((a) => a.displayName).join(", ") || "--"}</div></div>
              </section>
              <ReviewCard title={t("Release")} onEdit={() => go(steps[0]!.key)} rows={[["Release type", r.releaseType === "SINGLE" ? "Single" : r.releaseType === "EP" ? "EP" : "Album"], ["Record label", label], ["Genre", [r.primaryGenre, r.secondaryGenre].filter(Boolean).join(" / ")], ["UPC", r.upc || (refs.codesOptional ? t("Assigned automatically") : "")], ["P-line", label || r.phonographicLine ? `Ⓟ ${rightsYear(r)} ${rightsHolder(r.phonographicLine) || label}` : ""], ["C-line", label || r.copyrightLine ? `Ⓒ ${rightsYear(r)} ${rightsHolder(r.copyrightLine) || label}` : ""]]} />
              <ReviewCard title={t("Release settings")} onEdit={() => go("settings")} rows={[["Release date", r.digitalReleaseDate], ["Original release date", r.previouslyReleased ? r.originalReleaseDate : r.digitalReleaseDate], ["Territories", mode === "all" ? t("All countries") : mode === "cis" ? t("CIS countries") : mode === "except" ? `${t("All except")}: ${countryNames(picked)}` : countryNames(r.territories)], ["Music platforms", `${scoped.length}`]]} />
              {tracks.map((x, i) => <ReviewCard key={x.id} title={`${i + 1}. ${x.title || t("Untitled track")}${x.titleVersion ? ` (${x.titleVersion})` : ""}`} onEdit={() => { setOpenTrack(x.id); go("tracks"); }}
                rows={[["Audio file", x.audio ? `${x.audio.filename} · ${fmtDuration(x.audio.durationMs)}` : ""], ["ISRC", x.isrc || (refs.codesOptional ? t("Assigned automatically") : "")], ["Primary artists", x.primaryArtists.map((a) => a.displayName).join(", ")], ["Featured artists", x.featuringArtists.map((a) => a.displayName).join(", ")], ["Songwriters", x.composers.join(", ")], ["Lyricists", x.instrumental ? t("Instrumental") : x.lyricists.join(", ")], ["Explicit", t(x.explicit === "EXPLICIT" ? "Explicit" : x.explicit === "CLEAN" ? "Clean version of an explicit song" : "Not explicit")], ["AI use", t(AI_USAGE.find(([k]) => k === x.containsAi)![1])]]} />)}
              <label className="card flex cursor-pointer items-start gap-3 text-[14px]"><input type="checkbox" className="mt-0.5 h-4 w-4 accent-primary" checked={confirmed} disabled={!ready || disabled} onChange={(e) => setConfirmed(e.target.checked)} />{t("I confirm the information is accurate. After sending, only rejected releases can be edited.")}</label>
            </div>
          )}
        </div>
      </div>

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-line-soft bg-surface">
        <div className="mx-auto grid max-w-[1120px] gap-8 px-4 sm:px-6 lg:grid-cols-[250px_minmax(0,640px)] lg:gap-14 lg:px-0"><div className="hidden lg:block" />
          <div className="flex items-center justify-end gap-3 py-3">
            {step !== steps[0]!.key && <button type="button" className="btn btn-lg mr-auto" disabled={busy} onClick={() => void leaveTo(steps[steps.findIndex((s) => s.key === step) - 1]!.key)}>{t("Back")}</button>}
            {!disabled && <button type="button" className="btn btn-lg bg-subtle" disabled={busy} onClick={() => void saveDraft()}>{t("Save to my drafts")}</button>}
            {step !== "review" ? <button type="button" className="btn btn-primary btn-lg" disabled={busy} onClick={() => void next()}>{busy ? t("Saving…") : t("Next")}</button>
              : perms.includes("release.prepare") && !release.locked && <SendRelease canSend={perms.includes("delivery.send")} releaseId={release.id} disabled={!ready || gates.length > 0 || !confirmed} redelivery={release.rejected} />}
          </div>
        </div>
      </div>

      {art && convert && <ConvertDialog releaseId={release.id} assetId={art.id} hasAlpha={art.hasAlpha} onClose={() => setConvert(false)} onDone={() => void afterUpload()} />}
    </div>
  );
}

function CountryList({ countries, value, onChange, label }: { countries: { code: string; name: string }[]; value: string[]; onChange: (v: string[]) => void; label: string }) {
  const t = useT();
  const [q, setQ] = useState("");
  const f = countries.filter((c) => !q || c.name.toLowerCase().includes(q.toLowerCase()) || c.code === q.toUpperCase());
  return (
    <F label={label} hint={t("{count} selected", { count: value.length })}>
      <div className="rounded-lg border border-line"><input className="w-full rounded-t-lg border-b border-line px-3 py-2.5 text-[14px] outline-none" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t("Filter countries")} aria-label={t("Filter countries")} />
        <div className="grid max-h-[260px] grid-cols-2 gap-x-3 gap-y-1.5 overflow-auto px-3 py-3 text-[14px]">{f.map((c) => <label key={c.code} className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={value.includes(c.code)} onChange={(e) => onChange(e.target.checked ? [...value, c.code] : value.filter((x) => x !== c.code))} /><span className="truncate">{c.name}</span></label>)}</div></div>
    </F>
  );
}

function ConvertDialog({ releaseId, assetId, hasAlpha, onClose, onDone }: { releaseId: string; assetId: string; hasAlpha: boolean; onClose: () => void; onDone: () => void }) {
  const t = useT();
  const [bg, setBg] = useState("#000000");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const run = async () => {
    setBusy(true); setErr(null);
    try { await api(`/api/releases/${releaseId}/artwork/convert`, { body: { assetId, confirm: true, ...(hasAlpha ? { background: bg } : {}) } }); onClose(); onDone(); } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t("Create a 1400 × 1400 JPG copy")} width={480} footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" disabled={busy} onClick={() => void run()}>{busy ? t("Creating…") : t("Create copy")}</button></>}>
      <div className="space-y-3 text-[14px] text-ink-2">
        <p>{t("A separate JPG file of exactly 1400 × 1400 px is created from the square original. The original file is kept unchanged. The image is resized only — never cropped or stretched. EXIF metadata is removed.")}</p>
        {hasAlpha && <label className="flex items-center gap-2">{t("Background for transparent areas")} <input type="color" value={bg} onChange={(e) => setBg(e.target.value)} /></label>}
        {err && <div className="text-error">{t(err)}</div>}
      </div>
    </Modal>
  );
}
