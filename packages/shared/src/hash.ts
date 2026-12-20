import { createHash, randomUUID } from "node:crypto";

export function newId(): string {
  return randomUUID();
}

export function sha256Hex(data: string | Uint8Array): string {
  return createHash("sha256").update(data).digest("hex");
}
