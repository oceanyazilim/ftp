import { useEffect, useState } from "react";
import { api, errorText, onDeliveryChanged, onProgress } from "../api";
import type { View } from "../App";
import { Empty, PageHeader, ProgressBar, StatusBadge, useConfirm, useToast } from "../components/ui";
import { fmtBytes, fmtDate, fmtDuration, t } from "../i18n";
import type { Delivery, Progress } from "../types";

const PHASE: Record<string, string> = {
  verifying_local: "Yerel paket bütünlüğü kontrol ediliyor (SHA-256)",
  connecting: "Bağlanılıyor ve sunucu kimliği doğrulanıyor",
  uploading: "Yükleniyor",
};

export default function Queue({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<Delivery[] | null>(null);
  const [prog, setProg] = useState<Record<string, Progress>>({});
  const toast = useToast();
  const { confirm, node } = useConfirm();

  const load = () => api.listDeliveries("queue").then(setItems).catch((e) => toast("error", errorText(e)));
  useEffect(() => {
    load();
    const a = onProgress((p) => setProg((x) => ({ ...x, [p.deliveryId]: p })));
    const b = onDeliveryChanged(() => load());
    return () => {
      a.then((f) => f());
      b.then((f) => f());
    };
  }, []);

  const act = async (fn: () => Promise<void>) => {
    try {
      await fn();
      load();
    } catch (e) {
      toast("error", errorText(e));
    }
  };

  return (
    <div>
      {node}
      <PageHeader title={t("queue.title")}>
        <button className="btn" onClick={load}>
          {t("common.refresh")}
        </button>
      </PageHeader>
      <div className="flex flex-col gap-3 p-6">
        {items === null ? (
          <p className="text-ink-400">{t("common.loading")}</p>
        ) : items.length === 0 ? (
          <Empty>{t("queue.empty")}</Empty>
        ) : (
          items.map((d) => {
            const p = prog[d.id];
            const up = d.files.filter((f) => f.upload);
            const total = up.reduce((a, f) => a + f.size, 0);
            const doneBytes = up.filter((f) => f.status === "done").reduce((a, f) => a + f.size, 0);
            const live = d.status === "uploading" && p;
            return (
              <div key={d.id} className="card">
                <div className="flex items-center gap-3 border-b border-ink-800 px-4 py-2.5">
                  <button className="font-medium hover:underline" onClick={() => go({ name: "editor", id: d.releaseId, tab: "deliver" })}>
                    {d.releaseTitle || d.upc}
                  </button>
                  <span className="mono text-xs text-ink-400">{d.upc}</span>
                  <StatusBadge s={d.status} />
                  {d.isRedelivery && <span className="text-xs text-amber-300">yeniden teslimat #{d.attemptNo}</span>}
                  <span className="flex-1" />
                  {d.status === "ready" && (
                    <button className="btn btn-primary btn-sm" onClick={() => act(() => api.enqueue(d.id))}>
                      {t("queue.send")}
                    </button>
                  )}
                  {(d.status === "uploading" || d.status === "queued") && (
                    <button className="btn btn-sm" onClick={() => act(() => api.pause(d.id))}>
                      {t("queue.pause")}
                    </button>
                  )}
                  {d.status === "paused" && (
                    <button className="btn btn-primary btn-sm" onClick={() => act(() => api.enqueue(d.id))}>
                      {t("queue.resume")}
                    </button>
                  )}
                  {d.status === "failed" && (
                    <button className="btn btn-primary btn-sm" onClick={() => act(() => api.enqueue(d.id))}>
                      {t("queue.retry")}
                    </button>
                  )}
                  <button
                    className="btn btn-danger btn-sm"
                    onClick={async () => {
                      if (await confirm("Teslimat iptal edilsin mi? Sunucuya yüklenmiş dosyalar silinmez.", true)) act(() => api.cancel(d.id));
                    }}
                  >
                    {t("queue.cancel")}
                  </button>
                </div>
                <div className="px-4 py-3 text-xs">
                  <div className="mb-1.5 flex justify-between text-ink-300">
                    <span>{live ? PHASE[p.phase] ?? p.phase : d.status === "queued" ? "Sırada bekliyor" : `Hazırlandı: ${fmtDate(d.createdAt)}`}</span>
                    <span className="tabular-nums">
                      {fmtBytes(live ? p.totalSent : doneBytes)} / {fmtBytes(total)}
                      {live && p.speedBps > 0 && ` · ${fmtBytes(p.speedBps)}/sn`}
                      {live && p.etaSecs != null && ` · kalan ~${fmtDuration(p.etaSecs)}`}
                      {live && p.attempt > 1 && ` · deneme ${p.attempt}`}
                    </span>
                  </div>
                  <ProgressBar value={live ? p.totalSent : doneBytes} max={total} />
                  {live && p.phase === "uploading" && (
                    <div className="mt-2">
                      <div className="mb-1 flex justify-between text-ink-400">
                        <span className="mono">{p.fileName}</span>
                        <span className="tabular-nums">
                          {fmtBytes(p.fileSent)} / {fmtBytes(p.fileTotal)}
                        </span>
                      </div>
                      <ProgressBar value={p.fileSent} max={p.fileTotal} tone="green" />
                    </div>
                  )}
                  {d.errorSummary && d.status === "failed" && <p className="mt-2 text-red-300">{d.errorSummary}</p>}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-ink-400">
                    {up.map((f) => (
                      <span key={f.seq} className={f.status === "done" ? "text-emerald-300" : f.status === "partial" ? "text-amber-300" : ""}>
                        {f.status === "done" ? "✓" : f.status === "partial" ? "◐" : "○"} {f.deliveryName}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            );
          })
        )}
        <p className="text-xs text-ink-400">
          Ağ hatalarında sınırlı sayıda, artan beklemeyle tekrar denenir; kimlik doğrulama, izin ve sunucu kimliği hatalarında tekrar denenmez. Uygulama kapanırsa yarım aktarım “Duraklatıldı” olur ve
          kaldığı onaylı noktadan devam eder. {t("deliver.uploadedNote")}
        </p>
      </div>
    </div>
  );
}
