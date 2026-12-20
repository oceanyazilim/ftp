"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/overlay";
import { LOCALES } from "@/lib/i18n";
import { useT } from "@/components/shell/I18n";

export function PreferencesForm({ initial, timezones }: { initial: { displayName: string; locale: string; timezone: string; tableDensity: string }; timezones: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [v, setV] = useState(initial);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(v) !== JSON.stringify(initial);
  return (
    <form className="grid max-w-[760px] gap-4 md:grid-cols-2" onSubmit={async (e) => {
      e.preventDefault(); setBusy(true);
      try { await api("/api/preferences", { method: "PATCH", body: v }); toast("success", t("Preferences saved")); router.refresh(); } catch (x) { toast("error", t((x as Error).message)); } finally { setBusy(false); }
    }}>
      <Field label={t("Display name")} htmlFor="dn"><input id="dn" className="input" value={v.displayName} onChange={(e) => setV({ ...v, displayName: e.target.value })} /></Field>
      <Field label={t("Preferred language")} htmlFor="lc" hint={t("The interface is shown in the selected language.")}>
        <select id="lc" className="input" value={v.locale} onChange={(e) => setV({ ...v, locale: e.target.value })}>{Object.entries(LOCALES).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}</select>
      </Field>
      <Field label={t("Timezone")} htmlFor="tz" hint={t("Timestamps are stored in UTC and shown in this timezone. Release dates are calendar days and never shift.")}>
        <select id="tz" className="input" value={v.timezone} onChange={(e) => setV({ ...v, timezone: e.target.value })}>{timezones.map((z) => <option key={z}>{z}</option>)}</select>
      </Field>
      <Field label={t("Table density")} htmlFor="td"><select id="td" className="input" value={v.tableDensity} onChange={(e) => setV({ ...v, tableDensity: e.target.value })}><option value="standard">{t("Standard")}</option><option value="compact">{t("Compact")}</option></select></Field>
      <div className="md:col-span-2"><button className="btn btn-primary" disabled={busy || !dirty}>{busy ? t("Saving…") : t("Save preferences")}</button></div>
    </form>
  );
}

interface Sess { id: string; createdAt: string; lastSeenAt: string; userAgent: string | null; current: boolean }

export function SecurityForms() {
  const toast = useToast();
  const t = useT();
  const [cur, setCur] = useState(""); const [next, setNext] = useState(""); const [confirm, setConfirm] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [sessions, setSessions] = useState<Sess[]>([]);
  const load = () => api<Sess[]>("/api/security/sessions").then(setSessions).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  return (
    <div className="grid gap-6 xl:grid-cols-2">
      <form className="panel space-y-3 p-4" onSubmit={async (e) => {
        e.preventDefault(); setErr(null);
        if (next !== confirm) return setErr(t("The new passwords do not match."));
        try { await api("/api/security/password", { body: { currentPassword: cur, newPassword: next } }); toast("success", t("Password changed. Other sessions were signed out.")); setCur(""); setNext(""); setConfirm(""); void load(); } catch (x) { setErr(t((x as Error).message)); }
      }}>
        <div className="h-section">{t("Change password")}</div>
        <Field label={t("Current password")} htmlFor="cp"><input id="cp" type="password" autoComplete="current-password" className="input" value={cur} onChange={(e) => setCur(e.target.value)} /></Field>
        <Field label={t("New password")} htmlFor="np" hint={t("At least 12 characters, three of: lowercase, uppercase, digits, symbols. Stored as an Argon2id hash.")}><input id="np" type="password" autoComplete="new-password" className="input" value={next} onChange={(e) => setNext(e.target.value)} /></Field>
        <Field label={t("Confirm new password")} htmlFor="cnp"><input id="cnp" type="password" autoComplete="new-password" className="input" value={confirm} onChange={(e) => setConfirm(e.target.value)} /></Field>
        {err && <Banner tone="error">{err}</Banner>}
        <button className="btn btn-primary" disabled={!cur || !next}>{t("Change password")}</button>
      </form>
      <div className="panel p-4">
        <div className="mb-2 flex items-center justify-between"><div className="h-section">{t("Active sessions")}</div><button className="btn btn-sm" onClick={async () => { await api("/api/security/sessions", { method: "DELETE", body: { sessionId: "others" } }); void load(); }}>{t("Sign out other sessions")}</button></div>
        <table className="tbl"><tbody>{sessions.map((s) => (
          <tr key={s.id} className="[&>td]:h-11"><td className="max-w-[260px] truncate text-[12.5px]" title={s.userAgent ?? ""}>{s.userAgent ?? t("Unknown device")}</td><td className="text-[12.5px] text-ink-2">{t("Last active {time}", { time: new Date(s.lastSeenAt).toLocaleString() })}</td>
            <td>{s.current ? <span className="text-[12.5px] text-success">{t("This session")}</span> : <button className="btn btn-sm" onClick={async () => { await api("/api/security/sessions", { method: "DELETE", body: { sessionId: s.id } }); void load(); }}>{t("Revoke")}</button>}</td></tr>
        ))}</tbody></table>
      </div>
    </div>
  );
}
