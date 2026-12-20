import { usesDdex } from "@ocean/partner-zvonko-digital";
import Link from "next/link";
import { notFound } from "next/navigation";
import { isAppError } from "@ocean/shared";
import { ZVONKO_STORES, ZVONKO_STORES_CAPTURED_AT } from "@ocean/metadata";
import { getPartnerRules, listConnections } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { translator } from "@/lib/i18n";
import { Banner, KeyValues, PageHeader, Section } from "@/components/ui/primitives";

export default async function PartnerPage({ params }: { params: Promise<{ partnerId: string }> }) {
  const s = await requirePage("partner.manage");
  const t = translator(s.prefs.locale);
  const { partnerId } = await params;
  let r;
  try { r = await getPartnerRules(s.ctx, partnerId); } catch (e) { if (isAppError(e) && e.status === 404) notFound(); throw e; }
  const conns = (await listConnections(s.ctx)).filter((c) => c.partnerId === partnerId);
  const ddex = usesDdex(r.production);
  const blockingProd = r.gatesProduction.filter((g) => g.blocking);
  const blockingTest = r.gatesTest.filter((g) => g.blocking);
  return (
    <div>
      <PageHeader title={r.partner.name} subtitle={ddex ? t("DDEX ERN 4.3.2 + SFTP · adapter: zvonko-digital") : t("Excel + SFTP · adapter: zvonko-digital")} actions={<>{permitted(s, "partner.manage") && <Link className="btn" href="/settings/sftp">{t("SFTP configuration")}</Link>}<Link className="btn" href="/settings/partner-rules">{t("Partner rules")}</Link></>} />
      <div className="mb-5 grid gap-3 md:grid-cols-2">
        <Banner tone={blockingProd.length ? "error" : "success"} title={blockingProd.length ? t("Production delivery blocked ({count} rules)", { count: blockingProd.length }) : t("Production delivery rules confirmed")}>{blockingProd.map((g) => g.rule).join(", ") || t("All critical rules are partner confirmed.")}</Banner>
        <Banner tone={blockingTest.length ? "error" : "warning"} title={blockingTest.length ? t("Test delivery blocked ({count} rules)", { count: blockingTest.length }) : t("Test delivery possible")}>{blockingTest.length ? blockingTest.map((g) => g.rule).join(", ") : t("Test connections may use TEST_ONLY values.")}</Banner>
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <Section title={t("Connections")}>
          {conns.length === 0 ? <div className="text-[13px] text-ink-2">{t("No connection configured.")}</div> : (
            <table className="tbl"><tbody>{conns.map((c) => (
              <tr key={c.id} className="[&>td]:h-11"><td className="font-medium">{c.name}</td><td>{c.environment === "TEST" ? t("Test") : t("Production")}</td><td className="mono text-[12px]">{c.username}@{c.host}:{c.port ?? "?"}{c.remoteRoot}</td><td className={c.missing.length ? "text-error" : "text-success"}>{c.missing.length ? t("{count} missing", { count: c.missing.length }) : t("Complete")}</td></tr>
            ))}</tbody></table>
          )}
        </Section>
        <Section title={t("Delivery profile")}>
          <KeyValues items={[[t("Delivery method"), ddex ? "DDEX ERN 4.3.2 + SFTP" : t("Excel metadata + SFTP")], [t("Audio"), ddex ? t("WAV, at least 4 seconds") : "WAV"], [t("Artwork"), ddex ? "JPG, 1400 × 1400 – 6000 × 6000 px" : "JPG, 1400 × 1400 px"],
            ...(ddex ? [] : [[t("Copyright share in Excel"), t("100% (numeric 1, 0% format)")], [t("Excel template"), t("zvonko-excel-v1 (17 columns, Sheet1 + Лист1)")]] as [string, string][]), [t("Acknowledgements"), ddex ? t("Read from the import result files") : t("Recorded manually")], [t("Rule fingerprint (production)"), <span key="f" className="mono">{r.production.fingerprint()}</span>]]} />
        </Section>
        <Section title={t("Stores served by {partner} ({count})", { partner: r.partner.name, count: ZVONKO_STORES.length })} className="xl:col-span-2">
          <div className="mb-2 text-[12.5px] text-ink-2">{t("Captured from the partner account on {date}. Ocean Delivery delivers to the partner only; the partner distributes to these stores.", { date: ZVONKO_STORES_CAPTURED_AT })}</div>
          <div className="columns-2 gap-6 text-[13px] md:columns-4">{ZVONKO_STORES.map((st) => <div key={st} className="py-0.5">{st}</div>)}</div>
        </Section>
      </div>
    </div>
  );
}
