import { notFound } from "next/navigation";
import { isAppError, toIsoDate } from "@ocean/shared";
import { getRightsCase } from "@ocean/services";
import { permitted, requirePage } from "@/lib/server/session";
import { fmtBytes, fmtDate } from "@/lib/format";
import { PageHeader, Section } from "@/components/ui/primitives";
import { CaseEventForm, CaseForm, EvidenceUpload } from "@/features/legal/LegalClients";
import { legalRefs } from "@/features/legal/refs";
import { translator } from "@/lib/i18n";

export default async function CasePage({ params }: { params: Promise<{ caseId: string }> }) {
  const s = await requirePage("rights.read");
  const { caseId } = await params;
  const t = translator(s.prefs.locale);
  let c;
  try { c = await getRightsCase(s.ctx, caseId); } catch (e) { if (isAppError(e) && e.status === 404) notFound(); throw e; }
  const canManage = permitted(s, "rights.manage");
  return (
    <div>
      <PageHeader title={t("Rights case {number}", { number: c.caseNumber })} subtitle={`${c.claimant || t("Unknown claimant")} · ${t(c.platform.replace("_", " ").toLowerCase())} · ${t(c.status.replace("_", " ").toLowerCase())}`} />
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <Section title={t("Case details")}>
          {canManage ? (
            <CaseForm caseId={c.id} version={c.version} refs={await legalRefs(s.ctx)} initial={{
              externalClaimId: c.externalClaimId, claimant: c.claimant, platform: c.platform, category: c.category, action: c.action, labelId: c.labelId ?? "", artistId: c.artistId ?? "",
              releaseId: c.releaseId ?? "", upc: c.upc, isrc: c.isrc, territories: c.territories.join(", "), receivedDate: toIsoDate(c.receivedDate) ?? "", responseDeadline: toIsoDate(c.responseDeadline) ?? "",
              status: c.status, assignedToId: c.assignedToId ?? "", notes: c.notes, resolution: c.resolution,
            }} />
          ) : <pre className="whitespace-pre-wrap text-[13px]">{c.notes}</pre>}
        </Section>
        <div className="space-y-5">
          <Section title={t("Evidence documents")}>
            {canManage && <div className="mb-3"><EvidenceUpload caseId={c.id} /></div>}
            {c.documents.length === 0 ? <div className="text-[13px] text-ink-2">{t("No documents.")}</div> : (
              <table className="tbl"><tbody>{c.documents.map((d) => <tr key={d.id} className="[&>td]:h-10"><td><a className="link" href={`/api/assets/rights/${d.id}?download=1`}>{d.originalFilename}</a></td><td className="text-ink-2">{fmtBytes(Number(d.sizeBytes))}</td><td className="text-ink-2">{fmtDate(d.createdAt, s.prefs)}</td></tr>)}</tbody></table>
            )}
          </Section>
          <Section title={t("Correspondence & history")}>
            {canManage && <div className="mb-4"><CaseEventForm caseId={c.id} /></div>}
            <ol className="space-y-3 text-[13px]">{[...c.events].reverse().map((e) => (
              <li key={e.id} className="border-l-2 border-line pl-3">
                <div className="text-[12px] text-ink-2">{fmtDate(e.createdAt, s.prefs, { time: true })} · {c.userNames[e.createdById] ?? "—"} · {t(e.type.replace(/_/g, " ").toLowerCase())}</div>
                <div className="whitespace-pre-wrap">{e.body}</div>
              </li>
            ))}</ol>
          </Section>
        </div>
      </div>
    </div>
  );
}
