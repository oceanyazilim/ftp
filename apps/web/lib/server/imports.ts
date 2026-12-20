import "server-only";
import type { NextRequest } from "next/server";
import { AppError } from "@ocean/shared";
import { createImport, type ImportKindKey, type ServiceContext } from "@ocean/services";

/** Multipart import upload with a hard size cap. Formulas are never evaluated (see @ocean/excel). */
export async function handleImportUpload(ctx: ServiceContext, req: NextRequest, kind: ImportKindKey) {
  const max = Number(process.env.MAX_IMPORT_UPLOAD_MB || 50) * 1024 * 1024;
  if (Number(req.headers.get("content-length") ?? 0) > max + 64 * 1024) throw new AppError("file_too_large", "The import file is too large.", 413);
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) throw AppError.validation("Attach a .xlsx or .csv file.");
  if (file.size > max) throw new AppError("file_too_large", "The import file is too large.", 413);
  const options: Record<string, string> = {};
  for (const k of ["source", "statementPeriod", "scope"]) {
    const v = form.get(k);
    if (typeof v === "string" && v.trim()) options[k] = v.trim().slice(0, 200);
  }
  return createImport(ctx, kind, file.name, Buffer.from(await file.arrayBuffer()), options);
}
