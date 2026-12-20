"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

/** Polls server data while work is in progress (real values from the database/worker). */
export function AutoRefresh({ seconds }: { seconds: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), seconds * 1000);
    return () => clearInterval(id);
  }, [router, seconds]);
  return null;
}
