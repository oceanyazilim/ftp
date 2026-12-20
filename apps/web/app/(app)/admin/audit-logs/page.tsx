import { listAuditLogs } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, Pagination, SearchBox } from "@/components/ui/table";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Audit logs") };
}

export default async function AuditPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("audit.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const page = await listAuditLogs(s.ctx, { ...pageParams(sp), action: sp.q, resourceType: sp.resourceType, result: sp.result });
  const rows = page.rows as { eventId: string; timestamp: Date; actorName: string; action: string; resourceType: string; resourceId: string | null; result: string; requestId: string | null; sanitizedBefore: unknown; sanitizedAfter: unknown }[];
  return (
    <div>
      <PageHeader title={t("Audit logs")} subtitle={t("Append-only. Credential values are never recorded. Retention is configurable (minimum 30 days).")} />
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <SearchBox placeholder={t("Action prefix, e.g. delivery.")} />
        <FilterSelect param="resourceType" label="Resource" options={["release", "track", "delivery", "partner_rule", "partner_connection", "user", "label", "artist", "rights_case", "financial_report", "organization", "role"].map((v) => ({ value: v, label: v.replace("_", " ") }))} />
        <FilterSelect param="result" label="Result" options={[{ value: "SUCCESS", label: "Success" }, { value: "FAILURE", label: "Failure" }, { value: "DENIED", label: "Denied" }]} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No audit events")} /></div> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl min-w-[1200px] text-[12.5px]">
            <thead><tr><th>{t("Time")}</th><th>{t("Actor")}</th><th>{t("Action")}</th><th>{t("Resource")}</th><th>{t("Result")}</th><th>{t("Before")}</th><th>{t("After")}</th><th>{t("Request")}</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.eventId} className="[&>td]:h-10 align-top">
                <td className="whitespace-nowrap">{fmtDate(r.timestamp, s.prefs, { time: true })}</td><td>{r.actorName}</td><td className="mono">{r.action}</td>
                <td><span className="text-ink-2">{r.resourceType}</span> <span className="mono text-[11px]">{r.resourceId?.slice(0, 8)}</span></td>
                <td className={r.result === "SUCCESS" ? "" : "text-error"}>{t(r.result.toLowerCase())}</td>
                <td className="max-w-[260px] truncate text-ink-2" title={JSON.stringify(r.sanitizedBefore)}>{r.sanitizedBefore ? JSON.stringify(r.sanitizedBefore).slice(0, 120) : ""}</td>
                <td className="max-w-[260px] truncate text-ink-2" title={JSON.stringify(r.sanitizedAfter)}>{r.sanitizedAfter ? JSON.stringify(r.sanitizedAfter).slice(0, 120) : ""}</td>
                <td className="mono text-[11px] text-ink-3">{r.requestId?.slice(0, 8)}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
