"use client";
/**
 * Primary navigation: a black bar with the logo, the modules (their pages open in a menu)
 * and the global actions (notifications, workspace selector, account, upload).
 */
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import { Bell, Building2, ChevronDown, Menu, UploadCloud, User, X } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { signOut } from "next-auth/react";
import { api } from "@/lib/client";
import { LOGO_WHITE_SRC } from "@/lib/brand";
import { MODULES, activeModule, itemActive, moduleHref, visible } from "@/lib/nav";
import { fmtDate } from "@/lib/format";
import { useT } from "@/components/shell/I18n";

interface Org { id: string; name: string; accountNumber: string }
interface Notif { id: string; title: string; body: string; link: string | null; readAt: string | null; createdAt: string }

const menuCls = "z-50 min-w-[230px] rounded-lg border border-line bg-surface p-1 text-[13.5px] text-ink shadow-[0_8px_24px_rgba(0,0,0,0.12)]";
const itemCls = "flex cursor-pointer select-none items-center rounded-md px-2.5 py-1.5 outline-none data-[highlighted]:bg-subtle";

export function Header({ permissions, user, organization, organizations, locale, timezone }: {
  permissions: string[]; user: { displayName: string; email: string }; organization: Org; organizations: Org[]; locale: string; timezone: string; collapsed?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const pathname = usePathname();
  const perms = new Set(permissions);
  const current = activeModule(pathname);
  const [mobile, setMobile] = useState(false);
  useEffect(() => setMobile(false), [pathname]);

  const switchOrg = async (id: string) => {
    await api("/api/session/organization", { body: { organizationId: id } });
    router.push("/overview");
    router.refresh();
  };
  const modules = MODULES.filter((m) => m.primary).map((m) => ({ m, href: moduleHref(m, perms) })).filter((x) => x.href);
  const accountGroups = MODULES.filter((m) => !m.primary).map((m) => ({ m, items: m.items.filter((i) => visible(i, perms)) })).filter((g) => g.items.length);

  return (
    <header className="sticky top-0 z-30 bg-nav text-nav-ink">
      <div className="mx-auto flex h-16 max-w-[1344px] items-center gap-3 px-4 sm:px-6 lg:px-8">
        <button type="button" className="flex h-9 w-9 items-center justify-center rounded-md hover:bg-nav-2 lg:hidden" aria-label={t("Menu")} aria-expanded={mobile} onClick={() => setMobile((v) => !v)}>
          {mobile ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
        </button>
        <Link href="/overview" className="-ml-1 mr-6 flex shrink-0 items-center" aria-label="Ocean Backstage">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_WHITE_SRC} alt="Ocean Backstage" width={141} height={48} className="h-[48px] w-auto" />
        </Link>

        <nav aria-label={t("Main")} className="hidden min-w-0 flex-1 items-center gap-1 lg:flex">
          {modules.map(({ m, href }) => {
            const on = current?.key === m.key;
            const items = m.items.filter((i) => visible(i, perms));
            return (
              <div key={m.key} className="group relative">
                <Link href={href!} aria-current={on ? "page" : undefined} className={`flex h-16 items-center gap-1.5 px-3 text-[14px] font-semibold transition-colors ${on ? "text-white" : "text-nav-ink-2 hover:text-white"}`}>
                  {t(m.label)}{items.length > 1 && <span aria-hidden className="border-x-[4px] border-t-[5px] border-x-transparent border-t-current" />}
                </Link>
                {items.length > 1 && (
                  <div className="invisible absolute left-0 top-full z-40 min-w-[190px] rounded-b-lg bg-nav py-2 opacity-0 shadow-[0_12px_28px_rgba(0,0,0,0.25)] transition-opacity group-focus-within:visible group-focus-within:opacity-100 group-hover:visible group-hover:opacity-100">
                    {items.map((i) => <Link key={i.href} href={i.href} aria-current={itemActive(i, pathname) ? "page" : undefined} className={`block px-4 py-2 text-[14px] font-medium hover:bg-nav-2 hover:text-white ${itemActive(i, pathname) ? "text-white" : "text-nav-ink-2"}`}>{t(i.label)}</Link>)}
                  </div>
                )}
              </div>
            );
          })}
        </nav>
        <div className="flex-1 lg:hidden" />

        <div className="flex items-center gap-1">
          {perms.has("release.create") && (
            <Link href="/catalog/releases/new" className="order-last ml-3 flex h-8 items-center gap-1.5 rounded-full bg-white px-4 text-[14px] font-semibold text-black hover:bg-white/90">
              <UploadCloud className="h-4 w-4" /><span className="hidden sm:inline">{t("Upload")}</span>
            </Link>
          )}
          <Notifications locale={locale} timezone={timezone} />
          {organizations.length > 1 && (
            <DropdownMenu.Root>
              <DropdownMenu.Trigger className="hidden h-9 max-w-[200px] items-center gap-1.5 rounded-md px-2.5 text-[13px] text-nav-ink-2 hover:bg-nav-2 hover:text-nav-ink md:flex" title={t("Workspace")}>
                <Building2 className="h-4 w-4 shrink-0" /><span className="truncate">{organization.name}</span><ChevronDown className="h-3.5 w-3.5 shrink-0" />
              </DropdownMenu.Trigger>
              <DropdownMenu.Portal>
                <DropdownMenu.Content align="end" sideOffset={6} className={menuCls}>
                  <div className="px-2.5 py-1 text-[11.5px] font-medium text-ink-3">{t("Workspace")}</div>
                  {organizations.map((o) => (
                    <DropdownMenu.Item key={o.id} className={itemCls} onSelect={() => switchOrg(o.id)}>
                      <span className={`flex-1 ${o.id === organization.id ? "font-semibold" : ""}`}>{o.name}</span>
                      <span className="mono text-[11.5px] text-ink-3">{o.accountNumber}</span>
                    </DropdownMenu.Item>
                  ))}
                </DropdownMenu.Content>
              </DropdownMenu.Portal>
            </DropdownMenu.Root>
          )}
          <DropdownMenu.Root>
            <DropdownMenu.Trigger className="flex h-9 items-center gap-2 rounded-md pl-1 pr-2 hover:bg-nav-2" aria-label={t("Account")}>
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white/20 text-[12px] font-semibold text-white">{user.displayName.slice(0, 1).toUpperCase() || <User className="h-4 w-4" />}</span>
              <ChevronDown className="hidden h-3.5 w-3.5 text-nav-ink-2 sm:block" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <DropdownMenu.Content align="end" sideOffset={6} className={`${menuCls} max-h-[80vh] overflow-y-auto`}>
                <div className="border-b border-line-soft px-2.5 pb-2 pt-1.5">
                  <div className="truncate font-medium">{user.displayName}</div>
                  <div className="truncate text-[12px] text-ink-3">{user.email}</div>
                  <div className="mt-0.5 truncate text-[12px] text-ink-3">{organization.name} · {organization.accountNumber}</div>
                </div>
                {accountGroups.map((g) => (
                  <div key={g.m.key} className="border-b border-line-soft py-1">
                    <div className="px-2.5 py-1 text-[11.5px] font-medium text-ink-3">{t(g.m.label)}</div>
                    {g.items.map((i) => <DropdownMenu.Item key={i.href} className={itemCls} onSelect={() => router.push(i.href)}>{t(i.label)}</DropdownMenu.Item>)}
                  </div>
                ))}
                <DropdownMenu.Item className={`${itemCls} mt-1`} onSelect={() => signOut({ callbackUrl: "/login" })}>{t("common.signOut")}</DropdownMenu.Item>
              </DropdownMenu.Content>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        </div>
      </div>

      {/* Mobile: modules and their pages */}
      {mobile && (
        <nav aria-label={t("Main")} className="max-h-[calc(100vh-64px)] overflow-y-auto border-t border-white/10 bg-nav px-3 pb-4 lg:hidden">
          {MODULES.filter((m) => m.primary).map((m) => {
            const items = m.items.filter((i) => visible(i, perms));
            if (!items.length) return null;
            return (
              <div key={m.key} className="pt-3">
                <div className="px-2 pb-1 text-[11.5px] font-medium uppercase tracking-wide text-nav-ink-2">{t(m.label)}</div>
                {items.map((i) => (
                  <Link key={i.href} href={i.href} className={`block rounded-md px-2 py-2 text-[14px] ${itemActive(i, pathname) ? "bg-nav-2 font-medium text-nav-ink" : "text-nav-ink hover:bg-nav-2"}`}>{t(i.label)}</Link>
                ))}
              </div>
            );
          })}
        </nav>
      )}

    </header>
  );
}

function Notifications({ locale, timezone }: { locale: string; timezone: string }) {
  const t = useT();
  const router = useRouter();
  const [data, setData] = useState<{ items: Notif[]; unread: number }>({ items: [], unread: 0 });
  const load = async () => {
    try { setData(await api("/api/notifications")); } catch { /* ignore */ }
  };
  useEffect(() => {
    void load();
    const id = setInterval(load, 60000);
    return () => clearInterval(id);
  }, []);
  return (
    <DropdownMenu.Root onOpenChange={(o) => o && load()}>
      <DropdownMenu.Trigger className="relative flex h-9 w-9 items-center justify-center rounded-md hover:bg-nav-2" aria-label={t("common.notifications")}>
        <Bell className="h-4 w-4" />
        {data.unread > 0 && <span className="absolute right-1 top-1 min-w-[15px] rounded-full bg-error px-1 text-[10px] font-semibold leading-[15px] text-white">{data.unread > 99 ? "99+" : data.unread}</span>}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={6} className="z-50 w-[380px] max-w-[calc(100vw-16px)] rounded-lg border border-line bg-surface text-[13px] text-ink shadow-[0_8px_24px_rgba(0,0,0,0.12)]">
          <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
            <span className="font-semibold">{t("common.notifications")}</span>
            {data.unread > 0 && <button className="link text-[12.5px]" onClick={async () => { await api("/api/notifications", { body: { ids: "all" } }); void load(); }}>{t("common.markAllRead")}</button>}
          </div>
          <div className="max-h-[420px] overflow-y-auto">
            {data.items.length === 0 && <div className="px-3 py-8 text-center text-ink-2">{t("common.noNotifications")}</div>}
            {data.items.map((n) => (
              <DropdownMenu.Item key={n.id} className="block cursor-pointer border-b border-line-soft px-3 py-2.5 outline-none data-[highlighted]:bg-subtle" onSelect={async () => {
                if (!n.readAt) await api("/api/notifications", { body: { ids: [n.id] } }).catch(() => undefined);
                if (n.link) router.push(n.link);
              }}>
                <div className="flex items-start gap-2">
                  {!n.readAt && <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-ink" />}
                  <div className="min-w-0">
                    <div className={n.readAt ? "text-ink-2" : "font-medium"}>{t(n.title)}</div>
                    {n.body && <div className="truncate text-[12.5px] text-ink-2">{t(n.body)}</div>}
                    <div className="text-[11.5px] text-ink-3">{fmtDate(n.createdAt, { locale, timezone }, { time: true })}</div>
                  </div>
                </div>
              </DropdownMenu.Item>
            ))}
          </div>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
