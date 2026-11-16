-- 0005_phase7_itemized.sql — Phase 7: Itemized Expenses (plan §7 Phase 7)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Tables: expense_items, expense_item_assignments, expense_adjustments.
-- Shapes follow docs/financial-rules.md §4.1 and docs/spec.md §4.1 style:
--   * Composite FKs everywhere: (expense_id, group_id) → expenses,
--     (item_id, expense_id, group_id) → expense_items,
--     (member_id, group_id) → group_members — a row can never reference
--     an item/member/expense of another group (financial-rules §10.4).
--   * Money is bigint Toman (constitution P1); CHECKs: line_total > 0,
--     weight > 0, quantity >= 1, permille in [0, 1000], computed_amount
--     >= 0, and mode/value consistency (PERCENT ⇔ value_permille set and
--     value_amount NULL; FIXED ⇔ the converse).
--   * expense_adjustments.computed_amount stores the MAGNITUDE computed
--     by the finance module at write time; the sign is a function of
--     type (DISCOUNT subtracts, SERVICE/TAX/TIP add — financial-rules
--     §4.2). UNIQUE (expense_id, type) enforces "at most one adjustment
--     per type" (clarify C5) in the database itself.
--   * The deferred sum-constraint function assert_expense_sums() is
--     EXTENDED (CREATE OR REPLACE — the Phase 3 triggers keep pointing
--     at it): for split_method = 'ITEMIZED' it additionally requires
--     >= 1 item and Σ items.line_total + Σ signed(computed_amount)
--     = expenses.total_amount at COMMIT time. New deferred constraint
--     triggers on the three tables reuse the same function.
--
-- RLS per ADR-007 rule 1: FINANCIAL tables → FORCE ROW LEVEL SECURITY
-- with the membership policy via app_is_group_member() (migration 0002);
-- an unset app.user_id fails closed.

-- ------------------------------------------------------------- expense_items
CREATE TABLE IF NOT EXISTS expense_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  name text NOT NULL,
  line_total bigint NOT NULL CHECK (line_total > 0),
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_items_id_expense_group_unique UNIQUE (id, expense_id, group_id),
  CONSTRAINT expense_items_expense_group_fk
    FOREIGN KEY (expense_id, group_id) REFERENCES expenses (id, group_id)
);

CREATE INDEX IF NOT EXISTS expense_items_expense_idx
  ON expense_items (expense_id, sort_order);

-- ------------------------------------------------- expense_item_assignments
CREATE TABLE IF NOT EXISTS expense_item_assignments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  item_id uuid NOT NULL,
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  member_id uuid NOT NULL,
  weight bigint NOT NULL CHECK (weight > 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_item_assignments_item_fk
    FOREIGN KEY (item_id, expense_id, group_id)
    REFERENCES expense_items (id, expense_id, group_id),
  CONSTRAINT expense_item_assignments_member_group_fk
    FOREIGN KEY (member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT expense_item_assignments_item_member_unique UNIQUE (item_id, member_id)
);

CREATE INDEX IF NOT EXISTS expense_item_assignments_item_idx
  ON expense_item_assignments (item_id);
CREATE INDEX IF NOT EXISTS expense_item_assignments_expense_idx
  ON expense_item_assignments (expense_id);
CREATE INDEX IF NOT EXISTS expense_item_assignments_member_idx
  ON expense_item_assignments (group_id, member_id);

-- ------------------------------------------------------- expense_adjustments
CREATE TABLE IF NOT EXISTS expense_adjustments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  expense_id uuid NOT NULL,
  group_id uuid NOT NULL REFERENCES groups (id),
  type text NOT NULL CHECK (type IN ('DISCOUNT', 'SERVICE', 'TAX', 'TIP')),
  mode text NOT NULL CHECK (mode IN ('PERCENT', 'FIXED')),
  value_permille integer CHECK (value_permille >= 0 AND value_permille <= 1000),
  value_amount bigint CHECK (value_amount >= 0),
  split_type text NOT NULL CHECK (split_type IN ('PROPORTIONAL', 'EQUAL')),
  computed_amount bigint NOT NULL CHECK (computed_amount >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT expense_adjustments_expense_group_fk
    FOREIGN KEY (expense_id, group_id) REFERENCES expenses (id, group_id),
  CONSTRAINT expense_adjustments_expense_type_unique UNIQUE (expense_id, type),
  CONSTRAINT expense_adjustments_mode_value_chk CHECK (
    (mode = 'PERCENT' AND value_permille IS NOT NULL AND value_amount IS NULL)
    OR (mode = 'FIXED' AND value_amount IS NOT NULL AND value_permille IS NULL)
  )
);

CREATE INDEX IF NOT EXISTS expense_adjustments_expense_idx
  ON expense_adjustments (expense_id);

-- ------------------------------------- deferred sum constraint (extended)
-- Same function as migration 0003 (the Phase 3 constraint triggers keep
-- referencing it), plus the Phase 7 itemized invariant. SECURITY DEFINER
-- so the check sees the true final state regardless of RLS context.
CREATE OR REPLACE FUNCTION public.assert_expense_sums()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_expense_id uuid;
  v_total bigint;
  v_split_method text;
  v_payer_count bigint;
  v_payer_sum bigint;
  v_split_count bigint;
  v_split_sum bigint;
  v_item_count bigint;
  v_item_sum bigint;
  v_adjustment_sum bigint;
BEGIN
  IF TG_TABLE_NAME = 'expenses' THEN
    v_expense_id := NEW.id;
  ELSIF TG_OP = 'DELETE' THEN
    v_expense_id := OLD.expense_id;
  ELSE
    v_expense_id := NEW.expense_id;
  END IF;

  SELECT total_amount, split_method INTO v_total, v_split_method
    FROM expenses WHERE id = v_expense_id;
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

  IF v_split_method = 'ITEMIZED' THEN
    SELECT count(*), COALESCE(sum(line_total), 0)
      INTO v_item_count, v_item_sum
      FROM expense_items WHERE expense_id = v_expense_id;
    SELECT COALESCE(
             sum(CASE WHEN type = 'DISCOUNT' THEN -computed_amount ELSE computed_amount END), 0)
      INTO v_adjustment_sum
      FROM expense_adjustments WHERE expense_id = v_expense_id;

    IF v_item_count < 1 OR v_item_sum + v_adjustment_sum <> v_total THEN
      RAISE EXCEPTION 'itemized expense % must have at least one item and Σ items + Σ signed adjustments = total_amount (items: % rows summing %, adjustments %, total %)',
        v_expense_id, v_item_count, v_item_sum, v_adjustment_sum, v_total
        USING ERRCODE = '23514', CONSTRAINT = 'expense_itemized_total_chk';
    END IF;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS expense_items_sum_chk ON expense_items;
CREATE CONSTRAINT TRIGGER expense_items_sum_chk
  AFTER INSERT OR UPDATE OR DELETE ON expense_items
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

DROP TRIGGER IF EXISTS expense_item_assignments_sum_chk ON expense_item_assignments;
CREATE CONSTRAINT TRIGGER expense_item_assignments_sum_chk
  AFTER INSERT OR UPDATE OR DELETE ON expense_item_assignments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

DROP TRIGGER IF EXISTS expense_adjustments_sum_chk ON expense_adjustments;
CREATE CONSTRAINT TRIGGER expense_adjustments_sum_chk
  AFTER INSERT OR UPDATE OR DELETE ON expense_adjustments
  DEFERRABLE INITIALLY DEFERRED
  FOR EACH ROW EXECUTE FUNCTION public.assert_expense_sums();

-- --------------------------------------------------------------------- RLS
ALTER TABLE expense_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_items FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_items_member_scope ON expense_items;
CREATE POLICY expense_items_member_scope ON expense_items
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE expense_item_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_item_assignments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_item_assignments_member_scope ON expense_item_assignments;
CREATE POLICY expense_item_assignments_member_scope ON expense_item_assignments
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

ALTER TABLE expense_adjustments ENABLE ROW LEVEL SECURITY;
ALTER TABLE expense_adjustments FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS expense_adjustments_member_scope ON expense_adjustments;
CREATE POLICY expense_adjustments_member_scope ON expense_adjustments
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

-- Grants for the runtime role: edits atomically REPLACE items,
-- assignments and adjustments; the prior content is preserved in
-- expense_versions (same pattern as expense_payers / expense_splits).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON expense_items TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON expense_item_assignments TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON expense_adjustments TO dong_app;
  END IF;
END $$;
