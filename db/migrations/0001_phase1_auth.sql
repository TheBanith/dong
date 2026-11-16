-- 0001_phase1_auth.sql — Phase 1: Auth & Users (plan §7 Phase 0–1 tables)
-- Hand-written SQL per ADR-006. Applied by scripts/migrate-handwritten.ts
-- (recorded in public.handwritten_migrations). Forward-only.
--
-- Tables: currencies (seed IRR), users, sessions, auth_tokens,
--         idempotency_keys, email_outbox.
-- RLS groundwork per ADR-007 (adopted 2026-11-16): runtime role `dong_app`
-- is a non-owner NOBYPASSRLS role; policies are self-scoped via
-- current_setting('app.user_id', true) compared as TEXT so an unset value
-- fails closed (0 rows) instead of raising a cast error.
-- The owner role (dong) is the privileged path (migrations, worker,
-- auth-boundary lookups) and bypasses RLS because these tables do NOT use
-- FORCE ROW LEVEL SECURITY (FORCE is reserved for Phase 3+ financial tables).

CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ---------------------------------------------------------------- currencies
CREATE TABLE IF NOT EXISTS currencies (
  code text PRIMARY KEY,
  name_fa text NOT NULL,
  display_unit_fa text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- v1: IRR only, Toman as the input/display unit (constitution §1, spec AUTH).
INSERT INTO currencies (code, name_fa, display_unit_fa)
VALUES ('IRR', 'ریال ایران', 'تومان')
ON CONFLICT (code) DO NOTHING;

-- --------------------------------------------------------------------- users
CREATE TABLE IF NOT EXISTS users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text NOT NULL,
  password_hash text NOT NULL,
  display_name text NOT NULL,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Emails are stored normalized (lowercase, trimmed) by the app; the unique
-- index on lower(email) is the defence-in-depth layer (constitution P5).
CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users (lower(email));
-- Trigram index for fuzzy email search (admin/support lookups).
CREATE INDEX IF NOT EXISTS users_email_trgm ON users USING gin (email gin_trgm_ops);

-- ------------------------------------------------------------------ sessions
-- Only the SHA-256 hash of the session token is stored (api-spec contract).
CREATE TABLE IF NOT EXISTS sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  user_agent text,
  ip_address text
);

CREATE UNIQUE INDEX IF NOT EXISTS sessions_token_hash_unique ON sessions (token_hash);
CREATE INDEX IF NOT EXISTS sessions_user_id_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expires_at_idx ON sessions (expires_at);

-- --------------------------------------------------------------- auth_tokens
-- One-time tokens (registration link, password reset, invites). Only the
-- SHA-256 hash is stored. REGISTER tokens carry `email` (no user exists yet);
-- PASSWORD_RESET / INVITE tokens carry `user_id` (INVITE may carry both).
CREATE TABLE IF NOT EXISTS auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users (id) ON DELETE CASCADE,
  email text,
  purpose text NOT NULL CHECK (purpose IN ('REGISTER', 'PASSWORD_RESET', 'INVITE')),
  token_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT auth_tokens_target_chk CHECK (user_id IS NOT NULL OR email IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS auth_tokens_token_hash_unique ON auth_tokens (token_hash);
CREATE INDEX IF NOT EXISTS auth_tokens_user_purpose_idx ON auth_tokens (user_id, purpose);
CREATE INDEX IF NOT EXISTS auth_tokens_email_purpose_idx ON auth_tokens (lower(email), purpose)
  WHERE email IS NOT NULL;

-- ---------------------------------------------------------- idempotency_keys
-- ADR-008: key + request_hash stored; replay returns the stored response;
-- same key with a different request → 409 IDEMPOTENCY_KEY_REUSED (Phase 3
-- financial writes are the first consumers; cleanup job runs in the worker).
CREATE TABLE IF NOT EXISTS idempotency_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users (id) ON DELETE CASCADE,
  idem_key text NOT NULL,
  request_hash text NOT NULL,
  response_status integer,
  response_body jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idempotency_keys_user_key_unique
  ON idempotency_keys (user_id, idem_key);
CREATE INDEX IF NOT EXISTS idempotency_keys_expires_idx ON idempotency_keys (expires_at);

-- --------------------------------------------------------------- email_outbox
-- ADR-002: transactional email is written in the same DB transaction as the
-- domain change, then sent by the worker with retries (max 5 attempts,
-- exponential backoff, then DEAD).
CREATE TABLE IF NOT EXISTS email_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  to_email text NOT NULL,
  subject text NOT NULL,
  text_body text NOT NULL,
  html_body text,
  status text NOT NULL DEFAULT 'PENDING'
    CHECK (status IN ('PENDING', 'SENDING', 'SENT', 'DEAD')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz
);

CREATE INDEX IF NOT EXISTS email_outbox_due_idx
  ON email_outbox (status, next_attempt_at, created_at);
CREATE INDEX IF NOT EXISTS email_outbox_to_email_idx ON email_outbox (lower(to_email));

-- ------------------------------------------------------------------ RLS etc.
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS users_self ON users;
CREATE POLICY users_self ON users
  USING (id::text = current_setting('app.user_id', true))
  WITH CHECK (id::text = current_setting('app.user_id', true));

ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS sessions_own ON sessions;
CREATE POLICY sessions_own ON sessions
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));

ALTER TABLE auth_tokens ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS auth_tokens_own ON auth_tokens;
CREATE POLICY auth_tokens_own ON auth_tokens
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));

ALTER TABLE idempotency_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS idempotency_keys_own ON idempotency_keys;
CREATE POLICY idempotency_keys_own ON idempotency_keys
  USING (user_id::text = current_setting('app.user_id', true))
  WITH CHECK (user_id::text = current_setting('app.user_id', true));

-- email_outbox: RLS on, deliberately NO policy and NO grants for dong_app —
-- only the privileged worker path may read or write it.
ALTER TABLE email_outbox ENABLE ROW LEVEL SECURITY;

-- Grants for the runtime role (guarded: the role is created by
-- scripts/setup-db.sql; on hosts without it the app falls back to the
-- privileged connection and this block is a no-op).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    GRANT SELECT, UPDATE ON users TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON sessions TO dong_app;
    GRANT SELECT, UPDATE ON auth_tokens TO dong_app;
    GRANT SELECT ON currencies TO dong_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON idempotency_keys TO dong_app;
    -- email_outbox: intentionally no grants for dong_app.
  END IF;
END $$;
