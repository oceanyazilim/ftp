import type { Permission } from "@ocean/auth";

/**
 * Ocean two-level navigation: primary modules in the dark top bar, their pages in the
 * secondary bar underneath. Labels are English source strings (translated with t()).
 */
export interface NavItem {
  label: string;
  href: string;
  permission?: Permission;
  /** Any of these permissions grants visibility. */
  anyOf?: Permission[];
  /** Extra path prefixes that belong to this item (e.g. detail pages). */
  match?: string[];
  exact?: boolean;
}

export interface NavModule {
  key: string;
  label: string;
  items: NavItem[];
  /** Shown in the top bar (false = reachable from the account menu only). */
  primary: boolean;
}

export const MODULES: NavModule[] = [
  {
    key: "overview", label: "Overview", primary: true, items: [
      { label: "Dashboard", href: "/overview", permission: "release.read", exact: true },
      { label: "Calendar", href: "/overview/calendar", permission: "release.read" },
      { label: "Activity", href: "/overview/activity", permission: "release.read" },
    ],
  },
  {
    key: "catalog", label: "Catalog", primary: true, items: [
      { label: "Releases", href: "/catalog/releases", permission: "release.read" },
      { label: "Tracks", href: "/catalog/tracks", permission: "release.read" },
      { label: "Artists", href: "/catalog/artists", permission: "artist.read" },
      { label: "Labels", href: "/catalog/labels", permission: "label.read" },
      { label: "Catalog optimization", href: "/analytics/optimization", permission: "release.read" },
      { label: "Assets", href: "/catalog/assets", permission: "release.read" },
    ],
  },
  {
    key: "distribution", label: "Distribution", primary: true, items: [
      { label: "Deliveries", href: "/deliveries/queue", permission: "delivery.read", match: ["/deliveries"] },
      { label: "Distribution status", href: "/distribution/status", permission: "delivery.read" },
      { label: "Partners", href: "/settings/partners", permission: "partner.manage" },
      { label: "Validation", href: "/distribution/validation", permission: "release.read" },
    ],
  },
  {
    key: "promotion", label: "Promotion", primary: true, items: [
      { label: "Release campaigns", href: "/promotion/campaigns", permission: "promotion.read" },
      { label: "Assets", href: "/promotion/assets", permission: "promotion.read" },
    ],
  },
  {
    key: "analytics", label: "Analytics", primary: true, items: [
      { label: "Overview", href: "/analytics/streams", permission: "analytics.read", match: ["/analytics/import"] },
      { label: "Daily statistics", href: "/analytics/daily", permission: "analytics.read" },
      { label: "Songs", href: "/analytics/songs", permission: "analytics.read" },
      { label: "Artists", href: "/analytics/artists", permission: "analytics.read" },
      { label: "Playlists", href: "/analytics/playlists", permission: "analytics.read" },
      { label: "Territories", href: "/analytics/territories", permission: "analytics.read" },
      { label: "Platforms", href: "/analytics/platforms", permission: "analytics.read" },
    ],
  },
  {
    key: "royalties", label: "Royalties", primary: true, items: [
      { label: "Overview", href: "/finance/overview", permission: "finance.read" },
      { label: "Statements", href: "/finance/statements", permission: "finance.read" },
      { label: "Revenue splits", href: "/finance/splits", permission: "finance.read" },
      { label: "Artist royalties", href: "/finance/balances", permission: "finance.read" },
      { label: "Finalized royalties", href: "/finance/payments", permission: "finance.read" },
      { label: "Reports", href: "/finance/reports", permission: "finance.read", match: ["/finance/import"] },
    ],
  },
  {
    key: "rights", label: "Rights", primary: true, items: [
      { label: "Claims", href: "/legal/rights-manager", permission: "rights.read", match: ["/legal/cases"] },
      { label: "Ownership", href: "/legal/ownership", permission: "rights.read" },
      { label: "Contracts", href: "/legal/documents", permission: "documents.read" },
    ],
  },
  {
    key: "settings", label: "Settings", primary: false, items: [
      { label: "Profile", href: "/settings/profile" },
      { label: "Preferences", href: "/settings/preferences" },
      { label: "Security", href: "/settings/security" },
      { label: "SFTP configuration", href: "/settings/sftp", permission: "partner.manage" },
      { label: "Partner rules", href: "/settings/partner-rules", permission: "partner.manage" },
      { label: "Storage", href: "/settings/storage", anyOf: ["system.manage", "organization.manage"] },
      { label: "System information", href: "/settings/system", permission: "system.manage" },
    ],
  },
  {
    key: "admin", label: "Administration", primary: false, items: [
      { label: "Users", href: "/admin/users", permission: "users.manage" },
      { label: "Organizations", href: "/admin/organizations", anyOf: ["system.manage", "organization.manage"] },
      { label: "Permissions", href: "/admin/permissions", anyOf: ["system.manage", "users.manage"] },
      { label: "Audit logs", href: "/admin/audit-logs", permission: "audit.read" },
    ],
  },
];

export function visible(item: NavItem, perms: Set<string>): boolean {
  if (item.anyOf) return item.anyOf.some((p) => perms.has(p));
  return !item.permission || perms.has(item.permission);
}

export function itemActive(item: NavItem, pathname: string): boolean {
  if (item.exact) return pathname === item.href;
  return [item.href, ...(item.match ?? [])].some((h) => pathname === h || pathname.startsWith(`${h}/`));
}

/** The module owning the current page (the most specific match wins). */
export function activeModule(pathname: string): NavModule | null {
  let best: { m: NavModule; len: number } | null = null;
  for (const m of MODULES) for (const i of m.items) {
    for (const h of [i.href, ...(i.match ?? [])]) {
      const hit = i.exact ? pathname === h : pathname === h || pathname.startsWith(`${h}/`);
      if (hit && (!best || h.length > best.len)) best = { m, len: h.length };
    }
  }
  return best?.m ?? null;
}

/** First page of a module the user may open. */
export function moduleHref(m: NavModule, perms: Set<string>): string | null {
  return m.items.find((i) => visible(i, perms))?.href ?? null;
}
