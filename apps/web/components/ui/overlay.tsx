"use client";
import * as Dialog from "@radix-ui/react-dialog";
import * as DropdownMenu from "@radix-ui/react-dropdown-menu";
import * as Tooltip from "@radix-ui/react-tooltip";
import { MoreHorizontal, X } from "lucide-react";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";
import { useT } from "@/components/shell/I18n";

/**
 * i18n helpers for shared components that may render on the server
 * (status pills, primitives): translate a text, or a span's title/aria-label,
 * in the user's language on the client.
 */
export function T({ children, vars }: { children: string; vars?: Record<string, string | number> }) {
  const t = useT();
  return <>{t(children, vars)}</>;
}

export function TSpan({ className, title, ariaLabel, children }: { className?: string; title?: string; ariaLabel?: string; children?: ReactNode }) {
  const t = useT();
  return <span className={className} title={title ? t(title) : undefined} aria-label={ariaLabel ? t(ariaLabel) : undefined}>{children}</span>;
}

export function Modal({ open, onOpenChange, title, description, children, footer, width = 560 }: {
  open: boolean; onOpenChange: (o: boolean) => void; title: ReactNode; description?: ReactNode; children: ReactNode; footer?: ReactNode; width?: number;
}) {
  const t = useT();
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-[#25282c]/40" />
        <Dialog.Content
          className="fixed left-1/2 top-[8vh] z-50 max-h-[84vh] w-[calc(100vw-32px)] -translate-x-1/2 overflow-hidden rounded-xl border border-line bg-white shadow-[0_8px_30px_rgba(0,0,0,0.12)] flex flex-col"
          style={{ maxWidth: width }}
        >
          <div className="flex items-start justify-between border-b border-line px-5 py-3.5">
            <div>
              <Dialog.Title className="text-[16px] font-semibold">{title}</Dialog.Title>
              {description && <Dialog.Description className="mt-0.5 text-[13px] text-ink-2">{description}</Dialog.Description>}
            </div>
            <Dialog.Close className="btn btn-ghost btn-icon -mr-2" aria-label={t("Close")}><X className="h-4 w-4" /></Dialog.Close>
          </div>
          <div className="overflow-y-auto px-5 py-4">{children}</div>
          {footer && <div className="flex justify-end gap-2 border-t border-line bg-subtle px-5 py-3">{footer}</div>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export interface MenuAction {
  label: string;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  title?: string;
}

export function RowActions({ actions, label = "Actions" }: { actions: MenuAction[]; label?: string }) {
  const t = useT();
  const list = actions.filter((a) => !a.hidden);
  if (!list.length) return null;
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger className="btn btn-ghost btn-icon" aria-label={t(label)}><MoreHorizontal className="h-4 w-4" /></DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="z-50 min-w-[190px] rounded-md border border-line bg-white py-1 text-[13px] shadow-[0_4px_16px_rgba(0,0,0,0.10)]">
          {list.map((a) => (
            <DropdownMenu.Item
              key={a.label}
              disabled={a.disabled}
              title={a.title ? t(a.title) : undefined}
              onSelect={() => {
                if (a.href) window.location.href = a.href;
                else a.onSelect?.();
              }}
              className={`flex cursor-pointer select-none items-center px-3 py-1.5 outline-none data-[disabled]:cursor-not-allowed data-[disabled]:text-ink-3 data-[highlighted]:bg-subtle ${a.danger ? "text-error" : "text-ink"}`}
            >
              {t(a.label)}
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function Tip({ content, children }: { content: ReactNode; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={250}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content sideOffset={4} className="z-50 max-w-xs rounded-[4px] bg-ink px-2 py-1 text-[12px] text-white">{content}</Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

// ───────────── Toasts ─────────────

type Toast = { id: number; tone: "success" | "error" | "info"; message: string };
const ToastCtx = createContext<(tone: Toast["tone"], message: string) => void>(() => undefined);

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useT();
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((tone: Toast["tone"], message: string) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, tone, message }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), tone === "error" ? 9000 : 4500);
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="fixed bottom-4 right-4 z-[60] flex w-[360px] flex-col gap-2" aria-live="polite">
        {items.map((x) => (
          <div key={x.id} className={`rounded-md border px-3 py-2.5 text-[13px] shadow-sm ${x.tone === "error" ? "border-[#e6c2c2] bg-error-bg" : x.tone === "success" ? "border-[#cfe5d4] bg-success-bg" : "border-line bg-white"}`}>
            {t(x.message)}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

export function useToast() {
  return useContext(ToastCtx);
}

export function ConfirmButton({ label, title, body, confirmLabel = "Confirm", danger, onConfirm, className = "btn btn-sm", disabled }: {
  label: ReactNode; title: string; body: ReactNode; confirmLabel?: string; danger?: boolean; onConfirm: () => Promise<void> | void; className?: string; disabled?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} disabled={disabled}>{label}</button>
      <Modal open={open} onOpenChange={setOpen} title={t(title)} width={460}
        footer={<>
          <button className="btn" onClick={() => setOpen(false)} disabled={busy}>{t("Cancel")}</button>
          <button className={`btn ${danger ? "btn-danger" : "btn-primary"}`} disabled={busy} onClick={async () => {
            setBusy(true);
            try { await onConfirm(); setOpen(false); } finally { setBusy(false); }
          }}>{busy ? t("Working…") : t(confirmLabel)}</button>
        </>}>
        <div className="text-[13.5px] text-ink-2">{body}</div>
      </Modal>
    </>
  );
}
