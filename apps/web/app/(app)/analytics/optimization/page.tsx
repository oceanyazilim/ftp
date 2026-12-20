import Link from "next/link";
import { catalogOptimization } from "@ocean/services";
import { requirePage } from "@/lib/server/session";
import { PageHeader } from "@/components/ui/primitives";
import { cookieT } from "@/lib/server/i18n";
import { translator } from "@/lib/i18n";

export async function generateMetadata() {
  const t = await cookieT();
  return { title: t("Catalog optimization") };
}

export default async function OptimizationPage() {
  const s = await requirePage("release.read");
  const o = await catalogOptimization(s.ctx);
  const t = translator(s.prefs.locale);
  const items: [string, number, string][] = [
    [t("Releases missing artwork"), o.missingArtwork, "/catalog/releases?missing=artwork"],
    [t("Releases missing audio"), o.missingAudio, "/catalog/releases?missing=audio"],
    [t("Releases with incomplete metadata"), o.missingMetadata, "/catalog/releases?missing=metadata"],
    [t("Releases that failed validation"), o.failed, "/catalog/releases?status=VALIDATION_FAILED"],
    [t("Releases requiring action"), o.actionRequired, "/catalog/releases/action-required"],
    [t("Releases without UPC"), o.noUpc, "/catalog/releases?missing=metadata"],
    [t("Tracks without ISRC"), o.noIsrcTracks, "/catalog/releases?missing=metadata"],
    [t("Tracks without composer"), o.noComposer, "/catalog/releases?missing=metadata"],
    [t("Drafts"), o.drafts, "/catalog/releases/drafts"],
  ];
  return (
    <div className="max-w-[900px]">
      <PageHeader title={t("Catalog optimization")} subtitle={t("Metadata quality across {count} active releases (computed from your catalog).", { count: o.total.toLocaleString() })} />
      <table className="tbl rounded-lg border border-line">
        <thead><tr><th>{t("Check")}</th><th className="text-right">{t("Count")}</th><th className="text-right">{t("Share")}</th><th></th></tr></thead>
        <tbody>{items.map(([label, n, href]) => (
          <tr key={label} className="[&>td]:h-11"><td>{label}</td><td className={`text-right tabular-nums ${n ? "font-medium text-error" : "text-success"}`}>{n.toLocaleString()}</td><td className="text-right text-ink-2">{o.total ? ((n / o.total) * 100).toFixed(1) : "0.0"}%</td><td className="text-right">{n > 0 && <Link className="link text-[12.5px]" href={href}>{t("Review")}</Link>}</td></tr>
        ))}</tbody>
      </table>
    </div>
  );
}
