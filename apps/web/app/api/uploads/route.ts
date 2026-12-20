import { uploadInitSchema } from "@ocean/validation";
import { initUpload } from "@ocean/services";
import { route } from "@/lib/server/api";

export const POST = route({ body: uploadInitSchema }, async ({ ctx, body }) => initUpload(ctx, body));
