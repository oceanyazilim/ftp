import { useEffect, useState } from "react";
import { api, errorText, onDeliveryChanged } from "../api";
import type { View } from "../App";
import { Empty, Modal, PageHeader, StatusBadge, useToast } from "../components/ui";
import { fmtBytes, fmtDate, t } from "../i18n";
import type { Delivery, DeliveryEvent } from "../types";

export default function History({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<Delivery[] | null>(null);
  const [open, setOpen] = useState<Delivery | null>(null);
  const toast = useToast();

  const load = () => api.listDeliveries("history").then(setItems).catch((e) => toast("error", errorText(e)));
  useEffect(() => {
    load();
    const un = onDeliveryChanged(() => load());
    return () => {
      un.then((f) => f());
    };
  }, []);

  return (
    <div>
      <PageHeader title={t("history.title")}>
        <button className="btn" onClick={load}>
          {t("common.refresh")}
        </button>
      </PageHeader>
      <div className="p-6">
        {open && <DeliveryDetail d={open} onClose={() => setOpen(null)} onChanged={() => { load(); setOpen(null); }} go={go} />}
        {items === null ? (
          <p className="text-ink-400">{t("common.loading")}</p>
        ) : items.length === 0 ? (
          <Empty>{t("history.empty")}</Empty>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-ink-700 text-left text-xs text-ink-400">
                <th className="py-2">Yayın</th>
                <th className="py-2">UPC</th>
                <th className="py-2">Deneme / paket</th>
                <th className="py-2">Sonuç</th>
                <th className="py-2">Başlangıç</th>
                <th className="py-2">Bitiş</th>
                <th className="py-2 text-right">Boyut</th>
              </tr>
            </thead>
            <tbody>
              {items.map((d) => (
                <tr key={d.id} className="table-row cursor-pointer" onClick={() => setOpen(d)}>
                  <td className="py-2">{d.releaseTitle}</td>
                  <td className="mono py-2 text-ink-300">{d.upc}</td>
                  <td className="py-2 text-ink-300">
                    #{d.attemptNo} · v{d.packageVersion} {d.isRedelivery && <span className="text-amber-300">(yeniden)</span>}
                  </td>
                  <td className="py-2">
                    <StatusBadge s={d.status} />
                  </td>
                  <td className="py-2 text-xs text-ink-300">{fmtDate(d.startedAt)}</td>
                  <td className="py-2 text-xs text-ink-300">{fmtDate(d.finishedAt)}</td>
                  <td className="py-2 text-right text-xs tabular-nums">{fmtBytes(d.files.filter((f) => f.upload).reduce((a, f) => a + f.size, 0))}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

function DeliveryDetail({ d, onClose, onChanged, go }: { d: Delivery; onClose: () => void; onChanged: () => void; go: (v: View) => void }) {
  const [events, setEvents] = useState<DeliveryEvent[]>([]);
  const [note, setNote] = useState(d.partnerNote);
  const toast = useToast();
  useEffect(() => {
    api.deliveryEvents(d.id).then(setEvents).catch(() => {});
  }, [d.id]);

  const mark = async (r: "accepted" | "rejected" | "awaiting") => {
    try {
      await api.setPartnerResult(d.id, r, note);
      toast("ok", "Partner sonucu kaydedildi.");
      onChanged();
    } catch (e) {
      toast("error", errorText(e));
    }
  };
  const uploaded = ["uploaded_awaiting", "accepted", "rejected"].includes(d.status);

  return (
    <Modal title={`${d.releaseTitle} — teslimat #${d.attemptNo}`} onClose={onClose} wide>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs">
        <StatusBadge s={d.status} />
        <span className="mono text-ink-300">{d.target}</span>
        <span className="text-ink-400">Teslimat kimliği: <span className="mono">{d.id}</span></span>
        <button className="btn btn-sm" onClick={() => go({ name: "editor", id: d.releaseId, tab: "deliver" })}>
          Yayına git
        </button>
      </div>
      {d.errorSummary && <p className="mb-3 rounded border border-red-900 bg-red-950/50 px-3 py-2 text-xs text-red-200">{d.errorSummary}</p>}
      <table className="mb-4 w-full text-xs">
        <thead>
          <tr className="text-left text-ink-400">
            <th className="py-1">Dosya</th>
            <th className="py-1">Kaynak</th>
            <th className="py-1 text-right">Boyut</th>
            <th className="py-1 pl-3">Yerel SHA-256</th>
            <th className="py-1">Uzak kontrol</th>
          </tr>
        </thead>
        <tbody>
          {d.files.map((f) => (
            <tr key={f.seq} className="border-t border-ink-800">
              <td className="mono py-1">{f.deliveryName}</td>
              <td className="py-1 text-ink-300">{f.sourceName}</td>
              <td className="py-1 text-right tabular-nums">{fmtBytes(f.size)}</td>
              <td className="mono py-1 pl-3 text-ink-400" title={f.sha256}>
                {f.sha256.slice(0, 16)}…
              </td>
              <td className="py-1">
                {!f.upload ? (
                  <span className="text-ink-400">yüklenmedi (yerel)</span>
                ) : f.verified === "size" ? (
                  <span className="text-emerald-300">boyut eşleşti</span>
                ) : (
                  <span className="text-ink-400">{f.status}</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mb-4 text-xs text-ink-400">
        Uzak kontrol yalnızca dosya boyutu karşılaştırmasıdır; sunucu hash sağlamadığı için kriptografik doğrulama yapılmadı. SHA-256 değerleri yerel paket kopyasına aittir.
      </p>

      {uploaded && (
        <div className="mb-4 rounded border border-ink-800 p-3">
          <div className="label">Partner sonucu (elle kayıt)</div>
          <p className="hint mb-2">{t("history.manualNote")}</p>
          <textarea className="input mb-2 min-h-16" placeholder="Not (ör. partner e-postasındaki açıklama)" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="flex gap-2">
            <button className="btn btn-sm" onClick={() => mark("accepted")}>
              {t("history.markAccepted")}
            </button>
            <button className="btn btn-sm btn-danger" onClick={() => mark("rejected")}>
              {t("history.markRejected")}
            </button>
            {d.status !== "uploaded_awaiting" && (
              <button className="btn btn-sm btn-ghost" onClick={() => mark("awaiting")}>
                Onay bekleniyor'a geri al
              </button>
            )}
          </div>
        </div>
      )}

      <div className="label">Olaylar (temizlenmiş)</div>
      <div className="max-h-64 overflow-auto rounded border border-ink-800 bg-ink-950 p-2 text-xs">
        {events.map((e, i) => (
          <div key={i} className={e.level === "error" ? "text-red-300" : e.level === "warn" ? "text-amber-300" : "text-ink-300"}>
            <span className="text-ink-500">{fmtDate(e.ts)}</span> {e.message}
          </div>
        ))}
      </div>
    </Modal>
  );
}
