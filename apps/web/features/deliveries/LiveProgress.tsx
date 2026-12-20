"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";
import { fmtBytes } from "@/lib/format";
import { useT } from "@/components/shell/I18n";

interface Progress {
  status: string;
  totalBytes: string;
  attemptCount: number;
  lastEventId: string | null;
  live: null | { phase: string; itemSeq: number | null; fileName: string | null; fileSent: number; fileTotal: number; totalSent: number; totalBytes: number; speedBps: number | null; etaSeconds: number | null; attempt: number };
  items: { seq: number; deliveryName: string; sizeBytes: string; bytesSent: string; status: string; verification: string }[];
}

const PHASE: Record<string, string> = { verifying_local: "Verifying local package hashes", connecting: "Connecting (host key check)", uploading: "Uploading", verifying_remote: "Verifying remote size" };

/** Real progress from the worker (polled). No simulated or animated fake progress. */
export function LiveProgress({ deliveryId, initialStatus }: { deliveryId: string; initialStatus: string }) {
  const [p, setP] = useState<Progress | null>(null);
  const router = useRouter();
  const t = useT();
  const last = useRef<{ status: string; event: string | null }>({ status: initialStatus, event: null });
  const active = (s: string) => ["PREPARING", "QUEUED", "UPLOADING"].includes(s);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await api<Progress>(`/api/deliveries/${deliveryId}/progress`);
        if (stop) return;
        setP(r);
        if (r.status !== last.current.status || (r.lastEventId !== last.current.event && last.current.event !== null)) router.refresh();
        last.current = { status: r.status, event: r.lastEventId };
        if (active(r.status)) setTimeout(tick, 1500);
      } catch { if (!stop) setTimeout(tick, 5000); }
    };
    if (active(initialStatus)) void tick();
    return () => { stop = true; };
  }, [deliveryId, initialStatus, router]);

  if (!active(initialStatus) && !p) return null;
  const status = p?.status ?? initialStatus;
  const total = Number(p?.totalBytes ?? 0);
  const done = p?.items.reduce((s, i) => s + (i.status === "DONE" ? Number(i.sizeBytes) : Number(i.bytesSent)), 0) ?? 0;
  const sent = p?.live?.phase === "uploading" ? Math.max(done, p.live.totalSent) : done;
  const pct = total ? Math.min(100, (sent / total) * 100) : 0;
  return (
    <div className="panel mb-5 p-4">
      <div className="flex items-center justify-between text-[13px]">
        <span className="font-semibold">{status === "PREPARING" ? t("Preparing package (no network)") : status === "QUEUED" ? t("Queued — waiting for the delivery worker") : t(PHASE[p?.live?.phase ?? ""] ?? "Uploading")}</span>
        <span className="tabular-nums text-ink-2">{fmtBytes(sent)} / {fmtBytes(total)} · {pct.toFixed(1)}%</span>
      </div>
      <div className="mt-2 h-2 overflow-hidden rounded bg-line"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
      {p?.live && status === "UPLOADING" && (
        <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-[12.5px] text-ink-2">
          {p.live.fileName && <span>{t("Current file:")} <span className="mono text-ink">{p.live.fileName}</span> ({fmtBytes(p.live.fileSent)} / {fmtBytes(p.live.fileTotal)})</span>}
          {p.live.speedBps !== null && <span>{t("Speed: {speed}/s", { speed: fmtBytes(p.live.speedBps) })}</span>}
          {p.live.etaSeconds !== null && Number.isFinite(p.live.etaSeconds) && <span>{t("Remaining: ~{seconds} s", { seconds: Math.max(1, Math.round(p.live.etaSeconds)) })}</span>}
          <span>{t("Attempt {n}", { n: p.live.attempt })}</span>
        </div>
      )}
    </div>
  );
}
