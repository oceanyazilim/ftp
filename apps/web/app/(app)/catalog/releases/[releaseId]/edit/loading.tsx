"use client";
import { useT } from "@/components/shell/I18n";

/** Shown while the release editor loads: header card and two panel placeholders inside the normal page padding. */
export default function Loading() {
  const t = useT();
  return (
    <div className="space-y-4" role="status" aria-live="polite">
      <div className="panel flex items-start gap-5 p-5">
        <div className="h-[112px] w-[112px] shrink-0 animate-pulse rounded-md bg-subtle" />
        <div className="flex-1 space-y-3 pt-1">
          <div className="h-6 w-1/3 animate-pulse rounded bg-subtle" />
          <div className="h-4 w-1/4 animate-pulse rounded bg-subtle" />
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="panel flex min-h-[320px] items-start justify-center pt-14">
          <span className="inline-block h-6 w-6 animate-spin rounded-full border-2 border-ink-3 border-r-transparent" />
        </div>
        <div className="panel min-h-[320px]" />
      </div>
      <span className="sr-only">{t("Loading")}</span>
    </div>
  );
}
