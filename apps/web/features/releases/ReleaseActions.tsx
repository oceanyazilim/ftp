"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { CheckCircle2 } from "lucide-react";
import { api } from "@/lib/client";
import { Modal, RowActions, useToast } from "@/components/ui/overlay";
import { useT } from "@/components/shell/I18n";

export function ReleaseActions({ id, status, delivered, perms }: { id: string; status: string; delivered: boolean; perms: string[] }) {
  const router = useRouter();
  const toast = useToast();
  const t = useT();
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const can = (p: string) => perms.includes(p);
  const run = async (fn: () => Promise<unknown>, ok: string, after?: () => void) => {
    setBusy(true);
    try {
      await fn();
      toast("success", t(ok));
      after ? after() : router.refresh();
    } catch (e) {
      toast("error", t((e as Error).message));
    } finally { setBusy(false); }
  };
  return (
    <>
      {can("release.validate") && status !== "ARCHIVED" && (
        <button className="btn" disabled={busy} onClick={() => run(() => api(`/api/releases/${id}/validate`, { method: "POST" }), "Validation completed")}>
          <CheckCircle2 className="h-4 w-4" />{t("Validate")}
        </button>
      )}
      <RowActions label={t("More actions")} actions={[
        { label: t("Duplicate release"), hidden: !can("release.create"), onSelect: () => run(async () => { const d = await api<{ id: string }>(`/api/releases/${id}/duplicate`, { method: "POST" }); router.push(`/catalog/releases/${d.id}/edit`); }, "Duplicated (UPC/ISRC are not copied)", () => undefined) },
        { label: t("Prepare delivery"), href: `/catalog/releases/${id}?tab=distribution`, hidden: !can("release.prepare") },
        { label: status === "ARCHIVED" ? t("Restore from archive") : t("Archive"), hidden: !can("release.archive"), onSelect: () => run(() => api(`/api/releases/${id}/archive`, { body: { archived: status !== "ARCHIVED" } }), status === "ARCHIVED" ? "Restored" : "Archived") },
        { label: t("Delete draft"), danger: true, hidden: !can("release.delete_draft") || delivered || !["DRAFT", "VALIDATION_FAILED"].includes(status), onSelect: () => setConfirmDelete(true) },
      ]} />
      <Modal open={confirmDelete} onOpenChange={setConfirmDelete} title={t("Delete draft?")} width={440}
        footer={<><button className="btn" onClick={() => setConfirmDelete(false)}>{t("Cancel")}</button><button className="btn btn-danger" onClick={() => run(() => api(`/api/releases/${id}`, { method: "DELETE" }), "Draft deleted", () => router.push("/catalog/releases"))}>{t("Delete draft")}</button></>}>
        <p className="text-[13.5px] text-ink-2">{t("The draft will be deleted.")}</p>
      </Modal>
    </>
  );
}
