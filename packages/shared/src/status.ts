/**
 * Lifecycle enums. Release status, delivery status and partner acknowledgement
 * are three independent dimensions — never collapse them into one field.
 * These mirror the Prisma enums so that packages without a database
 * dependency can use them.
 */

export const RELEASE_STATUSES = ["DRAFT", "VALIDATING", "VALIDATION_FAILED", "READY", "ACTION_REQUIRED", "ARCHIVED"] as const;
export type ReleaseStatus = (typeof RELEASE_STATUSES)[number];

export const DELIVERY_STATUSES = [
  "NOT_PREPARED", "PREPARING", "PREPARED", "QUEUED", "UPLOADING", "INTERRUPTED", "FAILED", "UPLOADED", "CANCELLED",
] as const;
export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

export const ACK_STATUSES = ["NOT_APPLICABLE", "PENDING", "ACCEPTED", "REJECTED"] as const;
export type AckStatus = (typeof ACK_STATUSES)[number];

export const RULE_STATUSES = ["UNCONFIRMED", "TEST_ONLY", "PARTNER_CONFIRMED", "NOT_APPLICABLE"] as const;
export type RuleStatus = (typeof RULE_STATUSES)[number];

export const RELEASE_TYPES = ["SINGLE", "EP", "ALBUM"] as const;
export type ReleaseType = (typeof RELEASE_TYPES)[number];

export const DELIVERY_MODES = ["PRODUCTION", "TEST"] as const;
export type DeliveryMode = (typeof DELIVERY_MODES)[number];

/** Delivery states in which a job is (or may be) touching the remote server. */
export const ACTIVE_DELIVERY_STATUSES: DeliveryStatus[] = ["QUEUED", "UPLOADING"];
/** Delivery states that mean bytes may have reached the partner server. */
export const REACHED_SERVER_STATUSES: DeliveryStatus[] = ["UPLOADING", "INTERRUPTED", "UPLOADED", "FAILED"];

/**
 * Human labels. Note: nothing here says "Live", "Distributed" or "Published".
 * An upload is not a store release; only a partner acceptance is recorded as such.
 */
export const RELEASE_STATUS_LABEL: Record<ReleaseStatus, string> = {
  DRAFT: "Draft",
  VALIDATING: "Validating",
  VALIDATION_FAILED: "Validation failed",
  READY: "Ready for delivery",
  ACTION_REQUIRED: "Action required",
  ARCHIVED: "Archived",
};

export const DELIVERY_STATUS_LABEL: Record<DeliveryStatus, string> = {
  NOT_PREPARED: "Not prepared",
  PREPARING: "Preparing package",
  PREPARED: "Package prepared",
  QUEUED: "Queued",
  UPLOADING: "Uploading",
  INTERRUPTED: "Interrupted",
  FAILED: "Failed",
  UPLOADED: "Uploaded",
  CANCELLED: "Cancelled",
};

export const ACK_STATUS_LABEL: Record<AckStatus, string> = {
  NOT_APPLICABLE: "—",
  PENDING: "Awaiting partner acknowledgement",
  ACCEPTED: "Accepted by partner",
  REJECTED: "Rejected by partner",
};

export const RULE_STATUS_LABEL: Record<RuleStatus, string> = {
  UNCONFIRMED: "Unconfirmed",
  TEST_ONLY: "Test only",
  PARTNER_CONFIRMED: "Partner confirmed",
  NOT_APPLICABLE: "Not applicable",
};
