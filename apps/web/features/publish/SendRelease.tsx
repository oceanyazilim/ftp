"use client";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { api } from "@/lib/client";
import { Spinner } from "@/components/ui/primitives";
import { SendDialog } from "@/features/deliveries/SendDialog";
import { useT } from "@/components/shell/I18n";

interface Conn { id: string; environment: string }

/**
 * Submit step of the wizard: prepares the package (no network),
 * waits for the worker, then opens the confirmation dialog. Nothing reaches the
 * partner until the user confirms there.
 */
export function SendRelease({ releaseId, disabled, redelivery, canSend }: { releaseId: string; disabled: boolean; redelivery: boolean; canSend: boolean }) {
  const router = useRouter();
  const t = useT();
  const [loaded, setLoaded] = useState(false);
  const [conn, setConn] = useState<Conn | null>(null);
  const [state, setState] = useState<"idle" | "preparing" | "error">("idle");
  const [err, setErr] = useState<string | null>(null);
  const [deliveryId, setDeliveryId] = useState<string | null>(null);

  useEffect(() => {
    api<Conn[]>("/api/distribution/targets").then((list) => {
      const active = list;
      setConn(active.find((c) => c.environment === "PRODUCTION") ?? active[0] ?? null);
    }).catch(() => setConn(null)).finally(() => setLoaded(true));
  }, []);

  const send = async () => {
    if (!conn) return;
    setState("preparing"); setErr(null);
    try {
      const d = await api<{ id: string }>(`/api/releases/${releaseId}/prepare`, { body: { connectionId: conn.id, redelivery } });
      for (let i = 0; i < 120; i++) {
        const p = await api<{ status: string }>(`/api/deliveries/${d.id}/progress`);
        if (p.status === "PREPARED") { setState("idle"); if (canSend) setDeliveryId(d.id); else router.push(`/deliveries/${d.id}`); return; }
        if (p.status !== "PREPARING") throw new Error(t("The package could not be prepared ({status}).", { status: p.status }));
        await new Promise((r) => setTimeout(r, 1500));
      }
      throw new Error(t("Package preparation is taking longer than expected. Check Deliveries → Queue."));
    } catch (e) {
      setState("error"); setErr((e as Error).message);
      router.refresh();
    }
  };

  return (
    <div className="flex items-center gap-3">
      <button type="button" className="btn btn-primary btn-lg order-last" disabled={disabled || !conn || state === "preparing"} onClick={send}>
        {state === "preparing" ? <><Spinner className="h-4 w-4" />{t("Preparing…")}</> : canSend ? t("Submit release") : t("Prepare package")}
      </button>
      {loaded && !conn && <div className="text-[12.5px] text-ink-2">{t("Distribution unavailable")}</div>}
      {conn?.environment === "TEST" && <span className="pill bg-warning-bg text-warning">{t("Test")}</span>}
      {err && <div className="max-w-[320px] text-[12.5px] text-error">{t(err)}</div>}
      {deliveryId && <SendDialog deliveryId={deliveryId} open onOpenChange={(o) => { if (!o) { setDeliveryId(null); router.refresh(); } }} />}
    </div>
  );
}
