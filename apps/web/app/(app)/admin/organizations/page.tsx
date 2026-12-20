import { redirect } from "next/navigation";
import { listOrganizations } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtDate } from "@/lib/format";
import { PageHeader, Section } from "@/components/ui/primitives";
import { OrganizationForm } from "@/features/admin/AdminClients";
import { StoreScopeButton } from "@/features/admin/StoreScope";
import { ZVONKO_STORES } from "@ocean/metadata";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Organizations") };
}

export default async function OrgsPage() {
  const s = await requirePage();
  if (!permitted(s, "system.manage") && !permitted(s, "organization.manage")) redirect("/forbidden");
  const orgs = await listOrganizations(s.ctx);
  const t = translator(s.prefs.locale);
  return (
    <div>
      <PageHeader title={t("Organizations")} subtitle={t("Each organization's catalog, files, reports and finance data are strictly isolated.")} />
      {permitted(s, "system.manage") && <Section title={t("New organization")} className="mb-5"><OrganizationForm org={null} /></Section>}
      <table className="tbl rounded-lg border border-line">
        <thead><tr><th>{t("Organization")}</th><th>{t("Account")}</th><th className="text-right">{t("Members")}</th><th className="text-right">{t("Labels")}</th><th className="text-right">{t("Releases")}</th><th>{t("Distributed stores")}</th><th>{t("Created")}</th><th>{t("Edit")}</th></tr></thead>
        <tbody>{orgs.map((o) => (
          <tr key={o.id}>
            <td className="font-medium">{o.name}<div className="mono text-[12px] text-ink-2">{o.slug}</div></td><td className="mono">{o.accountNumber}</td>
            <td className="text-right">{o._count.members}</td><td className="text-right">{o._count.labels}</td><td className="text-right">{o._count.releases}</td>
            <td>{permitted(s, "system.manage") ? <StoreScopeButton orgId={o.id} orgName={o.name} scope={o.storeScope} stores={ZVONKO_STORES} /> : (o.storeScope.length ? t("{count} of {total} stores", { count: o.storeScope.length, total: ZVONKO_STORES.length }) : t("All eligible stores"))}</td>
            <td>{fmtDate(o.createdAt, s.prefs)}</td>
            <td>{(permitted(s, "system.manage") || o.id === s.organization.id) && <OrganizationForm org={{ id: o.id, name: o.name, slug: o.slug, storageQuotaBytes: o.storageQuotaBytes?.toString() ?? null }} />}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}
