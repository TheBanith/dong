import type { PoolClient } from "pg";

import { notificationEmail } from "@/adapters/email/templates";
import { NOTIFICATION_TYPES, type NotificationType } from "@/db/schema";
import { withUserTransaction } from "@/db/transactions";
import { t } from "@/i18n";
import { enqueueEmail } from "@/jobs/email-outbox";
import { formatToman } from "@/lib/digits";
import { ApiError } from "@/lib/errors";

export { NOTIFICATION_TYPES, type NotificationType };

/**
 * Notifications service (NTF-1..3, Phase 9).
 *
 * Fan-out runs INSIDE the caller's domain transaction (the client is
 * passed in): if the expense/settlement/member change rolls back, the
 * notifications and outbox rows roll back with it. Email never blocks
 * the request — it is written to the transactional outbox (ADR-002) and
 * sent by the background worker.
 *
 * Recipients are the group's ACTIVE members who have a user account,
 * excluding the actor. Guests have no user_id and can never appear;
 * INACTIVE members are filtered out by the SECURITY DEFINER helper
 * `app_notification_recipients` (migration 0006), which is also the only
 * way to read co-members' preference rows and emails under the
 * self-scoped RLS policies on notification_preferences / users.
 *
 * Preference model (migration 0006): master switches (default true) AND
 * per-type toggles; a missing per-type toggle falls back to the defaults
 * below — in-app ON for every type, email ON only for EXPENSE_CREATED.
 */

export const INAPP_TYPE_DEFAULTS: Record<NotificationType, boolean> = {
  EXPENSE_CREATED: true,
  EXPENSE_UPDATED: true,
  EXPENSE_DELETED: true,
  SETTLEMENT_CREATED: true,
  SETTLEMENT_VOIDED: true,
  MEMBER_INVITED: true,
};

export const EMAIL_TYPE_DEFAULTS: Record<NotificationType, boolean> = {
  EXPENSE_CREATED: true,
  EXPENSE_UPDATED: false,
  EXPENSE_DELETED: false,
  SETTLEMENT_CREATED: false,
  SETTLEMENT_VOIDED: false,
  MEMBER_INVITED: false,
};

export interface NotificationPreferences {
  inapp_enabled: boolean;
  email_enabled: boolean;
  /** Fully-resolved per-type switches (defaults already applied). */
  inapp: Record<NotificationType, boolean>;
  email: Record<NotificationType, boolean>;
}

export interface NotificationPreferencesPatch {
  inapp_enabled?: boolean;
  email_enabled?: boolean;
  inapp?: Partial<Record<NotificationType, boolean>>;
  email?: Partial<Record<NotificationType, boolean>>;
}

interface RawPreferences {
  inapp_enabled: boolean;
  email_enabled: boolean;
  inapp_toggles: Partial<Record<NotificationType, boolean>>;
  email_toggles: Partial<Record<NotificationType, boolean>>;
}

const EMPTY_RAW: RawPreferences = {
  inapp_enabled: true,
  email_enabled: true,
  inapp_toggles: {},
  email_toggles: {},
};

export function resolvePreferences(raw: RawPreferences): NotificationPreferences {
  const inapp = {} as Record<NotificationType, boolean>;
  const email = {} as Record<NotificationType, boolean>;
  for (const type of NOTIFICATION_TYPES) {
    inapp[type] = raw.inapp_enabled && (raw.inapp_toggles[type] ?? INAPP_TYPE_DEFAULTS[type]);
    email[type] = raw.email_enabled && (raw.email_toggles[type] ?? EMAIL_TYPE_DEFAULTS[type]);
  }
  return { inapp_enabled: raw.inapp_enabled, email_enabled: raw.email_enabled, inapp, email };
}

function appBaseUrl(): string {
  return (process.env.APP_BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");
}

/** One-line human summary of an event, shared by the UI list and email. */
export function buildNotificationSummary(
  type: NotificationType,
  payload: Record<string, unknown>,
): string {
  const amount =
    typeof payload.amount === "string" || typeof payload.amount === "number"
      ? formatToman(BigInt(String(payload.amount)))
      : "";
  switch (type) {
    case "EXPENSE_CREATED":
    case "EXPENSE_UPDATED":
    case "EXPENSE_DELETED":
      return t("notifications.summaryExpense")
        .replace("{description}", String(payload.description ?? ""))
        .replace("{amount}", amount);
    case "SETTLEMENT_CREATED":
    case "SETTLEMENT_VOIDED":
      return t("notifications.summarySettlement")
        .replace("{payer}", String(payload.payer_name ?? ""))
        .replace("{receiver}", String(payload.receiver_name ?? ""))
        .replace("{amount}", amount);
    case "MEMBER_INVITED":
      return t("notifications.summaryMemberInvited").replace(
        "{member}",
        String(payload.member_name ?? ""),
      );
  }
}

export interface NotificationEvent {
  groupId: string;
  actorUserId: string;
  type: NotificationType;
  /** ids + short summary fields only — never emails (P10). */
  payload: Record<string, unknown>;
}

interface RecipientRow {
  user_id: string;
  email: string;
  inapp_enabled: boolean;
  email_enabled: boolean;
  inapp_toggles: Partial<Record<NotificationType, boolean>>;
  email_toggles: Partial<Record<NotificationType, boolean>>;
}

/**
 * Creates the in-app rows and outbox emails for one domain event.
 * MUST be called with the domain transaction's client (see header).
 * Returns the user ids that received an in-app row / an email.
 */
export async function createNotificationsForEvent(
  client: PoolClient,
  event: NotificationEvent,
): Promise<{ notifiedUserIds: string[]; emailedUserIds: string[] }> {
  const { rows } = await client.query<RecipientRow>(
    "SELECT * FROM app_notification_recipients($1)",
    [event.groupId],
  );
  const title = t(`notifications.types.${event.type}`);
  const summary = buildNotificationSummary(event.type, event.payload);
  const link = `${appBaseUrl()}/app/notifications`;
  const notifiedUserIds: string[] = [];
  const emailedUserIds: string[] = [];

  for (const recipient of rows) {
    if (recipient.user_id === event.actorUserId) continue;
    const prefs = resolvePreferences(recipient);
    if (prefs.inapp[event.type]) {
      await client.query(
        `INSERT INTO notifications (user_id, group_id, type, payload) VALUES ($1, $2, $3, $4)`,
        [recipient.user_id, event.groupId, event.type, JSON.stringify(event.payload)],
      );
      notifiedUserIds.push(recipient.user_id);
    }
    if (prefs.email[event.type]) {
      await enqueueEmail(client, notificationEmail(recipient.email, title, summary, link));
      emailedUserIds.push(recipient.user_id);
    }
  }
  return { notifiedUserIds, emailedUserIds };
}

// --------------------------------------------------------------------- reads

export interface PublicNotification {
  id: string;
  group_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  /** Pre-rendered one-line summary (same text as the notification email). */
  summary: string;
  is_read: boolean;
  created_at: string;
}

interface NotificationRow {
  id: string;
  group_id: string;
  type: NotificationType;
  payload: Record<string, unknown>;
  is_read: boolean;
  created_at: Date;
}

function toPublicNotification(row: NotificationRow): PublicNotification {
  return {
    id: row.id,
    group_id: row.group_id,
    type: row.type,
    payload: row.payload,
    summary: buildNotificationSummary(row.type, row.payload),
    is_read: row.is_read,
    created_at: row.created_at.toISOString(),
  };
}

interface CursorPayload {
  c: string;
  i: string;
}

function encodeCursor(row: NotificationRow): string {
  const payload: CursorPayload = { c: row.created_at.toISOString(), i: row.id };
  return Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
}

function decodeCursor(cursor: string): CursorPayload {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as CursorPayload;
    if (typeof parsed.c !== "string" || typeof parsed.i !== "string") {
      throw new Error("bad cursor");
    }
    return parsed;
  } catch {
    throw new ApiError("VALIDATION_FAILED", t("errors.validationFailed"), 400, {
      cursor: "cursor_invalid",
    });
  }
}

/** GET /notifications — own rows only, newest first, with unread_count. */
export async function listNotifications(
  userId: string,
  filters: { limit?: number; cursor?: string } = {},
): Promise<{ notifications: PublicNotification[]; unread_count: number; next_cursor: string | null }> {
  const limit = Math.min(Math.max(filters.limit ?? 20, 1), 100);
  const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;
  return withUserTransaction(userId, async (client) => {
    const { rows } = await client.query<NotificationRow>(
      `SELECT id, group_id, type, payload, is_read, created_at
         FROM notifications
        WHERE user_id = $1
          AND ($2::timestamptz IS NULL OR (created_at, id) < ($2::timestamptz, $3::uuid))
        ORDER BY created_at DESC, id DESC
        LIMIT $4`,
      [userId, cursor?.c ?? null, cursor?.i ?? null, limit + 1],
    );
    const { rows: countRows } = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM notifications WHERE user_id = $1 AND is_read = false",
      [userId],
    );
    const page = rows.slice(0, limit);
    return {
      notifications: page.map(toPublicNotification),
      unread_count: Number(countRows[0].count),
      next_cursor: rows.length > limit ? encodeCursor(page[page.length - 1]) : null,
    };
  });
}

/** Unread badge count for server-rendered navigation. */
export async function getUnreadNotificationCount(userId: string): Promise<number> {
  return withUserTransaction(userId, async (client) => {
    const { rows } = await client.query<{ count: string }>(
      "SELECT count(*)::text AS count FROM notifications WHERE user_id = $1 AND is_read = false",
      [userId],
    );
    return Number(rows[0].count);
  });
}

/** POST /notifications/read — mark some ids (own rows only) or all. */
export async function markNotificationsRead(
  userId: string,
  input: { ids?: string[]; all?: boolean },
): Promise<{ updated: number }> {
  return withUserTransaction(userId, async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `UPDATE notifications SET is_read = true
        WHERE user_id = $1 AND is_read = false
          AND ($2::boolean OR id = ANY($3::uuid[]))
        RETURNING id`,
      [userId, input.all === true, input.ids ?? []],
    );
    return { updated: rows.length };
  });
}

// --------------------------------------------------------------- preferences

async function loadRawPreferences(
  client: PoolClient,
  userId: string,
): Promise<RawPreferences> {
  const { rows } = await client.query<RawPreferences>(
    `SELECT inapp_enabled, email_enabled, inapp_toggles, email_toggles
       FROM notification_preferences WHERE user_id = $1`,
    [userId],
  );
  return rows[0] ?? EMPTY_RAW;
}

/** GET /notification-preferences — effective preferences (defaults applied). */
export async function getNotificationPreferences(
  userId: string,
): Promise<NotificationPreferences> {
  return withUserTransaction(userId, async (client) =>
    resolvePreferences(await loadRawPreferences(client, userId)),
  );
}

/** PUT /notification-preferences — partial update (merge semantics). */
export async function updateNotificationPreferences(
  userId: string,
  patch: NotificationPreferencesPatch,
): Promise<NotificationPreferences> {
  return withUserTransaction(userId, async (client) => {
    await client.query(
      `INSERT INTO notification_preferences
         (user_id, inapp_enabled, email_enabled, inapp_toggles, email_toggles)
       VALUES ($1, COALESCE($2, true), COALESCE($3, true), $4::jsonb, $5::jsonb)
       ON CONFLICT (user_id) DO UPDATE SET
         inapp_enabled = COALESCE($2, notification_preferences.inapp_enabled),
         email_enabled = COALESCE($3, notification_preferences.email_enabled),
         inapp_toggles = notification_preferences.inapp_toggles || $4::jsonb,
         email_toggles = notification_preferences.email_toggles || $5::jsonb,
         updated_at = now()`,
      [
        userId,
        patch.inapp_enabled ?? null,
        patch.email_enabled ?? null,
        JSON.stringify(patch.inapp ?? {}),
        JSON.stringify(patch.email ?? {}),
      ],
    );
    return resolvePreferences(await loadRawPreferences(client, userId));
  });
}
