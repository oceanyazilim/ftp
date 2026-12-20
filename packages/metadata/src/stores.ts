/**
 * Store (DSP) catalogue available through Zvonko Digital.
 * Captured from the partner account's "Platforms" list (55 stores).
 *
 * These are distribution TARGETS of the partner — Ocean Delivery itself only
 * delivers to Zvonko Digital (Excel + SFTP). Used for: release distribution
 * restrictions (store include/exclude), analytics/finance store filters and
 * rights-case platform references.
 */
import data from "./data/zvonko-stores.json";

export const ZVONKO_STORES: readonly string[] = data.stores;
export const ZVONKO_STORES_SOURCE = data.source;
export const ZVONKO_STORES_CAPTURED_AT = data.capturedAt;

const storeSet = new Set(ZVONKO_STORES);
export function isZvonkoStore(name: string): boolean {
  return storeSet.has(name);
}

/** Stable key for DB storage, e.g. "Zvuk / Wink Music" -> "zvuk-wink-music". */
export function storeKey(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
}
