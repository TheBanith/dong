-- setup-db.sql — local development bootstrap (ADR-007 role split).
-- Run ONCE as the Postgres superuser, e.g.:
--   runuser -u postgres -- psql -v ON_ERROR_STOP=1 -f scripts/setup-db.sql
-- Passwords below are LOCAL DEV ONLY (they match the gitignored .env and the
-- drizzle.config.ts fallback); real environments use secrets management.
--
-- Roles:
--   dong     — owner / privileged path (migrations, worker, auth boundary)
--   dong_app — runtime role: LOGIN, NOBYPASSRLS, non-owner (RLS applies)

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong') THEN
    CREATE ROLE dong LOGIN PASSWORD 'dong_dev_local' CREATEDB NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'dong_app') THEN
    CREATE ROLE dong_app LOGIN PASSWORD 'dong_app_local' NOBYPASSRLS;
  END IF;
END $$;

SELECT 'CREATE DATABASE dong_dev OWNER dong'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dong_dev') \gexec

SELECT 'CREATE DATABASE dong_test OWNER dong'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'dong_test') \gexec
