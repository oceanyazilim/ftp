import { duplicateRelease } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "release.create" }, async ({ ctx, params }) => duplicateRelease(ctx, params.id!));
