import { cookieT } from "@/lib/server/i18n";

export default async function NotFound() {
  const t = await cookieT();
  return (
    <div className="flex min-h-[60vh] items-center justify-center px-4">
      <div className="text-center">
        <h1 className="text-[19px] font-semibold">{t("Not found")}</h1>
        <p className="mt-1 text-[13px] text-ink-2">{t("The page or record does not exist, or you do not have access to it.")}</p>
        <a className="link mt-3 inline-block text-[13px]" href="/catalog/releases">{t("Back to catalog")}</a>
      </div>
    </div>
  );
}
