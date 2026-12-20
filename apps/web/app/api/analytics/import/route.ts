import { route } from "@/lib/server/api";
import { handleImportUpload } from "@/lib/server/imports";

export const POST = route({ permission: "analytics.import" }, async ({ ctx, req }) => handleImportUpload(ctx, req, "ANALYTICS"));
