import { createReleaseSchema, listQuerySchema } from "@ocean/validation";
import { createRelease, listReleases } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({ permission: "release.read" }, async ({ ctx, req }) =>
  listReleases(ctx, listQuerySchema.parse(Object.fromEntries(req.nextUrl.searchParams))));

export const POST = route({ permission: "release.create", body: createReleaseSchema }, async ({ ctx, body }) => createRelease(ctx, body));
