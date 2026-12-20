import { z } from "zod";
import { ruleUpdateSchema } from "@ocean/validation";
import { updateRule } from "@ocean/services";
import { route } from "@/lib/server/api";

export const PUT = route({ permission: "partner.manage", body: ruleUpdateSchema.extend({ partnerId: z.string().uuid() }) }, async ({ ctx, body }) => {
  const { partnerId, ...rest } = body;
  return updateRule(ctx, partnerId, rest);
});
