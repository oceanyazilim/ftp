import { listPartners } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "partner.manage" }, async ({ ctx }) => listPartners(ctx));
