import type { ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Info, XCircle, Inbox } from "lucide-react";
import { T, TSpan } from "./overlay";

export function PageHeader({ title, subtitle, actions, children }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
      <div className="min-w-0">
        <h1 className="h-page truncate">{title}</h1>
        {subtitle && <div className="mt-1 max-w-[760px] text-[13.5px] text-ink-2">{subtitle}</div>}
        {children}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

const BANNER = {
  info: { cls: "border-[#cfe3f5] bg-info-bg text-ink", icon: <Info className="h-4 w-4 text-primary" /> },
  warning: { cls: "border-[#ece3bd] bg-warning-bg text-ink", icon: <AlertTriangle className="h-4 w-4 text-warning" /> },
  error: { cls: "border-[#e6c2c2] bg-error-bg text-ink", icon: <XCircle className="h-4 w-4 text-error" /> },
  success: { cls: "border-[#cfe5d4] bg-success-bg text-ink", icon: <CheckCircle2 className="h-4 w-4 text-success" /> },
};

export function Banner({ tone = "info", title, children, actions }: { tone?: keyof typeof BANNER; title?: ReactNode; children?: ReactNode; actions?: ReactNode }) {
  const b = BANNER[tone];
  return (
    <div className={`flex items-start gap-2.5 border px-3 py-2.5 text-[12px] ${b.cls}`} role={tone === "error" ? "alert" : "status"}>
      <span className="mt-0.5">{b.icon}</span>
      <div className="min-w-0 flex-1">
        {title && <div className="font-semibold">{title}</div>}
        {children && <div className={title ? "mt-0.5 text-ink-2" : ""}>{children}</div>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({ title, children, action, icon }: { title: string; children?: ReactNode; action?: ReactNode; icon?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-3 text-ink-3">{icon ?? <Inbox className="h-8 w-8" strokeWidth={1.5} />}</div>
      <div className="text-[15px] font-semibold text-ink">{title}</div>
      {children && <div className="mt-1 max-w-md text-[13px] text-ink-2">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function Field({ label, htmlFor, error, hint, required, locked, children, className }: { label: ReactNode; htmlFor?: string; error?: string; hint?: ReactNode; required?: boolean; locked?: boolean; children: ReactNode; className?: string }) {
  return (
    <div className={`fld ${error ? "fld-req" : ""} ${locked ? "fld-locked" : ""} ${className ?? ""}`}>
      <label htmlFor={htmlFor} className="label">
        {typeof label === "string" ? <T>{label}</T> : label}
        {required && <span className="ml-0.5 text-error" aria-hidden>*</span>}
      </label>
      {children}
      {error ? <div className="field-error"><T>{error}</T></div> : hint ? <div className="hint">{typeof hint === "string" ? <T>{hint}</T> : hint}</div> : null}
    </div>
  );
}

export function KeyValues({ items, cols = 1 }: { items: [ReactNode, ReactNode][]; cols?: 1 | 2 }) {
  return (
    <dl className={`kv grid gap-x-6 gap-y-2.5 ${cols === 2 ? "sm:grid-cols-2" : ""}`}>
      {items.map(([k, v], i) => (
        <div key={i} className="grid grid-cols-[150px_1fr] items-baseline gap-3">
          <dt>{k}</dt>
          <dd className="min-w-0 break-words">{v === null || v === undefined || v === "" ? <span className="text-faint">—</span> : v}</dd>
        </div>
      ))}
    </dl>
  );
}

export function Section({ title, actions, children, className }: { title?: ReactNode; actions?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${className ?? ""}`}>
      {title && (
        <div className="panel-h">
          <span>{title}</span>
          {actions && <div className="flex items-center gap-2 font-normal">{actions}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function Stat({ label, value, hint, href }: { label: string; value: ReactNode; hint?: ReactNode; href?: string }) {
  const inner = (
    <>
      <div className="text-[12.5px] font-medium text-ink-2">{label}</div>
      <div className="mt-2 text-[28px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">{value}</div>
      {hint && <div className="mt-2 text-[12px] text-ink-3">{hint}</div>}
    </>
  );
  return href ? <a href={href} className="panel block px-5 py-4 transition-[border-color,box-shadow] hover:border-ink-3/60 hover:shadow-[0_2px_8px_rgba(0,0,0,0.05)]">{inner}</a> : <div className="panel px-5 py-4">{inner}</div>;
}

export function Spinner({ className = "h-4 w-4" }: { className?: string }) {
  return <TSpan className={`inline-block animate-spin rounded-full border-2 border-current border-r-transparent ${className}`} ariaLabel="Loading" />;
}

export function Artwork({ src, size = 44, alt = "" }: { src: string | null; size?: number; alt?: string }) {
  return src ? (
    // eslint-disable-next-line @next/next/no-img-element
    <img src={src} alt={alt} width={size} height={size} loading="lazy" className="shrink-0 rounded-[3px] border border-line bg-subtle object-cover" style={{ width: size, height: size }} />
  ) : (
    <div className="flex shrink-0 items-center justify-center rounded-[3px] border border-dashed border-line bg-subtle text-[10px] text-ink-3" style={{ width: size, height: size }}>
      <T>No art</T>
    </div>
  );
}
