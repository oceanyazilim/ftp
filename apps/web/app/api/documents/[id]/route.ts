import { deleteDocument } from "@ocean/services";
import { route } from "@/lib/server/api";

export const DELETE = route({ permission: "documents.manage" }, async ({ ctx, params }) => { await deleteDocument(ctx, params.id!); return { ok: true }; });
