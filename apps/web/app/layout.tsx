import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { normalizeLocale } from "@/lib/i18n";
import { I18nProvider } from "@/components/shell/I18n";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "Ocean Delivery", template: "%s · Ocean Delivery" },
  description: "Ocean Delivery — music distribution management",
  robots: { index: false, follow: false },
  icons: { icon: "/favicon.ico", apple: "/apple-touch-icon.png" },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  await headers(); // dynamic: per-request CSP nonce
  const locale = normalizeLocale((await cookies()).get("ocean_locale")?.value);
  return (
    <html lang={locale}>
      <body><I18nProvider locale={locale}>{children}</I18nProvider></body>
    </html>
  );
}
