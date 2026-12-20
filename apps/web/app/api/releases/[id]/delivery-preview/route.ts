import { AppError } from "@ocean/shared";
import { previewDelivery } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Pure planning — no network connection is made. */
export const GET = route({ permission: "release.prepare" }, async ({ ctx, params, req }) => {
  const connectionId = req.nextUrl.searchParams.get("connectionId");
  if (!connectionId) throw AppError.validation("connectionId is required.");
  const data = await previewDelivery(ctx, params.id!, connectionId);
  if (ctx.scope.isSuperAdmin) return data;
  const { mode, validation, plan, redelivery } = data;
  return { mode, validation: { errorCount: validation.errorCount, gates: validation.gates.some(g => g.blocking)
    ? [{ blocking: true, rule: "distribution", message: "Distribution unavailable" }] : [] },
    plan: plan && { excelFinal: plan.excelFinal, namesAreDefaults: plan.namesAreDefaults },
    planError: !plan || !plan.excelFinal || plan.namesAreDefaults ? "Distribution unavailable" : null,
    redelivery: { allowed: redelivery.allowed, onlyAfterRejection: redelivery.onlyAfterRejection, reason: redelivery.allowed ? "" : "Distribution unavailable" } };
});
