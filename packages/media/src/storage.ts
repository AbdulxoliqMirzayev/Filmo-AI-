import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm, stat, writeFile } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { type Readable } from 'node:stream';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { AppError, fileExtension, sanitizeFilename, type PresignedUpload } from '@filmo/shared';
import { loadEnv, type Env } from '@filmo/config';

/**
 * Object storage abstraction.
 *
 * Video NEVER goes in Postgres and never relies on a container's local disk —
 * Railway and Vercel both give you ephemeral filesystems. Two drivers exist:
 *
 *  - `s3`    — production. Any S3-compatible endpoint (AWS, R2, MinIO, B2).
 *  - `local` — dev/CI only. `loadEnv` refuses to let it run in production.
 *
 * Object keys are random, so knowing a filename never lets you guess a URL.
 */

export type StoredObject = {
  storageKey: string;
  sizeBytes: number;
  contentType?: string;
};

export interface StorageDriver {
  readonly name: 's3' | 'local';
  putFile(storageKey: string, filePath: string, contentType?: string): Promise<StoredObject>;
  putBuffer(storageKey: string, body: Buffer, contentType?: string): Promise<StoredObject>;
  getToFile(storageKey: string, destinationPath: string): Promise<string>;
  getBuffer(storageKey: string): Promise<Buffer>;
  exists(storageKey: string): Promise<boolean>;
  delete(storageKey: string): Promise<void>;
  deletePrefix(prefix: string): Promise<number>;
  /** Short-lived URL a browser can PUT the original upload to. */
  presignUpload(input: {
    storageKey: string;
    contentType: string;
    maxBytes: number;
    ttlSeconds: number;
  }): Promise<PresignedUpload>;
  /** Short-lived URL for downloading a result. Never persisted, never logged. */
  presignDownload(storageKey: string, ttlSeconds: number, filename?: string): Promise<string>;
}

// ---------------------------------------------------------------------------
// Key helpers
// ---------------------------------------------------------------------------

/**
 * Random, unguessable key with a readable suffix.
 * Layout: `<prefix>/<yyyy-mm>/<random>/<sanitised-name>`
 */
export function buildStorageKey(prefix: string, originalFilename: string): string {
  const now = new Date();
  const month = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
  const token = randomBytes(16).toString('hex');
  const safeName = sanitizeFilename(originalFilename);
  const extension = fileExtension(originalFilename);
  const name = safeName.length > 0 ? safeName : `file${extension}`;
  return `${prefix}/${month}/${token}/${name}`;
}

/** Guards against `../` traversal and absolute paths sneaking into a key. */
export function assertSafeStorageKey(storageKey: string): void {
  const hasControlChars = [...storageKey].some((ch) => {
    const code = ch.codePointAt(0) ?? 0;
    return code < 32 || code === 127;
  });

  if (
    storageKey.length === 0 ||
    storageKey.length > 1024 ||
    storageKey.startsWith('/') ||
    storageKey.includes('..') ||
    storageKey.includes('\\') ||
    hasControlChars
  ) {
    throw new AppError('VALIDATION_ERROR', 'Invalid storage key');
  }
}

// ---------------------------------------------------------------------------
// S3 driver
// ---------------------------------------------------------------------------

export class S3StorageDriver implements StorageDriver {
  readonly name = 's3' as const;
  private readonly client: S3Client;
  private readonly bucket: string;

  constructor(env: Env) {
    this.bucket = env.S3_BUCKET;
    this.client = new S3Client({
      region: env.S3_REGION,
      ...(env.S3_ENDPOINT ? { endpoint: env.S3_ENDPOINT } : {}),
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      ...(env.S3_ACCESS_KEY_ID && env.S3_SECRET_ACCESS_KEY
        ? {
            credentials: {
              accessKeyId: env.S3_ACCESS_KEY_ID,
              secretAccessKey: env.S3_SECRET_ACCESS_KEY,
            },
          }
        : {}),
    });
  }

  async putFile(storageKey: string, filePath: string, contentType?: string): Promise<StoredObject> {
    assertSafeStorageKey(storageKey);
    const stats = await stat(filePath);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
          Body: createReadStream(filePath),
          ContentLength: stats.size,
          ...(contentType ? { ContentType: contentType } : {}),
        }),
      );
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not upload object', { cause: error });
    }
    return { storageKey, sizeBytes: stats.size, ...(contentType ? { contentType } : {}) };
  }

  async putBuffer(storageKey: string, body: Buffer, contentType?: string): Promise<StoredObject> {
    assertSafeStorageKey(storageKey);
    try {
      await this.client.send(
        new PutObjectCommand({
          Bucket: this.bucket,
          Key: storageKey,
          Body: body,
          ContentLength: body.byteLength,
          ...(contentType ? { ContentType: contentType } : {}),
        }),
      );
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not upload object', { cause: error });
    }
    return { storageKey, sizeBytes: body.byteLength, ...(contentType ? { contentType } : {}) };
  }

  async getToFile(storageKey: string, destinationPath: string): Promise<string> {
    assertSafeStorageKey(storageKey);
    await mkdir(path.dirname(destinationPath), { recursive: true });
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      );
      if (!response.Body) throw new Error('Empty response body');
      await pipeline(response.Body as Readable, createWriteStream(destinationPath));
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not download object', { cause: error });
    }
    return destinationPath;
  }

  async getBuffer(storageKey: string): Promise<Buffer> {
    assertSafeStorageKey(storageKey);
    try {
      const response = await this.client.send(
        new GetObjectCommand({ Bucket: this.bucket, Key: storageKey }),
      );
      if (!response.Body) throw new Error('Empty response body');
      const chunks: Buffer[] = [];
      for await (const chunk of response.Body as Readable) {
        chunks.push(Buffer.from(chunk as Buffer));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not read object', { cause: error });
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: storageKey }));
      return true;
    } catch {
      return false;
    }
  }

  async delete(storageKey: string): Promise<void> {
    assertSafeStorageKey(storageKey);
    try {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: storageKey }));
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not delete object', { cause: error });
    }
  }

  async deletePrefix(prefix: string): Promise<number> {
    let deleted = 0;
    let continuationToken: string | undefined;

    do {
      const listed = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }),
      );
      const keys = (listed.Contents ?? []).map((o) => o.Key).filter((k): k is string => Boolean(k));
      if (keys.length > 0) {
        await this.client.send(
          new DeleteObjectsCommand({
            Bucket: this.bucket,
            Delete: { Objects: keys.map((Key) => ({ Key })) },
          }),
        );
        deleted += keys.length;
      }
      continuationToken = listed.IsTruncated ? listed.NextContinuationToken : undefined;
    } while (continuationToken);

    return deleted;
  }

  async presignUpload(input: {
    storageKey: string;
    contentType: string;
    maxBytes: number;
    ttlSeconds: number;
  }): Promise<PresignedUpload> {
    assertSafeStorageKey(input.storageKey);
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: input.storageKey,
      ContentType: input.contentType,
    });
    const uploadUrl = await getSignedUrl(this.client, command, { expiresIn: input.ttlSeconds });

    return {
      uploadUrl,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
      storageKey: input.storageKey,
      expiresAt: new Date(Date.now() + input.ttlSeconds * 1000).toISOString(),
      maxBytes: input.maxBytes,
    };
  }

  async presignDownload(storageKey: string, ttlSeconds: number, filename?: string): Promise<string> {
    assertSafeStorageKey(storageKey);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: storageKey,
      ...(filename
        ? { ResponseContentDisposition: `attachment; filename="${sanitizeFilename(filename)}"` }
        : {}),
    });
    return getSignedUrl(this.client, command, { expiresIn: ttlSeconds });
  }
}

// ---------------------------------------------------------------------------
// Local driver (dev / CI only)
// ---------------------------------------------------------------------------

/**
 * Writes into a directory and mints URLs served by the API's
 * `/v1/local-storage/*` route. Signed with an HMAC so the dev experience still
 * exercises expiring-URL behaviour rather than pretending it does not exist.
 */
export class LocalStorageDriver implements StorageDriver {
  readonly name = 'local' as const;
  private readonly root: string;
  private readonly baseUrl: string;
  private readonly secret: string;

  constructor(env: Env) {
    this.root = path.resolve(process.cwd(), env.LOCAL_STORAGE_DIR);
    this.baseUrl = `${env.API_URL.replace(/\/$/, '')}/v1/local-storage`;
    this.secret = env.AUTH_SECRET;
  }

  private resolve(storageKey: string): string {
    assertSafeStorageKey(storageKey);
    const target = path.resolve(this.root, storageKey);
    // Belt and braces: even with a sanitised key, refuse anything that escapes.
    if (!target.startsWith(path.resolve(this.root))) {
      throw new AppError('VALIDATION_ERROR', 'Storage key escapes the storage root');
    }
    return target;
  }

  async putFile(storageKey: string, filePath: string, contentType?: string): Promise<StoredObject> {
    const target = this.resolve(storageKey);
    await mkdir(path.dirname(target), { recursive: true });
    await pipeline(createReadStream(filePath), createWriteStream(target));
    const stats = await stat(target);
    return { storageKey, sizeBytes: stats.size, ...(contentType ? { contentType } : {}) };
  }

  async putBuffer(storageKey: string, body: Buffer, contentType?: string): Promise<StoredObject> {
    const target = this.resolve(storageKey);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, body);
    return { storageKey, sizeBytes: body.byteLength, ...(contentType ? { contentType } : {}) };
  }

  async getToFile(storageKey: string, destinationPath: string): Promise<string> {
    const source = this.resolve(storageKey);
    await mkdir(path.dirname(destinationPath), { recursive: true });
    try {
      await pipeline(createReadStream(source), createWriteStream(destinationPath));
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not read local object', { cause: error });
    }
    return destinationPath;
  }

  async getBuffer(storageKey: string): Promise<Buffer> {
    const { readFile } = await import('node:fs/promises');
    try {
      return await readFile(this.resolve(storageKey));
    } catch (error) {
      throw new AppError('STORAGE_FAILED', 'Could not read local object', { cause: error });
    }
  }

  async exists(storageKey: string): Promise<boolean> {
    try {
      await stat(this.resolve(storageKey));
      return true;
    } catch {
      return false;
    }
  }

  async delete(storageKey: string): Promise<void> {
    await rm(this.resolve(storageKey), { force: true });
  }

  async deletePrefix(prefix: string): Promise<number> {
    const target = path.resolve(this.root, prefix);
    if (!target.startsWith(path.resolve(this.root))) return 0;
    await rm(target, { recursive: true, force: true });
    return 1;
  }

  async presignUpload(input: {
    storageKey: string;
    contentType: string;
    maxBytes: number;
    ttlSeconds: number;
  }): Promise<PresignedUpload> {
    assertSafeStorageKey(input.storageKey);
    const expiresAt = Date.now() + input.ttlSeconds * 1000;
    const signature = await this.sign(input.storageKey, expiresAt);
    return {
      uploadUrl: `${this.baseUrl}/${encodeURI(input.storageKey)}?expires=${expiresAt}&sig=${signature}`,
      method: 'PUT',
      headers: { 'Content-Type': input.contentType },
      storageKey: input.storageKey,
      expiresAt: new Date(expiresAt).toISOString(),
      maxBytes: input.maxBytes,
    };
  }

  async presignDownload(storageKey: string, ttlSeconds: number): Promise<string> {
    assertSafeStorageKey(storageKey);
    const expiresAt = Date.now() + ttlSeconds * 1000;
    const signature = await this.sign(storageKey, expiresAt);
    return `${this.baseUrl}/${encodeURI(storageKey)}?expires=${expiresAt}&sig=${signature}`;
  }

  private async sign(storageKey: string, expiresAt: number): Promise<string> {
    const { createHmac } = await import('node:crypto');
    return createHmac('sha256', this.secret).update(`${storageKey}:${expiresAt}`).digest('hex');
  }

  /** Used by the API route that serves these URLs. */
  async verify(storageKey: string, expiresAt: number, signature: string): Promise<boolean> {
    if (!Number.isFinite(expiresAt) || expiresAt < Date.now()) return false;
    const expected = await this.sign(storageKey, expiresAt);
    const { timingSafeEqual } = await import('node:crypto');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && timingSafeEqual(a, b);
  }

  localPath(storageKey: string): string {
    return this.resolve(storageKey);
  }
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

let cachedDriver: StorageDriver | null = null;

export function getStorage(env: Env = loadEnv()): StorageDriver {
  if (cachedDriver) return cachedDriver;
  cachedDriver = env.STORAGE_DRIVER === 's3' ? new S3StorageDriver(env) : new LocalStorageDriver(env);
  return cachedDriver;
}

/** Test helper. */
export function resetStorage(): void {
  cachedDriver = null;
}
