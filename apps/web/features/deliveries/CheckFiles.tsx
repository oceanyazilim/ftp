"use client";
import { useState } from "react";
import { useT } from "@/components/shell/I18n";
import { api } from "@/lib/client";

type Report = { checkedAt: string; files: { name: string; state: "matched" | "changed" | "missing" }[] };

export function CheckFiles({ id, upc }: { id: string; upc?: string }) {
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState("");
  async function inspect() {
    setBusy(true);
    setError("");
    setReport(undefined);
    try {
      setReport(await api<Report>(`/api/deliveries/${id}/check-files`, { method: "POST" }));
    } catch (e) {
      setError(t((e as Error).message));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel mb-4 p-4 text-[13px]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="font-semibold">{t("Delivery files")} {upc && <span className="mono ml-2">UPC {upc}</span>}</div>
          <p className="mt-1 text-ink-2">{t("This checks file sizes only. It cannot confirm acceptance or rejection.")}</p>
        </div>
        <button className="btn" disabled={busy} onClick={inspect}>{busy ? t("Checking…") : t("Check files on server")}</button>
      </div>
      {error && <p role="alert" className="mt-3 text-error">{error}</p>}
      {report && <div role="status" className="mt-3">
        <p>{t("{count} of {total} files match the uploaded sizes.", {
          count: report.files.filter(f => f.state === "matched").length, total: report.files.length,
        })} · <time dateTime={report.checkedAt}>{new Date(report.checkedAt).toLocaleString()}</time></p>
        {report.files.filter(f => f.state !== "matched").map(f => (
          <p className="mt-1 break-all text-warning" key={f.name}>{f.name} · {t(f.state === "missing" ? "No longer at the upload path" : "Size changed")}</p>
        ))}
        <p className="mt-2 text-ink-2">{t("Confirm the decision in the partner account or by email before recording it. Do not resend.")}</p>
      </div>}
    </section>
  );
}
