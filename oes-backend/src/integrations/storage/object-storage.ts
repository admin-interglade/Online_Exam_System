/**
 * Object storage (S3-compatible or equivalent) for uploaded files. Objects are private;
 * clients get time-limited signed URLs. Keys come from `generateStorageKey` in
 * common/security/upload-policy.ts.
 */
export interface PutObjectInput {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: string;
  /** SHA-256 hex of `body`, verified by the provider when supported. */
  readonly checksumSha256?: string;
}

export interface StoredObject {
  readonly key: string;
  readonly body: Uint8Array;
  readonly contentType: string;
}

export interface ObjectStorageProvider {
  putObject(input: PutObjectInput): Promise<void>;
  getObject(key: string): Promise<StoredObject | null>;
  deleteObject(key: string): Promise<void>;
  /** Short-lived download URL. Keep `expiresInSeconds` small (minutes, not days). */
  createSignedDownloadUrl(key: string, expiresInSeconds: number): Promise<string>;
}

export class InMemoryObjectStorage implements ObjectStorageProvider {
  private readonly objects = new Map<string, StoredObject>();

  putObject(input: PutObjectInput): Promise<void> {
    this.objects.set(input.key, {
      key: input.key,
      body: input.body,
      contentType: input.contentType,
    });
    return Promise.resolve();
  }

  getObject(key: string): Promise<StoredObject | null> {
    return Promise.resolve(this.objects.get(key) ?? null);
  }

  deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
    return Promise.resolve();
  }

  createSignedDownloadUrl(key: string, expiresInSeconds: number): Promise<string> {
    const expires = Math.floor(Date.now() / 1000) + expiresInSeconds;
    return Promise.resolve(`mock-storage://${encodeURIComponent(key)}?expires=${String(expires)}`);
  }
}
