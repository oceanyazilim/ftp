/**
 * Granular permissions and default system roles. Roles are data (stored in the
 * roles/role_permissions tables) — these are only the seeded defaults; an
 * administrator can adjust role permissions without code changes.
 */

export const PERMISSIONS = {
  "release.read": "View releases, tracks and assets",
  "release.create": "Create releases",
  "release.update": "Edit release and track metadata, upload assets",
  "release.delete_draft": "Delete draft releases that were never delivered",
  "release.archive": "Archive releases",
  "release.validate": "Run validation",
  "release.review": "Approve releases or request corrections",
  "release.prepare": "Prepare delivery packages (no network access)",
  "delivery.read": "View deliveries and delivery history",
  "delivery.send": "Send prepared packages to the partner (explicit confirmation)",
  "delivery.retry": "Retry or resume failed deliveries",
  "delivery.cancel": "Cancel queued deliveries",
  "delivery.acknowledge": "Record partner acceptance or rejection",
  "artist.read": "View artists",
  "artist.manage": "Create and edit artists",
  "artist.legal_name": "View and edit artists' legal names",
  "label.read": "View labels",
  "label.manage": "Create and edit labels",
  "analytics.read": "View analytics",
  "analytics.import": "Import analytics reports",
  "finance.read": "View financial reports and statements",
  "finance.import": "Import financial reports",
  "finance.export": "Generate and export financial reports",
  "finance.splits": "Manage revenue splits",
  "rights.read": "View rights cases",
  "rights.manage": "Create and manage rights cases and documents",
  "promotion.read": "View campaigns and promotional assets",
  "promotion.manage": "Manage campaigns and promotional assets",
  "documents.read": "View legal documents",
  "documents.manage": "Upload and manage legal documents",
  "partner.read": "View distribution partner settings and rules",
  "partner.manage": "Manage partner connections, credentials and rules",
  "organization.manage": "Manage organization settings",
  "users.manage": "Invite and manage users and their roles",
  "audit.read": "Read audit logs",
  "system.manage": "System administration (organizations, storage, security)",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as Permission[];

export type RoleKey =
  | "SUPER_ADMIN" | "ORG_ADMIN" | "LABEL_MANAGER" | "AR_MANAGER" | "DELIVERY_OPERATOR" | "FINANCE_MANAGER"
  | "RIGHTS_MANAGER" | "ARTIST" | "VIEWER";

const READ_CATALOG: Permission[] = ["release.read", "artist.read", "label.read", "delivery.read"];

export const SYSTEM_ROLES: Record<RoleKey, { name: string; description: string; global: boolean; permissions: Permission[] }> = {
  SUPER_ADMIN: {
    name: "Super Administrator", global: true, description: "System administration, organizations, partner connections, users and settings.",
    permissions: ALL_PERMISSIONS,
  },
  ORG_ADMIN: {
    name: "Organization Administrator", global: false, description: "Manages its own organization, labels, users, catalog and reports.",
    permissions: ALL_PERMISSIONS.filter((p) => !["system.manage", "partner.manage"].includes(p)),
  },
  LABEL_MANAGER: {
    name: "Label Manager", global: false, description: "Catalog management for assigned labels.",
    permissions: [...READ_CATALOG, "release.create", "release.update", "release.delete_draft", "release.archive", "release.validate",
      "release.prepare", "artist.manage", "analytics.read", "promotion.read", "promotion.manage", "documents.read"],
  },
  AR_MANAGER: {
    name: "A&R Manager", global: false, description: "Creates releases, manages artists and metadata.",
    permissions: [...READ_CATALOG, "release.create", "release.update", "release.delete_draft", "release.validate", "artist.manage", "promotion.read"],
  },
  DELIVERY_OPERATOR: {
    name: "Delivery Operator", global: false, description: "Validation, package preparation and (if granted) manual delivery.",
    permissions: [...READ_CATALOG, "release.validate", "release.prepare", "delivery.send", "delivery.retry", "delivery.cancel", "delivery.acknowledge", "partner.read"],
  },
  FINANCE_MANAGER: {
    name: "Finance Manager", global: false, description: "Financial reports, royalty calculations and statements.",
    permissions: ["release.read", "artist.read", "label.read", "finance.read", "finance.import", "finance.export", "finance.splits", "analytics.read", "analytics.import"],
  },
  RIGHTS_MANAGER: {
    name: "Rights Manager", global: false, description: "Rights cases and related documents.",
    permissions: ["release.read", "artist.read", "label.read", "rights.read", "rights.manage", "documents.read", "documents.manage"],
  },
  ARTIST: {
    name: "Artist", global: false, description: "Views releases and reports explicitly assigned to them.",
    permissions: ["release.read", "artist.read", "analytics.read", "finance.read"],
  },
  VIEWER: {
    name: "Viewer", global: false, description: "Limited read-only access.",
    permissions: ["release.read", "artist.read", "label.read"],
  },
};

/** Resolved authorization scope of the current user within the active organization. */
export interface Scope {
  userId: string;
  organizationId: string;
  isSuperAdmin: boolean;
  permissions: Set<Permission>;
  /** null = all labels in the organization; otherwise only these label ids. */
  labelIds: string[] | null;
  /** null = no artist restriction; otherwise only releases with these artists. */
  artistIds: string[] | null;
}

export function can(scope: Scope, p: Permission): boolean {
  return scope.permissions.has(p);
}

export interface RoleGrant {
  roleKey: string;
  permissions: string[];
  organizationId: string | null;
  labelId: string | null;
  artistId: string | null;
}

/**
 * Combines role grants into a scope for one organization.
 * - Global grants (organizationId null, e.g. SUPER_ADMIN) apply everywhere.
 * - A grant restricted to a label limits catalog visibility to those labels,
 *   unless another org-wide grant gives unrestricted access.
 */
export function resolveScope(userId: string, organizationId: string, grants: RoleGrant[]): Scope {
  const perms = new Set<Permission>();
  let unrestrictedLabels = false;
  let unrestrictedArtists = false;
  const labelIds = new Set<string>();
  const artistIds = new Set<string>();
  let isSuperAdmin = false;
  for (const g of grants) {
    if (g.organizationId !== null && g.organizationId !== organizationId) continue;
    if (g.roleKey === "SUPER_ADMIN" && g.organizationId === null) isSuperAdmin = true;
    for (const p of g.permissions) if (p in PERMISSIONS) perms.add(p as Permission);
    if (g.labelId) labelIds.add(g.labelId);
    if (g.artistId) artistIds.add(g.artistId);
    if (!g.labelId && !g.artistId) {
      unrestrictedLabels = true;
      unrestrictedArtists = true;
    }
  }
  return {
    userId, organizationId, isSuperAdmin, permissions: perms,
    // Artist-only grants restrict by artist; label grants restrict by label. No grants => nothing visible.
    labelIds: unrestrictedLabels ? null : labelIds.size ? [...labelIds] : artistIds.size ? null : [],
    artistIds: unrestrictedArtists || artistIds.size === 0 ? null : [...artistIds],
  };
}
