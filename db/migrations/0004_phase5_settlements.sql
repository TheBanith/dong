-- 0004_phase5_settlements.sql — Phase 5: Settlements (plan §7 Phase 5)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Table: settlements. Shapes follow docs/spec.md BAL-2 and
-- docs/financial-rules.md §7:
--   * A settlement records a REAL payment from payer to receiver
--     (ADR-003): payer_member_id pays, receiver_member_id receives; an
--     ACTIVE settlement increases the payer's balance and decreases the
--     receiver's (see src/modules/finance/balances.ts).
--   * Composite FKs (member_id, group_id) → group_members for payer,
--     receiver, creator and voider, so a settlement can never reference
--     a member of another group (financial-rules §10.4, defence in depth
--     P5). Settlements carry NO currency column — the group's currency
--     is inherited (financial-rules §10.1).
--   * CHECKs: amount > 0, payer <> receiver, and void consistency
--     (VOIDED ⇔ voided_at/voided_by/voided_reason all set).
--   * IMMUTABILITY (constitution P3): settlements are never edited and
--     never hard-deleted. A BEFORE UPDATE trigger freezes every
--     financial field and permits ONLY the ACTIVE → VOIDED transition
--     (status + void fields); a BEFORE DELETE trigger rejects every
--     delete. The triggers bind ALL roles, including the table owner;
--     the app role additionally receives no DELETE grant. Correction of
--     a settlement = void it (with a reason) + record a new one (§7).
--
-- RLS per ADR-007 rule 1: settlements is a FINANCIAL table → FORCE ROW
-- LEVEL SECURITY. Membership policies go through the SECURITY DEFINER
-- helper app_is_group_member() from migration 0002; an unset
-- app.user_id fails closed (0 rows).

-- --------------------------------------------------------------- settlements
CREATE TABLE IF NOT EXISTS settlements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_id uuid NOT NULL REFERENCES groups (id),
  payer_member_id uuid NOT NULL,
  receiver_member_id uuid NOT NULL,
  amount bigint NOT NULL CHECK (amount > 0),
  settled_on date NOT NULL,
  note text,
  created_by_member_id uuid NOT NULL,
  status text NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'VOIDED')),
  voided_by_member_id uuid,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT settlements_id_group_unique UNIQUE (id, group_id),
  CONSTRAINT settlements_payer_group_fk
    FOREIGN KEY (payer_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT settlements_receiver_group_fk
    FOREIGN KEY (receiver_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT settlements_creator_group_fk
    FOREIGN KEY (created_by_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT settlements_voider_group_fk
    FOREIGN KEY (voided_by_member_id, group_id) REFERENCES group_members (id, group_id),
  CONSTRAINT settlements_payer_ne_receiver_chk CHECK (payer_member_id <> receiver_member_id),
  CONSTRAINT settlements_void_consistency_chk CHECK (
    (status = 'VOIDED' AND voided_at IS NOT NULL AND voided_by_member_id IS NOT NULL AND void_reason IS NOT NULL)
    OR (status = 'ACTIVE' AND voided_at IS NULL AND voided_by_member_id IS NULL AND void_reason IS NULL)
  )
);

-- List ordering is (settled_on DESC, created_at DESC, id DESC) per group.
CREATE INDEX IF NOT EXISTS settlements_group_list_idx
  ON settlements (group_id, settled_on DESC, created_at DESC, id DESC);
-- Balance aggregation scans by payer / receiver within the group.
CREATE INDEX IF NOT EXISTS settlements_payer_idx ON settlements (group_id, payer_member_id);
CREATE INDEX IF NOT EXISTS settlements_receiver_idx ON settlements (group_id, receiver_member_id);

-- ------------------------------------------------------- immutability (P3)
-- BEFORE UPDATE: freeze the financial content. The ONLY permitted change
-- is the void transition: OLD.status = 'ACTIVE' → NEW.status = 'VOIDED'
-- with the void fields set (their NOT NULL is also enforced by the
-- void-consistency CHECK) and every other column identical.
CREATE OR REPLACE FUNCTION public.guard_settlement_immutable()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.group_id IS DISTINCT FROM OLD.group_id
     OR NEW.payer_member_id IS DISTINCT FROM OLD.payer_member_id
     OR NEW.receiver_member_id IS DISTINCT FROM OLD.receiver_member_id
     OR NEW.amount IS DISTINCT FROM OLD.amount
     OR NEW.settled_on IS DISTINCT FROM OLD.settled_on
     OR NEW.note IS DISTINCT FROM OLD.note
     OR NEW.created_by_member_id IS DISTINCT FROM OLD.created_by_member_id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'settlements are immutable: financial fields cannot be updated (void and re-record instead)'
      USING ERRCODE = '23001', CONSTRAINT = 'settlements_immutable';
  END IF;
  IF OLD.status = 'VOIDED' OR NEW.status IS DISTINCT FROM 'VOIDED' THEN
    RAISE EXCEPTION 'settlements are immutable: the only allowed update is ACTIVE -> VOIDED'
      USING ERRCODE = '23001', CONSTRAINT = 'settlements_immutable';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS settlements_immutable_guard ON settlements;
CREATE TRIGGER settlements_immutable_guard
  BEFORE UPDATE ON settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_immutable();

-- BEFORE DELETE: settlements are NEVER hard-deleted, by any role.
CREATE OR REPLACE FUNCTION public.guard_settlement_no_delete()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'settlements are immutable: hard delete is forbidden (void instead)'
    USING ERRCODE = '23001', CONSTRAINT = 'settlements_no_delete';
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS settlements_no_delete_guard ON settlements;
CREATE TRIGGER settlements_no_delete_guard
  BEFORE DELETE ON settlements
  FOR EACH ROW EXECUTE FUNCTION public.guard_settlement_no_delete();

-- --------------------------------------------------------------------- RLS
ALTER TABLE settlements ENABLE ROW LEVEL SECURITY;
ALTER TABLE settlements FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS settlements_member_scope ON settlements;
CREATE POLICY settlements_member_scope ON settlements
  USING (public.app_is_group_member(group_id, current_setting('app.user_id', true)))
  WITH CHECK (public.app_is_group_member(group_id, current_setting('app.user_id', true)));

-- Grants for the runtime role (guarded, same pattern as Phases 1–3).
--   settlements: no DELETE (immutability trigger is the second layer).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, INSERT, UPDATE ON settlements TO dong_app;
  END IF;
END $$;
