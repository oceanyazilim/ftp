"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Disc3, FilePenLine, Music } from "lucide-react";
import { api } from "@/lib/client";
import { Banner } from "@/components/ui/primitives";
import { useT } from "@/components/shell/I18n";

const TYPES = [
  { type: "SINGLE", label: "Single song", hint: "Only 1 song", icon: Music },
  { type: "EP", label: "EP / Album", hint: "2 songs or more", icon: Disc3 },
] as const;

/** First step of the upload: the choice creates an empty draft and opens the wizard. */
export function ChooseType({ labelId }: { labelId: string | null }) {
  const t = useT();
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const create = async (releaseType: string) => {
    setBusy(true); setErr(null);
    try { router.push(`/catalog/releases/${(await api<{ id: string }>("/api/releases", { body: { releaseType, title: "", labelId } })).id}/edit`); } catch (e) { setErr((e as Error).message); setBusy(false); }
  };
  return (
    <div className="flex min-h-[calc(100vh-180px)] flex-col items-center justify-center py-10">
      <h1 className="mb-10 text-center text-[34px] font-bold tracking-[-0.02em]">{t("Choose your release type")}</h1>
      {err && <div className="mb-6"><Banner tone="error">{t(err)}</Banner></div>}
      <div className="grid w-full max-w-[680px] gap-8 sm:grid-cols-2">
        {TYPES.map((x) => (
          <button key={x.type} type="button" disabled={busy} onClick={() => void create(x.type)} className="flex h-[300px] flex-col items-center justify-center rounded-2xl border border-line bg-surface transition-[border-color,box-shadow] hover:border-ink-3 hover:shadow-[0_8px_28px_rgba(0,0,0,0.08)] disabled:opacity-60">
            <x.icon className="mb-8 h-16 w-16 text-primary" strokeWidth={1.75} />
            <span className="text-[26px] font-bold tracking-[-0.01em]">{t(x.label)}</span>
            <span className="mt-1.5 text-[15px] text-ink-3">{t(x.hint)}</span>
          </button>
        ))}
      </div>
      <Link href="/catalog/releases/drafts" className="mt-10 flex items-center gap-2 text-[15px] font-semibold hover:underline"><FilePenLine className="h-5 w-5" />{t("Continue one of my drafts")}</Link>
    </div>
  );
}
