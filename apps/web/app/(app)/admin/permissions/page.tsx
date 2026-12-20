import { redirect } from "next/navigation";
import { PERMISSIONS } from "@ocean/auth";
import { listRoles } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { Banner, PageHeader } from "@/components/ui/primitives";
import { PermissionMatrix } from "@/features/admin/AdminClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Permissions") };
}

export default async function PermissionsPage() {
  const s = await requirePage();
  if (!permitted(s, "system.manage") && !permitted(s, "users.manage")) redirect("/forbidden");
  const roles = await listRoles();
  const t = translator(s.prefs.locale);
  return (
    <div>
      <PageHeader title={t("Permissions")} subtitle={t("Granular permissions per role. Every API call checks permissions on the server.")} />
      {!permitted(s, "system.manage") && <div className="mb-4"><Banner tone="info">{t("Read-only: only a Super Administrator can change role permissions.")}</Banner></div>}
      <PermissionMatrix editable={permitted(s, "system.manage")} roles={roles.map((r) => ({ id: r.id, key: r.key, name: r.name, permissions: r.permissions.map((p) => p.permission.key) }))} permissions={Object.entries(PERMISSIONS).map(([key, description]) => ({ key, description }))} />
    </div>
  );
}
