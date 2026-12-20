/**
 * Job processors shared by the worker service and the integration tests.
 * Only jobs explicitly created by authorized users are processed.
 */
import { QUEUES, type TransferProgress } from "@ocean/delivery";
import { convertArtworkJob, inspectAsset } from "./assets";
import { buildDeliveryPackage, processDeliveryJob, readImportResult, inspectExcelFiles } from "./deliveries";
import { commitImportJob, parseImport } from "./imports";
import { generateReport } from "./finance";
import { runConnectionTest } from "./partners";
import { notifyRightsDeadlines } from "./legal-promo";
import { cleanupUploadSessions, runAuditRetention } from "./overview";
import { getSetting } from "./admin";

export interface ProcessorDeps {
  workerId: string;
  signal: AbortSignal;
  publishProgress: (deliveryId: string, p: TransferProgress & { attempt: number }) => void;
  isCancelled: (deliveryId: string) => Promise<boolean>;
  backoffBaseMs?: number;
}

export async function processJob(queueName: string, jobName: string, data: Record<string, unknown>, deps: ProcessorDeps): Promise<unknown> {
  switch (`${queueName}:${jobName}`) {
    case `${QUEUES.media}:inspect`:
      return inspectAsset(data as { kind: "audio" | "artwork"; assetId: string });
    case `${QUEUES.media}:convert-artwork`:
      return convertArtworkJob(data as { assetId: string; px: number; background?: string; actorId: string });
    case `${QUEUES.package}:build`:
      return buildDeliveryPackage(String(data.deliveryId));
    case `${QUEUES.delivery}:upload`:
      return processDeliveryJob(data as { deliveryId: string; requestedBy: string; idempotencyKey: string }, deps);
    case `${QUEUES.delivery}:connection-test`:
      return runConnectionTest(String(data.connectionId), String(data.actorId));
    case `${QUEUES.delivery}:import-result`:
      return readImportResult(String(data.deliveryId));
    case `${QUEUES.delivery}:check-excel-files`:
      return inspectExcelFiles(String(data.deliveryId));
    case `${QUEUES.imports}:parse`:
      return parseImport(String(data.importJobId));
    case `${QUEUES.imports}:commit`:
      return commitImportJob(String(data.importJobId));
    case `${QUEUES.reports}:generate`:
      return generateReport(String(data.reportId));
    case `${QUEUES.maintenance}:deadline-notifications`:
      return notifyRightsDeadlines();
    case `${QUEUES.maintenance}:upload-session-cleanup`:
      return cleanupUploadSessions();
    case `${QUEUES.maintenance}:audit-retention`: {
      const days = await getSetting<number>("audit.retentionDays", Number(process.env.AUDIT_RETENTION_DAYS || 730));
      return runAuditRetention(Math.max(30, days));
    }
    default:
      throw new Error(`Unknown job ${queueName}:${jobName}`);
  }
}
