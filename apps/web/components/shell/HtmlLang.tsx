"use client";
import { useEffect } from "react";

/** Keeps <html lang> in step with the user's language (correct casing such as Turkish İ, hyphenation, screen readers). */
export function HtmlLang({ locale }: { locale: string }) {
  useEffect(() => {
    document.documentElement.lang = locale;
    // Remember the language for pages rendered before/without the session (login, tab titles).
    if (!document.cookie.split("; ").includes(`ocean_locale=${locale}`)) document.cookie = `ocean_locale=${locale}; path=/; max-age=31536000; samesite=lax`;
  }, [locale]);
  return null;
}
