import { createHash } from "node:crypto";

import type { PoolClient } from "pg";

import { t } from "@/i18n";
import { ApiError } from "@/lib/errors";

/**
 * Idempotency for financial writes (ADR-008), on the Phase 1
 * `idempotency_keys` table. All functions run INSIDE the caller's user
 * transaction, so the key row and the domain change commit or roll back
 * together:
 *
 *   - first use of a key → the operation runs; its response is stored in
 *     the same transaction (completeIdempotent);
 *   - same key + same request → the stored response is replayed verbatim;
 *   - same key + different request → 409 IDEMPOTENCY_KEY_REUSED;
 *   - if the first attempt fails, the whole transaction (key included)
 *     rolls back and the client may retry with the same key.
 *
 * Rows expire after 24 hours and are removed by the worker cleanup job
 * (Phase 1). Only successful responses are stored.
 */

/** Canonical JSON (object keys sorted recursively) for stable hashing. */
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value) ?? "null";
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, v]) => v !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : 1));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonical(v)}`).join(",")}}`;
}

export function hashRequest(method: string, path: string, body: unknown): string {
  return createHash("sha256").update(canonical({ method, path, body })).digest("hex");
}

export type IdempotencyBegin<T> = { kind: "fresh" } | { kind: "replay"; status: number; body: T };

export async function beginIdempotent<T>(
  client: PoolClient,
  userId: string,
  key: string,
  requestHash: string,
): Promise<IdempotencyBegin<T>> {
  const { rows: inserted } = await client.query<{ id: string }>(
    `INSERT INTO idempotency_keys (user_id, idem_key, request_hash, expires_at)
     VALUES ($1, $2, $3, now() + interval '24 hours')
     ON CONFLICT (user_id, idem_key) DO NOTHING
     RETURNING id`,
    [userId, key, requestHash],
  );
  if (inserted.length === 1) return { kind: "fresh" };

  const { rows } = await client.query<{
    request_hash: string;
    response_status: number | null;
    response_body: T | null;
  }>(
    "SELECT request_hash, response_status, response_body FROM idempotency_keys WHERE user_id = $1 AND idem_key = $2",
    [userId, key],
  );
  const row = rows[0];
  if (
    !row ||
    row.request_hash !== requestHash ||
    row.response_status === null ||
    row.response_body === null
  ) {
    // Different request under the same key — or a previous attempt that
    // never stored a response (in flight / interrupted): both are a
    // key-reuse conflict from the client's perspective.
    throw new ApiError("IDEMPOTENCY_KEY_REUSED", t("errors.idempotencyKeyReused"), 409);
  }
  return { kind: "replay", status: row.response_status, body: row.response_body };
}

export async function completeIdempotent<T>(
  client: PoolClient,
  userId: string,
  key: string,
  status: number,
  body: T,
): Promise<void> {
  await client.query(
    "UPDATE idempotency_keys SET response_status = $3, response_body = $4 WHERE user_id = $1 AND idem_key = $2",
    [userId, key, status, JSON.stringify(body)],
  );
}
