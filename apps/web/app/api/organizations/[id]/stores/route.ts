import { z } from "zod";
import { setOrganizationStoreScope } from "@ocean/services";
import { route } from "@/lib/server/api";

/** Which stores an account distributes to. Platform administrators only (system.manage). */
export const PUT = route({ permission: "system.manage", body: z.object({ stores: z.array(z.string().min(1).max(200)).max(500) }) },
  async ({ ctx, params, body }) => setOrganizationStoreScope(ctx, params.id!, body.stores));
