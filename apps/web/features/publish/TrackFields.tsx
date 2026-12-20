"use client";
import { useRef } from "react";
import { FileAudio, Plus } from "lucide-react";
import { fmtBytes, fmtDuration } from "@/lib/format";
import { useChunkedUpload } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";
import { Choice, F, People, Select, VersionField, type PersonRow, type RoleOption } from "./parts";
import type { ArtistRef, RefData, TrackData } from "./types";

type Set = (patch: Partial<TrackData>) => void;
type Err = (field: string) => string | undefined;

/** The person roles of the partner account; the last three only appear when older data contains them. */
const ROLES: Record<string, RoleOption & { field: keyof TrackData }> = {
  artist: { key: "artist", label: "Primary artist", artist: true, field: "primaryArtists" },
  feat: { key: "feat", label: "Featured artist", artist: true, field: "featuringArtists" },
  remixer: { key: "remixer", label: "Remixer", artist: true, field: "remixers" },
  vocalist: { key: "vocalist", label: "Vocalist", artist: false, field: "vocalists" },
  producer: { key: "producer", label: "Producer", artist: false, field: "producers" },
  composer: { key: "composer", label: "Composer", artist: false, field: "composers" },
  lyricist: { key: "lyricist", label: "Lyricist", artist: false, field: "lyricists" },
  performer: { key: "performer", label: "Performer", artist: false, field: "performers" },
  arranger: { key: "arranger", label: "Arranger", artist: false, field: "arrangers" },
  publisher: { key: "publisher", label: "Publisher", artist: false, field: "publishers" },
};

export function TrackPeople({ t, set, shown, offered, title, hint, disabled, error, addId }: { t: TrackData; set: Set; shown: string[]; offered: string[]; title: string; hint?: string; disabled: boolean; error?: boolean; addId: string }) {
  const rows: PersonRow[] = shown.flatMap((k) => (t[ROLES[k]!.field] as (string | ArtistRef)[]).map((x) => ({ role: k, roleLabel: ROLES[k]!.label, ...(typeof x === "string" ? { name: x } : { name: x.displayName, id: x.id }) })));
  return (
    <People rows={rows} roles={offered.map((k) => ROLES[k]!)} title={title} hint={hint} disabled={disabled} error={error} addId={addId}
      onAdd={(role, p) => {
        const f = ROLES[role]!.field;
        const cur = t[f] as (string | ArtistRef)[];
        const id = (x: string | ArtistRef) => (typeof x === "string" ? x : x.id);
        if (!cur.some((x) => id(x) === id(p))) set({ [f]: [...cur, p] } as Partial<TrackData>);
      }}
      onRemove={(r) => { const f = ROLES[r.role]!.field; set({ [f]: (t[f] as (string | ArtistRef)[]).filter((x) => (typeof x === "string" ? x !== r.name : x.id !== r.id)) } as Partial<TrackData>); }} />
  );
}

export function AudioField({ t, disabled, error, onDone }: { t: TrackData; disabled: boolean; error?: string; onDone: () => void }) {
  const tx = useT();
  const { state, run } = useChunkedUpload();
  const input = useRef<HTMLInputElement>(null);
  const busy = state.phase === "uploading" || state.phase === "finishing";
  const pct = state.total ? Math.floor((state.sent / state.total) * 100) : 0;
  const start = async (f?: File) => { if (f && !busy && !disabled && (await run(f, "audio", t.id))) onDone(); };
  const problem = t.audio?.problems[0] ?? (state.phase === "error" ? state.error : undefined) ?? error;
  return (
    <F label="Upload the full song file" tip="Upload the complete song, not a preview. The duration is read from the file." error={problem}>
      <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void start(e.dataTransfer.files[0]); }} className={`rounded-lg border border-dashed px-6 py-5 ${problem ? "border-error" : "border-line"}`}>
        {t.audio && !busy && (
          <div className="mb-4 flex items-center gap-3 rounded-lg bg-subtle px-3 py-2.5">
            <FileAudio className="h-5 w-5 shrink-0 text-ink-2" />
            <span className="min-w-0 flex-1"><span className="block truncate text-[14px] font-medium">{t.audio.filename}</span>
              <span className="block text-[12.5px] text-ink-3">{t.audio.status === "INSPECTING" || t.audio.status === "UPLOADED" ? tx("inspecting") : [fmtDuration(t.audio.durationMs), t.audio.sampleRate ? `${t.audio.sampleRate / 1000} kHz` : "", t.audio.bitDepth ? `${t.audio.bitDepth} bit` : "", fmtBytes(t.audio.sizeBytes)].filter(Boolean).join(" · ")}</span></span>
          </div>
        )}
        {busy ? (
          <div className="py-3"><div className="mb-2 text-center text-[13px] text-ink-2">{tx("Uploading {percent}%", { percent: pct })}</div><div className="h-1.5 overflow-hidden rounded bg-line"><div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} /></div></div>
        ) : (
          <div className="text-center"><button type="button" className="btn bg-subtle" disabled={disabled} onClick={() => input.current?.click()}><Plus className="h-4 w-4" />{t.audio ? tx("Replace file") : tx("Add file")}</button></div>
        )}
        <ul className="mx-auto mt-3 max-w-[420px] list-disc space-y-0.5 pl-5 text-[13px] text-ink-3"><li>{tx("File format: WAV")}</li><li>{tx("Mono or stereo, at least 4 seconds")}</li></ul>
        <input ref={input} type="file" accept=".wav,audio/wav,audio/x-wav" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; void start(f); }} />
      </div>
    </F>
  );
}

/** Everything about one track except its audio file and AI use. */
export function TrackFields({ t, set, refs, err, disabled }: { t: TrackData; set: Set; refs: RefData; err: Err; disabled: boolean }) {
  const id = (f: string) => `t-${t.id}-${f}`;
  const langs = refs.languages.map((l) => ({ value: l.code, label: l.name }));
  const pair = refs.genrePair(t.genre);
  return (
    <>
      <F label="Title" htmlFor={id("title")} tip="Write only the title. The version and featured artists have their own fields." error={err("tracks.title")}><input id={id("title")} className={`input ${err("tracks.title") ? "input-error" : ""}`} maxLength={300} value={t.title} onChange={(e) => set({ title: e.target.value })} /></F>
      <F label="Title language" htmlFor={id("titleLanguage")} tip="The language the title and names are written in." error={err("tracks.titleLanguage")}><Select id={id("titleLanguage")} value={t.titleLanguage} onChange={(v) => set({ titleLanguage: v, language: t.language || v })} options={langs} error={!!err("tracks.titleLanguage")} /></F>
      <F label="Version" htmlFor={id("titleVersion")} optional tip="Only for an alternative version of a song, such as a remix or a live recording."><VersionField id={id("titleVersion")} value={t.titleVersion} onChange={(v) => set({ titleVersion: v })} /></F>
      <F label="Genre" htmlFor={id("genre")} error={err("tracks.genre")}><Select id={id("genre")} value={pair.genre} onChange={(v) => set({ genre: v })} options={refs.topGenres} error={!!err("tracks.genre")} /></F>
      {(refs.genreTree[pair.genre]?.length ?? 0) > 0 && <F label="Subgenre" htmlFor={id("subgenre")} optional><Select id={id("subgenre")} value={pair.subgenre} onChange={(v) => set({ genre: v || pair.genre })} options={refs.genreTree[pair.genre]!} /></F>}
      <F label="Instrumental" tip="Choose “No” if the recording contains any lyrics.">
        <Choice label="Instrumental" value={t.instrumental ? "yes" : "no"} onChange={(v) => set({ instrumental: v === "yes" })} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} />
      </F>
      {!t.instrumental && <F label="Lyrics language" htmlFor={id("language")} error={err("tracks.language")}><Select id={id("language")} value={t.language} onChange={(v) => set({ language: v })} options={langs} /></F>}
      <F label="Explicit" tip="Explicit means strong language or references to violence, sex or drugs.">
        <Choice label="Explicit" value={t.explicit} onChange={(v) => set({ explicit: v })} options={[{ value: "EXPLICIT", label: "Explicit" }, { value: "NOT_EXPLICIT", label: "Not explicit" }, { value: "CLEAN", label: "Clean version of an explicit song" }]} />
      </F>
      {!t.instrumental && (
        <F label="Lyrics" htmlFor={id("lyrics")} optional>
          <textarea id={id("lyrics")} className="input min-h-[140px]" maxLength={20000} value={t.lyrics} onChange={(e) => set({ lyrics: e.target.value })} />
          <div className="mt-1 text-right text-[12.5px] tabular-nums text-ink-3">{t.lyrics.length}/20000</div>
        </F>
      )}
      <F label="Primary artists" tip="With more than three primary artists many platforms show “Various Artists”." error={err("tracks.primaryArtists")}><TrackPeople t={t} set={set} shown={["artist"]} offered={["artist"]} title="Add primary artist" disabled={disabled} error={!!err("tracks.primaryArtists")} addId={id("add-artist")} /></F>
      <F label="Featured artists" optional><TrackPeople t={t} set={set} shown={["feat"]} offered={["feat"]} title="Add featured artist" disabled={disabled} addId={id("add-feat")} /></F>
      <F label="Contributors" optional><TrackPeople t={t} set={set} shown={["vocalist", "remixer", "performer"]} offered={["vocalist", "remixer"]} title="Add a contributor" disabled={disabled} addId={id("add-contributor")} /></F>
      <F label="Production" optional><TrackPeople t={t} set={set} shown={["producer", "arranger", "publisher"]} offered={["producer"]} title="Add a producer" disabled={disabled} addId={id("add-producer")} /></F>
      <F label="Songwriters" tip="The people who wrote the music." error={err("tracks.composers")}><TrackPeople t={t} set={set} shown={["composer"]} offered={["composer"]} title="Add songwriter" hint="Enter full names, not the name of a band." disabled={disabled} error={!!err("tracks.composers")} addId={id("add-composer")} /></F>
      {!t.instrumental && <F label="Lyricists" tip="The people who wrote the lyrics." error={err("tracks.lyricists")}><TrackPeople t={t} set={set} shown={["lyricist"]} offered={["lyricist"]} title="Add lyricist" hint="Enter full names, not the name of a band." disabled={disabled} error={!!err("tracks.lyricists")} addId={id("add-lyricist")} /></F>}
    </>
  );
}

/** ISRC: optional when the partner assigns missing codes (DDEX), otherwise required. */
export function IsrcField({ t, set, refs, err, required }: { t: TrackData; set: Set; refs: RefData; err: Err; required?: boolean }) {
  const must = !refs.codesOptional || required;
  return (
    <F label="ISRC" htmlFor={`t-${t.id}-isrc`} optional={!must} error={err("tracks.isrc")} hint={must ? "12 characters, for example TRA1B2600001." : "Assigned automatically"}>
      <input id={`t-${t.id}-isrc`} className={`input ${err("tracks.isrc") ? "input-error" : ""}`} maxLength={15} value={t.isrc} onChange={(e) => set({ isrc: e.target.value.toUpperCase() })} />
    </F>
  );
}
