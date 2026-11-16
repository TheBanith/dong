-- 0006_phase9_notifications.sql — Phase 9: Notifications & Reports (plan §7 Phase 9)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Tables: notifications, notification_preferences (email_outbox already
-- exists from Phase 1 — T9.1 of the master tasks is satisfied for it).
--
-- Preference model (plan §7 names the tables, not the columns): two
-- master switches (inapp_enabled / email_enabled, both default true)
-- plus per-type jsonb toggle maps. A missing per-type toggle falls back
-- to the documented defaults, applied in the service layer: in-app ON
-- for every type; email ON only for EXPENSE_CREATED.
--
-- RLS per ADR-007: SELF-scoped policies (a user sees and mutates only
-- their own rows). The fan-out exception: notifications may be INSERTed
-- for another user when both the actor (app.user_id context) and the
-- recipient are ACTIVE members of the notification's group — event
-- hooks run inside the actor's domain transaction, so this is the only
-- cross-user write, and it is bound to shared group membership.
-- Tables are ENABLEd but NOT FORCEd: the privileged claim path
-- (acceptInvitation, owner pool) writes MEMBER_INVITED rows for other
-- users and must bypass, exactly like audit_events (migration 0002).
--
-- Reading co-members' preferences/emails under self-scoped RLS is
-- impossible, so recipient resolution goes through the SECURITY DEFINER
-- helper app_notification_recipients() (same pattern as
-- app_is_group_member in migration 0002): it returns only ACTIVE,
-- user-linked members of one group with their raw preference columns;
-- default-merging happens in TypeScript.

-- ------------------------------------------------------------ notifications
CREATE TABLE IF NOT EXISTS notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id),
  group_id uuid NOT NULL REFERENCES groups (id),
  type text NOT NULL CHECK (type IN (
    'EXPENSE_CREATED', 'EXPENSE_UPDATED', 'EXPENSE_DELETED',
    'SETTLEMENT_CREATED', 'SETTLEMENT_VOIDED', 'MEMBER_INVITED'
  )),
  payload jsonb NOT NULL DEFAULT '{}'::jsonb,
  is_read boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- The brief's index (user_id, is_read, created_at) plus a listing index
-- for the newest-first cursor pagination (created_at, id).
CREATE INDEX IF NOT EXISTS notifications_user_unread_created_idx
  ON notifications (user_id, is_read, created_at DESC);
CREATE INDEX IF NOT EXISTS notifications_user_created_idx
  ON notifications (user_id, created_at DESC, id DESC);

-- ------------------------------------------------- notification_preferences
CREATE TABLE IF NOT EXISTS notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES users (id),
  inapp_enabled boolean NOT NULL DEFAULT true,
  email_enabled boolean NOT NULL DEFAULT true,
  inapp_toggles jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(inapp_toggles) = 'object'),
  email_toggles jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(email_toggles) = 'object'),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- ------------------------------------------------------------ RLS helpers
-- Is p_user_id an ACTIVE, user-linked member of p_group_id? SECURITY
-- DEFINER so policy checks never recurse into group_members RLS.
CREATE OR REPLACE FUNCTION public.app_is_active_member_user(p_group_id uuid, p_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
      FROM group_members m
     WHERE m.group_id = p_group_id
       AND m.user_id = p_user_id
       AND m.status = 'ACTIVE'
  );
$$;

-- Recipient resolution for the notification fan-out: ACTIVE members of
-- the group who have a user account (guests are structurally absent),
-- with their email (for the outbox) and RAW preference columns (NULL
-- preference row → COALESCE'd to the column defaults; per-type defaults
-- are merged in the service).
CREATE OR REPLACE FUNCTION public.app_notification_recipients(p_group_id uuid)
RETURNS TABLE (
  user_id uuid,
  email text,
  display_name text,
  inapp_enabled boolean,
  email_enabled boolean,
  inapp_toggles jsonb,
  email_toggles jsonb
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT gm.user_id,
         u.email,
         gm.display_name,
         COALESCE(np.inapp_enabled, true),
         COALESCE(np.email_enabled, true),
         COALESCE(np.inapp_toggles, '{}'::jsonb),
         COALESCE(np.email_toggles, '{}'::jsonb)
    FROM group_members gm
    JOIN users u ON u.id = gm.user_id
    LEFT JOIN notification_preferences np ON np.user_id = gm.user_id
   WHERE gm.group_id = p_group_id
     AND gm.status = 'ACTIVE'
     AND gm.user_id IS NOT NULL;
$$;

-- --------------------------------------------------------------------- RLS
ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notifications_select_own ON notifications;
CREATE POLICY notifications_select_own ON notifications
  FOR SELECT
  USING (user_id::text = current_setting('app.user_id', true));

DROP POLICY IF EXISTS notifications_insert_scope ON notifications;
CREATE POLICY notifications_insert_scope ON notifications
  FOR INSERT
  WITH CHECK (
    user_id::text = current_setting('app.user_id', true)
    OR (
      public.app_is_group_member(group_id, current_setting('app.user_id', true))
      AND public.app_is_active_member_user(group_id, user_id)
    )
  );

DROP POLICY IF EXISTS notifications_update_own ON notifications;
CREATE POLICY notifications_update_own ON notifications
  FOR UPDATE
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));

ALTER TABLE notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS notification_preferences_self ON notification_preferences;
CREATE POLICY notification_preferences_self ON notification_preferences
  FOR ALL
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));

-- ------------------------------------------------------------------- grants
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, INSERT, UPDATE ON notifications TO dong_app;
    GRANT SELECT, INSERT, UPDATE ON notification_preferences TO dong_app;
    GRANT EXECUTE ON FUNCTION public.app_is_active_member_user(uuid, uuid) TO dong_app;
    GRANT EXECUTE ON FUNCTION public.app_notification_recipients(uuid) TO dong_app;
  END IF;
END $$;
