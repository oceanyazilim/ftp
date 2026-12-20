import { revokeGrant } from "@ocean/services";
import { route } from "@/lib/server/api";

export const DELETE = route({ permission: "users.manage" }, async ({ ctx, params }) => {
  await revokeGrant(ctx, params.id!);
  return { ok: true };
});
