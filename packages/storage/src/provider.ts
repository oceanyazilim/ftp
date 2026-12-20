import type { Readable } from "node:stream";

export interface StoredObjectInfo {
  key: string;
  sizeBytes: number;
  modifiedAt: Date;
}

/**
 * Private object storage. Keys are always built by the application from ids
 * and safe segments (see `storageKey`) — never from user file names.
 * Nothing is ever public: media is served through authorized API routes.
 */
export interface StorageProvider {
  readonly kind: "local" | "s3";
  put(key: string, body: Readable | Buffer, sizeBytes?: number, contentType?: string): Promise<void>;
  /** Appends to an object (resumable upload staging). Local provider only; S3 uses parts. */
  append?(key: string, body: Buffer, expectedOffset: number): Promise<number>;
  get(key: string, range?: { start: number; end: number }): Promise<Readable>;
  read(key: string, start: number, length: number): Promise<Buffer>;
  stat(key: string): Promise<StoredObjectInfo | null>;
  delete(key: string): Promise<void>;
  copy(fromKey: string, toKey: string): Promise<void>;
  /** Moves a staged object to its final key (rename for local, copy+delete for S3). */
  move(fromKey: string, toKey: string): Promise<void>;
  list(prefix: string): Promise<StoredObjectInfo[]>;
  /** Absolute path for tools such as ffprobe; null if not on local disk. */
  localPath(key: string): string | null;
  usage(prefix: string): Promise<number>;
}
