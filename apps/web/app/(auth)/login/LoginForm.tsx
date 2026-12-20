"use client";
import { signIn } from "next-auth/react";
import { useState } from "react";
import { useT } from "@/components/shell/I18n";

export function LoginForm({ next, initialError }: { next: string; initialError: string | null }) {
  const t = useT();
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="space-y-4"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const f = new FormData(e.currentTarget);
        const res = await signIn("credentials", { email: String(f.get("email")), password: String(f.get("password")), redirect: false });
        if (res?.ok && !res.error) {
          window.location.href = next;
          return;
        }
        // Same message for unknown user, wrong password, lockout and rate limit (no account enumeration).
        setError(t("Sign-in failed. Check your email and password, or try again later."));
        setBusy(false);
      }}
    >
      <div>
        <label htmlFor="email" className="label">{t("Email")}</label>
        <input id="email" name="email" type="email" autoComplete="username" required className="input" autoFocus />
      </div>
      <div>
        <label htmlFor="password" className="label">{t("Password")}</label>
        <input id="password" name="password" type="password" autoComplete="current-password" required className="input" />
      </div>
      {error && <div className="rounded-md border border-[#e6c2c2] bg-error-bg px-3 py-2 text-[13px]" role="alert">{error}</div>}
      <button className="btn btn-primary w-full" disabled={busy}>{busy ? t("Signing in…") : t("Sign in")}</button>
    </form>
  );
}
