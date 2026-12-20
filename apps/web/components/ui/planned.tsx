import Link from "next/link";
import { Construction } from "lucide-react";
import type { Translate } from "@/lib/i18n";
import { PageHeader } from "./primitives";

/**
 * Honest placeholder for a module that is not built yet. It never shows sample data
 * and says what the page will need, plus where related real data lives today.
 */
export function PlannedModule({ t, title, description, phase, needs, related }: {
  t: Translate; title: string; description: string; phase: string; needs: string[]; related?: { href: string; label: string }[];
}) {
  return (
    <div>
      <PageHeader title={t(title)} subtitle={t(description)} />
      <div className="panel flex flex-col items-center px-6 py-14 text-center">
        <Construction className="mb-3 h-8 w-8 text-ink-3" strokeWidth={1.5} />
        <div className="text-[15px] font-semibold">{t("Not available yet")}</div>
        <div className="mt-1 text-[13.5px] text-ink-2">{t("This page is planned for {phase}. No data is shown until it is built.", { phase: t(phase) })}</div>
        {needs.length > 0 && (
          <ul className="mt-4 space-y-1 text-left text-[13px] text-ink-2">
            {needs.map((n) => <li key={n} className="flex gap-2"><span className="text-ink-3">•</span>{t(n)}</li>)}
          </ul>
        )}
        {related && related.length > 0 && (
          <div className="mt-5 flex flex-wrap justify-center gap-2">{related.map((r) => <Link key={r.href} href={r.href} className="btn btn-sm">{t(r.label)}</Link>)}</div>
        )}
      </div>
    </div>
  );
}
