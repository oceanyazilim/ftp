import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@ocean/database";
import { COUNTRIES, countryName, GENRES } from "@ocean/metadata";
import { isAppError, toIsoDate } from "@ocean/shared";
import {
  getLabel, labelAnalytics, labelRoyalties, labelSplits, labelSummary, listLabelArtists, listLabelDeliveries, listLabelReleases, listLabelTracks,
} from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtDate, fmtDuration, fmtNumber } from "@/lib/format";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { Artwork, Banner, EmptyState, KeyValues, PageHeader, Section, Stat } from "@/components/ui/primitives";
import { AckPill, DeliveryStatusPill, Pill, ReleaseStatus, RELEASE_TYPE_LABEL } from "@/components/ui/status";
import { LinkTabs } from "@/components/ui/table";
import { LabelForm } from "@/features/catalog/LabelForm";
import { LabelLogo } from "@/features/catalog/LabelsClient";
import { ArtistAvatar, StatusPill } from "@/features/catalog/ArtistsClient";
import { NoAccess, RoyaltiesPanel, StreamsPanel } from "@/features/catalog/EntityInsights";
import { FileDropRefresh } from "@/features/releases/FileDropRefresh";

const TABS = ["overview", "artists", "releases", "tracks", "distribution", "analytics", "royalties"] as const;
type Tab = (typeof TABS)[number];
type S = Awaited<ReturnType<typeof requirePage>>;

export async function generateMetadata({ params }: { params: Promise<{ labelId: string }> }) {
  const t = await cookieT();
  const s = await requirePage("label.read");
  const { labelId } = await params;
  try { const l = await getLabel(s.ctx, labelId); return { title: `${l.name} · ${t("Labels")}` }; } catch { return { title: t("Label") }; }
}

export default async function LabelPage({ params, searchParams }: { params: Promise<{ labelId: string }>; searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("label.read");
  const t = translator(s.prefs.locale);
  const { labelId } = await params;
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "overview";
  let l;
  try { l = await getLabel(s.ctx, labelId); } catch (e) { if (isAppError(e) && (e.status === 404 || e.status === 403)) notFound(); throw e; }
  const counts = await labelSummary(s.ctx, l.id);
  const base = `/catalog/labels/${l.id}`;
  return (
    <div>
      <div className="mb-4 flex items-center gap-4">
        <LabelLogo id={l.id} name={l.name} hasLogo={!!l.logoKey} size={56} />
        <div className="min-w-0 flex-1">
          <PageHeader title={l.name} subtitle={<span className="inline-flex flex-wrap items-center gap-2">{l.code ? <span className="mono">{l.code}</span> : null}{l.code ? " · " : ""}{s.organization.name} <StatusPill status={l.status} /></span>} />
        </div>
      </div>
      <LinkTabs active={tab} tabs={[
        { key: "overview", label: "Overview", href: base },
        { key: "artists", label: "Artists", href: `${base}?tab=artists`, count: counts.artists },
        { key: "releases", label: "Releases", href: `${base}?tab=releases`, count: counts.releases },
        { key: "tracks", label: "Tracks", href: `${base}?tab=tracks`, count: counts.tracks },
        { key: "distribution", label: "Distribution", href: `${base}?tab=distribution` },
        { key: "analytics", label: "Analytics", href: `${base}?tab=analytics` },
        { key: "royalties", label: "Royalties", href: `${base}?tab=royalties` },
      ]} />
      {tab === "overview" && <Overview s={s} l={l} counts={counts} />}
      {tab === "artists" && <Artists s={s} labelId={l.id} />}
      {tab === "releases" && <Releases s={s} labelId={l.id} />}
      {tab === "tracks" && <Tracks s={s} labelId={l.id} />}
      {tab === "distribution" && <Distribution s={s} labelId={l.id} />}
      {tab === "analytics" && (permitted(s, "analytics.read")
        ? <StreamsPanel data={await labelAnalytics(s.ctx, l.id)} t={t} prefs={s.prefs} emptyHint={t("Analytics appear after streaming reports are imported and matched to this label or its releases.")} />
        : <NoAccess t={t} what="analytics" />)}
      {tab === "royalties" && (permitted(s, "finance.read")
        ? <RoyaltiesPanel data={await labelRoyalties(s.ctx, l.id)} t={t} prefs={s.prefs} emptyHint={t("Royalties appear after financial reports are imported and matched to this label or its releases.")} />
        : <NoAccess t={t} what="royalties" />)}
    </div>
  );
}

function Truncated({ s, shown, total, href }: { s: S; shown: number; total: number; href?: string }) {
  if (total <= shown) return null;
  const t = translator(s.prefs.locale);
  return <div className="mt-2 text-[12.5px] text-ink-3">{t("Showing the first {shown} of {total}.", { shown, total })}{href && <> <Link className="link" href={href}>{t("View all")}</Link></>}</div>;
}

async function Overview({ s, l, counts }: { s: S; l: Awaited<ReturnType<typeof getLabel>>; counts: { artists: number; releases: number; tracks: number } }) {
  const t = translator(s.prefs.locale);
  const canManage = permitted(s, "label.manage");
  const canSplits = permitted(s, "finance.read");
  const [partners, splits] = await Promise.all([
    canManage && s.ctx.scope.isSuperAdmin ? prisma.distributionPartner.findMany({ select: { id: true, name: true }, orderBy: { name: "asc" } }) : Promise.resolve([]),
    canSplits ? labelSplits(s.ctx, l.id) : Promise.resolve(null),
  ]);
  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <Section title={t("Label details")}>
        {canManage ? (
          <>
            <div className="mb-5"><FileDropRefresh purpose="label-logo" targetId={l.id} accept="image/jpeg,image/png" label={l.logoKey ? t("Replace logo") : t("Upload logo")} /></div>
            <LabelForm label={{ ...l, createdAt: l.createdAt.toISOString() }} genres={GENRES} partners={s.ctx.scope.isSuperAdmin ? partners : []} countries={COUNTRIES.map((c) => ({ code: c, name: countryName(c) }))} organizationName={s.organization.name} prefs={s.prefs} canViewSplits={canSplits} />
          </>
        ) : (
          <KeyValues items={[
            [t("Label name"), l.name],
            [t("Internal identifier"), l.code ? <span key="c" className="mono">{l.code}</span> : null],
            [t("Display name"), l.displayName],
            [t("Parent organization"), s.organization.name],
            [t("Status"), <StatusPill key="st" status={l.status} />],
            [t("Contact name"), l.contactName],
            [t("Contact email"), l.contactEmail],
            [t("Contact phone"), l.contactPhone],
            [t("Created date"), fmtDate(l.createdAt, s.prefs)],
          ]} />
        )}
      </Section>
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3">
          <Stat label={t("Artists")} value={fmtNumber(counts.artists, s.prefs)} href={`/catalog/labels/${l.id}?tab=artists`} />
          <Stat label={t("Releases")} value={fmtNumber(counts.releases, s.prefs)} href={`/catalog/labels/${l.id}?tab=releases`} />
          <Stat label={t("Tracks")} value={fmtNumber(counts.tracks, s.prefs)} href={`/catalog/labels/${l.id}?tab=tracks`} />
        </div>
        <Section title={t("Default royalty configuration")} actions={canSplits && <Link className="link text-[12.5px]" href="/finance/splits?level=LABEL">{t("Manage in Finance")}</Link>}>
          {splits === null ? <div className="text-[13px] text-ink-3">{t("You do not have access to financial data.")}</div>
            : splits.length === 0 ? <div className="text-[13px] text-ink-3">{t("No label-level revenue split is configured for this label.")}</div>
            : (
              <ul className="divide-y divide-line-soft">
                {splits.map((sp) => (
                  <li key={sp.id} className="py-2 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span>{t("Revision {n}", { n: sp.revision })} · {fmtDate(toIsoDate(sp.effectiveFrom), s.prefs)}{sp.effectiveTo ? ` – ${fmtDate(toIsoDate(sp.effectiveTo), s.prefs)}` : ""}</span>
                      <Pill>{t(sp.status.charAt(0) + sp.status.slice(1).toLowerCase())}</Pill>
                    </div>
                    <div className="mt-0.5 text-[12px] text-ink-2">{sp.members.map((m) => `${m.recipientName} ${Number(m.percentage).toLocaleString(undefined, { maximumFractionDigits: 4 })}%`).join(" · ") || "—"}</div>
                  </li>
                ))}
              </ul>
            )}
        </Section>
      </div>
    </div>
  );
}

async function Artists({ s, labelId }: { s: S; labelId: string }) {
  const t = translator(s.prefs.locale);
  if (!permitted(s, "artist.read")) return <div className="panel"><EmptyState title={t("You do not have access to artists.")} /></div>;
  const d = await listLabelArtists(s.ctx, labelId);
  if (!d.rows.length) return <div className="panel"><EmptyState title={t("No artists")}>{t("Artists appear here when this is their primary label or when they are credited on the label's releases.")}</EmptyState></div>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line density-standard">
        <table className="tbl min-w-[760px]">
          <thead><tr><th style={{ width: 56 }}><span className="sr-only">{t("Artist image")}</span></th><th>{t("Artist name")}</th><th>{t("Relation")}</th><th className="text-right">{t("Releases")}</th><th className="text-right">{t("Tracks")}</th><th>{t("Status")}</th></tr></thead>
          <tbody>{d.rows.map((a) => (
            <tr key={a.id}>
              <td><ArtistAvatar id={a.id} name={a.displayName} hasImage={a.hasImage} /></td>
              <td><Link className="link font-medium" href={`/catalog/artists/${a.id}`}>{a.displayName}</Link>{a.country && <div className="text-[12px] text-ink-2">{countryName(a.country)}</div>}</td>
              <td>{a.isPrimary ? <Pill tone="neutral">{t("Primary label")}</Pill> : <span className="text-[13px] text-ink-2">{t("Credited on releases")}</span>}</td>
              <td className="num text-right">{fmtNumber(a.releases, s.prefs)}</td>
              <td className="num text-right">{fmtNumber(a.tracks, s.prefs)}</td>
              <td><StatusPill status={a.status} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Truncated s={s} shown={d.rows.length} total={d.total} href={`/catalog/artists?labelId=${labelId}`} />
    </>
  );
}

async function Releases({ s, labelId }: { s: S; labelId: string }) {
  const t = translator(s.prefs.locale);
  const d = await listLabelReleases(s.ctx, labelId);
  if (!d.rows.length) return <div className="panel"><EmptyState title={t("No releases")} /></div>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line density-standard">
        <table className="tbl min-w-[900px]">
          <thead><tr><th style={{ width: 64 }}><span className="sr-only">{t("Artwork")}</span></th><th>{t("Release")}</th><th>{t("Artists")}</th><th>{t("Release date")}</th><th>{t("Status")}</th><th>{t("Delivery")}</th></tr></thead>
          <tbody>{d.rows.map((r) => (
            <tr key={r.id}>
              <td><Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={44} /></td>
              <td className="max-w-[320px]">
                <Link className="link block truncate font-medium" href={`/catalog/releases/${r.id}/edit`}>{r.title || t("Untitled")}{r.titleVersion ? ` (${r.titleVersion})` : ""}</Link>
                <div className="truncate text-[12px] text-ink-2">{t(RELEASE_TYPE_LABEL[r.releaseType] ?? r.releaseType)} · {t("{count} tracks", { count: r.trackCount })}{r.upc ? <> · <span className="mono">{r.upc}</span></> : null}</div>
              </td>
              <td className="max-w-[260px] truncate">{r.artists.length ? r.artists.map((a, i) => <span key={a.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/catalog/artists/${a.id}`}>{a.displayName}</Link></span>) : <span className="text-faint">—</span>}</td>
              <td>{fmtDate(toIsoDate(r.digitalReleaseDate), s.prefs)}</td>
              <td><ReleaseStatus status={r.status} /></td>
              <td><DeliveryStatusPill status={r.deliveryStatus} ack={r.ackStatus} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Truncated s={s} shown={d.rows.length} total={d.total} href={`/catalog/releases?labelId=${labelId}`} />
    </>
  );
}

async function Tracks({ s, labelId }: { s: S; labelId: string }) {
  const t = translator(s.prefs.locale);
  const d = await listLabelTracks(s.ctx, labelId);
  if (!d.rows.length) return <div className="panel"><EmptyState title={t("No tracks")} /></div>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line density-standard">
        <table className="tbl min-w-[860px]">
          <thead><tr><th>{t("Track")}</th><th>{t("Artists")}</th><th>{t("ISRC")}</th><th>{t("Release")}</th><th className="text-right">{t("Duration")}</th></tr></thead>
          <tbody>{d.rows.map((tr) => (
            <tr key={tr.id}>
              <td className="max-w-[300px] truncate font-medium">{tr.title || t("Untitled")}{tr.titleVersion ? ` (${tr.titleVersion})` : ""}</td>
              <td className="max-w-[240px] truncate">{tr.artists.length ? tr.artists.map((a, i) => <span key={a.id}>{i > 0 && ", "}<Link className="hover:underline" href={`/catalog/artists/${a.id}`}>{a.displayName}</Link></span>) : <span className="text-faint">—</span>}</td>
              <td>{tr.isrc ? <span className="mono">{tr.isrc}</span> : <span className="text-faint">—</span>}</td>
              <td className="max-w-[260px] truncate"><Link className="link" href={`/catalog/releases/${tr.releaseId}/edit`}>{tr.release.title || t("Untitled")}</Link></td>
              <td className="num text-right">{fmtDuration(tr.durationMs)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Truncated s={s} shown={d.rows.length} total={d.total} />
    </>
  );
}

async function Distribution({ s, labelId }: { s: S; labelId: string }) {
  const t = translator(s.prefs.locale);
  if (!permitted(s, "delivery.read")) return <NoAccess t={t} what="deliveries" />;
  const d = await listLabelDeliveries(s.ctx, labelId);
  return (
    <div className="space-y-3">
      <Banner tone="info">{t("Acceptance does not confirm store publication.")}</Banner>
      {!d.rows.length ? <div className="panel"><EmptyState title={t("No deliveries yet")}>{t("Deliveries of this label's releases will appear here.")}</EmptyState></div> : (
        <>
          <div className="overflow-x-auto rounded-lg border border-line density-standard">
            <table className="tbl min-w-[900px]">
              <thead><tr><th>{t("Release")}</th><th>{t("Delivery status")}</th><th>{t("Acknowledgement")}</th><th>{t("Created")}</th><th>{t("Finished")}</th></tr></thead>
              <tbody>{d.rows.map((x) => (
                <tr key={x.id}>
                  <td className="max-w-[300px]">
                    <Link className="link block truncate font-medium" href={`/deliveries/${x.id}`}>{x.release.title || t("Untitled")}</Link>
                    <div className="truncate text-[12px] text-ink-2">{x.release.upc ? <span className="mono">{x.release.upc}</span> : null}{x.isRedelivery ? ` · ${t("Redelivery")}` : ""}{x.errorSummary ? ` · ${x.errorSummary}` : ""}</div>
                  </td>
                  
                  <td><DeliveryStatusPill status={x.status} /></td>
                  <td><AckPill ack={x.ackStatus} /></td>
                  <td>{fmtDate(x.createdAt, s.prefs, { time: true })}</td>
                  <td>{x.finishedAt ? fmtDate(x.finishedAt, s.prefs, { time: true }) : <span className="text-faint">—</span>}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          <Truncated s={s} shown={d.rows.length} total={d.total} />
        </>
      )}
    </div>
  );
}
