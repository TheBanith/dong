/**
 * Storage adapter boundary (constitution P6). Implementations: LocalFs and
 * S3-compatible (MinIO) — selected by STORAGE_DRIVER. Receipt files use this
 * from Phase 8; Phase 0 only fixes the interface.
 */
export interface StorageAdapter {
  put(key: string, data: Buffer, contentType: string): Promise<void>;
  get(key: string): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
