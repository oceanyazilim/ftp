import { useEffect, useMemo, useState } from "react";
import { api, errorText } from "../api";
import type { View } from "../App";
import { Empty, PageHeader, ReadinessBadge, StatusBadge, useToast } from "../components/ui";
import { t } from "../i18n";
import type { Readiness, ReleaseSummary } from "../types";

export default function Releases({ go }: { go: (v: View) => void }) {
  const [items, setItems] = useState<ReleaseSummary[] | null>(null);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Readiness | "all">("all");
  const toast = useToast();

  const load = () => api.listReleases().then(setItems).catch((e) => toast("error", errorText(e)));
  useEffect(() => {
    load();
  }, []);

  const shown = useMemo(() => {
    const s = q.trim().toLocaleLowerCase("tr-TR");
    return (items ?? []).filter(
      (r) =>
        (filter === "all" || r.readiness === filter) &&
        (!s || r.title.toLocaleLowerCase("tr-TR").includes(s) || r.artists.join(" ").toLocaleLowerCase("tr-TR").includes(s) || r.upc.includes(s)),
    );
  }, [items, q, filter]);

  return (
    <div>
      <PageHeader title={t("releases.title")}>
        <input className="input w-72" placeholder={t("releases.searchPlaceholder")} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input w-44" value={filter} onChange={(e) => setFilter(e.target.value as Readiness | "all")}>
          <option value="all">{t("releases.filterAll")}</option>
          <option value="draft">{t("readiness.draft")}</option>
          <option value="needs_validation">{t("readiness.needs_validation")}</option>
          <option value="ready">{t("readiness.ready")}</option>
        </select>
        <button className="btn btn-primary" onClick={() => go({ name: "editor", id: null })}>
          + {t("nav.new")}
        </button>
      </PageHeader>
      <div className="p-6">
        {items === null ? (
          <p className="text-ink-400">{t("common.loading")}</p>
        ) : items.length === 0 ? (
          <Empty>{t("releases.empty")}</Empty>
        ) : (
          <table className="w-full border-collapse text-sm">
            <thead>
              <tr className="border-b border-ink-700 text-left text-xs text-ink-400">
                <th className="w-14 py-2"></th>
                <th className="py-2">{t("releases.col.title")}</th>
                <th className="py-2">{t("releases.col.upc")}</th>
                <th className="py-2 text-right">{t("releases.col.tracks")}</th>
                <th className="py-2 pl-6">{t("releases.col.local")}</th>
                <th className="py-2">{t("releases.col.delivery")}</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="table-row cursor-pointer" onClick={() => go({ name: "editor", id: r.id })}>
                  <td className="py-2">
                    {r.thumbnail ? (
                      <img src={r.thumbnail} alt="" className="h-10 w-10 rounded object-cover" />
                    ) : (
                      <div className="flex h-10 w-10 items-center justify-center rounded bg-ink-800 text-ink-600">♪</div>
                    )}
                  </td>
                  <td className="py-2">
                    <div className="font-medium">{r.title || <span className="text-ink-400 italic">(adsız)</span>}</div>
                    <div className="text-xs text-ink-400">{r.artists.join(", ") || "—"}</div>
                  </td>
                  <td className="mono py-2 text-ink-300">{r.upc || "—"}</td>
                  <td className="py-2 text-right tabular-nums">{r.trackCount}</td>
                  <td className="py-2 pl-6">
                    <div className="flex items-center gap-2">
                      <ReadinessBadge r={r.readiness} />
                      {r.errorCount > 0 && <span className="text-xs text-red-300">{r.errorCount} hata</span>}
                      {r.warningCount > 0 && <span className="text-xs text-amber-300">{r.warningCount} uyarı</span>}
                    </div>
                  </td>
                  <td className="py-2">
                    <StatusBadge s={r.lastDeliveryStatus} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
