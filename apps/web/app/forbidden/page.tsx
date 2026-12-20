import { cookieT } from "@/lib/server/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Access denied") };
}

export default async function Forbidden() {
  const t = await cookieT();
  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <div className="text-center">
        <h1 className="text-[19px] font-semibold">{t("Access denied")}</h1>
        <p className="mt-1 text-[13px] text-ink-2">{t("You do not have permission to view this page.")}</p>
        <a className="link mt-3 inline-block text-[13px]" href="/catalog/releases">{t("Back to catalog")}</a>
      </div>
    </div>
  );
}
