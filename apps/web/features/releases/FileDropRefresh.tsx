"use client";
import { useRouter } from "next/navigation";
import { FileDrop, type UploadPurpose } from "@/components/ui/upload";

export function FileDropRefresh(props: { purpose: UploadPurpose; targetId: string; accept: string; label: string; hint?: string; extra?: Record<string, unknown> }) {
  const router = useRouter();
  return <FileDrop {...props} onDone={() => router.refresh()} />;
}
