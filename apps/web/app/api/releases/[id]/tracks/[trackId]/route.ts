import { prisma } from "@ocean/database";
import { trackInputSchema } from "@ocean/validation";
import { deleteTrack, previewValidation, updateTrack } from "@ocean/services";
import { route } from "@/lib/server/api";

const version = async (id: string) => (await prisma.release.findUniqueOrThrow({ where: { id }, select: { version: true } })).version;

export const PUT = route({ permission: "release.update", body: trackInputSchema }, async ({ ctx, params, body }) => {
  const t = await updateTrack(ctx, params.id!, params.trackId!, body);
  return { track: t, releaseVersion: await version(params.id!), validation: await previewValidation(ctx, params.id!) };
});

export const DELETE = route({ permission: "release.update" }, async ({ ctx, params }) => {
  await deleteTrack(ctx, params.id!, params.trackId!);
  return { releaseVersion: await version(params.id!), validation: await previewValidation(ctx, params.id!) };
});
