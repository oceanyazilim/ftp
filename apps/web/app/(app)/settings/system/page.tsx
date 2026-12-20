import { prisma } from "@ocean/database";
import { vaultConfigured, activeKeyVersion, outboundPolicyFromEnv } from "@ocean/security";
import { requirePage } from "@/lib/server/session";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";
import { Banner, KeyValues, PageHeader, Section } from "@/components/ui/primitives";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("System information") };
}

export default async function SystemPage() {
  const s = await requirePage("system.manage");
  const t = translator(s.prefs.locale);
  const [migrations, counts] = await Promise.all([
    prisma.$queryRaw<{ migration_name: string; finished_at: Date | null }[]>`SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY started_at`.catch(() => []),
    Promise.all([prisma.organization.count(), prisma.user.count(), prisma.release.count(), prisma.delivery.count()]),
  ]);
  const policy = outboundPolicyFromEnv();
  let redis = t("Not configured");
  if (process.env.REDIS_URL) {
    try { const { redisConnection } = await import("@ocean/services"); redis = (await redisConnection().ping()) === "PONG" ? t("Connected") : t("Unexpected reply"); } catch { redis = t("Unreachable"); }
  }
  const vault = vaultConfigured();
  return (
    <div className="max-w-[1000px]">
      <PageHeader title={t("System information")} />
      {!vault && <div className="mb-4"><Banner tone="error" title={t("Credential encryption disabled")}>{t("CREDENTIAL_ENCRYPTION_KEY is missing. SFTP credentials cannot be stored or used.")}</Banner></div>}
      <div className="space-y-5">
        <Section title={t("Runtime")}>
          <KeyValues items={[
            [t("Application"), "Ocean Delivery"], ["Node.js", process.version], [t("Environment"), process.env.NODE_ENV], [t("Public URL"), process.env.APP_URL],
            [t("Redis (queues)"), redis], [t("Credential encryption"), vault ? t("AES-256-GCM, active key version {version}", { version: activeKeyVersion() }) : t("Not configured")],
            [t("Allowed SFTP hosts"), policy.allowedHosts.join(", ")], [t("Allowed SFTP ports"), policy.allowedPorts?.join(", ") ?? t("Any (host allowlist applies)")],
            [t("Private networks allowed"), policy.allowPrivateCidrs.join(", ") || t("None")], ["ffprobe", process.env.FFPROBE_PATH ? t("Configured") : t("Not configured (WAV header parser only)")],
            [t("Telemetry / tracking"), t("None")], [t("External fonts / CDNs"), t("None (self-hosted)")],
          ]} />
        </Section>
        <Section title={t("Database")}>
          <KeyValues items={[[t("Organizations"), counts[0]], [t("Users"), counts[1]], [t("Releases"), counts[2]], [t("Deliveries"), counts[3]], [t("Migrations"), migrations.map((m) => `${m.migration_name}${m.finished_at ? "" : ` (${t("incomplete")})`}`).join(", ") || t("Unknown")]]} />
        </Section>
      </div>
    </div>
  );
}
