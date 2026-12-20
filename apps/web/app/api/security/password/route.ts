import { changePasswordSchema } from "@ocean/validation";
import { changePassword } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ body: changePasswordSchema }, async ({ session, body }) => {
  await changePassword(session.user.id, session.user.sessionId, body.currentPassword, body.newPassword);
  return { ok: true };
});
