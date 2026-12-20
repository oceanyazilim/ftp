import { route } from "@/lib/server/api";
import { handleImportUpload } from "@/lib/server/imports";

export const POST = route({ permission: "finance.import" }, async ({ ctx, req }) => handleImportUpload(ctx, req, "FINANCE"));
