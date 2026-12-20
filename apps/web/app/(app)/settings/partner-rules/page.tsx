import { prisma } from "@ocean/database";
import { TEST_EXAMPLES, R } from "@ocean/partner-zvonko-digital";
import { getPartnerRules } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { Banner, PageHeader } from "@/components/ui/primitives";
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
  const r = await getPartnerRules(s.ctx, partner.id);
  const testBlocking = r.gatesTest.filter(g => g.blocking);
  const prodBlocking = r.gatesProduction.filter((g) => g.blocking);
  return (
    <div>
      <PageHeader title={t("Partner rules")} subtitle={t("{partner} · versioned · production fingerprint {fingerprint}", { partner: partner.name, fingerprint: r.production.fingerprint() })} />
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
