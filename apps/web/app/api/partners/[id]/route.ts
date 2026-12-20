import { getPartnerRules } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "partner.manage" }, async ({ ctx, params }) => {
  const r = await getPartnerRules(ctx, params.id!);
  return { partner: r.partner, rules: r.rules, gatesProduction: r.gatesProduction, gatesTest: r.gatesTest, fingerprint: r.production.fingerprint() };
});
