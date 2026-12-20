import { z } from "zod";
import { AppError } from "@ocean/shared";
import { listSessions, revokeAllSessions, revokeSession } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({}, async ({ session }) => (await listSessions(session.user.id)).map((s) => ({ ...s, current: s.id === session.user.sessionId })));

export const DELETE = route({ body: z.object({ sessionId: z.union([z.string().uuid(), z.literal("others")]) }) }, async ({ session, body }) => {
  if (body.sessionId === "others") {
    await revokeAllSessions(session.user.id, "user_revoked_others", session.user.sessionId);
  } else {
    const mine = (await listSessions(session.user.id)).some((s) => s.id === body.sessionId);
    if (!mine) throw AppError.notFound("Session");
    await revokeSession(body.sessionId, "user_revoked", session.user.id);
  }
  return { ok: true };
});
