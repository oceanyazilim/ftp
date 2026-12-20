"use client";
import Link from "next/link";
import { fmtBytes, fmtDate, type FormatPrefs } from "@/lib/format";
import { EmptyState } from "@/components/ui/primitives";
import { DeliveryStatusPill } from "@/components/ui/status";
import { useT } from "@/components/shell/I18n";

export interface DeliveryListRow {
  id: string; status: string; ackStatus: string; mode: string; totalBytes: string; uploadedBytes: number; createdAt: string; startedAt: string | null; finishedAt: string | null;
  stale: boolean; errorCode: string | null; attemptCount: number; remoteDir: string; requestedBy: string | null;
  release: { id: string; title: string; upc: string | null; label: { name: string } | null }; partner: { name: string };
}

export function DeliveryTable({ rows, prefs, density, emptyTitle, showProgress = true }: { rows: DeliveryListRow[]; prefs: FormatPrefs; density: string; emptyTitle: string; showProgress?: boolean }) {
  const t = useT();
  if (!rows.length) return <div className="panel"><EmptyState title={emptyTitle} /></div>;
  return (
    <div className={`overflow-x-auto rounded-lg border border-line density-${density}`}>
      <table className="tbl min-w-[1100px]">
        <thead><tr><th>{t("Release")}</th><th>{t("Label")}</th><th>{t("Status")}</th>{showProgress && <><th>{t("Progress")}</th><th className="text-right">{t("Uploaded")}</th><th className="text-right">{t("Total")}</th></>}<th>{t("Started at")}</th><th>{t("Requested by")}</th><th></th></tr></thead>
        <tbody>
          {rows.map((d) => {
            const total = Number(d.totalBytes);
            const pct = total ? Math.min(100, Math.floor((d.uploadedBytes / total) * 100)) : 0;
            return (
              <tr key={d.id}>
                <td className="max-w-[300px]">
                  <Link href={`/deliveries/${d.id}`} className="link block truncate font-medium">{d.release.title || t("Untitled release")}</Link>
                  <div className="text-[12px] text-ink-2"><span className="mono">{d.release.upc ?? "—"}</span>{d.mode === "TEST" && <span className="ml-2 pill bg-warning-bg text-warning">{t("Test")}</span>}</div>
                </td>
                <td className="text-ink-2">{d.release.label?.name ?? "—"}</td>
                <td><DeliveryStatusPill status={d.status} ack={d.ackStatus} />{d.stale && <div className="text-[12px] text-warning">{t("Stale — re-prepare")}</div>}{d.errorCode && d.status === "FAILED" && <div className="mono text-[11.5px] text-error">{d.errorCode}</div>}</td>
                {showProgress && (
                  <>
                    <td className="w-[160px]">{["UPLOADING", "INTERRUPTED", "FAILED", "UPLOADED"].includes(d.status) && total ? (
                      <div className="flex items-center gap-2"><div className="h-1.5 flex-1 overflow-hidden rounded bg-line"><div className={`h-full ${d.status === "UPLOADED" ? "bg-success" : d.status === "UPLOADING" ? "bg-primary" : "bg-warning"}`} style={{ width: `${pct}%` }} /></div><span className="w-9 text-right text-[12px] tabular-nums text-ink-2">{pct}%</span></div>
                    ) : <span className="text-faint">—</span>}</td>
                    <td className="text-right tabular-nums">{fmtBytes(d.uploadedBytes)}</td>
                    <td className="text-right tabular-nums">{fmtBytes(total)}</td>
                  </>
                )}
                <td className="whitespace-nowrap">{fmtDate(d.startedAt ?? d.createdAt, prefs, { time: true })}</td>
                <td>{d.requestedBy ?? "—"}</td>
                <td><Link className="btn btn-sm" href={`/deliveries/${d.id}`}>{t("View")}</Link></td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
