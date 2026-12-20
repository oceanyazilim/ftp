import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { t, statusText } from "../i18n";
import type { DeliveryStatus, Readiness } from "../types";

// ---------------- Bildirimler ----------------
type Toast = { id: number; kind: "ok" | "error" | "info"; text: string };
const ToastCtx = createContext<(kind: Toast["kind"], text: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((kind: Toast["kind"], text: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), kind === "error" ? 9000 : 4000);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[420px] flex-col gap-2">
        {items.map((i) => (
          <div
            key={i.id}
            role="status"
            className={`pointer-events-auto rounded-md border px-3 py-2 text-sm shadow-lg ${
              i.kind === "error"
                ? "border-red-700 bg-red-950 text-red-100"
                : i.kind === "ok"
                  ? "border-emerald-700 bg-emerald-950 text-emerald-100"
                  : "border-ink-600 bg-ink-800 text-ink-100"
            }`}
          >
            {i.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);

// ---------------- Rozetler ----------------
const tone = {
  gray: "bg-ink-700/70 text-ink-200",
  blue: "bg-sky-500/15 text-sky-300",
  green: "bg-emerald-500/15 text-emerald-300",
  amber: "bg-amber-500/15 text-amber-300",
  red: "bg-red-500/15 text-red-300",
  violet: "bg-violet-500/15 text-violet-300",
};
export function Badge({ color = "gray", children, title }: { color?: keyof typeof tone; children: ReactNode; title?: string }) {
  return (
    <span className={`badge ${tone[color]}`} title={title}>
      {children}
    </span>
  );
}

export function ReadinessBadge({ r }: { r: Readiness }) {
  const c = r === "ready" ? "green" : r === "draft" ? "gray" : "amber";
  return <Badge color={c}>{t(`readiness.${r}`)}</Badge>;
}

export function StatusBadge({ s }: { s: DeliveryStatus | null }) {
  if (!s) return <span className="text-ink-400">{t("common.none")}</span>;
  const c: Record<DeliveryStatus, keyof typeof tone> = {
    ready: "gray",
    queued: "blue",
    uploading: "blue",
    paused: "amber",
    failed: "red",
    cancelled: "gray",
    uploaded_awaiting: "violet",
    accepted: "green",
    rejected: "red",
  };
  return <Badge color={c[s]}>{statusText(s)}</Badge>;
}

// ---------------- Modal ----------------
export function Modal({ title, children, onClose, wide }: { title: string; children: ReactNode; onClose: () => void; wide?: boolean }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/60 p-6" onMouseDown={onClose}>
      <div
        role="dialog"
        aria-label={title}
        className={`card max-h-full w-full overflow-auto ${wide ? "max-w-4xl" : "max-w-lg"}`}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="card-h flex items-center justify-between">
          <span>{title}</span>
          <button className="btn btn-ghost btn-sm" onClick={onClose} aria-label={t("common.close")}>
            ✕
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  );
}

export function useConfirm() {
  const [state, setState] = useState<{ text: string; resolve: (v: boolean) => void; danger?: boolean } | null>(null);
  const confirm = (text: string, danger = false) => new Promise<boolean>((resolve) => setState({ text, resolve, danger }));
  const node = state ? (
    <Modal
      title="Onay"
      onClose={() => {
        state.resolve(false);
        setState(null);
      }}
    >
      <p className="mb-4 whitespace-pre-line text-sm text-ink-200">{state.text}</p>
      <div className="flex justify-end gap-2">
        <button
          className="btn"
          onClick={() => {
            state.resolve(false);
            setState(null);
          }}
        >
          {t("common.cancel")}
        </button>
        <button
          className={`btn ${state.danger ? "btn-danger" : "btn-primary"}`}
          onClick={() => {
            state.resolve(true);
            setState(null);
          }}
        >
          {t("common.yes")}
        </button>
      </div>
    </Modal>
  ) : null;
  return { confirm, node };
}

// ---------------- Alanlar ----------------
export function Field({
  label,
  hint,
  error,
  children,
  id,
}: {
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
  id?: string;
}) {
  return (
    <div id={id} className="scroll-mt-24">
      <label className="label">{label}</label>
      {children}
      {error ? <p className="mt-1 text-xs text-red-300">{error}</p> : hint ? <p className="hint">{hint}</p> : null}
    </div>
  );
}

/** Tekrarlanabilir kişi alanı: her kişi ayrı satır. Kullanıcıdan ';' ile birleşik metin istenmez. */
export function NameList({
  values,
  onChange,
  placeholder,
  disabled,
  invalid,
}: {
  values: string[];
  onChange: (v: string[]) => void;
  placeholder?: string;
  disabled?: boolean;
  invalid?: boolean;
}) {
  const list = values.length ? values : [""];
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const set = (i: number, v: string) => {
    const n = [...list];
    n[i] = v;
    onChange(n);
  };
  return (
    <div className="flex flex-col gap-1.5">
      {list.map((v, i) => (
        <div key={i} className="flex gap-1.5">
          <input
            ref={(el) => {
              refs.current[i] = el;
            }}
            className={`input ${invalid && !v.trim() && i === 0 ? "input-error" : ""} ${v.includes(";") ? "input-error" : ""}`}
            value={v}
            disabled={disabled}
            placeholder={placeholder}
            onChange={(e) => set(i, e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                onChange([...list, ""]);
                setTimeout(() => refs.current[i + 1]?.focus(), 0);
              }
            }}
          />
          {list.length > 1 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm text-ink-400"
              disabled={disabled}
              title={t("common.remove")}
              onClick={() => onChange(list.filter((_, j) => j !== i))}
            >
              ✕
            </button>
          )}
        </div>
      ))}
      <button type="button" className="btn btn-ghost btn-sm self-start text-accent" disabled={disabled} onClick={() => onChange([...list, ""])}>
        + kişi ekle
      </button>
    </div>
  );
}

export function ProgressBar({ value, max, tone: tn = "accent" }: { value: number; max: number; tone?: "accent" | "green" }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 0;
  return (
    <div className="h-1.5 w-full overflow-hidden rounded bg-ink-800">
      <div className={`h-full ${tn === "green" ? "bg-emerald-500" : "bg-accent"} transition-[width] duration-200`} style={{ width: `${pct}%` }} />
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="rounded-lg border border-dashed border-ink-700 p-10 text-center text-ink-400">{children}</div>;
}

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="sticky top-0 z-10 flex items-center justify-between gap-4 border-b border-ink-800 bg-ink-950/95 px-6 py-3 backdrop-blur">
      <h1 className="text-lg font-semibold">{title}</h1>
      <div className="flex items-center gap-2">{children}</div>
    </div>
  );
}
