import { prisma } from "@ocean/database";
import { TEST_EXAMPLES, R } from "@ocean/partner-zvonko-digital";
import { getPartnerRules, listConnections, releaseScopeWhere } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { Banner, PageHeader } from "@/components/ui/primitives";
import { AckPill } from "@/components/ui/status";
import { RulesEditor, type RuleRow } from "@/features/settings/RulesEditor";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Partner rules") };
}

export default async function RulesPage() {
  const s = await requirePage("partner.manage");
  const t = translator(s.prefs.locale);
  const partner = await prisma.distributionPartner.findUnique({ where: { key: "zvonko-digital" } });
  if (!partner) return <div>{t("Partner not initialised. Start the worker once to seed partner data.")}</div>;
  const [r, connections, latest] = await Promise.all([
    getPartnerRules(s.ctx, partner.id),
    listConnections(s.ctx),
    prisma.delivery.findFirst({
      where: { organizationId: s.ctx.scope.organizationId, release: releaseScopeWhere(s.ctx.scope),
        partnerId: partner.id, mode: "TEST", status: "UPLOADED" },
      orderBy: { finishedAt: "desc" },
      select: { id: true, ackStatus: true, snapshot: true },
    }),
  ]);
  const snapshot = latest?.snapshot as { title?: string; upc?: string; restrictions?: { kind: string }[] } | undefined;
  const hasProduction = connections.some(c => c.partnerId === partner.id && c.environment === "PRODUCTION" && c.isActive && !c.missing.length);
  const testOnly = r.rules.filter(row => row.rule?.currentVersion?.status === "TEST_ONLY");
  const checkStores = snapshot?.restrictions?.some(x => x.kind !== "OTHER") && !r.production.value(R.STORE_RESTRICTIONS);
  const testBlocking = r.gatesTest.filter(g => g.blocking);
  const prodBlocking = r.gatesProduction.filter((g) => g.blocking);
  return (
    <div>
      <PageHeader title={t("Partner rules")} subtitle={t("{partner} · versioned · production fingerprint {fingerprint}", { partner: partner.name, fingerprint: r.production.fingerprint() })} />
      <section className="panel mb-4">
        <h2 className="panel-h">{t("Production readiness")}</h2>
        <div className="grid gap-4 p-4 text-[13px] sm:grid-cols-3">
          <div>
            <p className="label">{t("Last uploaded test")}</p>
            {latest ? <>
              <a className="link break-words" href={`/deliveries/${latest.id}`}>{snapshot?.title || t("View delivery")}</a>
              <div className="mt-1"><AckPill ack={latest.ackStatus} /></div>
              {snapshot?.upc && <div className="mono mt-1 text-xs text-ink-2">UPC {snapshot.upc}</div>}
            </> : t("No test upload yet")}
          </div>
          <div>
            <p className="label">{t("Production connection")}</p>
            <a className="link" href="/settings/sftp">{hasProduction ? t("Check connection") : t("Set up a separate production connection")}</a>
          </div>
          <div>
            <p className="label">{t("Partner rules")}</p>
            <p>{t("Blocking rules: {count}", { count: new Set(prodBlocking.map(g => g.rule)).size })}</p>
            <details className="mt-1">
              <summary className="cursor-pointer">{t("Test-only settings: {count}", { count: testOnly.length })}</summary>
              <ul className="mt-1 list-inside list-disc text-ink-2">
                {testOnly.map(row => <li key={row.definition.key}>{t(row.definition.label)}</li>)}
              </ul>
            </details>
          </div>
        </div>
        {checkStores && <p className="border-t border-line-soft px-4 py-3 text-[13px] text-warning">{t("Confirm the store selection for production before using the same stores as the test.")}</p>}
      </section>
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <Banner tone="success" title={t("Partner confirmed")}>{t("Used for production and test deliveries.")}</Banner>
        <Banner tone="warning" title={t("Test only")}>{t("Used only through test connections. Never assumed for production.")}</Banner>
        <Banner tone="error" title={t("Unconfirmed")}>{t("Never used. Critical unconfirmed rules block delivery.")}</Banner>
      </div>
      <div className="mb-4">
        <Banner tone={testBlocking.length ? "warning" : "info"} title={t("Test")}>
          {testBlocking.length ? testBlocking.map(g => t(g.message)).join(" ") : t("Test rules are ready. Verify the connection and obtain test approval before production.")}
          {" "}<a className="link" href="/settings/sftp">{t("SFTP configuration")}</a>
        </Banner>
      </div>
      {prodBlocking.length > 0 && <div className="mb-4"><Banner tone="error" title={t("Production delivery is blocked")}>{prodBlocking.map((g) => t(g.message)).join(" ")}</Banner></div>}
      <RulesEditor partnerId={partner.id} rows={JSON.parse(JSON.stringify(r.rules)) as RuleRow[]} canManage={permitted(s, "partner.manage")} testExamples={{ ...TEST_EXAMPLES,
          [R.EXCEL_TEMPLATE]: "zvonko-excel-ru-v2", [R.MEDIA_REFERENCE]: "resources/{file}",
          [R.RELEASE_FOLDER]: "{upc}_{delivery}", [R.ASSET_NAMING]: "track_{n}.wav;cover.jpg",
          [R.REDELIVERY]: "rejected_only", [R.STAGING]: "none", [R.IMPORT_TRIGGER]: "automatic" }} />
    </div>
  );
}
