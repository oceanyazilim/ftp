import { requirePage } from "@/lib/server/session";
import { Header } from "@/components/shell/Header";
import { Providers } from "@/components/shell/Providers";
import { I18nProvider } from "@/components/shell/I18n";
import { HtmlLang } from "@/components/shell/HtmlLang";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePage();
  const permissions = [...s.ctx.scope.permissions];
  return (
    <I18nProvider locale={s.prefs.locale}>
      <HtmlLang locale={s.prefs.locale} />
      <Providers>
        <Header
          permissions={permissions}
          user={{ displayName: s.user.displayName, email: s.user.email }}
          organization={s.organization}
          organizations={s.organizations}
          locale={s.prefs.locale}
          timezone={s.prefs.timezone}
        />
        <main className="mx-auto w-full max-w-[1344px] px-4 py-10 sm:px-6 lg:px-8">{children}</main>
      </Providers>
    </I18nProvider>
  );
}
