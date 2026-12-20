"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Send } from "lucide-react";
import { api } from "@/lib/client";
import { ConfirmButton, Modal, useToast } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";
import { SendDialog } from "./SendDialog";

export function DeliveryActions({ id, status, stale, perms, ackStatus, ddex }: { ddex: boolean; id: string; status: string; stale: boolean; perms: string[]; ackStatus: string }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [send, setSend] = useState<null | "send" | "retry">(null);
  const [ackOpen, setAckOpen] = useState(false);
  const [checking, setChecking] = useState(false);
  const checkResult = async () => {
    setChecking(true);
    try {
      const r = await api<{ state: "DONE" | "ERROR" | "PENDING" | "MISSING"; log: string }>(`/api/deliveries/${id}/import-result`, { method: "POST" });
      if (r.state === "DONE") toast("success", t("Import succeeded: the partner created a draft."));
      else if (r.state === "ERROR") toast("error", r.log || t("The partner import failed without a log."));
      else toast("success", r.state === "PENDING" ? t("The partner has not processed the message yet.") : t("The message is no longer on the server and no result file was found. Check the partner account."));
      router.refresh();
    } catch (e) { toast("error", t((e as Error).message)); } finally { setChecking(false); }
  };
  const can = (p: string) => perms.includes(p);
  return (
    <div className="flex flex-wrap gap-2">
      {status === "PREPARED" && !stale && can("delivery.send") && <button className="btn btn-primary" onClick={() => setSend("send")}><Send className="h-4 w-4" />{t("Send delivery")}</button>}
      {["INTERRUPTED", "FAILED"].includes(status) && can("delivery.retry") && <button className="btn" onClick={() => setSend("retry")}>{t("Resume / retry")}</button>}
      {ddex && status === "UPLOADED" && can("delivery.acknowledge") && <button className="btn btn-primary" disabled={checking} onClick={checkResult}>{checking ? t("Checking…") : t("Check import result")}</button>}
      {status === "UPLOADED" && can("delivery.acknowledge") && <button className="btn" onClick={() => setAckOpen(true)}>{t("Record decision")}</button>}
      {["PREPARING", "PREPARED", "QUEUED", "UPLOADING", "INTERRUPTED", "FAILED"].includes(status) && can("delivery.cancel") && (
        <ConfirmButton className="btn" label={t("Cancel delivery")} title={t("Cancel this delivery?")} danger confirmLabel={t("Cancel delivery")}
          body={status === "UPLOADING" ? t("Already transferred files will not be deleted.") : t("Already transferred files will not be deleted.")}
          onConfirm={async () => { try { await api(`/api/deliveries/${id}/cancel`, { method: "POST" }); toast("success", t("Cancellation recorded")); router.refresh(); } catch (e) { toast("error", t((e as Error).message)); } }} />
      )}
      {send && <SendDialog deliveryId={id} retry={send === "retry"} open onOpenChange={(o) => !o && setSend(null)} />}
      <AckDialog id={id} open={ackOpen} onOpenChange={setAckOpen} current={ackStatus} />
    </div>
  );
}

function AckDialog({ id, open, onOpenChange, current }: { id: string; open: boolean; onOpenChange: (o: boolean) => void; current: string }) {
  const router = useRouter();
  const t = useT();
  const [status, setStatus] = useState<"ACCEPTED" | "REJECTED" | "PENDING">(current === "ACCEPTED" || current === "REJECTED" ? current : "ACCEPTED");
  const [reference, setReference] = useState("");
  const [note, setNote] = useState("");
  const [receivedAt, setReceivedAt] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open={open} onOpenChange={onOpenChange} title={t("Record decision")} description={t("Record decision")} width={500}
      footer={<><button className="btn" onClick={() => onOpenChange(false)}>{t("Cancel")}</button><button className="btn btn-primary" disabled={busy} onClick={async () => {
        setBusy(true); setErr(null);
        try { await api(`/api/deliveries/${id}/acknowledgement`, { body: { status, reference, note, receivedAt: receivedAt || null } }); onOpenChange(false); router.refresh(); } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
      }}>{t("Save")}</button></>}>
      <div className="space-y-3">
        <div className="flex gap-4 text-[13px]">
          {(["ACCEPTED", "REJECTED", "PENDING"] as const).map((s) => <label key={s} className="flex items-center gap-2"><input type="radio" checked={status === s} onChange={() => setStatus(s)} />{s === "ACCEPTED" ? t("Accepted") : s === "REJECTED" ? t("Rejected") : t("Still pending")}</label>)}
        </div>
        <div><label className="label">{t("Reference")}</label><input className="input" value={reference} onChange={(e) => setReference(e.target.value)} placeholder={t("e.g. ticket or email subject")} /></div>
        <div><label className="label">{t("Received on")}</label><input type="date" className="input" value={receivedAt} onChange={(e) => setReceivedAt(e.target.value)} /></div>
        <div><label className="label">{t("Note")}</label><textarea className="input" rows={3} value={note} onChange={(e) => setNote(e.target.value)} placeholder={status === "REJECTED" ? t("Reason") : ""} /></div>
        {status === "REJECTED" && <div className="text-[12.5px] text-ink-2">{t("The release will be marked “Action required”.")}</div>}
        {err && <div className="text-[13px] text-error">{err}</div>}
      </div>
    </Modal>
  );
}
