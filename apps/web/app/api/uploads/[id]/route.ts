import { AppError } from "@ocean/shared";
import { appendChunk, cancelUpload, uploadStatus, CHUNK_SIZE } from "@ocean/services";
import { route } from "@/lib/server/api";

export const GET = route({}, async ({ ctx, params }) => uploadStatus(ctx, params.id!));

/** Appends one chunk. The body is read with a hard size cap (no unbounded buffering). */
export const PUT = route({}, async ({ ctx, params, req }) => {
  const offset = Number(req.headers.get("upload-offset"));
  if (!Number.isInteger(offset) || offset < 0) throw AppError.validation("Missing or invalid Upload-Offset header.");
  const declared = Number(req.headers.get("content-length") ?? "0");
  if (declared > CHUNK_SIZE) throw new AppError("chunk_too_large", "Chunk too large.", 413);
  const reader = req.body?.getReader();
  if (!reader) throw AppError.validation("Empty chunk.");
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > CHUNK_SIZE) throw new AppError("chunk_too_large", "Chunk too large.", 413);
    parts.push(value);
  }
  return appendChunk(ctx, params.id!, offset, Buffer.concat(parts));
});

export const DELETE = route({}, async ({ ctx, params }) => {
  await cancelUpload(ctx, params.id!);
  return { ok: true };
});
