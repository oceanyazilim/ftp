import { AppError } from "@ocean/shared/errors";
import type { DistributionPartnerAdapter } from "./adapter";

const adapters = new Map<string, DistributionPartnerAdapter>();

export function registerAdapter(a: DistributionPartnerAdapter): void {
  adapters.set(a.key, a);
}

export function getAdapter(key: string): DistributionPartnerAdapter {
  const a = adapters.get(key);
  if (!a) throw new AppError("adapter_missing", `No delivery adapter is installed for '${key}'.`, 422);
  return a;
}

export function listAdapters(): DistributionPartnerAdapter[] {
  return [...adapters.values()];
}
