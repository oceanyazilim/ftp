import { redirect } from "next/navigation";
import { LOGO_SRC } from "@/lib/brand";
import { getAppSession } from "@/lib/server/session";
import { LoginForm } from "./LoginForm";
import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Sign in") };
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  if (await getAppSession()) redirect("/overview");
  const sp = await searchParams;
  const t = await cookieT();
  const next = sp.next && sp.next.startsWith("/") && !sp.next.startsWith("//") ? sp.next : "/overview";
  return (
    <div className="flex min-h-full items-center justify-center bg-sidebar px-4">
      <div className="w-full max-w-[380px]">
        <div className="mb-6 flex justify-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={LOGO_SRC} alt="Ocean Backstage" width={300} height={102} className="h-auto w-[300px]" />
        </div>
        <div className="panel p-6">
          <h1 className="mb-1 text-[17px] font-semibold">{t("Sign in")}</h1>
          <p className="mb-5 text-[13px] text-ink-2">{t("Accounts are created by an administrator. Public registration is disabled.")}</p>
          <LoginForm next={next} initialError={sp.error ? t("Sign-in failed. Check your email and password.") : null} />
        </div>
      </div>
    </div>
  );
}
