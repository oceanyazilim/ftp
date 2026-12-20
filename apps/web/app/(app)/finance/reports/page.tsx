import Decimal from "decimal.js";
import { Check, CircleX, Loader2 } from "lucide-react";
import { prisma } from "@ocean/database";
import { listReports } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { Pagination } from "@/components/ui/table";
import { ReportRowActions } from "@/features/finance/FinanceClients";
import { ReportWizard } from "@/features/finance/ReportWizard";
import Link from "next/link";
import { cookieT } from "@/lib/server/i18n";
import { translator, type Translate } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Financial reports") };
}

/** "Rapor tipi" column (Believe wording), by the wizard option the report was created from. */
const SCOPE: Record<string, string> = {
  allCatalog: "Single report on the full catalog", atLeastLabel: "Single report on labels", atLeastArtist: "Single report on artists", atLeastRelease: "Single report on albums",
  atLeastTrack: "Single report on tracks", atLeastStore: "Single report on platforms", atLeastCountry: "Single report on countries",
  perLabels: "Per label", perArtists: "Per artist", perReleases: "Per album", perStores: "Per store", perCountries: "Per country",
};
/** Reports created before the scope was stored. */
const LEGACY: Record<string, string> = { FULL_CATALOG: "Single report on the full catalog", PER_LABEL: "Per label", PER_ARTIST: "Per artist", PER_RELEASE: "Per album", PER_TRACK: "Per track", PER_STORE: "Per store", PER_TERRITORY: "Per country", CUSTOM: "Custom" };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

type Row = {
  id: string; kind: string; reportType: string; periodStart: Date; periodEnd: Date; currency: string | null; totalNet: { toString(): string } | null; createdAt: Date; status: string;
  originalKey: string | null; generatedKey: string | null; params: { totals?: Record<string, string>; scope?: string | null; labelId?: string | null } | null;
};

function reportType(r: Row) {
  if (r.kind === "IMPORTED") return "Imported statement";
  if (r.params?.scope && SCOPE[r.params.scope]) return SCOPE[r.params.scope]!;
  if (r.reportType === "FULL_CATALOG" && r.params?.labelId) return "Single report on labels";
  return LEGACY[r.reportType] ?? r.reportType;
}

function period(r: Row, t: Translate) {
  const m = (d: Date) => `${t(MONTHS[d.getUTCMonth()]!)} ${d.getUTCFullYear()}`;
  const same = r.periodStart.getUTCFullYear() === r.periodEnd.getUTCFullYear() && r.periodStart.getUTCMonth() === r.periodEnd.getUTCMonth();
  return same ? m(r.periodStart) : t("From {from} To {to}", { from: m(r.periodStart), to: m(r.periodEnd) });
}

function symbol(currency: string) {
  try { return new Intl.NumberFormat("en", { style: "currency", currency, currencyDisplay: "narrowSymbol" }).formatToParts(0).find((p) => p.type === "currency")?.value ?? currency; } catch { return currency; }
}

/** "1 788.37 €" */
function money(amount: string, currency: string) {
  const v = new Decimal(amount).toFixed(2);
  const [i, f] = v.replace("-", "").split(".");
  return `${v.startsWith("-") ? "-" : ""}${i!.replace(/\B(?=(\d{3})+(?!\d))/g, " ")}.${f} ${symbol(currency)}`;
}

function created(d: Date, timeZone: string) {
  const part = (o: Intl.DateTimeFormatOptions) => { try { return new Intl.DateTimeFormat("en-US", { ...o, timeZone }).format(d); } catch { return new Intl.DateTimeFormat("en-US", { ...o, timeZone: "UTC" }).format(d); } };
  return [part({ month: "2-digit", day: "2-digit", year: "numeric" }), part({ hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23" })];
}

const TH = "h-[40px] bg-subtle pb-2 pl-[10px] pr-2 pt-2 text-left text-[11px] font-bold text-ink-2 whitespace-nowrap";
const TD = "h-[51px] border-t border-line pb-2 pl-[10px] pr-2 pt-2 align-middle text-[12px] text-ink";
const H5 = "pb-[5px] text-[14px] font-medium uppercase text-ink";

export default async function ReportsPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("finance.read");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const [page, hasData] = await Promise.all([
    listReports(s.ctx, pageParams(sp)),
    prisma.financialReportRow.count({ where: { organizationId: s.organization.id } }).then((n) => n > 0),
  ]);
  const rows = page.rows as Row[];
  const canArchive = permitted(s, "finance.import");
  return (
    <div className="space-y-8">
      <div>
        <div className="flex items-baseline justify-between">
          <h5 className={H5}>{t("Available reports")}</h5>
          {permitted(s, "finance.import") && <Link className="link text-[12px]" href="/finance/import">{t("Import reports")}</Link>}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[900px] border-collapse">
            <thead><tr><th className={TH}>{t("Period")}</th><th className={TH}>{t("Report type")}</th><th className={TH}>{t("Royalty total amount")}</th><th className={TH}>{t("Generated on")}</th><th className={TH}>{t("Status")}</th><th className={TH}>{t("Report actions")}</th></tr></thead>
            <tbody>
              {rows.length === 0 && <tr><td className={`${TD} text-ink-2`} colSpan={6}>{t("No financial reports")}</td></tr>}
              {rows.map((r) => {
                const [date, time] = created(r.createdAt, s.prefs.timezone);
                const totals = r.totalNet && r.currency ? { [r.currency]: r.totalNet.toString() } : r.params?.totals ?? {};
                return (
                  <tr key={r.id}>
                    <td className={TD}>{period(r, t)}</td>
                    <td className={TD}>{t(reportType(r))}</td>
                    <td className={`${TD} whitespace-nowrap`}>{Object.keys(totals).length ? Object.entries(totals).map(([c, v]) => <div key={c}>{money(v, c)}</div>) : "—"}</td>
                    <td className={`${TD} whitespace-nowrap`}>{date}<br />{time}</td>
                    <td className={TD}>
                      {r.status === "READY" ? <Check className="h-3.5 w-3.5" aria-label={t("ready")} />
                        : r.status === "PROCESSING" ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-label={t("processing")} />
                        : r.status === "FAILED" ? <CircleX className="h-3.5 w-3.5 text-error" aria-label={t("failed")} />
                        : t(r.status.toLowerCase())}
                    </td>
                    <td className={TD}><ReportRowActions id={r.id} hasOriginal={!!r.originalKey} hasGenerated={!!r.generatedKey} canArchive={canArchive && r.status !== "ARCHIVED"} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {page.total > page.pageSize && <div className="mt-2 flex justify-end"><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>}
      </div>
      {permitted(s, "finance.export") && (
        <div>
          <h5 className={H5}>{t("Create your report")}</h5>
          <ReportWizard hasData={hasData} />
        </div>
      )}
    </div>
  );
}
