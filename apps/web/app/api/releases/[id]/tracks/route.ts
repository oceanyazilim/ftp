import { prisma } from "@ocean/database";
import { trackInputSchema } from "@ocean/validation";
import { addTrack, previewValidation } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "release.update", body: trackInputSchema }, async ({ ctx, params, body }) => {
  const t = await addTrack(ctx, params.id!, body);
  const r = await prisma.release.findUniqueOrThrow({ where: { id: params.id! }, select: { version: true } });
  return { track: t, releaseVersion: r.version, validation: await previewValidation(ctx, params.id!) };
});
