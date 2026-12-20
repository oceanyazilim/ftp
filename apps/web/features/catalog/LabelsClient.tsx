"use client";
import Link from "next/link";
import { ArrowDown, ArrowUp, ChevronsUpDown } from "lucide-react";
import type { ReactNode } from "react";
import { fmtDate, fmtNumber, type FormatPrefs } from "@/lib/format";
import { useUrlParams } from "@/components/ui/table";
import { useT } from "@/components/shell/I18n";
import { StatusPill } from "./ArtistsClient";

export function LabelLogo({ id, name, hasLogo, size = 36 }: { id: string; name: string; hasLogo: boolean; size?: number }) {
  if (hasLogo) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={`/api/assets/label-logo/${id}`} alt="" width={size} height={size} loading="lazy" className="shrink-0 rounded-[4px] border border-line bg-white object-contain" style={{ width: size, height: size }} />;
  }
  const initial = Array.from(name.trim())[0]?.toUpperCase() ?? "?";
  return <div aria-hidden className="flex shrink-0 items-center justify-center rounded-[4px] border border-line bg-subtle font-semibold text-ink-2" style={{ width: size, height: size, fontSize: Math.round(size * 0.4) }}>{initial}</div>;
}

export interface LabelRow {
  id: string; name: string; displayName: string | null; code: string | null; status: string; hasLogo: boolean;
  artistCount: number; releaseCount: number; trackCount: number; defaultPartner: { name: string } | null; createdAt: string;
}

function SortHeader({ label, sortKey, align }: { label: string; sortKey: string; align?: "right" }) {
  const t = useT();
  const { sp, set } = useUrlParams();
  const active = sp.get("sort") === sortKey;
  const natural = sortKey === "name" || sortKey === "code" || sortKey === "status" ? "asc" : "desc";
  const dir = sp.get("dir") ?? natural;
  return (
    <th style={{ textAlign: align }}>
      <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => set({ sort: sortKey, dir: active ? (dir === "asc" ? "desc" : "asc") : natural })}>
        {t(label)}
        {active ? (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
      </button>
    </th>
  );
}

export function LabelsTable({ rows, prefs, density, empty }: { rows: LabelRow[]; prefs: FormatPrefs; density: string; empty: ReactNode }) {
  const t = useT();
  if (!rows.length) return <div className="panel">{empty}</div>;
  return (
    <div className={`overflow-x-auto rounded-lg border border-line density-${density}`}>
      <table className="tbl min-w-[1000px]">
        <thead>
          <tr>
            <SortHeader label="Label" sortKey="name" />
            <SortHeader label="Internal identifier" sortKey="code" />
            <SortHeader label="Status" sortKey="status" />
            <th style={{ textAlign: "right" }}>{t("Artists")}</th>
            <SortHeader label="Releases" sortKey="releases" align="right" />
            <th style={{ textAlign: "right" }}>{t("Tracks")}</th>
            
            <SortHeader label="Created" sortKey="createdAt" />
          </tr>
        </thead>
        <tbody>
          {rows.map((l) => (
            <tr key={l.id}>
              <td className="max-w-[340px]">
                <div className="flex items-center gap-3">
                  <LabelLogo id={l.id} name={l.name} hasLogo={l.hasLogo} />
                  <div className="min-w-0">
                    <Link href={`/catalog/labels/${l.id}`} className="link block truncate font-medium">{l.name}</Link>
                    {l.displayName && <div className="truncate text-[12px] text-ink-2">{l.displayName}</div>}
                  </div>
                </div>
              </td>
              <td>{l.code ? <span className="mono">{l.code}</span> : <span className="text-faint">—</span>}</td>
              <td><StatusPill status={l.status} /></td>
              <td className="num text-right">{fmtNumber(l.artistCount, prefs)}</td>
              <td className="num text-right">{fmtNumber(l.releaseCount, prefs)}</td>
              <td className="num text-right">{fmtNumber(l.trackCount, prefs)}</td>
              <td>{fmtDate(l.createdAt, prefs)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
