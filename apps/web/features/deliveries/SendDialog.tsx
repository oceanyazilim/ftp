"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ShieldCheck, ShieldAlert, AlertTriangle } from "lucide-react";
import { api, newIdempotencyKey } from "@/lib/client";
import { fmtBytes } from "@/lib/format";
import { Modal, useToast } from "@/components/ui/overlay";
import { Banner, KeyValues, Spinner } from "@/components/ui/primitives";
import { useT } from "@/components/shell/I18n";

interface Confirmation {
  review?: string;
  storeReview?: string[];
  deliveryId: string; status: string; mode: string; releaseTitle: string; artist: string; label: string; upc: string; partner: string; targetHost: string;
  targetPort: number | null; remoteFolder: string; trackCount: number; totalBytes: string; excelFilename: string; ruleFingerprint: string; ruleVersions: Record<string, number>;
  hostKeyStatus: string; hostKeyFingerprint: string; uploadOrder: { seq: number; kind: string; name: string; sizeBytes: string }[]; canSend: boolean; blockers: string[]; isRedelivery: boolean;
}

/**
 * The ONLY place a delivery job can be created. Nothing connects to the
 * partner server until the user reviews these details and confirms.
 */
export function SendDialog({ deliveryId, open, onOpenChange, retry }: { deliveryId: string; open: boolean; onOpenChange: (o: boolean) => void; retry?: boolean }) {
  const [c, setC] = useState<Confirmation | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [ack, setAck] = useState(false);
  const [busy, setBusy] = useState(false);
  const [key] = useState(newIdempotencyKey);
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  useEffect(() => {
    if (!open) return;
    setC(null); setErr(null); setAck(false);
    api<Confirmation>(`/api/deliveries/${deliveryId}/send`).then(setC).catch((e) => setErr(t((e as Error).message)));
  }, [open, deliveryId, t]);

  const send = async () => {
    if (!c) return;
    setBusy(true);
    try {
      await api(`/api/deliveries/${deliveryId}/${retry ? "retry" : "send"}`, {
        body: { confirm: true, idempotencyKey: key, ...(c.review ? { review: c.review } : { expected: { upc: c.upc, remoteDir: c.remoteFolder, ruleFingerprint: c.ruleFingerprint, totalBytes: c.totalBytes, hostKeyFingerprint: c.hostKeyFingerprint } }) },
      });
      toast("success", t("Delivery queued. Progress is shown on the delivery page."));
      onOpenChange(false);
      router.push(`/deliveries/${deliveryId}`);
      router.refresh();
    } catch (e) {
      setErr(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onOpenChange={onOpenChange} width={640} title={retry ? t("Resume delivery") : t("Send delivery")} description={t("Review your release before sending.")}
      footer={<>
        <button className="btn" onClick={() => onOpenChange(false)} disabled={busy}>{t("Cancel")}</button>
        <button className="btn btn-primary" onClick={send} disabled={!c?.canSend || !ack || busy}>{busy ? t("Queuing…") : retry ? t("Confirm and resume") : t("Confirm and send")}</button>
      </>}>
      {!c && !err && <div className="flex items-center gap-2 text-ink-2"><Spinner />{t("Re-checking package, rules and connection…")}</div>}
      {err && <Banner tone="error" title={t("Cannot send")}>{err}</Banner>}
      {c && (
        <div className="space-y-4">
          {c.mode === "TEST" && <Banner tone="warning" title={t("TEST delivery")}>{t("Confirming a test sends real files to the configured destination.")}</Banner>}
          {!!c.storeReview?.length && <Banner tone="warning" title={t("Music platforms")}>
            {c.storeReview.join(" · ")} — {t("Store selection must be checked after import.")}
          </Banner>}
          {c.isRedelivery && <Banner tone="warning" title={t("Redelivery")}>{t("This UPC was delivered before. The confirmed redelivery policy applies.")}</Banner>}
          {c.blockers.map((b) => <Banner key={b} tone="error" title={t("Blocked")}>{t(b)}</Banner>)}
          {c.review ? <KeyValues items={[
            [t("Release title"), c.releaseTitle], [t("Artist"), c.artist], [t("Label"), c.label],
            ["UPC", c.upc || "—"], [t("Track count"), c.trackCount], [t("Total package size"), fmtBytes(c.totalBytes)],
          ]} /> : <>
          <KeyValues items={[
            [t("Release title"), c.releaseTitle], [t("Artist"), c.artist], [t("Label"), c.label], ["UPC", <span key="u" className="mono">{c.upc}</span>],
            [t("Distribution partner"), c.partner], [t("Target host"), <span key="h" className="mono">{c.targetHost}{c.targetPort ? `:${c.targetPort}` : ""}</span>],
            [t("Remote folder"), <span key="r" className="mono">{c.remoteFolder}</span>], [t("Track count"), c.trackCount], [t("Total package size"), fmtBytes(c.totalBytes)],
            [c.excelFilename.endsWith(".xml") ? t("DDEX file") : t("Excel filename"), <span key="x" className="mono">{c.excelFilename}</span>], [t("Partner rule version"), <span key="f" className="mono">{c.ruleFingerprint}</span>],
            [t("Host key"), c.hostKeyStatus === "Verified"
              ? <span key="k" className="inline-flex items-center gap-1 text-success"><ShieldCheck className="h-4 w-4" />{t("Verified")} <span className="mono text-ink-2">{c.hostKeyFingerprint}</span></span>
              : <span key="k" className="inline-flex items-center gap-1 text-error"><ShieldAlert className="h-4 w-4" />{t("Not verified")}</span>],
          ]} />
          <div>
            <div className="mb-1 text-[12.5px] font-medium text-ink-2">{t("Upload order")}</div>
            <ol className="rounded-md border border-line text-[13px]">
              {c.uploadOrder.map((f) => (
                <li key={f.seq} className="flex justify-between border-b border-line-soft px-3 py-1.5 last:border-0">
                  <span><span className="mr-2 text-ink-3">{f.seq}.</span><span className="mono">{f.name}</span> <span className="text-ink-3">({t(f.kind.toLowerCase())})</span></span>
                  <span className="tabular-nums text-ink-2">{fmtBytes(f.sizeBytes)}</span>
                </li>
              ))}
            </ol>
          </div>
          <div className="flex items-start gap-2 rounded-md bg-subtle px-3 py-2 text-[12.5px] text-ink-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warning" />
            {t("Remote files are never deleted or overwritten. Verification after upload compares file sizes only; it is not a cryptographic check. A successful upload is not a partner acceptance or a store release.")}
          </div>
          </>}
          <label className="flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={ack} onChange={(e) => setAck(e.target.checked)} disabled={!c.canSend} />
            {t("I confirm that I want to distribute this release.")}
          </label>
        </div>
      )}
    </Modal>
  );
}
