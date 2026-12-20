import Link from "next/link";
import { listPartners } from "@ocean/services";
import { ZVONKO_STORES } from "@ocean/metadata";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { Banner, PageHeader } from "@/components/ui/primitives";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Distribution partners") };
}

export default async function PartnersPage() {
  const s = await requirePage("partner.manage");
  const t = translator(s.prefs.locale);
  const partners = await listPartners(s.ctx);
  return (
    <div>
      <PageHeader title={t("Distribution partners")} />
      <div className="mb-4"><Banner tone="info">{t("Only partners with a working adapter are listed. Ocean Delivery does not deliver directly to stores (Spotify, Apple Music…); metadata goes to the partner as Excel or DDEX ERN 4.3.2.")}</Banner></div>
      <table className="tbl rounded-lg border border-line">
        <thead><tr><th>{t("Partner")}</th><th>{t("Delivery method")}</th><th>{t("Status")}</th><th className="text-right">{t("Connections")}</th><th className="text-right">{t("Deliveries")}</th><th>{t("Stores served by partner")}</th></tr></thead>
        <tbody>{partners.map((p) => (
          <tr key={p.id}><td><Link className="link font-medium" href={`/settings/partners/${p.id}`}>{p.name}</Link><div className="text-[12px] text-ink-2">{p.description ? t(p.description) : p.description}</div></td><td>Excel + SFTP</td><td>{t(p.status.toLowerCase())}</td><td className="text-right">{p._count.connections}</td><td className="text-right">{p._count.deliveries}</td><td>{p.key === "zvonko-digital" ? t("{count} stores", { count: ZVONKO_STORES.length }) : "—"}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
