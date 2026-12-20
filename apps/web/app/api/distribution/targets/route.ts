import { distributionTargets } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "release.prepare" }, ({ ctx }) => distributionTargets(ctx));
