"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { useT } from "@/components/shell/I18n";
import { api } from "@/lib/client";

export function ReviewPanel({ id, hash, revision, state, note, canSubmit, canReview, canPrepare }: {
  id: string; hash: string; revision: number; state?: string; note?: string;
  canSubmit: boolean; canReview: boolean; canPrepare: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [pending, refresh] = useTransition();
  const [saving, setSaving] = useState(false);
  const [reason, setReason] = useState("");
  const [returning, setReturning] = useState(false);
  const [error, setError] = useState("");
  const busy = pending || saving;
  const waiting = state === "IN_REVIEW";
  const approved = state === "APPROVED";
  async function act(action: "submit" | "approve" | "return") {
    if (busy) return;
    setSaving(true);
    setError("");
    try {
      await api("/api/releases/" + id + "/review", { body: { action, hash, revision, note: reason } });
      refresh(() => router.refresh());
    } catch (e) {
      setError(e instanceof Error ? e.message : "Review failed");
    } finally {
      setSaving(false);
    }
  }
  return <section className="panel mb-5 space-y-3 p-4">
    <h2 className="h-section">{t(waiting ? "In review" : approved ? "Approved for distribution" :
      state === "CHANGED" ? "Release changed. Submit again for review." : state ? "Changes requested" : "Release review")}</h2>
    {note && <p className="whitespace-pre-wrap break-words text-sm">{note}</p>}
    {waiting && canReview && (returning ? <>
      <label className="block">{t("Describe the changes needed.")}
        <textarea className="input mt-2 w-full" rows={3} maxLength={2000} value={reason} onChange={e => setReason(e.target.value)} />
      </label>
      <button className="btn btn-primary" disabled={busy || !reason.trim()} onClick={() => act("return")}>{t("Request changes")}</button>
      <button className="btn ml-2" disabled={busy} onClick={() => setReturning(false)}>{t("Cancel")}</button>
    </> : <>
      <button className="btn btn-primary" disabled={busy} onClick={() => act("approve")}>{t("Approve for distribution")}</button>
      <button className="btn ml-2" disabled={busy} onClick={() => setReturning(true)}>{t("Request changes")}</button>
    </>)}
    {!waiting && !approved && canSubmit && <button className="btn btn-primary" disabled={busy} onClick={() => act("submit")}>{t("Submit for review")}</button>}
    {approved && canPrepare && <Link className="btn" href={"/catalog/releases/" + id + "?tab=distribution"}>{t("Distribution")}</Link>}
    {error && <p role="alert" className="text-sm text-red-600">{t(error)}</p>}
  </section>;
}
