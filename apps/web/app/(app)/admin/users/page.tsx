import { prisma } from "@ocean/database";
import { listRoles, listUsers, allLabels } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { pageParams } from "@/lib/server/api";
import { fmtDate } from "@/lib/format";
import { EmptyState, PageHeader } from "@/components/ui/primitives";
import { Pagination, SearchBox } from "@/components/ui/table";
import { GrantChip, InviteUserButton, UserRowActions, type UserRow } from "@/features/admin/AdminClients";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Users") };
}

export default async function UsersPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const s = await requirePage("users.manage");
  const sp = await searchParams;
  const t = translator(s.prefs.locale);
  const [page, roles, labels, artists] = await Promise.all([
    listUsers(s.ctx, { q: sp.q, ...pageParams(sp) }), listRoles(), allLabels(s.ctx),
    prisma.artist.findMany({ where: { organizationId: s.organization.id, deletedAt: null }, select: { id: true, displayName: true }, orderBy: { displayName: "asc" }, take: 1000 }),
  ]);
  const grantable = roles.filter((r) => r.key !== "SUPER_ADMIN" || s.ctx.scope.isSuperAdmin).map((r) => ({ key: r.key, name: r.name }));
  const rows = JSON.parse(JSON.stringify(page.rows)) as UserRow[];
  return (
    <div>
      <PageHeader title={t("Users")} subtitle={t("Members of {name}. Public registration is disabled.", { name: s.organization.name })} actions={<InviteUserButton roles={grantable} labels={labels} artists={artists} />} />
      <div className="mb-3 flex items-center justify-between"><SearchBox placeholder={t("Name or email")} /><Pagination total={page.total} page={page.page} pageSize={page.pageSize} /></div>
      {rows.length === 0 ? <div className="panel"><EmptyState title={t("No users found")} /></div> : (
        <div className="overflow-x-auto rounded-lg border border-line">
          <table className="tbl min-w-[960px]">
            <thead><tr><th>{t("User")}</th><th>{t("Status")}</th><th>{t("Roles")}</th><th>{t("Last sign-in")}</th><th></th></tr></thead>
            <tbody>{rows.map((u) => (
              <tr key={u.id}>
                <td><div className="font-medium">{u.displayName}</div><div className="text-[12.5px] text-ink-2">{u.email}</div></td>
                <td>{u.status === "ACTIVE" ? (u.lockedUntil && new Date(u.lockedUntil) > new Date() ? <span className="text-warning">{t("Locked")}</span> : t("Active")) : u.status === "INVITED" ? <span className="text-ink-2">{t("Invited")}</span> : <span className="text-error">{t("Disabled")}</span>}</td>
                <td className="max-w-[520px]">{u.roles.map((g) => <GrantChip key={g.id} grant={g} removable={u.id !== s.user.id || !["SUPER_ADMIN", "ORG_ADMIN"].includes(g.role.key)} />)}</td>
                <td>{fmtDate(u.lastLoginAt, s.prefs, { time: true })}</td>
                <td><UserRowActions user={u} roles={grantable} labels={labels} self={u.id === s.user.id} /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </div>
  );
}
