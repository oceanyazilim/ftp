import { z } from "zod";
import { setRolePermissions } from "@ocean/services";
import { route } from "@/lib/server/api";

export const PUT = route({ permission: "system.manage", body: z.object({ permissions: z.array(z.string().max(60)).max(100) }) }, async ({ ctx, params, body }) => {
  await setRolePermissions(ctx, params.id!, body.permissions);
  return { ok: true };
});
