import Link from "next/link";
import { notFound } from "next/navigation";
import { ExternalLink, Pencil } from "lucide-react";
import { COUNTRIES, countryName } from "@ocean/metadata";
import { isAppError, toIsoDate } from "@ocean/shared";
import {
  allLabels, artistAgreements, artistAnalytics, artistRoyalties, findArtistDuplicates, getArtistProfile, listArtistDiscography, listArtistTracks,
} from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtDate, fmtDuration, fmtMoney } from "@/lib/format";
import { translator } from "@/lib/i18n";
import { cookieT } from "@/lib/server/i18n";
import { Artwork, Banner, EmptyState, KeyValues, PageHeader, Section } from "@/components/ui/primitives";
import { DeliveryStatusPill, Pill, ReleaseStatus, RELEASE_TYPE_LABEL } from "@/components/ui/status";
import { LinkTabs } from "@/components/ui/table";
import { ArtistForm, PLATFORM_NAME, type DuplicateRow } from "@/features/catalog/ArtistForm";
import { ArtistAvatar, ArtistDuplicatesPanel, DealsUnavailable, NoDuplicates, StatusPill } from "@/features/catalog/ArtistsClient";
import { NoAccess, RoyaltiesPanel, StreamsPanel } from "@/features/catalog/EntityInsights";
import { slotOf, SLOT_BY_KEY } from "@/features/catalog/platform-links";
import { FileDropRefresh } from "@/features/releases/FileDropRefresh";

const TABS = ["overview", "discography", "tracks", "analytics", "royalties", "agreements"] as const;
type Tab = (typeof TABS)[number];

async function load(s: Awaited<ReturnType<typeof requirePage>>, artistId: string) {
  try { return await getArtistProfile(s.ctx, artistId); } catch (e) { if (isAppError(e) && (e.status === 404 || e.status === 403)) notFound(); throw e; }
}

export async function generateMetadata({ params }: { params: Promise<{ artistId: string }> }) {
  const t = await cookieT();
  const s = await requirePage("artist.read");
  const { artistId } = await params;
  try { const a = await getArtistProfile(s.ctx, artistId); return { title: `${a.displayName} · ${t("Artists")}` }; } catch { return { title: t("Artist") }; }
}

export default async function ArtistPage({ params, searchParams }: { params: Promise<{ artistId: string }>; searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("artist.read");
  const t = translator(s.prefs.locale);
  const { artistId } = await params;
  const sp = await searchParams;
  const tab: Tab = (TABS as readonly string[]).includes(sp.tab ?? "") ? (sp.tab as Tab) : "overview";
  const a = await load(s, artistId);
  const canManage = permitted(s, "artist.manage");
  const base = `/catalog/artists/${a.id}`;
  const typeLabel = t(a.artistType.charAt(0) + a.artistType.slice(1).toLowerCase());

  return (
    <div>
      <div className="mb-4 flex items-center gap-4">
        <ArtistAvatar id={a.id} name={a.displayName} hasImage={a.hasImage} size={56} />
        <div className="min-w-0 flex-1">
          <PageHeader title={a.displayName} subtitle={<span className="inline-flex flex-wrap items-center gap-2">{typeLabel}{a.country ? ` · ${countryName(a.country)}` : ""}{a.primaryLabel ? <> · <Link className="hover:underline" href={`/catalog/labels/${a.primaryLabel.id}`}>{a.primaryLabel.name}</Link></> : null} <StatusPill status={a.status} /></span>}
            actions={canManage && tab === "overview" && sp.edit !== "1" && <Link className="btn" href={`${base}?tab=overview&edit=1`}><Pencil className="h-4 w-4" />{t("Edit artist")}</Link>} />
        </div>
      </div>
      <LinkTabs active={tab} tabs={[
        { key: "overview", label: "Overview", href: base },
        { key: "discography", label: "Discography", href: `${base}?tab=discography`, count: a.releaseCount },
        { key: "tracks", label: "Tracks", href: `${base}?tab=tracks`, count: a.trackCount },
        { key: "analytics", label: "Analytics", href: `${base}?tab=analytics` },
        { key: "royalties", label: "Royalties", href: `${base}?tab=royalties` },
        { key: "agreements", label: "Agreements", href: `${base}?tab=agreements` },
      ]} />
      {tab === "overview" && <Overview s={s} a={a} edit={canManage && sp.edit === "1"} />}
      {tab === "discography" && <Discography s={s} artistId={a.id} />}
      {tab === "tracks" && <Tracks s={s} artistId={a.id} />}
      {tab === "analytics" && (permitted(s, "analytics.read")
        ? <StreamsPanel data={await artistAnalytics(s.ctx, a.id)} t={t} prefs={s.prefs} emptyHint={t("Analytics appear after streaming reports are imported. Rows are matched to this artist by track, release, or exact artist name.")} />
        : <NoAccess t={t} what="analytics" />)}
      {tab === "royalties" && <Royalties s={s} artistId={a.id} />}
      {tab === "agreements" && <Agreements s={s} artistId={a.id} />}
    </div>
  );
}

type S = Awaited<ReturnType<typeof requirePage>>;
type Profile = Awaited<ReturnType<typeof getArtistProfile>>;

async function Overview({ s, a, edit }: { s: S; a: Profile; edit: boolean }) {
  const t = translator(s.prefs.locale);
  const canManage = permitted(s, "artist.manage");
  const duplicates = JSON.parse(JSON.stringify(await findArtistDuplicates(s.ctx, a.id))) as DuplicateRow[];
  const safeUrl = (u: string | null) => (u && /^https:\/\//i.test(u) ? u : null);

  let editor = null;
  if (edit) {
    const labels = permitted(s, "label.read") ? (await allLabels(s.ctx)).filter((l) => l.status === "ACTIVE" || l.id === a.primaryLabelId).map((l) => ({ id: l.id, name: l.name })) : a.primaryLabel ? [a.primaryLabel] : [];
    editor = (
      <Section title={t("Edit artist")} actions={<Link className="link text-[12.5px]" href={`/catalog/artists/${a.id}`}>{t("Done")}</Link>}>
        <div className="mb-5"><FileDropRefresh purpose="artist-image" targetId={a.id} accept="image/jpeg,image/png" label={a.hasImage ? t("Replace artist image") : t("Upload artist image")} hint={t("JPEG or PNG, up to 20 MB.")} /></div>
        <ArtistForm
          artist={{ id: a.id, version: a.version, displayName: a.displayName, legalName: a.legalName ?? null, artistType: a.artistType, country: a.country, notes: a.notes, primaryLabelId: a.primaryLabelId, status: a.status, profiles: a.profiles }}
          canLegal={permitted(s, "artist.legal_name")} countries={COUNTRIES.map((c) => ({ code: c, name: countryName(c) }))} labels={labels} />
      </Section>
    );
  }

  return (
    <div className="grid gap-5 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="space-y-5">
        {editor ?? (
          <>
            <Section title={t("Artist details")}>
              <KeyValues cols={2} items={[
                [t("Artist ID"), <span key="id" className="mono" title={a.id}>{a.id}</span>],
                [t("Status"), <StatusPill key="st" status={a.status} />],
                [t("Primary label"), a.primaryLabel ? <Link key="pl" className="link" href={`/catalog/labels/${a.primaryLabel.id}`}>{a.primaryLabel.name}</Link> : null],
                [t("Country"), a.country ? countryName(a.country) : null],
                [t("Artist type"), t(a.artistType.charAt(0) + a.artistType.slice(1).toLowerCase())],
                ...(a.legalName !== undefined ? [[t("Legal name"), a.legalName] as [string, string | null]] : []),
                [t("Active deals"), <DealsUnavailable key="deals" />],
                [t("Created"), fmtDate(a.createdAt, s.prefs)],
                [t("Last updated"), fmtDate(a.updatedAt, s.prefs, { time: true })],
              ]} />
            </Section>
            <Section title={t("Platform links")}>
              {a.profiles.length === 0 ? <div className="text-[13px] text-ink-3">{t("No platform profiles stored.")}</div> : (
                <ul className="divide-y divide-line-soft">
                  {a.profiles.map((p) => {
                    const slot = slotOf(p);
                    const name = slot ? SLOT_BY_KEY[slot].name : p.platform === "OTHER" ? (p.label || t("Other")) : (PLATFORM_NAME[p.platform] ?? p.platform);
                    const url = safeUrl(p.url);
                    return (
                      <li key={p.id} className="flex min-h-[44px] items-center gap-3 py-1.5 text-[13.5px]">
                        <span className="w-[120px] shrink-0 text-ink-2">{name}</span>
                        <span className="mono min-w-0 flex-1 truncate" title={p.identifier}>{p.identifier}</span>
                        {url && <a className="btn btn-sm btn-ghost" href={url} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-3.5 w-3.5" />{t("Open")}</a>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </Section>
            <Section title={t("Internal notes")}>
              {a.notes ? <div className="whitespace-pre-wrap text-[13.5px]">{a.notes}</div> : <div className="text-[13px] text-ink-3">{t("No notes.")}</div>}
            </Section>
          </>
        )}
      </div>
      <div>
        <Section title={<span id="duplicates">{t("Possible duplicates")}{duplicates.length > 0 && <span className="ml-1.5 text-ink-3">{duplicates.length}</span>}</span>}>
          {duplicates.length === 0 ? <NoDuplicates /> : <ArtistDuplicatesPanel artistId={a.id} artistName={a.displayName} rows={duplicates} canManage={canManage} />}
        </Section>
      </div>
    </div>
  );
}

function Truncated({ s, shown, total }: { s: S; shown: number; total: number }) {
  if (total <= shown) return null;
  const t = translator(s.prefs.locale);
  return <div className="mt-2 text-[12.5px] text-ink-3">{t("Showing the first {shown} of {total}.", { shown, total })}</div>;
}

async function Discography({ s, artistId }: { s: S; artistId: string }) {
  const t = translator(s.prefs.locale);
  const d = await listArtistDiscography(s.ctx, artistId);
  if (!d.rows.length) return <div className="panel"><EmptyState title={t("No releases")}>{t("This artist is not credited on any release you can access.")}</EmptyState></div>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line density-standard">
        <table className="tbl min-w-[900px]">
          <thead><tr><th style={{ width: 64 }}><span className="sr-only">{t("Artwork")}</span></th><th>{t("Release")}</th><th>{t("Role")}</th><th>{t("Label")}</th><th>{t("Release date")}</th><th>{t("Status")}</th><th>{t("Delivery")}</th></tr></thead>
          <tbody>{d.rows.map((r) => (
            <tr key={r.id}>
              <td><Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={44} /></td>
              <td className="max-w-[320px]">
                <Link className="link block truncate font-medium" href={`/catalog/releases/${r.id}/edit`}>{r.title || t("Untitled")}{r.titleVersion ? ` (${r.titleVersion})` : ""}</Link>
                <div className="truncate text-[12px] text-ink-2">{t(RELEASE_TYPE_LABEL[r.releaseType] ?? r.releaseType)} · {t("{count} tracks", { count: r.trackCount })}{r.upc ? <> · <span className="mono">{r.upc}</span></> : null}</div>
              </td>
              <td>{r.roles.map((x) => <Pill key={x}>{x === "PRIMARY" ? t("Primary") : t("Featuring")}</Pill>)}</td>
              <td>{r.label ? <Link className="hover:underline" href={`/catalog/labels/${r.label.id}`}>{r.label.name}</Link> : <span className="text-faint">—</span>}</td>
              <td>{fmtDate(toIsoDate(r.digitalReleaseDate), s.prefs)}</td>
              <td><ReleaseStatus status={r.status} /></td>
              <td><DeliveryStatusPill status={r.deliveryStatus} ack={r.ackStatus} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Truncated s={s} shown={d.rows.length} total={d.total} />
    </>
  );
}

async function Tracks({ s, artistId }: { s: S; artistId: string }) {
  const t = translator(s.prefs.locale);
  const d = await listArtistTracks(s.ctx, artistId);
  if (!d.rows.length) return <div className="panel"><EmptyState title={t("No tracks")}>{t("This artist is not credited on any track you can access.")}</EmptyState></div>;
  return (
    <>
      <div className="overflow-x-auto rounded-lg border border-line density-standard">
        <table className="tbl min-w-[860px]">
          <thead><tr><th>{t("Track")}</th><th>{t("ISRC")}</th><th>{t("Role")}</th><th>{t("Release")}</th><th className="text-right">{t("Duration")}</th></tr></thead>
          <tbody>{d.rows.map((tr) => (
            <tr key={tr.id}>
              <td className="max-w-[320px] truncate font-medium">{tr.title || t("Untitled")}{tr.titleVersion ? ` (${tr.titleVersion})` : ""}</td>
              <td>{tr.isrc ? <span className="mono">{tr.isrc}</span> : <span className="text-faint">—</span>}</td>
              <td>{tr.roles.map((x) => <Pill key={x}>{x === "PRIMARY" ? t("Primary") : x === "FEATURING" ? t("Featuring") : t(x.charAt(0) + x.slice(1).toLowerCase())}</Pill>)}</td>
              <td className="max-w-[280px] truncate"><Link className="link" href={`/catalog/releases/${tr.releaseId}/edit`}>{tr.release.title || t("Untitled")}</Link>{tr.release.label ? <span className="text-[12px] text-ink-2"> · {tr.release.label.name}</span> : null}</td>
              <td className="num text-right">{fmtDuration(tr.durationMs)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <Truncated s={s} shown={d.rows.length} total={d.total} />
    </>
  );
}

async function Royalties({ s, artistId }: { s: S; artistId: string }) {
  const t = translator(s.prefs.locale);
  if (!permitted(s, "finance.read")) return <NoAccess t={t} what="royalties" />;
  const r = await artistRoyalties(s.ctx, artistId);
  return (
    <div className="space-y-5">
      <RoyaltiesPanel data={r.summary} t={t} prefs={s.prefs} emptyHint={t("Royalties appear after financial reports are imported. Rows are matched to this artist by track, release, or exact artist name.")} />
      {r.statements.length > 0 && (
        <Section title={t("Royalty statements")} actions={<Link className="link text-[12.5px]" href="/finance/statements">{t("All statements")}</Link>}>
          <table className="tbl"><thead><tr><th>{t("Period")}</th><th>{t("Recipient")}</th><th className="text-right">{t("Net")}</th><th>{t("Status")}</th></tr></thead>
            <tbody>{r.statements.map((x) => (
              <tr key={x.id} className="[&>td]:h-12"><td>{fmtDate(toIsoDate(x.periodStart), s.prefs)} – {fmtDate(toIsoDate(x.periodEnd), s.prefs)}</td><td>{x.recipientName}</td><td className="num text-right">{fmtMoney(x.netAmount, x.currency, s.prefs)}</td><td><Pill>{t(x.status.charAt(0) + x.status.slice(1).toLowerCase())}</Pill></td></tr>
            ))}</tbody></table>
        </Section>
      )}
    </div>
  );
}

async function Agreements({ s, artistId }: { s: S; artistId: string }) {
  const t = translator(s.prefs.locale);
  const canDocs = permitted(s, "documents.read");
  const canSplits = permitted(s, "finance.read");
  const r = await artistAgreements(s.ctx, artistId, { documents: canDocs, splits: canSplits });
  return (
    <div className="space-y-5">
      <Banner tone="info" title={t("Deals are not available yet")}>{t("Artist deals will be managed here in a later release. Until then, contracts are stored as documents and revenue splits.")}</Banner>
      <Section title={t("Contracts and documents")}>
        {!canDocs ? <div className="text-[13px] text-ink-3">{t("You do not have access to documents.")}</div>
          : !r.documents?.length ? <EmptyState title={t("No documents linked to this artist")} />
          : (
            <table className="tbl"><thead><tr><th>{t("Title")}</th><th>{t("Category")}</th><th>{t("Effective")}</th><th>{t("Expires")}</th></tr></thead>
              <tbody>{r.documents.map((d) => (
                <tr key={d.id} className="[&>td]:h-12"><td><a className="link" href={`/api/assets/legal/${d.id}?download=1`}>{d.title}</a><div className="text-[12px] text-ink-3">{d.originalFilename}</div></td><td><Pill>{t(d.category.charAt(0) + d.category.slice(1).toLowerCase().replace(/_/g, " "))}</Pill></td><td>{fmtDate(toIsoDate(d.effectiveDate), s.prefs)}</td><td>{fmtDate(toIsoDate(d.expiryDate), s.prefs)}</td></tr>
              ))}</tbody></table>
          )}
      </Section>
      <Section title={t("Revenue splits")} actions={canSplits && <Link className="link text-[12.5px]" href="/finance/splits">{t("All revenue splits")}</Link>}>
        {!canSplits ? <div className="text-[13px] text-ink-3">{t("You do not have access to financial data.")}</div>
          : !r.splits?.length ? <EmptyState title={t("This artist is not a recipient in any revenue split")} />
          : (
            <table className="tbl"><thead><tr><th>{t("Scope")}</th><th className="text-right">{t("Share")}</th><th>{t("Effective")}</th><th>{t("Contract")}</th><th>{t("Status")}</th></tr></thead>
              <tbody>{r.splits.map((m) => (
                <tr key={m.id} className="[&>td]:h-12">
                  <td>{t(m.split.level.charAt(0) + m.split.level.slice(1).toLowerCase())}{m.split.label ? ` · ${m.split.label.name}` : ""}{m.split.release ? ` · ${m.split.release.title}` : ""}</td>
                  <td className="num text-right">{Number(m.percentage).toLocaleString(undefined, { maximumFractionDigits: 4 })}%</td>
                  <td>{fmtDate(toIsoDate(m.split.effectiveFrom), s.prefs)}{m.split.effectiveTo ? ` – ${fmtDate(toIsoDate(m.split.effectiveTo), s.prefs)}` : ""}</td>
                  <td>{m.split.contractReference || <span className="text-faint">—</span>}</td>
                  <td><Pill>{t(m.split.status.charAt(0) + m.split.status.slice(1).toLowerCase())}</Pill></td>
                </tr>
              ))}</tbody></table>
          )}
      </Section>
    </div>
  );
}
