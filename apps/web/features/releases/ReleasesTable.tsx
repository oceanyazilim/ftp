"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, ChevronsUpDown, AlertCircle } from "lucide-react";
import { api } from "@/lib/client";
import { fmtDate, type FormatPrefs } from "@/lib/format";
import { Artwork, EmptyState } from "@/components/ui/primitives";
import { Modal, RowActions, useToast } from "@/components/ui/overlay";
import { useState, type CSSProperties } from "react";
import { DeliveryStatusPill, ReleaseStatus } from "@/components/ui/status";
import { useUrlParams } from "@/components/ui/table";
import { useT } from "@/components/shell/I18n";

export interface ReleaseRow {
  inReview?: boolean;
  id: string; releaseType: string; status: string; deliveryStatus: string; ackStatus: string; title: string; titleVersion: string; upc: string | null;
  catalogNumber: string; digitalReleaseDate: string | null; label: { id: string; name: string } | null; partner: { id: string; name: string } | null;
  artists: { id: string; displayName: string }[]; trackCount: number; lastDeliveryId: string | null; artworkAssetId: string | null; validationErrors: number | null;
}

export function SortTh({ label, sortKey, className, defaultSort = "updatedAt", style }: { label: string; sortKey?: string; className?: string; defaultSort?: string; style?: CSSProperties }) {
  const { sp, set } = useUrlParams();
  if (!sortKey) return <th className={className} style={style}>{label}</th>;
  const active = (sp.get("sort") ?? defaultSort) === sortKey;
  const dir = sp.get("dir") ?? "desc";
  return (
    <th className={className} style={style} aria-sort={active ? (dir === "asc" ? "ascending" : "descending") : undefined}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => set({ sort: sortKey, dir: active && dir === "desc" ? "asc" : "desc" })}>
        {label}{active ? (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </th>
  );
}

export function ReleasesTable({ rows, prefs, density, perms, emptyTitle }: { rows: ReleaseRow[]; prefs: FormatPrefs; density: string; perms: string[]; emptyTitle: string }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const can = (p: string) => perms.includes(p);
  const [toDelete, setToDelete] = useState<ReleaseRow | null>(null);
  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast("success", t(ok));
      router.refresh();
    } catch (e) {
      toast("error", t((e as Error).message));
    }
  };
  if (!rows.length) return <div className="panel"><EmptyState title={emptyTitle}>{t("Adjust the search or filters, or create a release.")}</EmptyState></div>;
  const thumb = density === "compact" ? 40 : 48;
  return (
    <div className={`panel overflow-x-auto density-${density}`}>
      <Modal open={!!toDelete} onOpenChange={(o) => !o && setToDelete(null)} title={t("Delete draft?")} width={460}
        footer={<><button className="btn" onClick={() => setToDelete(null)}>{t("Cancel")}</button><button className="btn btn-danger" onClick={async () => { const r = toDelete!; setToDelete(null); await act(() => api(`/api/releases/${r.id}`, { method: "DELETE" }), "Draft deleted"); }}>{t("Delete draft")}</button></>}>
        <p className="text-[13.5px] text-ink-2">{t("“{title}” will be deleted.", { title: toDelete?.title || t("Untitled release") })}</p>
      </Modal>
      <table className="tbl min-w-[980px]">
        <thead>
          <tr>
            <SortTh label={t("Title")} sortKey="title" />
            <th>{t("Number of tracks")}</th>
            <SortTh label={t("Release date")} sortKey="digitalReleaseDate" />
            <th>{t("UPC / Catalog number")}</th>
            <SortTh label={t("Release status")} sortKey="status" />
            <th>{t("Action")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const delivered = r.deliveryStatus === "UPLOADED" || r.deliveryStatus === "UPLOADING" || r.ackStatus !== "NOT_APPLICABLE";
            const inDelivery = r.deliveryStatus !== "NOT_PREPARED";
            return (
              <tr key={r.id}>
                <td className="max-w-[440px] !py-2.5">
                  <div className="flex items-center gap-3">
                    <Artwork src={r.artworkAssetId ? `/api/assets/release/${r.artworkAssetId}` : null} size={thumb} />
                    <div className="min-w-0">
                      <Link href={!r.inReview && can("release.update") && r.status !== "ARCHIVED" ? `/catalog/releases/${r.id}/edit` : `/catalog/releases/${r.id}`} className="block truncate font-medium text-ink hover:underline">
                        {r.title || <span className="text-ink-2">{t("Untitled release")}</span>}{r.titleVersion ? ` (${r.titleVersion})` : null}
                      </Link>
                      <div className="mt-1 flex items-center gap-1.5 text-[13px]">
                        {r.artists.slice(0, 2).map((a) => <span key={a.id} className="max-w-[150px] truncate rounded-[4px] border border-line px-1.5 leading-[19px]">{a.displayName}</span>)}
                        {r.artists.length > 2 && <span className="text-ink-2">+{r.artists.length - 2}</span>}
                        {r.artists.length === 0 && <span className="text-ink-3">{t("No artist yet")}</span>}
                      </div>
                    </div>
                  </div>
                </td>
                <td className="num">{r.trackCount}</td>
                <td className="num whitespace-nowrap">{r.digitalReleaseDate ? fmtDate(r.digitalReleaseDate, prefs) : <span className="text-faint">—</span>}</td>
                <td>
                  <div className="num">{r.upc ?? <span className="text-faint">—</span>}</div>
                  {r.catalogNumber ? <div className="text-[12.5px] text-ink-3">{r.catalogNumber}</div> : null}
                </td>
                <td>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {r.inReview ? <span className="pill bg-warning-bg text-warning">{t("In review")}</span> : inDelivery ? <DeliveryStatusPill status={r.deliveryStatus} ack={r.ackStatus} /> : <ReleaseStatus status={r.status} />}
                    {!r.inReview && !delivered && r.status !== "ARCHIVED" && <Link className="link text-xs" href={`/catalog/releases/${r.id}`}>{t("Review details")}</Link>}
                    {r.validationErrors ? <span className="inline-flex items-center gap-0.5 text-[12px] text-error" title={t("{count} validation errors", { count: r.validationErrors })}><AlertCircle className="h-3 w-3" />{r.validationErrors}</span> : null}
                  </div>
                </td>
                <td>
                  <RowActions actions={[
                    { label: t("View release"), href: `/catalog/releases/${r.id}` },
                    { label: t("Edit release"), href: `/catalog/releases/${r.id}/edit`, hidden: !can("release.update") || r.status === "ARCHIVED" },
                    { label: t("Duplicate release"), hidden: !can("release.create"), onSelect: () => act(async () => { const d = await api<{ id: string }>(`/api/releases/${r.id}/duplicate`, { method: "POST" }); router.push(`/catalog/releases/${d.id}/edit`); }, "Release duplicated (codes are not copied)") },
                    { label: t("Validate"), hidden: !can("release.validate"), onSelect: () => act(() => api(`/api/releases/${r.id}/validate`, { method: "POST" }), "Validation completed") },
                    { label: t("Prepare delivery"), href: `/catalog/releases/${r.id}?tab=distribution`, hidden: !can("release.prepare") },
                    { label: t("View delivery"), href: r.lastDeliveryId ? `/deliveries/${r.lastDeliveryId}` : undefined, hidden: !r.lastDeliveryId },
                    { label: r.status === "ARCHIVED" ? t("Restore from archive") : t("Archive"), hidden: !can("release.archive"), onSelect: () => act(() => api(`/api/releases/${r.id}/archive`, { body: { archived: r.status !== "ARCHIVED" } }), r.status === "ARCHIVED" ? "Restored" : "Archived") },
                    { label: t("Delete draft"), danger: true, hidden: !can("release.delete_draft") || delivered || !["DRAFT", "VALIDATION_FAILED"].includes(r.status), onSelect: () => setToDelete(r) },
                  ]} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
