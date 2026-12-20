import {
  CopyObjectCommand, DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client,
} from "@aws-sdk/client-s3";
import type { Readable } from "node:stream";
import { AppError, isSafeStorageKey } from "@ocean/shared";
import type { StorageProvider, StoredObjectInfo } from "./provider";

export interface S3Config {
  endpoint?: string;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle?: boolean;
}

/** S3-compatible private bucket (MinIO by default). The bucket must not have a public policy. */
export class S3CompatibleStorageProvider implements StorageProvider {
  readonly kind = "s3" as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(cfg: S3Config) {
    this.bucket = cfg.bucket;
    this.client = new S3Client({
      endpoint: cfg.endpoint || undefined,
      region: cfg.region || "us-east-1",
      forcePathStyle: cfg.forcePathStyle ?? true,
      credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    });
  }

  private check(key: string): string {
    if (!isSafeStorageKey(key)) throw new AppError("unsafe_path", "Invalid storage key.", 400);
    return key;
  }

  async put(key: string, body: Readable | Buffer, sizeBytes?: number, contentType?: string): Promise<void> {
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket, Key: this.check(key), Body: body, ContentLength: sizeBytes ?? (Buffer.isBuffer(body) ? body.length : undefined),
      ContentType: contentType ?? "application/octet-stream",
    }));
  }

  async get(key: string, range?: { start: number; end: number }): Promise<Readable> {
    try {
      const r = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket, Key: this.check(key), Range: range ? `bytes=${range.start}-${range.end}` : undefined,
      }));
      return r.Body as Readable;
    } catch (e) {
      if ((e as { name?: string }).name === "NoSuchKey") throw AppError.notFound("File");
      throw e;
    }
  }

  async read(key: string, start: number, length: number): Promise<Buffer> {
    if (length <= 0) return Buffer.alloc(0);
    const s = await this.get(key, { start, end: start + length - 1 });
    const chunks: Buffer[] = [];
    for await (const c of s) chunks.push(Buffer.from(c as Uint8Array));
    return Buffer.concat(chunks);
  }

  async stat(key: string): Promise<StoredObjectInfo | null> {
    try {
      const h = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: this.check(key) }));
      return { key, sizeBytes: Number(h.ContentLength ?? 0), modifiedAt: h.LastModified ?? new Date() };
    } catch {
      return null;
    }
  }

  async delete(key: string): Promise<void> {
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: this.check(key) }));
  }

  async copy(fromKey: string, toKey: string): Promise<void> {
    await this.client.send(new CopyObjectCommand({
      Bucket: this.bucket, Key: this.check(toKey), CopySource: `${this.bucket}/${encodeURIComponent(this.check(fromKey))}`,
    }));
  }

  async move(fromKey: string, toKey: string): Promise<void> {
    await this.copy(fromKey, toKey);
    await this.delete(fromKey);
  }

  async list(prefix: string): Promise<StoredObjectInfo[]> {
    const out: StoredObjectInfo[] = [];
    let token: string | undefined;
    do {
      const r = await this.client.send(new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) out.push({ key: o.Key!, sizeBytes: Number(o.Size ?? 0), modifiedAt: o.LastModified ?? new Date() });
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }

  localPath(): string | null {
    return null;
  }

  async usage(prefix: string): Promise<number> {
    return (await this.list(prefix)).reduce((s, o) => s + o.sizeBytes, 0);
  }
}
