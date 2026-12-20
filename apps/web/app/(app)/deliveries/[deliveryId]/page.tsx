import Link from "next/link";
import { notFound } from "next/navigation";
import { isAppError } from "@ocean/shared";
import { getDelivery } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { fmtBytes, fmtDate } from "@/lib/format";
import { Banner, KeyValues, PageHeader, Section } from "@/components/ui/primitives";
import { AckPill, DeliveryStatusPill } from "@/components/ui/status";
import { LinkTabs } from "@/components/ui/table";
import { DeliveryActions } from "@/features/deliveries/DeliveryActions";
import { CheckFiles } from "@/features/deliveries/CheckFiles";
import { LiveProgress } from "@/features/deliveries/LiveProgress";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Delivery") };
}

export default async function DeliveryPage({ params, searchParams }: { params: Promise<{ deliveryId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const s = await requirePage("delivery.read");
  const { deliveryId } = await params;
  const tab = (await searchParams).tab ?? "files";
  let d;
  try {
    d = await getDelivery(s.ctx, deliveryId);
  } catch (e) {
    if (isAppError(e) && e.status === 404) notFound();
    throw e;
  }
  const p = s.prefs;
  const t = translator(p.locale);
  const snap = d.snapshot as { title?: string; upc?: string; primaryArtists?: string[]; label?: { name: string } | null; tracks?: unknown[]; restrictions?: { kind: string; value: string }[] };
  const stores = snap.restrictions?.filter(x => x.kind === "STORE_INCLUDE_ONLY").map(x => x.value) ?? [];
  if (!s.ctx.scope.isSuperAdmin) return (
    <div>
      <PageHeader title={snap.title || t("Untitled release")} subtitle={snap.primaryArtists?.join(", ")}
        actions={<DeliveryActions id={d.id} status={d.status} stale={d.stale} ackStatus={d.ackStatus} ddex={false} perms={[...s.ctx.scope.permissions]} />} />
      <LiveProgress deliveryId={d.id} initialStatus={d.status} />
      <Section>
        <KeyValues items={[
          [t("Release"), <Link key="release" className="link" href={`/catalog/releases/${d.releaseId}`}>{snap.title || t("Untitled release")}</Link>],
          ["UPC", snap.upc || "—"], [t("Label"), snap.label?.name],
          [t("Status"), <DeliveryStatusPill key="status" status={d.status} ack={d.ackStatus} />],
          [t("Mode"), d.mode === "TEST" ? t("Test") : t("Production")],
          [t("Created"), fmtDate(d.createdAt, p, { time: true })],
          [t("Finished"), d.finishedAt ? fmtDate(d.finishedAt, p, { time: true }) : "—"],
        ]} />
      </Section>
    </div>
  );
  const verification = d.excelVerification as null | { ok: boolean; checks: { name: string; ok: boolean; detail?: string }[]; preview: { headers: string[]; rows: (string | number | null)[][] } };
  const ddex = d.items.some((i) => i.kind === "METADATA") || d.templateVersion === "ddex-ern-432";
  const uploads = d.items.filter((i) => i.upload);
  const done = uploads.filter((i) => i.status === "DONE").reduce((sum, i) => sum + Number(i.sizeBytes), 0);
  return (
    <div>
      <PageHeader
        title={<span>{t("Delivery")} <span className="mono text-[18px] text-ink-2">{d.id.slice(0, 8)}</span></span>}
        subtitle={<><Link className="link" href={`/catalog/releases/${d.releaseId}`}>{snap.title || t("Untitled release")}</Link> · {snap.primaryArtists?.join(", ")} · {d.partner.name}</>}
        actions={<DeliveryActions id={d.id} status={d.status} stale={d.stale} ackStatus={d.ackStatus} ddex={ddex} perms={[...s.ctx.scope.permissions]} />}
      />
      <div className="mb-4 flex flex-wrap items-center gap-3"><DeliveryStatusPill status={d.status} /><AckPill ack={d.ackStatus} />{d.mode === "TEST" && <span className="pill bg-warning-bg text-warning">{t("TEST delivery")}</span>}</div>
      {stores.length > 0 && <div className="mb-4">
        <Banner tone="warning" title={t("Music platforms")}>
          <div className="mb-1 font-medium">{stores.join(" · ")}</div>
          {snap.restrictions?.some(x => x.kind === "OTHER" && x.value === "ADDITIONAL_SETTINGS_OFF") && <div>{t("Additional settings must remain off.")}</div>}
          {t("Review the selected stores in Additional settings after import. Store names are not embedded in the package.")}
        </Banner>
      </div>}
      {d.stale && <div className="mb-4"><Banner tone="warning" title={t("Stale package")}>{d.staleReason ? t(d.staleReason) : d.staleReason}</Banner></div>}
      {d.status === "FAILED" && <div className="mb-4"><Banner tone="error" title={t("Failed: {code}", { code: String(d.errorCode) })}>{d.errorSummary ? t(d.errorSummary) : d.errorSummary}</Banner></div>}
      {d.status === "INTERRUPTED" && <div className="mb-4"><Banner tone="warning" title={t("Interrupted")}>{t(d.errorSummary ?? "The upload stopped.")} {t("It is never resumed automatically; resuming continues from confirmed checkpoints only.")}</Banner></div>}
      {d.status === "UPLOADED" && d.ackStatus === "PENDING" && <div className="mb-4"><Banner tone="warning" title={t("Awaiting acknowledgement")}>{t(ddex ? "Check the import result. A successful import creates a draft." : "Check the release in the account before recording the result. Excel has no confirmed automatic receipt.")}</Banner></div>}
      {!ddex && d.status === "UPLOADED" && d.ackStatus === "PENDING" && uploads.some(i => i.kind === "EXCEL") &&
        <CheckFiles id={d.id} upc={snap.upc} />}
      <LiveProgress deliveryId={d.id} initialStatus={d.status} />

      <div className="mb-5 grid gap-5 xl:grid-cols-2">
        <Section title={t("Package")}>
          <KeyValues items={[
            [t("Release"), snap.title], ["UPC", <span key="u" className="mono">{snap.upc}</span>], [t("Label"), snap.label?.name], [t("Tracks"), snap.tracks?.length],
            [t("Release version"), d.releaseVersion], [t("Snapshot hash"), <span key="h" className="mono text-[11.5px]">{d.snapshotHash.slice(0, 24)}…</span>],
            [t("Rule fingerprint"), <span key="f" className="mono">{d.ruleFingerprint}</span>], [ddex ? t("Metadata format") : t("Excel template"), ddex ? "DDEX ERN 4.3.2" : d.templateVersion],
            [t("Manifest SHA-256"), d.manifestSha256 ? <span key="m" className="mono text-[11.5px]">{d.manifestSha256.slice(0, 24)}…</span> : t("Not prepared")],
            [t("Total size"), fmtBytes(Number(d.totalBytes))],
          ]} />
        </Section>
        <Section title={t("Transfer")}>
          <KeyValues items={[
            [t("Target"), <span key="t" className="mono text-[12px]">{d.targetSummary}</span>], [t("Connection"), d.connection ? `${d.connection.name} (${d.connection.environment === "TEST" ? t("test") : t("production")})` : "—"],
            [t("Remote folder"), <span key="r" className="mono">{d.remoteDir}</span>], [ddex ? t("DDEX file") : t("Excel file"), <span key="x" className="mono">{d.excelFilename}</span>],
            [t("Uploaded"), t("{done} of {total}", { done: fmtBytes(done), total: fmtBytes(Number(d.totalBytes)) })], [t("Attempts"), d.attemptCount],
            [t("Prepared at"), fmtDate(d.preparedAt, p, { time: true })], [t("Send requested"), fmtDate(d.sendRequestedAt, p, { time: true })],
            [t("Started at"), fmtDate(d.startedAt, p, { time: true })], [t("Finished at"), fmtDate(d.finishedAt, p, { time: true })],
            [t("Verification"), t("Remote file size comparison (no cryptographic verification is available over SFTP)")],
          ]} />
        </Section>
      </div>

      <LinkTabs active={tab} tabs={[
        { key: "files", label: t("Files"), href: `?tab=files`, count: d.items.length }, { key: "excel", label: ddex ? t("DDEX preview") : t("Excel preview"), href: `?tab=excel` },
        { key: "attempts", label: t("Attempts"), href: `?tab=attempts`, count: d.attempts.length }, { key: "log", label: t("Log"), href: `?tab=log`, count: d.events.length },
        { key: "ack", label: t("Acknowledgements"), href: `?tab=ack`, count: d.acks.length },
      ]} />

      {tab === "files" && (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>#</th><th>{t("Type")}</th><th>{t("Delivery name")}</th><th>{t("Remote path")}</th><th className="text-right">{t("Size")}</th><th className="text-right">{t("Sent")}</th><th>{t("Status")}</th><th>{t("Verification")}</th><th>SHA-256</th></tr></thead>
          <tbody>{d.items.map((i) => (
            <tr key={i.id} className="[&>td]:h-11">
              <td className="text-ink-3">{i.seq}</td><td>{t(i.kind.toLowerCase())}</td>
              <td><a className="link mono text-[12.5px]" href={`/api/assets/delivery-item/${i.id}?download=1`}>{i.deliveryName}</a></td>
              <td className="mono text-[12px] text-ink-2">{i.upload ? i.remotePath : t("not uploaded (local file)")}</td>
              <td className="text-right tabular-nums">{fmtBytes(Number(i.sizeBytes))}</td>
              <td className="text-right tabular-nums">{fmtBytes(Number(i.bytesSent))}</td>
              <td>{t(i.status.toLowerCase())}</td>
              <td>{i.verification === "SIZE" ? <span className="text-success">{t("Size matches")}</span> : <span className="text-ink-3">—</span>}</td>
              <td className="mono text-[11px] text-ink-3" title={i.sha256}>{i.sha256.slice(0, 12)}…</td>
            </tr>
          ))}</tbody>
        </table>
      )}

      {tab === "excel" && (verification ? (
        <div className="space-y-4">
          <div className="grid gap-x-6 gap-y-1 text-[13px] md:grid-cols-2">
            {verification.checks.map((c) => <div key={c.name} className={c.ok ? "text-ink" : "text-error"}>{c.ok ? "✓" : "✗"} {t(c.name)}{c.detail ? <span className="text-ink-2"> — {t(c.detail)}</span> : null}</div>)}
          </div>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className={`tbl text-[12px] ${ddex ? "" : "min-w-[1600px]"}`}>
              <thead><tr>{verification.preview.headers.map((h) => <th key={h} className="whitespace-normal">{ddex ? t(h) : h}</th>)}</tr></thead>
              <tbody>{verification.preview.rows.map((r, i) => <tr key={i} className="[&>td]:h-9">{r.map((c, j) => <td key={j} className={j <= 1 ? "mono" : ""}>{c === null ? "" : String(c)}</td>)}</tr>)}</tbody>
            </table>
          </div>
          <div className="text-[12.5px] text-ink-2">{t("Values above are read back from the generated file bytes, not from the form.")}</div>
        </div>
      ) : <div className="text-ink-2">{ddex ? t("The DDEX file has not been generated yet.") : t("The Excel file has not been generated yet.")}</div>)}

      {tab === "attempts" && (d.attempts.length === 0 ? <div className="text-ink-2">{t("No upload attempts. Preparing a package never connects to the partner.")}</div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>#</th><th>{t("Worker")}</th><th>{t("Started")}</th><th>{t("Finished")}</th><th>{t("Result")}</th><th>{t("Error")}</th><th>{t("Host key")}</th></tr></thead>
          <tbody>{d.attempts.map((a) => (
            <tr key={a.id} className="[&>td]:h-11"><td>{a.attemptNo}</td><td className="mono text-[12px]">{a.workerId}</td><td>{fmtDate(a.startedAt, p, { time: true })}</td><td>{fmtDate(a.finishedAt, p, { time: true })}</td>
              <td>{a.result ?? t("running")}</td><td className="max-w-[360px] truncate text-error" title={a.errorMessage ?? ""}>{a.errorCode ? `${a.errorCode}: ${a.errorMessage ? t(a.errorMessage) : ""}` : ""}</td><td className="mono text-[11px]">{a.hostKeyFingerprint ?? ""}</td></tr>
          ))}</tbody>
        </table>
      ))}

      {tab === "log" && (
        <div className="rounded-lg border border-line bg-subtle p-3 font-mono text-[12px] leading-relaxed">
          {d.events.map((e) => (
            <div key={String(e.id)} className={e.level === "error" ? "text-error" : e.level === "warn" ? "text-warning" : "text-ink"}>
              <span className="text-ink-3">{fmtDate(e.createdAt, p, { time: true })}</span> [{e.level}] {t(e.message)}
            </div>
          ))}
          <div className="mt-2 text-ink-3">{t("Log messages are sanitized: credentials, keys and server paths are never recorded.")}</div>
        </div>
      )}

      {tab === "ack" && (d.acks.length === 0 ? <div className="text-ink-2">{t("No acknowledgement recorded.")}</div> : (
        <table className="tbl rounded-lg border border-line">
          <thead><tr><th>{t("Recorded")}</th><th>{t("Status")}</th><th>{t("Method")}</th><th>{t("Reference")}</th><th>{t("Received")}</th><th>{t("Note")}</th></tr></thead>
          <tbody>{d.acks.map((a) => <tr key={a.id} className="[&>td]:h-11"><td>{fmtDate(a.recordedAt, p, { time: true })}</td><td><AckPill ack={a.status} /></td><td>{a.method}</td><td>{a.reference}</td><td>{fmtDate(a.receivedAt, p)}</td><td className="max-w-[400px] truncate">{a.note}</td></tr>)}</tbody>
        </table>
      ))}
    </div>
  );
}
