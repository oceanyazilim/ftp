"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { PackageCheck, Send } from "lucide-react";
import { api } from "@/lib/client";
import { fmtBytes, fmtDate, type FormatPrefs } from "@/lib/format";
import { Banner, EmptyState, KeyValues, Spinner } from "@/components/ui/primitives";
import { useToast } from "@/components/ui/overlay";
import { DeliveryStatusPill } from "@/components/ui/status";
import { SendDialog } from "@/features/deliveries/SendDialog";
import { useT } from "@/components/shell/I18n";

interface Conn { id: string; name: string; environment: string; host: string; port: number | null; missing: string[] }
interface DeliveryRow { id: string; status: string; ackStatus: string; mode: string; createdAt: string; stale: boolean; attemptCount: number }
interface Preview {
  mode: string; planError: string | null; ruleFingerprint: string;
  validation: { errorCount: number; warningCount: number; issues: { severity: string; message: string }[]; gates: { rule: string; blocking: boolean; message: string }[] };
  plan: { format?: "EXCEL" | "DDEX"; remoteDir: string; excelFilename: string; excelViaSftp: boolean; namesAreDefaults: boolean; excelFinal: boolean; testOnlyRules: string[]; items: { seq: number; kind: string; deliveryName: string; remotePath: string; upload: boolean; sizeBytes: number }[] } | null;
  preview: { totalBytes: number } | null;
  redelivery: { allowed: boolean; reason: string; onlyAfterRejection?: boolean };
}

export function DistributionPanel({ releaseId, connections, deliveries, perms, prefs, releaseStatus, approved, reviewStarted }: {
  approved: boolean; reviewStarted: boolean;
  releaseId: string; connections: Conn[]; deliveries: DeliveryRow[]; perms: string[]; prefs: FormatPrefs; releaseStatus: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [connId, setConnId] = useState(connections.find((c) => c.environment === "PRODUCTION")?.id ?? connections[0]?.id ?? "");
  const [p, setP] = useState<Preview | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [redelivery, setRedelivery] = useState(false);
  const [sendId, setSendId] = useState<{ id: string; retry: boolean } | null>(null);
  const can = (x: string) => perms.includes(x);

  const technical = can("partner.manage");
  useEffect(() => {
    if (!connId) return;
    let current = true;
    setLoading(true); setP(null); setErr(null);
    api<Preview>(`/api/releases/${releaseId}/delivery-preview?connectionId=${connId}`).then(data => { if (current) setP(data); }).catch(e => { if (current) setErr(e.message); }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [connId, releaseId]);

  const prepare = async () => {
    if (!canPrepare || active || busy) return;
    setBusy(true);
    setErr(null);
    try {
      const result = await api<{ id: string }>(`/api/releases/${releaseId}/prepare`, { body: { connectionId: connId, redelivery } });
      toast("success", t("Preparing…"));
      if (can("delivery.read")) router.push(`/deliveries/${result.id}`);
      else { router.refresh(); setBusy(false); }
    } catch (e) {
      setErr((e as Error).message);
      setBusy(false);
    }
  };

  if (!connections.length) {
    if (!technical) return <EmptyState title={t("Distribution unavailable")} />;
    return <EmptyState title={t("No SFTP connection configured")}>{t("An administrator must configure the partner connection in Settings → SFTP configuration.")}</EmptyState>;
  }
  const conn = connections.find((c) => c.id === connId);
  const blocking = p?.validation.gates.filter((g) => g.blocking) ?? [];
  const prior = deliveries.some(d => d.attemptCount > 0);
  const awaiting = deliveries.find(d => d.status === "UPLOADED" && d.ackStatus === "PENDING");
  const blockedRepeat = !!awaiting || !p?.redelivery.allowed ||
    (p.redelivery.onlyAfterRejection && deliveries.some(d => d.status === "UPLOADED" && d.ackStatus !== "REJECTED"));
  const needsApproval = !approved && (reviewStarted || conn?.environment === "PRODUCTION");
  const canPrepare = !needsApproval && p && conn && !conn.missing.length && !loading && p.mode === conn.environment &&
    (!prior || (redelivery && !blockedRepeat)) && p.validation.errorCount === 0 && blocking.length === 0 &&
    p.plan?.excelFinal && !p.plan.namesAreDefaults && can("release.prepare") && releaseStatus !== "ARCHIVED";
  const active = deliveries.some((d) => ["PREPARING", "QUEUED", "UPLOADING"].includes(d.status));

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_420px]">
      <div className="space-y-4">
        {(technical || connections.length > 1) && <div className="flex flex-wrap items-end gap-3">
          <label className="block w-[360px]">
            <span className="label">{t("Distribution target")}</span>
            <select className="input" value={connId} disabled={busy} onChange={(e) => { setP(null); setRedelivery(false); setConnId(e.target.value); }}>
              {connections.map((c) => <option key={c.id} value={c.id}>{technical && c.name + " — "}{c.environment === "TEST" ? "TEST" : t("Production")}{technical && " (" + c.host + ")"}</option>)}
            </select>
          </label>
          {conn?.missing.length ? <span className="pb-2 text-[12.5px] text-error">{t("Connection incomplete: {fields}", { fields: conn.missing.join(", ") })}</span> : null}
        </div>}
        {loading && <div className="flex items-center gap-2 text-ink-2"><Spinner />{t("Preparing…")}</div>}
        {err && <Banner tone="error" title={t("Cannot prepare")}>{t(err)}</Banner>}
        {p && !loading && (
          <>
            {awaiting && <Banner tone="warning" title={t("Awaiting acknowledgement")}
              actions={<Link className="btn" href={`/deliveries/${awaiting.id}`}>{t("View delivery")}</Link>}>
              {t("Upload complete. We are waiting for a decision. Do not resend this release.")}
            </Banner>}
            {p.mode === "TEST" && !awaiting && <Banner tone="warning" title={t("TEST mode")}>{t("Confirming a test sends real files to the configured destination.")}</Banner>}
            {technical && <div className="flex flex-wrap gap-4 text-[13px]">
              <Link className="link" href="/settings/partner-rules">{t("Production readiness")}</Link>
              <Link className="link" href="/settings/sftp">{t("SFTP configuration")}</Link>
            </div>}
            {p.validation.errorCount > 0 && <Banner tone="error" title={t("{count} validation error(s)", { count: p.validation.errorCount })}>{t("Fix them in the release editor before preparing a package.")} <Link className="link" href={`/catalog/releases/${releaseId}/edit`}>{t("Edit release")}</Link></Banner>}
            {needsApproval && <Banner tone="info">{t("This version needs approval before distribution.")}</Banner>}
            {!technical && blocking.length > 0 ? <Banner tone="error">{t("Distribution unavailable")}</Banner> : blocking.map((g) => <Banner key={g.rule} tone="error" title={t("Partner rule not confirmed")}>{t(g.message)} <span className="mono text-[12px]">{g.rule}</span></Banner>)}
            {p.validation.gates.filter((g) => !g.blocking).map((g) => <Banner key={g.rule} tone="info">{t(g.message)}</Banner>)}
            {p.planError && <Banner tone="error">{t(p.planError)}</Banner>}
            {technical && p.plan && (
              <div className="panel">
                <div className="panel-h">{t("Package preview")}</div>
                <div className="p-4">
                  <KeyValues items={[
                    [t("Remote folder"), <span key="r" className="mono">{p.plan.remoteDir}</span>],
                    [p.plan.format === "DDEX" ? t("DDEX file") : t("Excel file"), <span key="e" className="mono">{p.plan.excelFilename}{p.plan.excelViaSftp ? "" : ` ${t("(not uploaded — manual submission)")}`}</span>],
                    [t("Total size"), p.preview ? fmtBytes(p.preview.totalBytes) : "—"],
                    [t("Rule fingerprint"), <span key="f" className="mono">{p.ruleFingerprint}</span>],
                    [t("Test-only rules used"), p.plan.testOnlyRules.length ? p.plan.testOnlyRules.join(", ") : t("None")],
                  ]} />
                  <table className="tbl mt-4">
                    <thead><tr><th>#</th><th>{t("Type")}</th><th>{t("Delivery name")}</th><th>{t("Remote path")}</th><th className="text-right">{t("Size")}</th></tr></thead>
                    <tbody>
                      {p.plan.items.map((i) => (
                        <tr key={i.seq} className="[&>td]:h-9">
                          <td className="text-ink-3">{i.seq}</td><td>{t(i.kind.toLowerCase())}</td><td className="mono">{i.deliveryName}</td>
                          <td className="mono text-ink-2">{i.upload ? i.remotePath : t("not uploaded")}</td><td className="text-right tabular-nums">{["EXCEL", "METADATA", "TEXT"].includes(i.kind) ? t("generated") : fmtBytes(i.sizeBytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3">
              <button className="btn btn-primary" disabled={!canPrepare || busy || active} onClick={prepare}><PackageCheck className="h-4 w-4" />{busy ? t("Preparing…") : t("Prepare package")}</button>
              {prior && !awaiting && (
                <label className="flex items-center gap-2 text-[13px]" title={t(p.redelivery.reason)}>
                  <input type="checkbox" checked={redelivery} onChange={(e) => setRedelivery(e.target.checked)} disabled={blockedRepeat} />
                  {!blockedRepeat ? t("Redelivery") : t("Redelivery — blocked: {reason}", { reason: t(p.redelivery.reason || "Distribution unavailable") })}
                </label>
              )}
              <span className="text-[12.5px] text-ink-2">{t("Sending requires separate confirmation.")}</span>
            </div>
          </>
        )}
      </div>

      <div className="panel h-fit">
        <div className="panel-h">{t("Deliveries of this release")}</div>
        {deliveries.length === 0 ? <div className="px-4 py-6 text-[13px] text-ink-2">{t("No packages prepared yet.")}</div> : (
          <ul>
            {deliveries.map((d) => (
              <li key={d.id} className="border-b border-line-soft px-4 py-2.5 text-[13px] last:border-0">
                <div className="flex items-center justify-between gap-2">
                  <Link href={`/deliveries/${d.id}`} className="link mono text-[12px]">{d.id.slice(0, 8)}</Link>
                  <DeliveryStatusPill status={d.status} ack={d.ackStatus} />
                </div>
                <div className="mt-0.5 flex items-center justify-between text-[12px] text-ink-2">
                  <span>{fmtDate(d.createdAt, prefs, { time: true })} · {d.mode === "TEST" ? "TEST" : t("Production")}</span>
                  {d.stale && <span className="text-warning">{t("Stale — re-prepare")}</span>}
                </div>
                {d.status === "PREPARED" && !d.stale && can("delivery.send") && (
                  <button className="btn btn-primary btn-sm mt-2" onClick={() => setSendId({ id: d.id, retry: false })}><Send className="h-3.5 w-3.5" />{t("Send delivery")}</button>
                )}
                {d.attemptCount > 0 && !d.stale && ["INTERRUPTED", "FAILED"].includes(d.status) && can("delivery.retry") && (
                  <button className="btn btn-sm mt-2" onClick={() => setSendId({ id: d.id, retry: true })}>{t("Resume / retry")}</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      {sendId && <SendDialog deliveryId={sendId.id} retry={sendId.retry} open onOpenChange={(o) => !o && setSendId(null)} />}
    </div>
  );
}
