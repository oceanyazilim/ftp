"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/client";
import { LOCALES } from "@/lib/i18n";
import { useLocale, useT } from "@/components/shell/I18n";
import { useToast } from "@/components/ui/overlay";

/** Changing the language saves it and reloads the page content in that language immediately. */
export function LanguageSelect() {
  const t = useT();
  const locale = useLocale();
  const router = useRouter();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <select id="language" className="input" value={locale} disabled={busy} onChange={async (e) => {
      setBusy(true);
      try { await api("/api/preferences", { method: "PATCH", body: { locale: e.target.value } }); router.refresh(); }
      catch (x) { toast("error", (x as Error).message); }
      finally { setBusy(false); }
    }} aria-label={t("Language")}>
      {Object.entries(LOCALES).map(([k, l]) => <option key={k} value={k}>{l.label}</option>)}
    </select>
  );
}
