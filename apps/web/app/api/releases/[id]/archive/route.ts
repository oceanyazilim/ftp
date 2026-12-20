import { z } from "zod";
import { archiveRelease, unarchiveRelease } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "release.archive", body: z.object({ archived: z.boolean() }) }, async ({ ctx, params, body }) => {
  if (body.archived) await archiveRelease(ctx, params.id!);
  else await unarchiveRelease(ctx, params.id!);
  return { ok: true };
});
