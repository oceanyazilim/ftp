import { redirect } from "next/navigation";

export default async function CasesPage({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = new URLSearchParams(await searchParams);
  if (!sp.has("tab")) sp.set("tab", "pending");
  redirect(`/legal/rights-manager?${sp.toString()}`);
}
