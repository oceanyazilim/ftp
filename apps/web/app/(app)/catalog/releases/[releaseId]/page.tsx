import { snapshotHash, snapshotFromDetail } from "@ocean/services";
import { ReviewPanel } from "@/features/releases/ReviewPanel";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Pencil } from "lucide-react";
import { prisma } from "@ocean/database";
import { countryName } from "@ocean/metadata";
import { formatDuration, isAppError, toIsoDate } from "@ocean/shared";
import { distributionTargets, getRelease, latestValidation, listConnections, releaseDeliveries, releaseScopeWhere } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtDate, fmtBytes } from "@/lib/format";
import { Artwork, Banner, EmptyState, KeyValues } from "@/components/ui/primitives";
import { LinkTabs } from "@/components/ui/table";
import { AckPill, DeliveryStatusPill, ReleaseStatus, RELEASE_TYPE_LABEL } from "@/components/ui/status";
import { DistributionPanel } from "@/features/releases/DistributionPanel";
import { ReleaseActions } from "@/features/releases/ReleaseActions";
import { AudioPreview } from "@/features/releases/AudioPreview";
import { FileDropRefresh } from "@/features/releases/FileDropRefresh";
import { translator } from "@/lib/i18n";

const TABS = [
  ["tracks", "Tracks"], ["territories", "Territories"], ["distribution", "Distribution"], ["promotion", "Promotion"],
  ["history", "Delivery history"], ["documents", "Documents"], ["activity", "Activity"],
] as const;

export default async function ReleaseDetailPage({ params, searchParams }: { params: Promise<{ releaseId: string }>; searchParams: Promise<{ tab?: string }> }) {
  const s = await requirePage("release.read");
  const t = translator(s.prefs.locale);
  const { releaseId } = await params;
  const tab = (await searchParams).tab ?? "tracks";
  let r;
  try {
    r = await getRelease(s.ctx, releaseId);
  } catch (e) {
    if (isAppError(e) && e.status === 404) notFound();
    throw e;
  }
  const validation = await latestValidation(r.id);
  const primary = r.artists.filter((a) => a.role === "PRIMARY").map((a) => a.artist);
  const featuring = r.artists.filter((a) => a.role === "FEATURING").map((a) => a.artist);
  const art = r.assets.find((a) => a.kind === "ARTWORK_ORIGINAL");
  const derived = r.assets.find((a) => a.kind === "ARTWORK_DERIVED");
  const totalMs = r.tracks.reduce((sum, t) => sum + (t.durationMs ?? 0), 0);
  const missingDuration = r.tracks.some((t) => t.durationMs === null);
  const p = s.prefs;

  const review = await prisma.releaseReview.findUnique({ where: { releaseId } });
  const hash = snapshotHash(snapshotFromDetail(r));
  const changed = !!review && review.snapshotHash !== hash;
  const approved = review?.state === "APPROVED" && !changed;
  const canSubmit = permitted(s, "release.update") && permitted(s, "release.validate");
  const canReview = permitted(s, "release.review");
  const open = (canSubmit || canReview) && r.status !== "ARCHIVED" &&
    !["PREPARING", "QUEUED", "UPLOADING"].includes(r.deliveryStatus) &&
    !(r.deliveryStatus === "UPLOADED" && r.ackStatus !== "REJECTED");
  const banner = (() => {
    if (open && (r.status === "READY" || (review && r.status === "ACTION_REQUIRED"))) return null;
    if (r.status === "ARCHIVED") return <Banner tone="info" title={t("Archived")}>{t("This release is archived.")}</Banner>;
    if (r.status === "ACTION_REQUIRED") return <Banner tone="error" title={t("Action required")}>{t("Review your release before sending.")}</Banner>;
    if (r.deliveryStatus === "UPLOADING" || r.deliveryStatus === "QUEUED") return <Banner tone="info" title={t("Uploading")}>{t("A delivery is in progress. Editing is locked until it finishes.")}</Banner>;
    if (r.deliveryStatus === "UPLOADED" && r.ackStatus === "PENDING") return (
      <Banner tone="warning" title={t("Awaiting acknowledgement")}
        actions={r.lastDeliveryId && permitted(s, "delivery.read") &&
          <Link className="btn" href={`/deliveries/${r.lastDeliveryId}`}>{t("View delivery")}</Link>}>
        {t("Upload complete. We are waiting for a decision. Do not resend this release.")}
      </Banner>
    );
    if (r.ackStatus === "ACCEPTED") return <Banner tone="success" title={t("Accepted")}>{t("Acceptance does not confirm store publication.")}</Banner>;
    if (r.status === "READY") return <Banner tone="success" title={t("Ready for delivery")}>{t("Validation passed. Prepare a package in the Distribution tab.")}</Banner>;
    if (r.status === "VALIDATION_FAILED") return <Banner tone="error" title={t("Missing information")}>{t("{count} validation error(s) must be fixed before delivery.", { count: r.validationErrors ?? 0 })}</Banner>;
    if (r.missingArtwork || r.missingAudio || r.missingMetadata) return <Banner tone="warning" title={t("Missing information")}>{t("Artwork, audio or required metadata is still missing.")}</Banner>;
    return <Banner tone="info" title={t("Validation required")}>{t("Review your release before sending.")}</Banner>;
  })();

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="text-[12.5px] text-ink-2">{t(RELEASE_TYPE_LABEL[r.releaseType] ?? r.releaseType)}</div>
          <h1 className="h-page">{r.title || <span className="italic text-ink-3">{t("Untitled release")}</span>}{r.titleVersion && <span className="font-normal text-ink-2"> ({r.titleVersion})</span>}</h1>
          <div className="mt-0.5 text-[14px] text-ink-2">
            {primary.map((a, i) => <span key={a.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/catalog/artists/${a.id}`}>{a.displayName}</Link></span>)}
            {featuring.length > 0 && <span> feat. {featuring.map((a) => a.displayName).join(", ")}</span>}
          </div>
        </div>
        <div className="flex items-center gap-2">
          {permitted(s, "release.update") && r.status !== "ARCHIVED" && <Link className="btn" href={`/catalog/releases/${r.id}/edit`}><Pencil className="h-4 w-4" />{t("Edit release")}</Link>}
          <ReleaseActions id={r.id} status={r.status} delivered={r.hasBeenDelivered} perms={[...s.ctx.scope.permissions]} />
        </div>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <ReleaseStatus status={r.status} />
        <DeliveryStatusPill status={r.deliveryStatus} />
        <AckPill ack={r.ackStatus} />
      </div>
      <div className="mb-5">{banner}</div>
      {open && <ReviewPanel key={hash + ":" + review?.revision} id={r.id} hash={hash} revision={review?.revision ?? 0}
        state={changed ? "CHANGED" : review?.state} note={review?.note} canSubmit={canSubmit}
        canReview={canReview} canPrepare={permitted(s, "release.prepare")} />}

      <div className="mb-6 grid gap-6 border-b border-line pb-6 lg:grid-cols-[176px_1fr_1fr]">
        <div>
          <Artwork src={derived ? `/api/assets/release/${derived.id}` : art ? `/api/assets/release/${art.id}` : null} size={176} alt={t("Artwork")} />
          {art && <div className="mt-1.5 text-[12px] text-ink-2">{art.format?.toUpperCase()} {art.width}×{art.height}{derived && ` · ${t("1400×1400 JPG copy")}`}</div>}
        </div>
        <KeyValues items={[
          [t("Label"), r.label ? <Link key="l" className="link" href={`/catalog/labels/${r.label.id}`}>{r.label.name}</Link> : null],
          [t("Copyright line"), r.copyrightLine ? `© ${/^\d{4}\b/.test(r.copyrightLine) || !r.copyrightYear ? "" : `${r.copyrightYear} `}${r.copyrightLine}` : null],
          [t("Phonographic line"), r.phonographicLine ? `℗ ${/^\d{4}\b/.test(r.phonographicLine) || !r.phonographicYear ? "" : `${r.phonographicYear} `}${r.phonographicLine}` : null],
          [t("Production year"), r.productionYear],
          [t("Primary genre"), r.primaryGenre],
          [t("Secondary genre"), r.secondaryGenre],
          [t("Explicit content"), r.explicit === "EXPLICIT" ? t("Explicit") : r.explicit === "CLEAN" ? t("Clean") : t("No")],
          [t("Total duration"), missingDuration ? <span key="d" className="text-ink-3">{t("Audio missing for some tracks")}</span> : formatDuration(totalMs)],
          ["UPC", r.upc ? <span key="u" className="mono">{r.upc}</span> : null],
          [t("Catalog number"), r.catalogNumber],
        ]} />
        <KeyValues items={[
          [t("Creation date"), fmtDate(r.createdAt, p)],
          [t("Release date"), fmtDate(toIsoDate(r.digitalReleaseDate), p)],
          [t("Original release date"), fmtDate(toIsoDate(r.originalReleaseDate), p)],
          [t("Release time"), r.releaseTime ? `${r.releaseTime} ${r.releaseTimezone}` : null],
          [t("Last modified"), fmtDate(r.updatedAt, p, { time: true })],
          [t("Last validation"), validation ? t("{date} — {errors} errors, {warnings} warnings", { date: fmtDate(validation.createdAt, p, { time: true }), errors: validation.errorCount, warnings: validation.warningCount }) : t("Not validated")],
        ]} />
      </div>

      <LinkTabs active={tab} tabs={TABS.filter(([k]) => k === "promotion" ? permitted(s,"promotion.read") : k === "history" ? permitted(s,"delivery.read") : k === "activity" ? permitted(s,"audit.read") : k !== "distribution" || permitted(s,"release.prepare")).map(([k, l]) => ({ key: k, label: t(l), href: `/catalog/releases/${r.id}?tab=${k}`, count: k === "tracks" ? r.tracks.length : undefined }))} />

      {tab === "tracks" && (
        r.tracks.length === 0 ? <EmptyState title={t("No tracks")} /> : (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="tbl min-w-[1150px]">
              <thead><tr><th>#</th><th>{t("Track title")}</th><th>{t("Version")}</th><th>{t("Artists")}</th><th>{t("Authors")}</th><th>{t("Composers")}</th><th>{t("Producers")}</th><th>{t("Duration")}</th><th>{t("Genre")}</th><th>ISRC</th><th>{t("Explicit")}</th><th>{t("Preview")}</th></tr></thead>
              <tbody>
                {r.tracks.map((trk) => {
                  const audio = trk.assets.find((a) => a.kind === "AUDIO_ORIGINAL");
                  const names = (role: string) => trk.contributors.filter((c) => c.role === role).map((c) => c.contributor.name).join(", ");
                  return (
                    <tr key={trk.id} className="[&>td]:h-12">
                      <td className="tabular-nums text-ink-2">{r.tracks.some((x) => x.discNumber > 1) ? `${trk.discNumber}-` : ""}{trk.position}</td>
                      <td className="font-medium">{trk.title || <span className="italic text-ink-3">{t("Untitled")}</span>}</td>
                      <td className="text-ink-2">{trk.titleVersion}</td>
                      <td>{trk.artists.filter((a) => a.role !== "REMIXER").map((a) => a.artist.displayName).join(", ")}</td>
                      <td>{trk.instrumental ? <span className="text-ink-3">{t("Instrumental")}</span> : names("LYRICIST")}</td>
                      <td>{names("COMPOSER") || <span className="text-error">{t("Missing")}</span>}</td>
                      <td>{names("PRODUCER")}</td>
                      <td className="tabular-nums">{trk.durationMs !== null ? formatDuration(trk.durationMs) : <span className="text-ink-3">—</span>}</td>
                      <td>{trk.genre}</td>
                      <td className="mono">{trk.isrc ?? <span className="text-ink-3">—</span>}</td>
                      <td>{trk.explicit === "EXPLICIT" ? t("Yes") : trk.explicit === "CLEAN" ? t("Clean") : t("No")}</td>
                      <td>{audio && audio.status === "VALID" ? <AudioPreview src={`/api/assets/track/${audio.id}`} /> : <span className="text-[12px] text-ink-3">{audio ? (audio.status === "INVALID" ? t("Invalid file") : t("Inspecting…")) : t("No audio")}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )
      )}

      {tab === "territories" && (
        <div className="space-y-4">
          <div className="panel p-4">
            <div className="h-section mb-2">{t("Distribution territories")}</div>
            {r.territories.length === 0 ? <div className="text-error">{t("No territories selected — worldwide is never assumed.")}</div>
              : r.territories.some((t) => t.territoryCode === "WW") ? <div>{t("Worldwide (WW)")}</div>
                : <div className="flex flex-wrap gap-1.5">{r.territories.map((t) => <span key={t.territoryCode} className="pill bg-[#eef0f2]"><span className="mono">{t.territoryCode}</span> {countryName(t.territoryCode)}</span>)}</div>}
          </div>
          <div className="panel p-4">
            <div className="h-section mb-2">{t("Distribution restrictions")}</div>
            {r.restrictions.length === 0 ? <div className="text-ink-2">{t("All available stores")}</div> : (
              <ul className="list-disc pl-5 text-[13px]">{r.restrictions.map((x) => <li key={x.id}>{x.kind === "STORE_EXCLUDE" ? t("Exclude") : x.kind === "STORE_INCLUDE_ONLY" ? t("Only") : t("Other")}: {x.kind === "OTHER" && x.value === "ADDITIONAL_SETTINGS_OFF" ? t("Additional settings must remain off.") : x.value}{x.note && ` — ${x.note}`}</li>)}</ul>
            )}
          </div>
        </div>
      )}

      {tab === "distribution" && <DistributionTab releaseId={r.id} status={r.status} />}
      {tab === "promotion" && <PromotionTab releaseId={r.id} />}
      {tab === "history" && <HistoryTab releaseId={r.id} />}
      {tab === "documents" && (
        <div className="space-y-3">
          {permitted(s, "release.update") && <FileDropRefresh purpose="release-document" targetId={r.id} accept=".pdf,.jpg,.jpeg,.png" label={t("Upload a document")} hint={t("PDF, JPG or PNG. Stored privately.")} />}
          {r.assets.filter((a) => a.kind === "DOCUMENT").length === 0 ? <EmptyState title={t("No documents")} /> : (
            <table className="tbl rounded-lg border border-line">
              <thead><tr><th>{t("File")}</th><th>{t("Size")}</th><th>{t("Uploaded")}</th><th>SHA-256</th></tr></thead>
              <tbody>{r.assets.filter((a) => a.kind === "DOCUMENT").map((a) => (
                <tr key={a.id} className="[&>td]:h-11"><td><a className="link" href={`/api/assets/release/${a.id}?download=1`}>{a.originalFilename}</a></td><td>{fmtBytes(Number(a.sizeBytes))}</td><td>{fmtDate(a.createdAt, p, { time: true })}</td><td className="mono text-[11.5px] text-ink-3">{a.sha256?.slice(0, 16)}…</td></tr>
              ))}</tbody>
            </table>
          )}
        </div>
      )}
      {tab === "activity" && permitted(s,"audit.read") && <ActivityTab releaseId={r.id} trackIds={r.tracks.map((t) => t.id)} />}
    </div>
  );

  async function DistributionTab({ releaseId, status }: { releaseId: string; status: string }) {
    const [connections, deliveries] = await Promise.all([
      permitted(s, "partner.manage") || permitted(s, "release.prepare") ? listConnectionsSafe() : Promise.resolve([]),
      permitted(s, "delivery.read") ? releaseDeliveries(s.ctx, releaseId) : Promise.resolve([]),
    ]);
    return <DistributionPanel approved={approved} reviewStarted={!!review} releaseId={releaseId} releaseStatus={status} connections={connections} deliveries={deliveries.map((d) => ({ id:d.id, status:d.status, mode:d.mode, ackStatus:d.ackStatus, stale:d.stale, attemptCount:d.attemptCount, createdAt: d.createdAt.toISOString() }))} perms={[...s.ctx.scope.permissions]} prefs={p} />;
  }

  async function listConnectionsSafe() {
    if (!permitted(s, "partner.manage")) {
      const rows = await distributionTargets(s.ctx);
      return rows.map(row => ({ ...row, name: "", host: "", port: null, missing: [] as string[] }));
    }
    const rows = await listConnections(s.ctx);
    return rows.filter((c) => c.isActive).map((c) => ({ id: c.id, name: c.name, environment: c.environment, host: c.host, port: c.port, missing: c.missing }));
  }

  async function PromotionTab({ releaseId }: { releaseId: string }) {
    if (!permitted(s, "promotion.read")) return <EmptyState title={t("No access to promotion")} />;
    const campaigns = await prisma.promotionalCampaign.findMany({ where: { releaseId, organizationId: s.ctx.scope.organizationId }, orderBy: { createdAt: "desc" } });
    return campaigns.length === 0 ? <EmptyState title={t("No campaigns")} action={<Link className="btn" href="/promotion/campaigns">{t("Manage campaigns")}</Link>}>{t("Promotion campaigns are internal records; no advertising platform is contacted.")}</EmptyState> : (
      <table className="tbl rounded-lg border border-line"><thead><tr><th>{t("Campaign")}</th><th>{t("Platform")}</th><th>{t("Dates")}</th><th>{t("Status")}</th></tr></thead>
        <tbody>{campaigns.map((c) => <tr key={c.id} className="[&>td]:h-11"><td><Link className="link" href={`/promotion/campaigns?edit=${c.id}`}>{c.title}</Link></td><td>{c.platform}</td><td>{fmtDate(toIsoDate(c.startDate), p)} – {fmtDate(toIsoDate(c.endDate), p)}</td><td>{c.status.toLowerCase()}</td></tr>)}</tbody></table>
    );
  }

  async function HistoryTab({ releaseId }: { releaseId: string }) {
    if (!permitted(s, "delivery.read")) return <EmptyState title={t("No access to deliveries")} />;
    const rows = await releaseDeliveries(s.ctx, releaseId);
    return rows.length === 0 ? <EmptyState title={t("No deliveries yet")} /> : (
      <table className="tbl rounded-lg border border-line">
        <thead><tr><th>{t("Delivery")}</th><th>{t("Mode")}</th><th>{t("Status")}</th><th>{t("Created")}</th><th>{t("Finished")}</th></tr></thead>
        <tbody>{rows.map((d) => (
          <tr key={d.id} className="[&>td]:h-11">
            <td><Link className="link mono text-[12px]" href={`/deliveries/${d.id}`}>{d.id.slice(0, 8)}</Link></td><td>{d.mode === "TEST" ? t("Test") : t("Production")}</td>
            <td><DeliveryStatusPill status={d.status} ack={d.ackStatus} />{d.stale && <span className="ml-1 text-[12px] text-warning">{t("stale")}</span>}</td>
            <td>{fmtDate(d.createdAt, p, { time: true })}</td><td>{fmtDate(d.finishedAt, p, { time: true })}</td>
          </tr>
        ))}</tbody>
      </table>
    );
  }

  async function ActivityTab({ releaseId, trackIds }: { releaseId: string; trackIds: string[] }) {
    const deliveryIds = (await prisma.delivery.findMany({ where: { releaseId, release: releaseScopeWhere(s.ctx.scope) }, select: { id: true } })).map((d) => d.id);
    const logs = await prisma.auditLog.findMany({ where: { organizationId: s.ctx.scope.organizationId, resourceId: { in: [releaseId, ...trackIds, ...deliveryIds] } }, orderBy: { timestamp: "desc" }, take: 200 });
    const users = new Map((await prisma.user.findMany({ where: { id: { in: logs.map((l) => l.actorId).filter(Boolean) as string[] } }, select: { id: true, displayName: true } })).map((u) => [u.id, u.displayName]));
    return logs.length === 0 ? <EmptyState title={t("No activity")} /> : (
      <table className="tbl rounded-lg border border-line">
        <thead><tr><th>{t("Time")}</th><th>{t("User")}</th><th>{t("Action")}</th><th>{t("Change")}</th></tr></thead>
        <tbody>{logs.map((l) => (
          <tr key={l.eventId} className="[&>td]:h-10 align-top">
            <td className="whitespace-nowrap">{fmtDate(l.timestamp, p, { time: true })}</td><td>{l.actorId ? users.get(l.actorId) ?? "—" : t("system")}</td>
            <td className="mono text-[12px]">{l.action}</td>
            <td className="max-w-[560px] truncate text-[12px] text-ink-2" >{s.ctx.scope.isSuperAdmin && l.sanitizedAfter ? JSON.stringify(l.sanitizedAfter).slice(0, 160) : ""}</td>
          </tr>
        ))}</tbody>
      </table>
    );
  }
}
