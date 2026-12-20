"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import { useFieldArray, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { Plus, Trash2, AlertTriangle, ImagePlus, X } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/overlay";
import { useChunkedUpload } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";
import { LINK_SLOTS, parseProfileLink, splitProfiles, type LinkSlot } from "./platform-links";

const OTHER_PLATFORMS = [["SPOTIFY", "Spotify"], ["APPLE_MUSIC", "Apple Music"], ["YOUTUBE", "YouTube"], ["DEEZER", "Deezer"], ["YANDEX_MUSIC", "Yandex Music"], ["VK_MUSIC", "VK Music"], ["SOUNDCLOUD", "SoundCloud"], ["TIKTOK", "TikTok"], ["META", "Meta"], ["OTHER", "Other"]] as const; // brand names; only "Other" is translated

const linkShape = Object.fromEntries(LINK_SLOTS.map((s) => [s.slot, z.string().max(1000)])) as Record<LinkSlot, z.ZodString>;

const schema = z.object({
  displayName: z.string().trim().min(1, "Artist name is required").max(300),
  legalName: z.string().max(300).optional(),
  artistType: z.enum(["PERSON", "GROUP", "ORCHESTRA", "CHOIR", "OTHER"]),
  primaryLabelId: z.string(),
  country: z.string().regex(/^$|^[A-Za-z]{2}$/, "2-letter country code"),
  status: z.enum(["ACTIVE", "INACTIVE"]),
  notes: z.string().max(5000),
  links: z.object(linkShape),
  others: z.array(z.object({ platform: z.enum(OTHER_PLATFORMS.map((p) => p[0]) as [string, ...string[]]), identifier: z.string().trim().min(1, "Identifier required").max(300), url: z.string().max(1000), label: z.string().max(100) })),
});
type V = z.infer<typeof schema>;

export interface ArtistFormArtist {
  id: string; version: number; displayName: string; legalName?: string | null; artistType: V["artistType"]; country: string | null; notes: string | null;
  primaryLabelId?: string | null; status?: V["status"];
  profiles: { platform: string; identifier: string; url: string | null; label?: string | null }[];
}

export interface DuplicateRow {
  id: string; displayName: string; country: string | null; primaryLabel: string | null; releases: number; tracks: number;
  reasons: ({ kind: "name" } | { kind: "identifier"; platform: string; identifier: string })[];
}

/** One-line explanation of why an artist was suggested as a duplicate. */
export function useDuplicateReason() {
  const t = useT();
  return (r: DuplicateRow["reasons"][number]) => (r.kind === "name" ? t("Same name") : t("Same {platform} ID ({identifier})", { platform: PLATFORM_NAME[r.platform] ?? r.platform, identifier: r.identifier }));
}

export const PLATFORM_NAME: Record<string, string> = Object.fromEntries(OTHER_PLATFORMS.map(([k, v]) => [k, v]));

export function ArtistForm({ artist, canLegal, countries, labels = [], onSaved, onCancel, variant = "page" }: {
  artist: null | ArtistFormArtist;
  canLegal: boolean; countries: { code: string; name: string }[]; labels?: { id: string; name: string }[];
  onSaved?: (id: string) => void; onCancel?: () => void; variant?: "page" | "modal";
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const upload = useChunkedUpload();
  const [err, setErr] = useState<string | null>(null);
  const [image, setImage] = useState<File | null>(null);
  const imageInput = useRef<HTMLInputElement>(null);
  const [created, setCreated] = useState<{ id: string; displayName: string; duplicates: DuplicateRow[]; imageFailed: boolean } | null>(null);
  const [dups, setDups] = useState<DuplicateRow[] | null>(null);
  const reason = useDuplicateReason();

  const initial = useMemo(() => {
    const { slots, rest } = splitProfiles(artist?.profiles ?? []);
    const links = Object.fromEntries(LINK_SLOTS.map((s) => [s.slot, slots[s.slot]?.url ?? ""])) as Record<LinkSlot, string>;
    return { links, others: rest.map((p) => ({ platform: p.platform, identifier: p.identifier, url: p.url ?? "", label: p.label ?? "" })) };
  }, [artist]);

  const form = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: {
      displayName: artist?.displayName ?? "", legalName: artist?.legalName ?? "", artistType: artist?.artistType ?? "PERSON",
      primaryLabelId: artist?.primaryLabelId ?? "", country: artist?.country ?? "", status: artist?.status ?? "ACTIVE", notes: artist?.notes ?? "",
      links: initial.links, others: initial.others,
    },
  });
  const { register, handleSubmit, formState: { errors, isSubmitting, isDirty }, control, setError } = form;
  const others = useFieldArray({ control, name: "others" });

  const submit = handleSubmit(async (v) => {
    setErr(null);
    const profiles: { platform: string; identifier: string; url: string | null; label: string | null }[] = [];
    let bad = false;
    for (const s of LINK_SLOTS) {
      const raw = v.links[s.slot].trim();
      if (!raw) continue;
      const r = parseProfileLink(s.slot, raw);
      if (!r.ok) { setError(`links.${s.slot}`, { message: t(r.error, { platform: s.name }) }); bad = true; continue; }
      profiles.push({ platform: s.platform, identifier: r.identifier, url: r.url, label: s.label });
    }
    if (bad) return;
    for (const o of v.others) profiles.push({ platform: o.platform, identifier: o.identifier, url: o.url.trim() || null, label: o.label.trim() || null });
    const body = {
      version: artist?.version, displayName: v.displayName, artistType: v.artistType,
      legalName: canLegal ? v.legalName || null : undefined, country: v.country ? v.country.toUpperCase() : null, notes: v.notes || null,
      primaryLabelId: v.primaryLabelId || null, status: artist ? v.status : undefined, profiles,
    };
    try {
      if (artist) {
        const r = await api<{ duplicates: DuplicateRow[] }>(`/api/artists/${artist.id}`, { method: "PUT", body });
        setDups(r.duplicates.length ? r.duplicates : null);
        toast("success", t("Artist saved"));
        form.reset(v);
        router.refresh();
        onSaved?.(artist.id);
      } else {
        const r = await api<{ id: string; displayName: string; duplicates: DuplicateRow[] }>(`/api/artists`, { body });
        let imageFailed = false;
        if (image) imageFailed = !(await upload.run(image, "artist-image", r.id));
        toast("success", t("Artist created"));
        if (r.duplicates.length || imageFailed) setCreated({ id: r.id, displayName: r.displayName, duplicates: r.duplicates, imageFailed });
        else if (onSaved) onSaved(r.id);
        else router.push(`/catalog/artists/${r.id}`);
      }
    } catch (e) {
      const fieldErrs = e instanceof ApiError ? (e.details?.profiles as Record<string, string> | undefined) : undefined;
      setErr(fieldErrs ? `${t((e as Error).message)} ${Object.values(fieldErrs).map((m) => t(m)).join(" ")}` : t((e as Error).message));
    }
  });

  if (created) {
    return (
      <div className="space-y-4">
        <Banner tone="success" title={t("Artist created")}>{created.displayName}</Banner>
        {created.imageFailed && <Banner tone="warning">{t("The artist was created, but the image upload failed. Upload it again from the artist profile.")}</Banner>}
        {created.duplicates.length > 0 && (
          <div>
            <div className="mb-1 flex items-center gap-1.5 text-[13.5px] font-semibold"><AlertTriangle className="h-4 w-4 text-warning" />{t("Possible duplicates")}</div>
            <div className="hint mb-2">{t("These existing artists look similar. Nothing has been merged — review them and merge only if they are the same artist.")}</div>
            <DuplicateList rows={created.duplicates} reason={reason} reviewHref={(d) => `/catalog/artists/${d.id}?tab=overview#duplicates`} />
          </div>
        )}
        <div className="flex justify-end gap-2">
          {onCancel && <button type="button" className="btn" onClick={() => { onCancel(); router.refresh(); }}>{t("Close")}</button>}
          <Link className="btn btn-primary" href={`/catalog/artists/${created.id}`}>{t("Open artist")}</Link>
        </div>
      </div>
    );
  }

  const busy = isSubmitting || upload.state.phase === "uploading" || upload.state.phase === "finishing";
  const linkField = (slot: LinkSlot) => {
    const s = LINK_SLOTS.find((x) => x.slot === slot)!;
    const e = errors.links?.[slot]?.message;
    const label = slot === "youtube" ? t("{platform} artist channel", { platform: s.name }) : s.social ? s.name : t("{platform} artist profile URL", { platform: s.name });
    return (
      <Field key={slot} label={label} htmlFor={`link-${slot}`} error={e}>
        <input id={`link-${slot}`} className={`input ${e ? "input-error" : ""}`} inputMode="url" autoComplete="off" placeholder={s.placeholder} {...register(`links.${slot}`)} />
      </Field>
    );
  };

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("Artist name")} htmlFor="displayName" required error={errors.displayName?.message && t(errors.displayName.message)} hint={t("Artist names are not unique — two different artists may share a name.")}><input id="displayName" className="input" autoFocus={variant === "modal"} {...register("displayName")} /></Field>
        {canLegal && <Field label={t("Legal name")} htmlFor="legalName" hint={t("Visible to authorized users only.")}><input id="legalName" className="input" {...register("legalName")} /></Field>}
        <Field label={t("Primary label")} htmlFor="primaryLabelId">
          <select id="primaryLabelId" className="input" {...register("primaryLabelId")}><option value="">—</option>{labels.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select>
        </Field>
        <Field label={t("Country")} htmlFor="country" error={errors.country?.message && t(errors.country.message)}><select id="country" className="input" {...register("country")}><option value="">—</option>{countries.map((c) => <option key={c.code} value={c.code}>{c.name}</option>)}</select></Field>
        <Field label={t("Artist type")} htmlFor="artistType"><select id="artistType" className="input" {...register("artistType")}><option value="PERSON">{t("Person")}</option><option value="GROUP">{t("Group / band")}</option><option value="ORCHESTRA">{t("Orchestra")}</option><option value="CHOIR">{t("Choir")}</option><option value="OTHER">{t("Other")}</option></select></Field>
        {artist && <Field label={t("Status")} htmlFor="status"><select id="status" className="input" {...register("status")}><option value="ACTIVE">{t("Active")}</option><option value="INACTIVE">{t("Inactive")}</option></select></Field>}
        {!artist && (
          <Field label={t("Artist image")} hint={t("JPEG or PNG, up to 20 MB. Uploaded after the artist is created.")}>
            <input ref={imageInput} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { setImage(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            {image ? (
              <div className="flex h-[34px] items-center gap-2 rounded-md border border-line px-2.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{image.name}</span>
                <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t("Remove image")} onClick={() => setImage(null)}><X className="h-3.5 w-3.5" /></button>
              </div>
            ) : <button type="button" className="btn w-full justify-start" onClick={() => imageInput.current?.click()}><ImagePlus className="h-4 w-4" />{t("Choose image")}</button>}
          </Field>
        )}
      </div>

      <div>
        <div className="mb-1 text-[13.5px] font-semibold">{t("Platform profiles")}</div>
        <div className="hint mb-3">{t("Paste the public profile links. Artist IDs are read from the link; nothing is looked up or generated automatically.")}</div>
        <div className="grid gap-4 md:grid-cols-2">{(["spotify", "appleMusic", "youtube", "deezer"] as LinkSlot[]).map(linkField)}</div>
      </div>

      <div>
        <div className="mb-3 text-[13.5px] font-semibold">{t("Social links")} <span className="font-normal text-ink-3">({t("optional")})</span></div>
        <div className="grid gap-4 md:grid-cols-2">{(["instagram", "tiktok", "facebook", "x", "soundcloud"] as LinkSlot[]).map(linkField)}</div>
      </div>

      <div>
        <div className="label">{t("Other platform profiles")}</div>
        <div className="space-y-2">
          {others.fields.map((f, i) => (
            <div key={f.id} className="grid grid-cols-[150px_1fr_1fr_auto] gap-2">
              <select className="input" aria-label={t("Platform")} {...register(`others.${i}.platform`)}>{OTHER_PLATFORMS.map(([v, l]) => <option key={v} value={v}>{v === "OTHER" ? t(l) : l}</option>)}</select>
              <input className={`input mono ${errors.others?.[i]?.identifier ? "input-error" : ""}`} placeholder={t("Artist ID / URI")} aria-label={t("Artist ID / URI")} {...register(`others.${i}.identifier`)} />
              <input className="input" placeholder={t("Profile URL (optional)")} aria-label={t("Profile URL (optional)")} {...register(`others.${i}.url`)} />
              <button type="button" className="btn btn-icon" aria-label={t("Remove profile")} onClick={() => others.remove(i)}><Trash2 className="h-4 w-4" /></button>
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-sm mt-2" onClick={() => others.append({ platform: "YANDEX_MUSIC", identifier: "", url: "", label: "" })}><Plus className="h-3.5 w-3.5" />{t("Add profile")}</button>
      </div>

      <Field label={t("Internal notes")} htmlFor="notes"><textarea id="notes" className="input" rows={3} {...register("notes")} /></Field>

      {dups && dups.length > 0 && (
        <Banner tone="warning" title={t("Possible duplicates")}>
          <DuplicateList rows={dups} reason={reason} reviewHref={(d) => `/catalog/artists/${d.id}`} />
        </Banner>
      )}
      {err && <Banner tone="error">{err}</Banner>}
      <div className={`flex items-center gap-3 ${variant === "modal" ? "justify-end" : ""}`}>
        {artist && isDirty && <span className="mr-auto text-[12.5px] text-warning">{t("Unsaved changes")}</span>}
        {onCancel && <button type="button" className="btn" onClick={onCancel} disabled={busy}>{t("Cancel")}</button>}
        <button className="btn btn-primary" disabled={busy || (!!artist && !isDirty)}>{busy ? t("Saving…") : artist ? t("Save artist") : t("Create artist")}</button>
      </div>
    </form>
  );
}

export function DuplicateList({ rows, reason, reviewHref }: { rows: DuplicateRow[]; reason: (r: DuplicateRow["reasons"][number]) => string; reviewHref: (d: DuplicateRow) => string }) {
  const t = useT();
  return (
    <ul className="divide-y divide-line-soft rounded-md border border-line bg-surface">
      {rows.map((d) => (
        <li key={d.id} className="flex min-h-[48px] items-center gap-3 px-3 py-2 text-[13px]">
          <div className="min-w-0 flex-1">
            <div className="truncate font-medium text-ink">{d.displayName}</div>
            <div className="truncate text-[12px] text-ink-2">{d.reasons.map(reason).join(" · ")} · {t("{count} releases", { count: d.releases })}{d.primaryLabel ? ` · ${d.primaryLabel}` : ""}</div>
          </div>
          <Link className="btn btn-sm" href={reviewHref(d)}>{t("Review")}</Link>
        </li>
      ))}
    </ul>
  );
}
