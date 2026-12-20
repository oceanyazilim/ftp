import { prisma } from "@ocean/database";
import { vaultConfigured } from "@ocean/security";
import { listConnections } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { Banner, PageHeader, Section } from "@/components/ui/primitives";
import { ConnectionEditor, HostKeyPanel, type ConnectionView } from "@/features/settings/ConnectionEditor";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("SFTP configuration") };
}

export default async function SftpPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const s = await requirePage("partner.manage");
  const t = translator(s.prefs.locale);
  const sp = await searchParams;
  const partner = await prisma.distributionPartner.findUnique({ where: { key: "zvonko-digital" } });
  const conns = (await listConnections(s.ctx)) as unknown as (ConnectionView & { partner: { name: string } })[];
  const defaults = { host: process.env.SFTP_DEFAULT_HOST ?? "sftp.zvonkodigital.ru", username: process.env.SFTP_DEFAULT_USERNAME ?? "lost_label", remoteRoot: process.env.SFTP_DEFAULT_REMOTE_ROOT ?? "/upload" };
  return (
    <div className="max-w-[1100px]">
      <PageHeader title={t("SFTP configuration")} subtitle={t("Partner connections. Only administrators can see this page.")} actions={<a className="btn" href="?new=1">{t("Add connection")}</a>} />
      {!vaultConfigured() && <div className="mb-4"><Banner tone="error" title={t("Credential encryption key missing")}>{t("CREDENTIAL_ENCRYPTION_KEY is not configured on the server. Credentials cannot be stored (there is no plaintext fallback).")}</Banner></div>}
      <div className="mb-4"><Banner tone="info">{t("Outbound SFTP connections are made only by the worker, and only for an explicit “Test connection” or a confirmed “Send delivery”. Hosts must be allowlisted (SFTP_ALLOWED_HOSTS); private, loopback and cloud-metadata addresses are refused.")}</Banner></div>
      <div className="space-y-5">
        {conns.map((c) => (
          <Section key={c.id} title={<span>{c.name} <span className="ml-1 font-normal text-ink-2">· {c.environment === "TEST" ? t("Test") : t("Production")} · {c.partner.name}</span></span>}>
            {c.missing.length > 0 && <div className="mb-4"><Banner tone="warning" title={t("Incomplete — deliveries are blocked")}>{c.missing.map((m) => t(m)).join(" · ")}</Banner></div>}
            <div className="grid gap-6 xl:grid-cols-[1fr_380px]">
              <ConnectionEditor partnerId={c.partnerId} conn={c} defaults={defaults} />
              <div><div className="h-section mb-2">{t("Host key verification")}</div><HostKeyPanel conn={c} canManage /></div>
            </div>
          </Section>
        ))}
        {(conns.length === 0 || sp.new) && partner && (
          <Section title={t("New connection")}><ConnectionEditor partnerId={partner.id} conn={null} defaults={defaults} /></Section>
        )}
      </div>
    </div>
  );
}
