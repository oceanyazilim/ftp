import { AlertCircle, CheckCircle2, Clock, Loader2, Archive, UploadCloud, XCircle, PauseCircle, FileClock, CircleDashed } from "lucide-react";
import type { ReactNode } from "react";
import { T, TSpan } from "./overlay";

type Tone = "neutral" | "muted" | "error" | "warning" | "info" | "success";

const TONE: Record<Tone, string> = {
  neutral: "bg-transparent text-ink",
  muted: "bg-[#eef0f2] text-ink-2",
  error: "bg-error-bg text-error",
  warning: "bg-warning-bg text-warning",
  info: "bg-info-bg text-primary",
  success: "bg-success-bg text-success",
};

export function Pill({ tone = "muted", icon, children, title }: { tone?: Tone; icon?: ReactNode; children: ReactNode; title?: string }) {
  return (
    <TSpan className={`pill ${TONE[tone]}`} title={title}>
      {icon}
      {children}
    </TSpan>
  );
}

const I = "h-3.5 w-3.5 shrink-0";

export const RELEASE_STATUS: Record<string, { label: string; tone: Tone; icon: ReactNode }> = {
  DRAFT: { label: "Draft", tone: "muted", icon: <CircleDashed className={I} /> },
  VALIDATING: { label: "Validating", tone: "warning", icon: <Loader2 className={`${I} animate-spin`} /> },
  VALIDATION_FAILED: { label: "Validation failed", tone: "error", icon: <AlertCircle className={I} /> },
  READY: { label: "Ready for delivery", tone: "neutral", icon: <CheckCircle2 className={`${I} text-primary`} /> },
  ACTION_REQUIRED: { label: "Action required", tone: "error", icon: <AlertCircle className={I} /> },
  ARCHIVED: { label: "Archived", tone: "muted", icon: <Archive className={I} /> },
};

export const DELIVERY_STATUS: Record<string, { label: string; tone: Tone; icon: ReactNode }> = {
  NOT_PREPARED: { label: "Not prepared", tone: "neutral", icon: null },
  PREPARING: { label: "Preparing package", tone: "warning", icon: <Loader2 className={`${I} animate-spin`} /> },
  PREPARED: { label: "Package prepared", tone: "neutral", icon: <FileClock className={`${I} text-ink-2`} /> },
  QUEUED: { label: "Queued", tone: "info", icon: <Clock className={I} /> },
  UPLOADING: { label: "Uploading", tone: "info", icon: <UploadCloud className={I} /> },
  INTERRUPTED: { label: "Interrupted", tone: "warning", icon: <PauseCircle className={I} /> },
  FAILED: { label: "Failed", tone: "error", icon: <XCircle className={I} /> },
  UPLOADED: { label: "Uploaded", tone: "neutral", icon: <UploadCloud className={`${I} text-ink-2`} /> },
  CANCELLED: { label: "Cancelled", tone: "muted", icon: null },
};

/** Acknowledgement. "Accepted" is the only state that means the partner took the release; nothing says "Live". */
export const ACK_STATUS: Record<string, { label: string; tone: Tone; icon: ReactNode }> = {
  NOT_APPLICABLE: { label: "—", tone: "neutral", icon: null },
  PENDING: { label: "Awaiting acknowledgement", tone: "warning", icon: <Clock className={I} /> },
  ACCEPTED: { label: "Accepted", tone: "neutral", icon: <CheckCircle2 className={`${I} text-success`} /> },
  REJECTED: { label: "Rejected", tone: "error", icon: <XCircle className={I} /> },
};

export const RULE_STATUS: Record<string, { label: string; tone: Tone }> = {
  UNCONFIRMED: { label: "Unconfirmed", tone: "error" },
  TEST_ONLY: { label: "Test only", tone: "warning" },
  PARTNER_CONFIRMED: { label: "Partner confirmed", tone: "success" },
  NOT_APPLICABLE: { label: "Not applicable", tone: "muted" },
};

export function ReleaseStatus({ status }: { status: string }) {
  const s = RELEASE_STATUS[status] ?? { label: status, tone: "muted" as Tone, icon: null };
  return <Pill tone={s.tone} icon={s.icon}><T>{s.label}</T></Pill>;
}

export function DeliveryStatusPill({ status, ack }: { status: string; ack?: string }) {
  if (status === "UPLOADED" && ack && ack !== "NOT_APPLICABLE") {
    const a = ACK_STATUS[ack]!;
    return <Pill tone={a.tone} icon={a.icon} title="Uploaded"><T>{a.label}</T></Pill>;
  }
  const s = DELIVERY_STATUS[status] ?? { label: status, tone: "muted" as Tone, icon: null };
  if (status === "NOT_PREPARED") return <span className="text-faint">—</span>;
  return <Pill tone={s.tone} icon={s.icon}><T>{s.label}</T></Pill>;
}

export function AckPill({ ack }: { ack: string }) {
  const a = ACK_STATUS[ack] ?? ACK_STATUS.NOT_APPLICABLE!;
  if (ack === "NOT_APPLICABLE") return <span className="text-faint">—</span>;
  return <Pill tone={a.tone} icon={a.icon}><T>{a.label}</T></Pill>;
}

export function RuleStatusPill({ status }: { status: string }) {
  const s = RULE_STATUS[status] ?? { label: status, tone: "muted" as Tone };
  return <Pill tone={s.tone}><T>{s.label}</T></Pill>;
}

export const RELEASE_TYPE_LABEL: Record<string, string> = { SINGLE: "Single", EP: "EP", ALBUM: "Album" };
