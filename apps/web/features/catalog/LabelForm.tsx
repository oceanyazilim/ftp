"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { ImagePlus, X } from "lucide-react";
import { api, ApiError } from "@/lib/client";
import { fmtDate, type FormatPrefs } from "@/lib/format";
import { Banner, Field } from "@/components/ui/primitives";
import { TerritoryPicker } from "@/components/ui/inputs";
import { useToast } from "@/components/ui/overlay";
import { useChunkedUpload } from "@/components/ui/upload";
import { useT } from "@/components/shell/I18n";

const schema = z.object({
  name: z.string().trim().min(1, "Label name is required").max(300),
  code: z.string().trim().max(64).regex(/^[A-Za-z0-9._-]*$/, "Use letters, digits, dot, dash or underscore"),
  displayName: z.string().max(300), defaultCopyrightLine: z.string().max(300), defaultPhonographicLine: z.string().max(300), defaultGenre: z.string(),
  defaultTerritories: z.array(z.string()), defaultPartnerId: z.string(), contactName: z.string().max(200), contactEmail: z.string().email("Invalid email").or(z.literal("")),
  contactPhone: z.string().max(50), status: z.enum(["ACTIVE", "INACTIVE"]), notes: z.string().max(5000),
});
type V = z.infer<typeof schema>;

export function LabelForm({ label, genres, partners, countries, organizationName, prefs, canViewSplits }: {
  label: null | (Partial<Record<keyof V, unknown>> & { id: string; version: number; createdAt?: string | Date });
  genres: readonly string[]; partners: { id: string; name: string }[]; countries: { code: string; name: string }[];
  /** Parent organization (the workspace) — read-only. */
  organizationName?: string; prefs?: FormatPrefs; canViewSplits?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const toast = useToast();
  const upload = useChunkedUpload();
  const [err, setErr] = useState<string | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const logoInput = useRef<HTMLInputElement>(null);
  const s = (v: unknown) => (typeof v === "string" ? v : "");
  const form = useForm<V>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: s(label?.name), code: s(label?.code), displayName: s(label?.displayName), defaultCopyrightLine: s(label?.defaultCopyrightLine), defaultPhonographicLine: s(label?.defaultPhonographicLine),
      defaultGenre: s(label?.defaultGenre), defaultTerritories: (label?.defaultTerritories as string[]) ?? ["WW"],
      defaultPartnerId: label ? s(label.defaultPartnerId) : (partners[0]?.id ?? ""),
      contactName: s(label?.contactName), contactEmail: s(label?.contactEmail), contactPhone: s(label?.contactPhone), status: (label?.status as V["status"]) ?? "ACTIVE", notes: s(label?.notes),
    },
  });
  const { register, handleSubmit, control, setError, formState: { errors, isSubmitting, isDirty } } = form;
  const busy = isSubmitting || upload.state.phase === "uploading" || upload.state.phase === "finishing";
  return (
    <form className="space-y-5" onSubmit={handleSubmit(async (v) => {
      setErr(null);
      const nul = (x: string) => x.trim() || null;
      const body = { version: label?.version, ...v, code: nul(v.code), displayName: nul(v.displayName), defaultCopyrightLine: nul(v.defaultCopyrightLine), defaultPhonographicLine: nul(v.defaultPhonographicLine), defaultGenre: nul(v.defaultGenre), defaultPartnerId: nul(v.defaultPartnerId), contactName: nul(v.contactName), contactEmail: nul(v.contactEmail), contactPhone: nul(v.contactPhone), notes: nul(v.notes) };
      try {
        if (label) { await api(`/api/labels/${label.id}`, { method: "PUT", body }); form.reset(v); toast("success", t("Label saved")); router.refresh(); }
        else {
          const r = await api<{ id: string }>(`/api/labels`, { body });
          if (logo && !(await upload.run(logo, "label-logo", r.id))) toast("error", t("The label was created, but the logo upload failed. Upload it again from the label page."));
          else toast("success", t("Label created"));
          router.push(`/catalog/labels/${r.id}`);
        }
      } catch (e) {
        if (e instanceof ApiError && e.code === "label_code_exists") setError("code", { message: t("Another label in this workspace already uses this internal identifier.") });
        else if (e instanceof ApiError && e.code === "label_exists") setError("name", { message: t("A label with this name already exists in the organization.") });
        else setErr(t((e as Error).message));
      }
    })}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label={t("Label name")} htmlFor="name" required error={errors.name?.message && t(errors.name.message)}><input id="name" className="input" {...register("name")} /></Field>
        <Field label={t("Internal identifier")} htmlFor="code" error={errors.code?.message && t(errors.code.message)} hint={t("Optional. Unique within this workspace, e.g. OCN-001.")}><input id="code" className="input mono" autoComplete="off" {...register("code")} /></Field>
        <Field label={t("Display name")} htmlFor="displayName"><input id="displayName" className="input" {...register("displayName")} /></Field>
        <Field label={t("Parent organization")} locked><input className="input" value={organizationName ?? ""} readOnly disabled aria-readonly /></Field>
        <Field label={t("Status")} htmlFor="st"><select id="st" className="input" {...register("status")}><option value="ACTIVE">{t("Active")}</option><option value="INACTIVE">{t("Inactive")}</option></select></Field>
        {label?.createdAt && prefs ? (
          <Field label={t("Created date")} locked><input className="input" value={fmtDate(label.createdAt instanceof Date ? label.createdAt.toISOString() : label.createdAt, prefs)} readOnly disabled aria-readonly /></Field>
        ) : !label ? (
          <Field label={t("Label logo")} hint={t("JPEG or PNG. Uploaded after the label is created.")}>
            <input ref={logoInput} type="file" accept="image/jpeg,image/png" className="hidden" onChange={(e) => { setLogo(e.target.files?.[0] ?? null); e.target.value = ""; }} />
            {logo ? (
              <div className="flex h-[34px] items-center gap-2 rounded-md border border-line px-2.5 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{logo.name}</span>
                <button type="button" className="btn btn-ghost btn-sm btn-icon" aria-label={t("Remove logo")} onClick={() => setLogo(null)}><X className="h-3.5 w-3.5" /></button>
              </div>
            ) : <button type="button" className="btn w-full justify-start" onClick={() => logoInput.current?.click()}><ImagePlus className="h-4 w-4" />{t("Choose logo")}</button>}
          </Field>
        ) : <div />}
      </div>

      <div>
        <div className="mb-3 text-[13.5px] font-semibold">{t("Contact details")}</div>
        <div className="grid gap-4 md:grid-cols-3">
          <Field label={t("Contact name")} htmlFor="cn"><input id="cn" className="input" {...register("contactName")} /></Field>
          <Field label={t("Contact email")} htmlFor="ce" error={errors.contactEmail?.message && t(errors.contactEmail.message)}><input id="ce" className="input" type="email" {...register("contactEmail")} /></Field>
          <Field label={t("Contact phone")} htmlFor="cp"><input id="cp" className="input" type="tel" {...register("contactPhone")} /></Field>
        </div>
      </div>

      <div>
        <div className="mb-3 text-[13.5px] font-semibold">{t("Distribution defaults")}</div>
        <div className="grid gap-4 md:grid-cols-2">
          {partners.length > 0 && <Field label={t("Default distribution partner")} htmlFor="dp"><select id="dp" className="input" {...register("defaultPartnerId")}><option value="">—</option>{partners.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
          <Field label={t("Default royalty configuration")} hint={t("Label-level revenue splits are managed in Finance.")}>
            {canViewSplits ? <Link className="btn w-full justify-start" href="/finance/splits?level=LABEL">{t("Open label revenue splits")}</Link> : <div className="flex h-[34px] items-center text-[13px] text-ink-3">{t("You do not have access to financial data.")}</div>}
          </Field>
          <Field label={t("Default copyright line (©)")} htmlFor="c"><input id="c" className="input" {...register("defaultCopyrightLine")} /></Field>
          <Field label={t("Default phonographic line (℗)")} htmlFor="p"><input id="p" className="input" {...register("defaultPhonographicLine")} /></Field>
          <Field label={t("Default genre")} htmlFor="g"><select id="g" className="input" {...register("defaultGenre")}><option value="">—</option>{genres.map((x) => <option key={x}>{x}</option>)}</select></Field>
        </div>
        <div className="mt-4">
          <Field label={t("Default distribution territories")} hint={t("Applied to new releases of this label. Worldwide must be chosen explicitly.")}>
            <Controller control={control} name="defaultTerritories" render={({ field }) => <TerritoryPicker value={field.value} onChange={field.onChange} countries={countries} />} />
          </Field>
        </div>
      </div>
      <Field label={t("Internal notes")} htmlFor="n"><textarea id="n" className="input" rows={3} {...register("notes")} /></Field>
      {err && <Banner tone="error">{err}</Banner>}
      <button className="btn btn-primary" disabled={busy || (!!label && !isDirty)}>{busy ? t("Saving…") : label ? t("Save label") : t("Create label")}</button>
    </form>
  );
}
