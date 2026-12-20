"use client";
/**
 * Server-driven data table (TanStack Table in manual mode). Sorting,
 * filtering and pagination live in the URL and are executed on the server;
 * the browser only ever holds the current page.
 */
import { flexRender, getCoreRowModel, useReactTable, type ColumnDef } from "@tanstack/react-table";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, ChevronsUpDown, Rows3, Rows4 } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useMemo, type ReactNode } from "react";
import { fmtBytes, fmtDate, fmtMoney, fmtNumber, type FormatPrefs } from "@/lib/format";
import { AckPill, DeliveryStatusPill, Pill, ReleaseStatus, RuleStatusPill } from "./status";
import { EmptyState } from "./primitives";
import { useT } from "@/components/shell/I18n";
import type { Translate } from "@/lib/i18n";

export type ColKind = "text" | "mono" | "link" | "date" | "datetime" | "number" | "bytes" | "money" | "release-status" | "delivery-status" | "ack" | "rule-status" | "pill" | "list" | "bool";

export interface ColSpec {
  key: string;
  header: string;
  kind?: ColKind;
  /** Link template, e.g. "/catalog/labels/{id}". */
  href?: string;
  /** Secondary line under the value (dotted path). */
  sub?: string;
  sortKey?: string;
  align?: "left" | "right";
  width?: number;
  currencyKey?: string;
  ackKey?: string;
  empty?: string;
}

export function get(obj: unknown, path: string): unknown {
  return path.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<string, unknown>)[k] : undefined), obj);
}

export function fillTemplate(t: string, row: unknown): string {
  return t.replace(/\{([\w.]+)\}/g, (_, k: string) => encodeURIComponent(String(get(row, k) ?? "")));
}

export function useUrlParams() {
  const router = useRouter();
  const pathname = usePathname();
  const sp = useSearchParams();
  const set = (patch: Record<string, string | null>, resetPage = true) => {
    const next = new URLSearchParams(sp.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === "") next.delete(k);
      else next.set(k, v);
    }
    if (resetPage && !("page" in patch)) next.delete("page");
    router.push(`${pathname}${next.toString() ? `?${next}` : ""}`);
  };
  return { sp, set };
}

export function renderCell(col: ColSpec, row: unknown, prefs: FormatPrefs, t: Translate = (k) => k): ReactNode {
  const v = get(row, col.key);
  const empty = <span className="text-faint">{col.empty ? t(col.empty) : "—"}</span>;
  let main: ReactNode;
  switch (col.kind ?? "text") {
    case "link":
      main = v === null || v === undefined || v === "" ? empty : <Link href={fillTemplate(col.href!, row)} className="link font-medium">{String(v)}</Link>;
      break;
    case "mono": main = v ? <span className="mono">{String(v)}</span> : empty; break;
    case "date": main = v ? fmtDate(String(v), prefs) : empty; break;
    case "datetime": main = v ? fmtDate(String(v), prefs, { time: true }) : empty; break;
    case "number": main = v === null || v === undefined ? empty : <span className="tabular-nums">{fmtNumber(v as number, prefs)}</span>; break;
    case "bytes": main = v === null || v === undefined ? empty : <span className="tabular-nums">{fmtBytes(v as number)}</span>; break;
    case "money": main = v === null || v === undefined ? <span className="text-faint" title={t("Multiple currencies — not summed")}>{t("Multiple currencies")}</span> : <span className="tabular-nums">{fmtMoney(String(v), col.currencyKey ? String(get(row, col.currencyKey) ?? "") : null, prefs)}</span>; break;
    case "release-status": main = <ReleaseStatus status={String(v)} />; break;
    case "delivery-status": main = <DeliveryStatusPill status={String(v)} ack={col.ackKey ? String(get(row, col.ackKey) ?? "") : undefined} />; break;
    case "ack": main = <AckPill ack={String(v)} />; break;
    case "rule-status": main = <RuleStatusPill status={String(v)} />; break;
    case "pill": main = v ? <Pill>{t(String(v).replace(/_/g, " ").toLowerCase().replace(/^\w/, (c) => c.toUpperCase()))}</Pill> : empty; break;
    case "list": main = Array.isArray(v) && v.length ? (v as unknown[]).map(String).join(", ") : empty; break;
    case "bool": main = v ? t("Yes") : t("No"); break;
    default: main = v === null || v === undefined || v === "" ? empty : String(v);
  }
  if (!col.sub) return main;
  const s = get(row, col.sub);
  return (
    <div className="min-w-0">
      <div className="truncate">{main}</div>
      {s ? <div className="truncate text-[12.5px] text-ink-2">{Array.isArray(s) ? s.join(", ") : String(s)}</div> : null}
    </div>
  );
}

export function DataTable<T>({ columns, rows, prefs, density = "standard", empty, rowKey = "id", extraColumns }: {
  columns: ColSpec[]; rows: T[]; prefs: FormatPrefs; density?: string; empty?: ReactNode; rowKey?: string;
  extraColumns?: ColumnDef<T, unknown>[];
}) {
  const t = useT();
  const { sp, set } = useUrlParams();
  const sort = sp.get("sort");
  const dir = sp.get("dir") ?? "desc";
  const defs = useMemo<ColumnDef<T, unknown>[]>(() => [
    ...columns.map((c) => ({
      id: c.key,
      header: () => {
        if (!c.sortKey) return t(c.header);
        const active = sort === c.sortKey;
        return (
          <button type="button" className="inline-flex items-center gap-1 hover:text-ink" onClick={() => set({ sort: c.sortKey!, dir: active && dir === "desc" ? "asc" : "desc" })}>
            {t(c.header)}
            {active ? (dir === "asc" ? <ArrowUp className="h-3 w-3" /> : <ArrowDown className="h-3 w-3" />) : <ChevronsUpDown className="h-3 w-3 opacity-40" />}
          </button>
        );
      },
      cell: ({ row }: { row: { original: T } }) => renderCell(c, row.original, prefs, t),
      meta: c,
    })),
    ...(extraColumns ?? []),
  ], [columns, extraColumns, prefs, sort, dir, t]); // eslint-disable-line react-hooks/exhaustive-deps
  const table = useReactTable({ data: rows, columns: defs, getCoreRowModel: getCoreRowModel(), manualSorting: true, manualPagination: true, getRowId: (r) => String(get(r, rowKey)) });
  if (!rows.length) return <div className="panel">{empty ?? <EmptyState title={t("No results")} />}</div>;
  return (
    <div className={`overflow-x-auto rounded-lg border border-line density-${density}`}>
      <table className="tbl">
        <thead>
          {table.getHeaderGroups().map((hg) => (
            <tr key={hg.id}>
              {hg.headers.map((h) => {
                const m = h.column.columnDef.meta as ColSpec | undefined;
                return <th key={h.id} style={{ width: m?.width, textAlign: m?.align }}>{flexRender(h.column.columnDef.header, h.getContext())}</th>;
              })}
            </tr>
          ))}
        </thead>
        <tbody>
          {table.getRowModel().rows.map((r) => (
            <tr key={r.id}>
              {r.getVisibleCells().map((c) => {
                const m = c.column.columnDef.meta as ColSpec | undefined;
                return <td key={c.id} style={{ textAlign: m?.align, maxWidth: m?.width ? m.width * 1.6 : 360 }}>{flexRender(c.column.columnDef.cell, c.getContext())}</td>;
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Pagination({ total, page, pageSize, showDensity, density }: { total: number; page: number; pageSize: number; showDensity?: boolean; density?: string }) {
  const t = useT();
  const { set } = useUrlParams();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const from = total ? (page - 1) * pageSize + 1 : 0;
  const to = Math.min(total, page * pageSize);
  return (
    <div className="flex flex-wrap items-center gap-3 text-[13px] text-ink-2">
      <span className="tabular-nums">{t("{from}–{to} of {total}", { from: from.toLocaleString(), to: to.toLocaleString(), total: total.toLocaleString() })}</span>
      <select className="input h-[30px] w-auto py-0 text-[12.5px]" value={pageSize} aria-label={t("Rows per page")} onChange={(e) => set({ pageSize: e.target.value })}>
        {[25, 50, 100].map((n) => <option key={n} value={n}>{t("{n} / page", { n })}</option>)}
      </select>
      <div className="flex items-center gap-1">
        <button className="btn btn-sm btn-icon" disabled={page <= 1} onClick={() => set({ page: String(page - 1) }, false)} aria-label={t("Previous page")}><ChevronLeft className="h-4 w-4" /></button>
        <span className="min-w-[70px] text-center tabular-nums">{page} / {pages}</span>
        <button className="btn btn-sm btn-icon" disabled={page >= pages} onClick={() => set({ page: String(page + 1) }, false)} aria-label={t("Next page")}><ChevronRight className="h-4 w-4" /></button>
      </div>
      {showDensity && (
        <button className="btn btn-sm btn-ghost" title={t("Table density")} onClick={() => set({ density: density === "compact" ? "standard" : "compact" }, false)}>
          {density === "compact" ? <Rows3 className="h-4 w-4" /> : <Rows4 className="h-4 w-4" />}
          {density === "compact" ? t("Standard") : t("Compact")}
        </button>
      )}
    </div>
  );
}

export function SearchBox({ placeholder = "Search", param = "q", fields }: { placeholder?: string; param?: string; fields?: { value: string; label: string }[] }) {
  const t = useT();
  const { sp, set } = useUrlParams();
  return (
    <form
      className="flex items-center gap-0"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        set({ [param]: String(f.get(param) ?? ""), ...(fields ? { field: String(f.get("field") ?? "all") } : {}) });
      }}
    >
      {fields && (
        <select name="field" defaultValue={sp.get("field") ?? "all"} className="input w-auto rounded-r-none border-r-0 text-[12.5px]" aria-label={t("Search field")}>
          {fields.map((f) => <option key={f.value} value={f.value}>{t(f.label)}</option>)}
        </select>
      )}
      <input name={param} defaultValue={sp.get(param) ?? ""} placeholder={t(placeholder)} className={`input w-[300px] ${fields ? "rounded-l-none" : ""}`} aria-label={t(placeholder)} />
      <button className="btn ml-2" type="submit">{t("Search")}</button>
    </form>
  );
}

export function FilterSelect({ param, label, options, allLabel = "All" }: { param: string; label: string; options: { value: string; label: string }[]; allLabel?: string }) {
  const t = useT();
  const { sp, set } = useUrlParams();
  return (
    <select className="input h-[32px] w-auto text-[12.5px]" aria-label={t(label)} value={sp.get(param) ?? ""} onChange={(e) => set({ [param]: e.target.value || null })}>
      <option value="">{t(label)}: {t(allLabel)}</option>
      {options.map((o) => <option key={o.value} value={o.value}>{t(o.label)}</option>)}
    </select>
  );
}

export function LinkTabs({ tabs, active }: { tabs: { key: string; label: string; href: string; count?: number }[]; active: string }) {
  const t = useT();
  return (
    <div className="mb-4 flex gap-5 border-b border-line">
      {tabs.map((tab) => (
        <Link key={tab.key} href={tab.href} className={`-mb-px border-b-2 pb-2 text-[13.5px] ${tab.key === active ? "border-primary font-medium text-primary" : "border-transparent text-ink-2 hover:text-ink"}`}>
          {t(tab.label)}{tab.count !== undefined && <span className="ml-1.5 text-ink-3">{tab.count}</span>}
        </Link>
      ))}
    </div>
  );
}
