import { cookies } from "next/headers";
import { translator, type Translate } from "@/lib/i18n";

/** Translate function from the language cookie; for generateMetadata (tab titles) and pages without a session. */
export async function cookieT(): Promise<Translate> {
  return translator((await cookies()).get("ocean_locale")?.value ?? "en");
}
