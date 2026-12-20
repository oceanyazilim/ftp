import { cookies } from "next/headers";
import { preferencesSchema } from "@ocean/validation";
import { updatePreferences } from "@ocean/services";
import { route } from "@/lib/server/api";

export const PATCH = route({ body: preferencesSchema }, async ({ ctx, body }) => {
  await updatePreferences(ctx, body);
  // Remembered for pages outside the signed-in area (login, errors).
  if (body.locale) (await cookies()).set("ocean_locale", body.locale, { path: "/", sameSite: "lax", maxAge: 60 * 60 * 24 * 365 });
  return { ok: true };
});
