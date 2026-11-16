-- 0002_phase2_groups.sql — Phase 2: Groups, Members, Categories (plan §7 Phase 2)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Tables: groups, group_members, invitations, categories, audit_events.
-- Shapes follow docs/spec.md §4.1 and plan §7:
--   * group_members has UNIQUE(id, group_id) so later phases can use
--     composite FKs (member_id, group_id) → group_members(id, group_id).
--   * Exactly one ACTIVE owner per group is guaranteed by a partial
--     unique index — defence in depth below the service layer (P5).
--   * Invitations store only the SHA-256 hash of the one-time token
--     (7-day TTL, GRP-4); member_id NULL = generic group invitation.
--   * Categories are materialized per group at creation time (defaults
--     copied with is_system = true) so archiving is per-group.
--
-- RLS per ADR-007 (adopted 2026-11-16): runtime role `dong_app` is a
-- non-owner NOBYPASSRLS role. Membership policies go through the
-- SECURITY DEFINER helper app_is_group_member(), owned by the migration
-- role; it reads group_members as the table owner (these tables do NOT
-- use FORCE ROW LEVEL SECURITY — FORCE stays reserved for the Phase 3+
-- financial tables), so policies never recurse. An unset app.user_id
-- yields '' and fails closed (0 rows).

-- NOTE: the RLS helper app_is_group_member() is created AFTER group_members
-- below — SQL-language functions validate their body at creation time.

-- ------------------------------------------------------------------ groups
CREATE TABLE IF NOT EXISTS groups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_user_id uuid NOT NULL REFERENCES users (id),
  name text NOT NULL,
  currency_code text NOT NULL REFERENCES currencies (code),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  deleted_at timestamptz
);

CREATE INDEX IF NOT EXISTS groups_owner_idx ON groups (owner_user_id);

-- ------------------------------------------------------------ group_members
-- member_type: GUEST (no account) | REGISTERED. role: OWNER | ADMIN | MEMBER.
-- status: ACTIVE | INVITED (guest invited, not yet claimed) | INACTIVE.
CREATE TABLE IF NOT EXISTS group_members (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups (id),
  user_id uuid REFERENCES users (id),
  display_name text NOT NULL,
  member_type text NOT NULL CHECK (member_type IN ('GUEST', 'REGISTERED')),
  role text NOT NULL CHECK (role IN ('OWNER', 'ADMIN', 'MEMBER')),
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'INVITED', 'INACTIVE')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_members_id_group_unique UNIQUE (id, group_id),
  CONSTRAINT group_members_guest_has_no_role_chk CHECK (member_type <> 'GUEST' OR role = 'MEMBER'),
  CONSTRAINT group_members_registered_has_user_chk CHECK (member_type <> 'REGISTERED' OR user_id IS NOT NULL)
);

-- Exactly one ACTIVE owner per group.
CREATE UNIQUE INDEX IF NOT EXISTS group_members_one_active_owner
  ON group_members (group_id)
  WHERE role = 'OWNER' AND status = 'ACTIVE';

-- One membership per real account per group (guests have user_id NULL).
CREATE UNIQUE INDEX IF NOT EXISTS group_members_group_user_unique
  ON group_members (group_id, user_id)
  WHERE user_id IS NOT NULL;

-- Display name unique per group among members that still participate.
CREATE UNIQUE INDEX IF NOT EXISTS group_members_group_name_unique
  ON group_members (group_id, lower(display_name))
  WHERE status <> 'INACTIVE';

CREATE INDEX IF NOT EXISTS group_members_group_idx ON group_members (group_id);
CREATE INDEX IF NOT EXISTS group_members_user_idx ON group_members (user_id)
  WHERE user_id IS NOT NULL;

-- ------------------------------------------------------------ RLS helper
-- SECURITY DEFINER: runs as the migration role (table owner), so the
-- membership lookup itself is not subject to RLS and policies that call
-- this function never recurse.
CREATE OR REPLACE FUNCTION public.app_is_group_member(p_group_id uuid, p_user_id text)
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
       AND m.user_id::text = p_user_id
       AND m.status = 'ACTIVE'
  );
$$;

-- -------------------------------------------------------------- invitations
-- One-time invitation tokens (only SHA-256 hashes stored), 7-day TTL.
CREATE TABLE IF NOT EXISTS invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups (id),
  member_id uuid,
  email text NOT NULL,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT invitations_member_group_fk
    FOREIGN KEY (member_id, group_id) REFERENCES group_members (id, group_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS invitations_token_hash_unique ON invitations (token_hash);
CREATE INDEX IF NOT EXISTS invitations_member_idx ON invitations (member_id)
  WHERE member_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS invitations_group_idx ON invitations (group_id);

-- --------------------------------------------------------------- categories
CREATE TABLE IF NOT EXISTS categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups (id),
  name text NOT NULL,
  is_system boolean NOT NULL DEFAULT false,
  archived_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT categories_id_group_unique UNIQUE (id, group_id)
);

-- Category name unique per group among non-archived rows (CAT-2).
CREATE UNIQUE INDEX IF NOT EXISTS categories_group_name_unique
  ON categories (group_id, lower(name))
  WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS categories_group_idx ON categories (group_id);

-- -------------------------------------------------------------- audit_events
-- Who/when/what only — no full snapshots (spec §4.1, constitution P3).
CREATE TABLE IF NOT EXISTS audit_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid REFERENCES groups (id),
  actor_user_id uuid REFERENCES users (id),
  actor_member_id uuid,
  event_type text NOT NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS audit_events_group_idx ON audit_events (group_id, created_at);

-- --------------------------------------------------------------------- RLS
ALTER TABLE groups ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS groups_member_scope ON groups;
CREATE POLICY groups_member_scope ON groups
  USING (
    owner_user_id::text = current_setting('app.user_id', true)
    OR public.app_is_group_member(id, current_setting('app.user_id', true))
  )
  WITH CHECK (
    owner_user_id::text = current_setting('app.user_id', true)
    OR public.app_is_group_member(id, current_setting('app.user_id', true))
  );

ALTER TABLE group_members ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS group_members_scope ON group_members;
CREATE POLICY group_members_scope ON group_members
  USING (
    user_id::text = current_setting('app.user_id', true)
    OR public.app_is_group_member(group_id, current_setting('app.user_id', true))
  )
  WITH CHECK (
    public.app_is_group_member(group_id, current_setting('app.user_id', true))
    OR (
      -- Bootstrap: inserting the OWNER row of a group the caller owns
      -- (the membership does not exist yet at group-creation time).
      -- Deliberately no "own row" write allowance: without it the app
      -- role cannot self-insert a membership into somebody else's group.
      role = 'OWNER'
      AND user_id::text = current_setting('app.user_id', true)
      AND EXISTS (
        SELECT 1 FROM groups g
         WHERE g.id = group_id
           AND g.owner_user_id::text = current_setting('app.user_id', true)
      )
    )
  );

ALTER TABLE categories ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS categories_member_scope ON categories;
CREATE POLICY categories_member_scope ON categories
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS invitations_member_scope ON invitations;
CREATE POLICY invitations_member_scope ON invitations
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE audit_events ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS audit_events_member_scope ON audit_events;
CREATE POLICY audit_events_member_scope ON audit_events
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

-- Outbox enqueue from domain transactions (ADR-002): Phase 1 kept
-- email_outbox fully closed to dong_app because registration ran on the
-- privileged path. Phase 2+ domain transactions run as dong_app and must
-- still write the outbox row atomically with the domain change, so the
-- app role gets an INSERT-only policy: it can enqueue but never read,
-- update or delete outbox rows (sending stays worker/privileged-only).
DROP POLICY IF EXISTS email_outbox_app_insert ON email_outbox;
CREATE POLICY email_outbox_app_insert ON email_outbox
  FOR INSERT WITH CHECK (true);

-- Grants for the runtime role (guarded, same pattern as Phase 1).
-- No DELETE anywhere: groups are soft-deleted, members are deactivated,
-- financial history is never hard-deleted (constitution P3).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, INSERT, UPDATE ON groups TO dong_app;
    GRANT SELECT, INSERT, UPDATE ON group_members TO dong_app;
    GRANT SELECT, INSERT, UPDATE ON categories TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON invitations TO dong_app;
    GRANT SELECT, INSERT ON audit_events TO dong_app;
    GRANT INSERT ON email_outbox TO dong_app;
    GRANT EXECUTE ON FUNCTION public.app_is_group_member(uuid, text) TO dong_app;
  END IF;
END $$;
