import { updateReleaseSchema } from "@ocean/validation";
import { deleteDraft, getRelease, previewValidation, updateRelease } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "release.read" }, async ({ ctx, params }) => getRelease(ctx, params.id!));

/** Smart Entry autosave: returns the updated version and fresh server-side validation. */
export const PATCH = route({ permission: "release.update", body: updateReleaseSchema }, async ({ ctx, params, body }) => {
  const r = await updateRelease(ctx, params.id!, body);
  return { version: r.version, status: r.status, validation: await previewValidation(ctx, params.id!) };
});

export const DELETE = route({ permission: "release.delete_draft" }, async ({ ctx, params }) => {
  await deleteDraft(ctx, params.id!);
  return { ok: true };
});
