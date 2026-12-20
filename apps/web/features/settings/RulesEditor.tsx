"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { History, Pencil } from "lucide-react";
import { api } from "@/lib/client";
import { Banner, Field } from "@/components/ui/primitives";
import { Modal, useToast } from "@/components/ui/overlay";
import { RuleStatusPill } from "@/components/ui/status";
import { useT } from "@/components/shell/I18n";

interface RuleVersion { id: string; version: number; value: string | null; status: string; source: string; note: string; confirmedAt: string | null; createdAt: string }
export interface RuleRow {
  definition: { key: string; label: string; description: string; group: "profile" | "pending"; critical: boolean; example?: string };
  rule: null | { currentVersion: RuleVersion | null; versions: RuleVersion[] };
}

const SOURCE: Record<string, string> = { MANUAL: "Manual", PARTNER_MESSAGE: "Partner message", USER_CONFIRMATION: "User confirmation", LEGACY_IMPORT: "Desktop app import", SYSTEM_DEFAULT: "System default" };

export function RulesEditor({ partnerId, rows, canManage, testExamples }: { partnerId: string; rows: RuleRow[]; canManage: boolean; testExamples: Record<string, string> }) {
  const t = useT();
  const [edit, setEdit] = useState<RuleRow | null>(null);
  const [hist, setHist] = useState<RuleRow | null>(null);
  const groups: ["profile" | "pending", string][] = [["profile", "Fixed partner profile rules"], ["pending", "Rules awaiting partner confirmation"]];
  return (
    <div className="space-y-6">
      {groups.map(([g, title]) => (
        <section key={g}>
          <div className="h-section mb-2">{t(title)}</div>
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="tbl min-w-[1000px]">
              <thead><tr><th>{t("Rule")}</th><th>{t("Value")}</th><th>{t("Status")}</th><th>{t("Source")}</th><th>{t("Confirmed")}</th><th>{t("Version")}</th><th></th></tr></thead>
              <tbody>
                {rows.filter((r) => r.definition.group === g).map((r) => {
                  const v = r.rule?.currentVersion;
                  const tone = v?.status === "PARTNER_CONFIRMED" ? "" : v?.status === "TEST_ONLY" ? "[&>td]:bg-[#fdfbf1]" : v?.status === "NOT_APPLICABLE" ? "" : "[&>td]:bg-[#fcf6f6]";
                  return (
                    <tr key={r.definition.key} className={`${tone} [&>td]:h-14`}>
                      <td className="max-w-[340px]">
                        <div className="font-medium">{t(r.definition.label)}{r.definition.critical && <span className="ml-1.5 text-[11px] font-normal uppercase tracking-wide text-error">{t("blocking")}</span>}</div>
                        <div className="mono text-[11.5px] text-ink-3">{r.definition.key}</div>
                      </td>
                      <td className="mono max-w-[300px] break-all text-[12.5px]">{v?.value ?? <span className="text-ink-3">—</span>}</td>
                      <td><RuleStatusPill status={v?.status ?? "UNCONFIRMED"} /></td>
                      <td className="text-ink-2">{v ? (SOURCE[v.source] ? t(SOURCE[v.source]) : v.source) : "—"}</td>
                      <td className="text-ink-2">{v?.confirmedAt ? new Date(v.confirmedAt).toLocaleDateString() : "—"}</td>
                      <td className="tabular-nums text-ink-2">v{v?.version ?? 0}</td>
                      <td className="whitespace-nowrap">
                        <button className="btn btn-ghost btn-icon" aria-label={t("History")} onClick={() => setHist(r)}><History className="h-4 w-4" /></button>
                        {canManage && <button className="btn btn-ghost btn-icon" aria-label={t("Edit rule")} onClick={() => setEdit(r)}><Pencil className="h-4 w-4" /></button>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      ))}
      {edit && <RuleDialog partnerId={partnerId} row={edit} example={testExamples[edit.definition.key]} onClose={() => setEdit(null)} />}
      <Modal open={!!hist} onOpenChange={(o) => !o && setHist(null)} title={t("History — {rule}", { rule: hist ? t(hist.definition.label) : "" })} width={720}>
        <table className="tbl">
          <thead><tr><th>{t("Version")}</th><th>{t("Value")}</th><th>{t("Status")}</th><th>{t("Source")}</th><th>{t("Note")}</th><th>{t("Created")}</th></tr></thead>
          <tbody>{hist?.rule?.versions.map((v) => <tr key={v.id} className="[&>td]:h-10"><td>v{v.version}</td><td className="mono text-[12px]">{v.value ?? "—"}</td><td><RuleStatusPill status={v.status} /></td><td>{SOURCE[v.source] ? t(SOURCE[v.source]) : SOURCE[v.source]}</td><td className="max-w-[200px] truncate">{v.note}</td><td>{new Date(v.createdAt).toLocaleString()}</td></tr>)}</tbody>
        </table>
        <div className="mt-2 text-[12px] text-ink-2">{t("Rule versions are immutable. Packages record the rule fingerprint they were prepared with.")}</div>
      </Modal>
    </div>
  );
}

function RuleDialog({ partnerId, row, example, onClose }: { partnerId: string; row: RuleRow; example?: string; onClose: () => void }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const cur = row.rule?.currentVersion;
  const [value, setValue] = useState(cur?.value ?? "");
  const [status, setStatus] = useState(cur?.status ?? "UNCONFIRMED");
  const [source, setSource] = useState<"MANUAL" | "PARTNER_MESSAGE" | "USER_CONFIRMATION">(cur?.source === "PARTNER_MESSAGE" || cur?.source === "USER_CONFIRMATION" ? cur.source : "PARTNER_MESSAGE");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open onOpenChange={(o) => !o && onClose()} title={t(row.definition.label)} description={t(row.definition.description)} width={600}
      footer={<><button className="btn" onClick={onClose}>{t("Cancel")}</button><button className="btn btn-primary" disabled={busy} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          await api(`/api/partner-rules`, { method: "PUT", body: { partnerId, key: row.definition.key, value: value || null, status, source, note, expectedVersion: cur?.version ?? 0 } });
          toast("success", t("New rule version saved. Prepared packages with the old rules must be prepared again."));
          onClose(); router.refresh();
        } catch (e) { setErr(t((e as Error).message)); } finally { setBusy(false); }
      }}>{t("Save new version")}</button></>}>
      <div className="space-y-4">
        <Field label={t("Value")} htmlFor="rv" hint={row.definition.example ? t("Example: {example}", { example: row.definition.example }) : undefined}>
          <input id="rv" className="input mono" value={value} onChange={(e) => setValue(e.target.value)} />
          {example && <button type="button" className="link mt-1 text-[12px]" onClick={() => { setValue(example); setStatus("TEST_ONLY"); setSource("USER_CONFIRMATION"); }}>{t("Use desktop test example “{example}” as TEST_ONLY", { example })}</button>}
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t("Status")} htmlFor="rs">
            <select id="rs" className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
              <option value="UNCONFIRMED">{t("Unconfirmed")}</option><option value="TEST_ONLY">{t("Test only")}</option><option value="PARTNER_CONFIRMED">{t("Partner confirmed")}</option><option value="NOT_APPLICABLE">{t("Not applicable")}</option>
            </select>
          </Field>
          <Field label={t("Source")} htmlFor="rsrc">
            <select id="rsrc" className="input" value={source} onChange={(e) => setSource(e.target.value as typeof source)}>
              <option value="PARTNER_MESSAGE">{t("Partner message")}</option><option value="USER_CONFIRMATION">{t("User confirmation")}</option><option value="MANUAL">{t("Manual")}</option>
            </select>
          </Field>
        </div>
        <Field label={t("Note")} htmlFor="rn" hint={t("e.g. reference to the partner email. Do not paste credentials.")}><textarea id="rn" className="input" rows={2} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
        {status === "TEST_ONLY" && <Banner tone="warning">{t("TEST_ONLY values apply only to deliveries through connections flagged as test environments. Production deliveries stay blocked until the partner confirms the rule.")}</Banner>}
        {status === "PARTNER_CONFIRMED" && <Banner tone="info">{t("Mark as partner confirmed only when Zvonko Digital confirmed this exact value.")}</Banner>}
        {err && <Banner tone="error">{err}</Banner>}
      </div>
    </Modal>
  );
}
