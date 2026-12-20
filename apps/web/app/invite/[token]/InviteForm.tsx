"use client";
import { useState } from "react";
import { useT } from "@/components/shell/I18n";

export function InviteForm({ token }: { token: string }) {
  const t = useT();
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  if (done) return <p className="text-[13px]">{t("Your account is active.")} <a className="link" href="/login">{t("Sign in")}</a>.</p>;
  return (
    <form className="space-y-4" onSubmit={async (e) => {
      e.preventDefault();
      const f = new FormData(e.currentTarget);
      if (f.get("password") !== f.get("confirm")) return setError(t("Passwords do not match."));
      setBusy(true);
      setError(null);
      const res = await fetch("/api/invitations/accept", { method: "POST", headers: { "content-type": "application/json", "x-ocean-csrf": "1" }, body: JSON.stringify({ token, password: f.get("password"), displayName: f.get("displayName") || undefined }) });
      setBusy(false);
      if (res.ok) setDone(true);
      else setError(t(((await res.json()) as { error?: { message: string } }).error?.message ?? "Could not accept the invitation."));
    }}>
      <div><label className="label" htmlFor="displayName">{t("Display name (optional)")}</label><input id="displayName" name="displayName" className="input" /></div>
      <div><label className="label" htmlFor="password">{t("New password")}</label><input id="password" name="password" type="password" minLength={12} required autoComplete="new-password" className="input" /><div className="hint">{t("At least 12 characters, three of: lowercase, uppercase, digits, symbols.")}</div></div>
      <div><label className="label" htmlFor="confirm">{t("Confirm password")}</label><input id="confirm" name="confirm" type="password" required autoComplete="new-password" className="input" /></div>
      {error && <div className="rounded-md border border-[#e6c2c2] bg-error-bg px-3 py-2 text-[13px]" role="alert">{error}</div>}
      <button className="btn btn-primary w-full" disabled={busy}>{busy ? t("Saving…") : t("Activate account")}</button>
    </form>
  );
}
