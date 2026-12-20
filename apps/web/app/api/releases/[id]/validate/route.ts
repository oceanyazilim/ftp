import { previewValidation, validateRelease } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "release.read" }, async ({ ctx, params }) => previewValidation(ctx, params.id!));
export const POST = route({ permission: "release.validate" }, async ({ ctx, params }) => validateRelease(ctx, params.id!, "MANUAL"));
