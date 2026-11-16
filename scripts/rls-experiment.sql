-- T0.7 / ADR-007 — Row Level Security experiment (Phase 0).
-- Run as the dong_dev owner (dong). Creates a scratch schema + a non-owner
-- app role WITHOUT BYPASSRLS, enables RLS on a membership-scoped table, and
-- checks per-transaction set_config('app.user_id', ..., true) isolation.
-- Safe to re-run: everything lives in schema rls_experiment and is reset.

DROP SCHEMA IF EXISTS rls_experiment CASCADE;
-- Role dong_app is created once by the DBA/superuser (the app owner cannot
-- manage roles):  CREATE ROLE dong_app LOGIN PASSWORD '...' NOBYPASSRLS;

CREATE SCHEMA rls_experiment;
SET search_path = rls_experiment;

CREATE TABLE groups (id int PRIMARY KEY, name text NOT NULL);
CREATE TABLE group_members (
  group_id int NOT NULL REFERENCES groups(id),
  user_id text NOT NULL,
  PRIMARY KEY (group_id, user_id)
);
CREATE TABLE expenses (
  id int PRIMARY KEY,
  group_id int NOT NULL REFERENCES groups(id),
  amount bigint NOT NULL
);

INSERT INTO groups VALUES (1, 'group-one'), (2, 'group-two');
INSERT INTO group_members VALUES (1, 'user-a'), (2, 'user-b');
INSERT INTO expenses VALUES (1, 1, 1000), (2, 1, 2000), (3, 2, 3000);

-- 10k extra rows in group 1 for a rough policy-overhead timing check.
INSERT INTO expenses SELECT 1000 + g, 1, 100 FROM generate_series(1, 10000) AS g;

ALTER TABLE expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY expenses_member_isolation ON expenses
  USING (
    EXISTS (
      SELECT 1
      FROM group_members m
      WHERE m.group_id = expenses.group_id
        AND m.user_id = current_setting('app.user_id', true)
    )
  );

GRANT USAGE ON SCHEMA rls_experiment TO dong_app;
GRANT SELECT ON groups, group_members, expenses TO dong_app;

SELECT rolname, rolbypassrls FROM pg_roles WHERE rolname = 'dong_app';
