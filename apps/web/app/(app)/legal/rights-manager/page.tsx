import Link from "next/link";
import { Plus } from "lucide-react";
import { listRightsCases, rightsAnalytics } from "@ocean/services";
import { toIsoDate } from "@ocean/shared";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { FilterSelect, LinkTabs, Pagination } from "@/components/ui/table";
import { ACTIONS, CATEGORIES, PLATFORMS, STATUSES } from "@/features/legal/constants";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Rights issues") };
}

const label = (list: readonly (readonly [string, string])[], k: string) => list.find((x) => x[0] === k)?.[1] ?? k;

export default async function RightsManagerPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("rights.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const tab = sp.tab ?? "pending";
  const qs = (patch: Record<string, string | undefined>) => `?${new URLSearchParams(Object.entries({ ...sp, ...patch }).filter(([, v]) => v) as [string, string][]).toString()}`;
  const header = <PageHeader title={t("Rights issues")} actions={permitted(s, "rights.manage") && <Link className="btn btn-primary" href="/legal/cases/new"><Plus className="h-4 w-4" />{t("Record a case")}</Link>} />;
  const tabs = <LinkTabs active={tab} tabs={[{ key: "pending", label: t("Pending rights issues"), href: "?tab=pending" }, { key: "analytics", label: t("Analytics"), href: "?tab=analytics" }, { key: "assets", label: t("Assets"), href: "?tab=assets" }, { key: "resolved", label: t("Resolved cases"), href: "?tab=resolved" }]} />;

  if (tab === "analytics") {
    const a = await rightsAnalytics(s.ctx);
    const block = (title: string, rows: { k: string; n: number }[]) => (
      <div className="panel"><div className="panel-h">{title}</div><table className="tbl"><tbody>{rows.length ? rows.map((r) => <tr key={r.k} className="[&>td]:h-10"><td>{t(r.k)}</td><td className="text-right tabular-nums">{r.n}</td></tr>) : <tr><td className="text-ink-2">{t("No cases recorded")}</td></tr>}</tbody></table></div>
    );
    return <div>{header}{tabs}<div className="grid gap-5 lg:grid-cols-3">{block(t("By platform"), a.byPlatform.map((x) => ({ k: label(PLATFORMS, x.platform), n: x._count })))}{block(t("By category"), a.byCategory.map((x) => ({ k: label(CATEGORIES, x.category), n: x._count })))}{block(t("By status"), a.byStatus.map((x) => ({ k: label(STATUSES, x.status), n: x._count })))}</div></div>;
  }
  if (tab === "assets") {
    return <div>{header}{tabs}<div className="panel"><EmptyState title={t("No connected Rights Manager")}>{t("There is no direct platform Rights Manager API connection. Claimed assets appear here once cases are recorded manually or imported from an authorized export. Use the Pending tab to record a case.")}</EmptyState></div></div>;
  }

  const platform = sp.platform;
  const page = await listRightsCases(s.ctx, { tab: tab === "resolved" ? "resolved" : "pending", platform, category: sp.category, action: sp.action, status: sp.status, deadline: sp.deadline as "overdue" | "7d" | "30d" | undefined, ...pageParams(sp) });
  const rows = page.rows as { id: string; caseNumber: string; claimant: string; platform: string; category: string; action: string; status: string; responseDeadline: Date | null; receivedDate: Date; release: { id: string; title: string } | null; _count: { documents: number } }[];
  const today = new Date().toISOString().slice(0, 10);
  return (
    <div>
      {header}{tabs}
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        <Link href={qs({ platform: undefined })} className={`btn btn-sm ${!platform ? "border-primary text-primary" : ""}`}>{t("All platforms")}</Link>
        {PLATFORMS.map(([k, l]) => <Link key={k} href={qs({ platform: k })} className={`btn btn-sm ${platform === k ? "border-primary text-primary" : ""}`}>{t(l)}</Link>)}
      </div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <FilterSelect param="action" label="Action" options={ACTIONS.map(([k, l]) => ({ value: k, label: l }))} />
        <FilterSelect param="category" label="Category" options={CATEGORIES.map(([k, l]) => ({ value: k, label: l }))} />
        <FilterSelect param="deadline" label="Deadline" options={[{ value: "overdue", label: "Overdue" }, { value: "7d", label: "Next 7 days" }, { value: "30d", label: "Next 30 days" }]} />
        <FilterSelect param="status" label="Status" options={STATUSES.map(([k, l]) => ({ value: k, label: l }))} />
        <div className="flex-1" /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} />
      </div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={tab === "resolved" ? t("No resolved cases") : t("No pending rights issues")} /></div> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl min-w-[1000px]">
            <thead><tr><th>{t("Case")}</th><th>{t("Claimant")}</th><th>{t("Platform")}</th><th>{t("Category")}</th><th>{t("Release")}</th><th>{t("Action")}</th><th>{t("Deadline")}</th><th>{t("Status")}</th><th>{t("Evidence")}</th></tr></thead>
            <tbody>{rows.map((r) => {
              const d = toIsoDate(r.responseDeadline);
              return (
                <tr key={r.id}>
                  <td><Link className="link font-medium" href={`/legal/cases/${r.id}`}>{r.caseNumber}</Link><div className="text-[12px] text-ink-2">{t("Received {date}", { date: fmtDate(toIsoDate(r.receivedDate), s.prefs) })}</div></td>
                  <td className="max-w-[200px] truncate">{r.claimant || "—"}</td><td>{t(label(PLATFORMS, r.platform))}</td><td>{t(label(CATEGORIES, r.category))}</td>
                  <td className="max-w-[200px] truncate">{r.release ? <Link className="link" href={`/catalog/releases/${r.release.id}`}>{r.release.title}</Link> : "—"}</td>
                  <td>{t(label(ACTIONS, r.action))}</td>
                  <td className={d && d < today && tab !== "resolved" ? "font-medium text-error" : ""}>{fmtDate(d, s.prefs)}</td>
                  <td>{t(label(STATUSES, r.status))}</td><td className="text-right">{r._count.documents}</td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
