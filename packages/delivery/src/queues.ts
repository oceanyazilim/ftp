/** BullMQ queue names and job payloads shared by web (producer) and worker (consumer). */
export const QUEUES = {
  media: "ocean-media",
  package: "ocean-package",
  delivery: "ocean-delivery",
  imports: "ocean-imports",
  reports: "ocean-reports",
  maintenance: "ocean-maintenance",
} as const;

export interface MediaJob { kind: "audio" | "artwork"; assetId: string; organizationId: string }
export interface PackageJob { deliveryId: string; organizationId: string; requestedBy: string }
/** Created ONLY by an explicit, confirmed "Send delivery" request. */
export interface DeliveryJob { deliveryId: string; organizationId: string; requestedBy: string; idempotencyKey: string }
export interface ImportJobPayload { importJobId: string; organizationId: string; phase: "parse" | "commit" }
export interface ReportJob { reportId: string; organizationId: string }
export interface MaintenanceJob { task: "deadline-notifications" | "audit-retention" | "upload-session-cleanup" }
