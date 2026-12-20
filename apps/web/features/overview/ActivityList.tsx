"use client";
import Link from "next/link";
import type { ActivityRow } from "@ocean/services";
import { useT } from "@/components/shell/I18n";
import { fmtDate, type FormatPrefs } from "@/lib/format";

const ENTITY: Record<string, string> = { release: "Release", track: "Track", delivery: "Delivery", artist: "Artist", label: "Label" };

/** Chronological activity feed (newest first) built from the workspace audit log. */
export function ActivityList({ rows, prefs, compact }: { rows: ActivityRow[]; prefs: FormatPrefs; compact?: boolean }) {
  const t = useT();
  if (compact) {
    return (
      <ol className="divide-y divide-line-soft">
        {rows.map((a) => (
          <li key={a.id} className="flex min-h-[52px] items-start gap-3 px-5 py-2.5">
            <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-primary" aria-hidden />
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px]">
                <span className="font-medium text-ink">{t(a.label)}</span>
                {a.entityTitle !== null && <> · <EntityLink a={a} /></>}
              </div>
              <div className="truncate text-[12px] text-ink-3">{a.actor ?? t("System")} · {fmtDate(a.timestamp, prefs, { time: true })}</div>
            </div>
          </li>
        ))}
      </ol>
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="tbl min-w-[720px]">
        <thead>
          <tr className="[&>th]:px-4">
            <th className="w-[170px]">{t("Date")}</th>
            <th>{t("Action")}</th>
            <th>{t("User")}</th>
            <th>{t("Related item")}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((a) => (
            <tr key={a.id} className="[&>td]:h-12 [&>td]:px-4">
              <td className="num whitespace-nowrap text-[12.5px] text-ink-2">{fmtDate(a.timestamp, prefs, { time: true })}</td>
              <td className="font-medium">{t(a.label)}</td>
              <td className="text-ink-2">{a.actor ?? t("System")}</td>
              <td className="max-w-[360px]">
                <span className="mr-1.5 text-[12px] text-ink-3">{t(ENTITY[a.entityType] ?? a.entityType)}</span>
                {a.entityTitle !== null ? <EntityLink a={a} /> : <span className="text-ink-3">{t("No longer available")}</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EntityLink({ a }: { a: ActivityRow }) {
  const t = useT();
  const title = a.entityTitle || t("Untitled");
  return a.href ? <Link className="link" href={a.href}>{title}</Link> : <span className="text-ink-2">{title}</span>;
}
