import { prisma } from "@ocean/database";
import { reorderTracksSchema } from "@ocean/validation";
import { previewValidation, reorderTracks } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ permission: "release.update", body: reorderTracksSchema }, async ({ ctx, params, body }) => {
  await reorderTracks(ctx, params.id!, body.order);
  const r = await prisma.release.findUniqueOrThrow({ where: { id: params.id! }, select: { version: true } });
  return { releaseVersion: r.version, validation: await previewValidation(ctx, params.id!) };
});
