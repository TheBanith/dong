-- 0003_phase3_expenses.sql — Phase 3: Finance Core / Simple Expenses (plan §7 Phase 3)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Tables: expenses, expense_payers, expense_splits, expense_versions.
-- Shapes follow docs/spec.md §4.1:
--   * Composite FKs everywhere: (member_id, group_id) → group_members,
--     (expense_id, group_id) → expenses, (category_id, group_id) → categories,
--     so a row can never reference a member/category/expense of another group
--     (financial-rules §10.4, defence in depth P5).
--   * Money is bigint Toman (constitution P1); CHECKs: total > 0,
--     payer amount > 0, share_amount >= 0, current_version >= 1.
--   * expenses has status active|deleted + deleted_at/deleted_by (soft
--     delete, EXP-7); expense rows are NEVER hard-deleted by the app role
--     (no DELETE grant) and expense_versions is append-only.
--   * expense_versions carries group_id + change_type in addition to the
--     §4.1 sketch (id, expense_id, version_number, snapshot, edited_by):
--     group_id is required for composite scoping/RLS and change_type
--     (CREATE|UPDATE|DELETE) for the history view.
--
-- Deferred constraint triggers (spec §4.1 item 5, ADR-006): at COMMIT time
-- every expense must satisfy count(payers) >= 1 AND Σ payers = total_amount
-- AND count(splits) >= 1 AND Σ splits = total_amount. The check function is
-- SECURITY DEFINER (runs as the migration role) so it sees the true final
-- state regardless of the caller's RLS context.
--
-- RLS per ADR-007 rule 1: these are FINANCIAL tables → FORCE ROW LEVEL
-- SECURITY (even the table owner is subject to policies). Membership
-- policies go through the SECURITY DEFINER helper app_is_group_member()
-- from migration 0002; an unset app.user_id fails closed (0 rows).

-- ------------------------------------------------------------------ expenses
CREATE TABLE IF NOT EXISTS expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups (id),
  created_by_member_id uuid NOT NULL,
  description text NOT NULL,
  total_amount bigint NOT NULL CHECK (total_amount > 0),
  split_method text NOT NULL CHECK (split_method IN ('EQUAL', 'SHARES', 'PERCENT', 'EXACT', 'ITEMIZED')),
  expense_date date NOT NULL,
  category_id uuid,
  note text,
  current_version integer NOT NULL DEFAULT 1 CHECK (current_version >= 1),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'deleted')),
  deleted_at timestamptz,
  deleted_by_member_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expenses_id_group_unique UNIQUE (id, group_id),
  CONSTRAINT expenses_creator_group_fk
    FOREIGN KEY (created_by_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expenses_category_group_fk
    FOREIGN KEY (category_id, group_id) REFERENCES categories (id, group_id),
  CONSTRAINT expenses_deleter_group_fk
    FOREIGN KEY (deleted_by_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expenses_deleted_consistency_chk CHECK (
    (status = 'deleted' AND deleted_at IS NOT NULL AND deleted_by_member_id IS NOT NULL)
    OR (status = 'active' AND deleted_at IS NULL AND deleted_by_member_id IS NULL)
  )
);

-- List ordering is (expense_date DESC, created_at DESC, id DESC) per group.
CREATE INDEX IF NOT EXISTS expenses_group_list_idx
  ON expenses (group_id, expense_date DESC, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS expenses_creator_idx ON expenses (created_by_member_id);

-- ------------------------------------------------------------ expense_payers
CREATE TABLE IF NOT EXISTS expense_payers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  member_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_payers_expense_group_fk
    FOREIGN KEY (expense_id, group_id) REFERENCES expenses (id, group_id),
  CONSTRAINT expense_payers_member_group_fk
    FOREIGN KEY (member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expense_payers_expense_member_unique UNIQUE (expense_id, member_id)
);

CREATE INDEX IF NOT EXISTS expense_payers_expense_idx ON expense_payers (expense_id);
CREATE INDEX IF NOT EXISTS expense_payers_member_idx ON expense_payers (group_id, member_id);

-- ------------------------------------------------------------ expense_splits
CREATE TABLE IF NOT EXISTS expense_splits (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  member_id uuid NOT NULL,
  share_amount bigint NOT NULL CHECK (share_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_splits_expense_group_fk
    FOREIGN KEY (expense_id, group_id) REFERENCES expenses (id, group_id),
  CONSTRAINT expense_splits_member_group_fk
    FOREIGN KEY (member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expense_splits_expense_member_unique UNIQUE (expense_id, member_id)
);

CREATE INDEX IF NOT EXISTS expense_splits_expense_idx ON expense_splits (expense_id);
CREATE INDEX IF NOT EXISTS expense_splits_member_idx ON expense_splits (group_id, member_id);

-- ---------------------------------------------------------- expense_versions
-- Full-content history (constitution P3): every create/edit/delete appends
-- one row with the complete new content as JSONB (amounts as strings so
-- bigint survives JSON round-trips exactly).
CREATE TABLE IF NOT EXISTS expense_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  version_number integer NOT NULL CHECK (version_number >= 1),
  change_type text NOT NULL CHECK (change_type IN ('CREATE', 'UPDATE', 'DELETE')),
  snapshot jsonb NOT NULL,
  edited_by_member_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_versions_expense_group_fk
    FOREIGN KEY (expense_id, group_id) REFERENCES expenses (id, group_id),
  CONSTRAINT expense_versions_editor_group_fk
    FOREIGN KEY (edited_by_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expense_versions_expense_version_unique UNIQUE (expense_id, version_number)
);

CREATE INDEX IF NOT EXISTS expense_versions_expense_idx
  ON expense_versions (expense_id, version_number);

-- -------------------------------------------- deferred sum constraint (ADR-006)
-- Asserts the committed-state invariant for ONE expense. SECURITY DEFINER:
-- the check must see all child rows even when the writer's RLS context
-- would hide some of them.
CREATE OR REPLACE FUNCTION public.assert_expense_sums()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expense_id uuid;
  v_total bigint;
  v_payer_count bigint;
  v_payer_sum bigint;
  v_split_count bigint;
  v_split_sum bigint;
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    v_expense_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_expense_id := OLD.expense_id;
  ELSE
    v_expense_id := NEW.expense_id;
  END IF;

  SELECT total_amount INTO v_total FROM expenses WHERE id = v_expense_id;
  IF NOT FOUND THEN
    -- The expense row itself is gone (only possible via a privileged
    -- cascade outside the app); there is nothing left to assert.
    RETURN NULL;
  END IF;

  SELECT count(*), COALESCE(sum(amount), 0)
    INTO v_payer_count, v_payer_sum
    FROM expense_payers WHERE expense_id = v_expense_id;
  SELECT count(*), COALESCE(sum(share_amount), 0)
    INTO v_split_count, v_split_sum
    FROM expense_splits WHERE expense_id = v_expense_id;

  IF v_payer_count < 1 OR v_payer_sum <> v_total THEN
    RAISE EXCEPTION 'expense % must have at least one payer and Σ payers = total_amount (payers: % rows summing %, total %)',
      v_expense_id, v_payer_count, v_payer_sum, v_total
      USING ERRCODE = '23514', CONSTRAINT = 'expense_payers_sum_chk';
  END IF;
  IF v_split_count < 1 OR v_split_sum <> v_total THEN
    RAISE EXCEPTION 'expense % must have at least one split and Σ splits = total_amount (splits: % rows summing %, total %)',
      v_expense_id, v_split_count, v_split_sum, v_total
      USING ERRCODE = '23514', CONSTRAINT = 'expense_splits_sum_chk';
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS expenses_sum_chk ON expenses;
CREATE CONSTRAINT TRIGGER expenses_sum_chk
  AFTER INSERT OR UPDATE ON expenses
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

DROP TRIGGER IF EXISTS expense_payers_sum_chk ON expense_payers;
CREATE CONSTRAINT TRIGGER expense_payers_sum_chk
  AFTER INSERT OR UPDATE OR DELETE ON expense_payers
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

DROP TRIGGER IF EXISTS expense_splits_sum_chk ON expense_splits;
CREATE CONSTRAINT TRIGGER expense_splits_sum_chk
  AFTER INSERT OR UPDATE OR DELETE ON expense_splits
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

-- --------------------------------------------------------------------- RLS
-- Financial tables: FORCE RLS (ADR-007 rule 1) — policies bind even the
-- table owner; only membership (via the definer helper) opens rows.
ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE expenses FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expenses_member_scope ON expenses;
CREATE POLICY expenses_member_scope ON expenses
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE expense_payers ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_payers FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_payers_member_scope ON expense_payers;
CREATE POLICY expense_payers_member_scope ON expense_payers
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE expense_splits ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_splits FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_splits_member_scope ON expense_splits;
CREATE POLICY expense_splits_member_scope ON expense_splits
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE expense_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_versions FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_versions_member_scope ON expense_versions;
CREATE POLICY expense_versions_member_scope ON expense_versions
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

-- Grants for the runtime role (guarded, same pattern as Phases 1–2).
--   expenses:         no DELETE (soft delete via UPDATE only).
--   expense_versions: append-only (SELECT, INSERT) — history is immutable.
--   payers/splits:    DELETE is required because an edit atomically
--                     REPLACES the current rows; the full prior content is
--                     preserved in expense_versions, so no history is lost.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, INSERT, UPDATE ON expenses TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON expense_payers TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON expense_splits TO dong_app;
    GRANT SELECT, INSERT ON expense_versions TO dong_app;
    GRANT EXECUTE ON FUNCTION public.assert_expense_sums() TO dong_app;
  END IF;
END $$;
