/**
 * Versioned partner rules.
 *
 * - PARTNER_CONFIRMED values are usable for PRODUCTION deliveries.
 * - TEST_ONLY values are usable ONLY for TEST deliveries (to a connection that
 *   is explicitly flagged as a test environment). They are never silently
 *   promoted to production.
 * - UNCONFIRMED values are never used.
 * - NOT_APPLICABLE means the partner confirmed the rule does not apply.
 */
import type { DeliveryMode, RuleStatus } from "@ocean/shared/status";
import { stableStringify } from "@ocean/shared/format";

export interface RuleValue {
  key: string;
  value: string | null;
  status: RuleStatus;
  source: string;
  version: number;
  confirmedAt: string | null;
  confirmedBy: string | null;
  note: string;
}

export interface RuleDefinition {
  key: string;
  label: string;
  description: string;
  /** Profile rules are fixed partner facts; pending rules await confirmation. */
  group: "profile" | "pending";
  /** If true and not usable, a PRODUCTION (or TEST) delivery is blocked. */
  critical: boolean;
  example?: string;
}

export class RuleSet {
  private readonly map: Map<string, RuleValue>;
  constructor(readonly rules: readonly RuleValue[], readonly mode: DeliveryMode) {
    this.map = new Map(rules.map((r) => [r.key, r]));
  }

  get(key: string): RuleValue | undefined {
    return this.map.get(key);
  }

  /** Usable value for the current delivery mode, or null. */
  value(key: string): string | null {
    const r = this.map.get(key);
    if (!r) return null;
    const v = r.value?.trim() || null;
    if (!v) return null;
    if (r.status === "PARTNER_CONFIRMED") return v;
    if (r.status === "TEST_ONLY" && this.mode === "TEST") return v;
    return null;
  }

  isNotApplicable(key: string): boolean {
    return this.map.get(key)?.status === "NOT_APPLICABLE";
  }

  /** True when the rule is satisfied: usable value or confirmed N/A. */
  satisfied(key: string): boolean {
    return this.value(key) !== null || this.isNotApplicable(key);
  }

  /** True if a usable value only exists because of a TEST_ONLY rule. */
  usesTestValue(key: string): boolean {
    return this.mode === "TEST" && this.map.get(key)?.status === "TEST_ONLY" && this.value(key) !== null;
  }

  /** Content fingerprint: a prepared package records it; a change forces re-preparation. */
  fingerprint(): string {
    const material = [...this.rules]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((r) => ({ k: r.key, s: r.status, v: r.value ?? "", n: r.version }));
    return fnv1a64(stableStringify({ mode: this.mode, rules: material }));
  }

  versions(): Record<string, number> {
    return Object.fromEntries(this.rules.map((r) => [r.key, r.version]));
  }
}

/** Small, dependency-free, browser-safe 64-bit FNV-1a hash (hex). Not a security primitive. */
export function fnv1a64(s: string): string {
  let h = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const bytes = new TextEncoder().encode(s);
  for (const b of bytes) {
    h ^= BigInt(b);
    h = (h * prime) & 0xffffffffffffffffn;
  }
  return h.toString(16).padStart(16, "0");
}

export interface RuleGate {
  rule: string;
  blocking: boolean;
  message: string;
}
