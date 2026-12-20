"use client";
/**
 * Chunked, resumable uploads (8 MiB chunks) with progress, cancel and retry.
 * The server validates size, file signature, SHA-256 and authorization; the
 * file name is display-only and never becomes a storage path.
 */
import { UploadCloud, X, RotateCcw } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { api, ApiError } from "@/lib/client";
import { fmtBytes } from "@/lib/format";
import { useT } from "@/components/shell/I18n";

export type UploadPurpose = "artwork" | "audio" | "release-document" | "rights-document" | "legal-document" | "promo-asset" | "label-logo" | "artist-image";

export interface UploadResult { id: string; kind: string; filename: string; sizeBytes: number; sha256: string }

type State = { phase: "idle" | "uploading" | "finishing" | "done" | "error" | "cancelled"; sent: number; total: number; error?: string; sessionId?: string };

export function useChunkedUpload() {
  const [state, setState] = useState<State>({ phase: "idle", sent: 0, total: 0 });
  const abort = useRef<AbortController | null>(null);

  const run = useCallback(async (file: File, purpose: UploadPurpose, targetId: string, extra?: Record<string, unknown>, resumeId?: string): Promise<UploadResult | null> => {
    abort.current = new AbortController();
    try {
      let session: { id: string; chunkSize: number; receivedBytes: number };
      if (resumeId) {
        const s = await api<{ id: string; chunkSize: number; receivedBytes: number }>(`/api/uploads/${resumeId}`);
        session = s;
      } else {
        session = await api(`/api/uploads`, { body: { purpose, targetId, filename: file.name, size: file.size } });
      }
      setState({ phase: "uploading", sent: session.receivedBytes, total: file.size, sessionId: session.id });
      let offset = session.receivedBytes;
      while (offset < file.size) {
        const chunk = file.slice(offset, Math.min(file.size, offset + session.chunkSize));
        let attempt = 0;
        for (;;) {
          try {
            const r = await api<{ receivedBytes: number }>(`/api/uploads/${session.id}`, {
              method: "PUT", raw: chunk, headers: { "content-type": "application/octet-stream", "upload-offset": String(offset) }, signal: abort.current.signal,
            });
            offset = r.receivedBytes;
            break;
          } catch (e) {
            if (abort.current.signal.aborted) throw e;
            if (e instanceof ApiError && e.code === "upload_offset_mismatch" && typeof e.details?.received === "number") { offset = e.details.received; break; }
            if (e instanceof ApiError && e.status < 500) throw e;
            if (++attempt > 3) throw e;
            await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
          }
        }
        setState((s) => ({ ...s, sent: offset }));
      }
      setState((s) => ({ ...s, phase: "finishing" }));
      const result = await api<UploadResult>(`/api/uploads/${session.id}/complete`, { body: extra ?? {} });
      setState((s) => ({ ...s, phase: "done", sent: file.size }));
      return result;
    } catch (e) {
      if (abort.current?.signal.aborted) {
        setState((s) => ({ ...s, phase: "cancelled" }));
        return null;
      }
      setState((s) => ({ ...s, phase: "error", error: e instanceof Error ? e.message : "Upload failed" }));
      return null;
    }
  }, []);

  const cancel = useCallback(async () => {
    abort.current?.abort();
    if (state.sessionId) await api(`/api/uploads/${state.sessionId}`, { method: "DELETE" }).catch(() => undefined);
  }, [state.sessionId]);

  return { state, run, cancel, reset: () => setState({ phase: "idle", sent: 0, total: 0 }) };
}

export function FileDrop({ purpose, targetId, accept, label, hint, onDone, extra, compact }: {
  purpose: UploadPurpose; targetId: string; accept: string; label: string; hint?: string; onDone?: (r: UploadResult) => void; extra?: Record<string, unknown>; compact?: boolean;
}) {
  const t = useT();
  const { state, run, cancel, reset } = useChunkedUpload();
  const [over, setOver] = useState(false);
  const lastFile = useRef<File | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const start = async (f: File) => {
    lastFile.current = f;
    const r = await run(f, purpose, targetId, extra);
    if (r) onDone?.(r);
  };
  const busy = state.phase === "uploading" || state.phase === "finishing";
  const pct = state.total ? Math.floor((state.sent / state.total) * 100) : 0;
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => { e.preventDefault(); setOver(false); const f = e.dataTransfer.files[0]; if (f && !busy) void start(f); }}
      className={`rounded-md border border-dashed ${over ? "border-primary bg-primary-soft" : "border-line bg-subtle"} ${compact ? "px-3 py-2" : "px-4 py-4"} text-[13px]`}
    >
      <input ref={input} type="file" accept={accept} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void start(f); e.target.value = ""; }} />
      {busy ? (
        <div>
          <div className="flex items-center justify-between gap-3">
            <span className="truncate">{lastFile.current?.name}</span>
            <span className="tabular-nums text-ink-2">{state.phase === "finishing" ? t("Verifying…") : `${fmtBytes(state.sent)} / ${fmtBytes(state.total)}`}</span>
            <button type="button" className="btn btn-sm btn-ghost btn-icon" onClick={cancel} aria-label={t("Cancel upload")}><X className="h-4 w-4" /></button>
          </div>
          <div className="mt-2 h-1.5 overflow-hidden rounded bg-line"><div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} /></div>
        </div>
      ) : state.phase === "error" ? (
        <div className="flex items-center justify-between gap-3">
          <span className="text-error">{state.error ? t(state.error) : state.error}</span>
          <div className="flex gap-2">
            {lastFile.current && <button type="button" className="btn btn-sm" onClick={() => start(lastFile.current!)}><RotateCcw className="h-3.5 w-3.5" />{t("Retry")}</button>}
            <button type="button" className="btn btn-sm btn-ghost" onClick={reset}>{t("Dismiss")}</button>
          </div>
        </div>
      ) : (
        <div className="flex items-center gap-3">
          <UploadCloud className="h-5 w-5 text-ink-3" />
          <div className="min-w-0 flex-1">
            <button type="button" className="link font-medium" onClick={() => input.current?.click()}>{t(label)}</button>
            <span className="text-ink-2"> {t("or drag and drop")}</span>
            {hint && <div className="text-[12px] text-ink-3">{t(hint)}</div>}
            {state.phase === "done" && <div className="text-[12px] text-success">{t("Uploaded — server verification complete.")}</div>}
            {state.phase === "cancelled" && <div className="text-[12px] text-ink-2">{t("Upload cancelled.")}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
