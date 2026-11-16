# Phase 2 — Groups, Members & Categories (feature 002-groups-members): Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Normative sources followed: `docs/api-spec.md` (Groups/Members/Categories,
base `/api/v1`), `docs/spec.md` §۲ (permission matrix), §۴٫۱ (data model),
GRP-1..7 / CAT-1..3, `docs/plan.md` §۳/§۷, `docs/DECISIONS.md` (ADR-006/007,
CLARIFY C4, DEC-2026-11-16-C), `specs/002-groups-members/spec.md`.
Spec-kit artifacts written: `specs/002-groups-members/plan.md`, `tasks.md`.

**Environment note:** the VM had been reset again — PostgreSQL was down and
the roles/databases were gone. The cluster was restarted and
`scripts/setup-db.sql` re-run (roles `dong`/`dong_app`, `dong_dev`/`dong_test`),
then `npm run db:migrate` re-applied 0001 + the new 0002. Docker is still
unavailable; the Testcontainers suite stays Docker-gated/skipped.

## Preliminary task — registration link TTL (separate commit `6380b6c`)

`REGISTER` one-time-token TTL changed 24h → **30 minutes** per
DEC-2026-11-16-C (spec.md §5.1/AUTH-3 wins over plan.md §5). PASSWORD_RESET
stays 1h, INVITE stays 7d. The registration email copy now says «۳۰ دقیقه».
Tests: unit TTL table + expiry expectations updated; a new integration test
proves the boundary — a REGISTER token consumed at +29 min succeeds, at
+30 min + 1 s it is rejected with `TOKEN_EXPIRED`. The previously uncommitted
DEC-2026-11-16-C entry in `docs/DECISIONS.md` is committed in the same commit.

## Per-task status (brief numbering; docs/tasks.md فاز ۲ mapping in tasks.md)

### T2.1 Migration — ✅ DONE

`db/migrations/0002_phase2_groups.sql` (hand-written, ADR-006): `groups`,
`group_members`, `invitations`, `categories`, `audit_events` in the plan §۷ /
spec §۴٫۱ shapes — `UNIQUE(id, group_id)` on members and categories
(composite-FK targets for Phase 3+), `UNIQUE(group_id, user_id) WHERE
user_id IS NOT NULL`, display name unique per group among non-INACTIVE
members, category name unique per group among non-archived rows, CHECK
constraints (a GUEST can never hold ADMIN/OWNER; a REGISTERED member must
have a user_id), and the **partial unique index `(group_id) WHERE
role='OWNER' AND status='ACTIVE'`** guaranteeing exactly one active owner.
Applied to `dong_dev` and `dong_test`. Drizzle mirror in
`src/db/schema/groups.ts`.

### T2.2 Group service + endpoints — ✅ DONE

`POST/GET /api/v1/groups`, `GET/PATCH/DELETE /api/v1/groups/{id}`.
Creator becomes OWNER; currency defaults to IRR and any other code →
`422 CURRENCY_NOT_SUPPORTED`; the 7 default categories are seeded in the
create transaction; DELETE is a soft delete (`deleted_at`) and the group
then 404s for everyone, including the owner.

### T2.3 Membership service — ✅ DONE

Guests (Admin+, display name only), invite by email (Admin+) → invitation
row (7-day one-time token, hash only) + outbox email + member status
INVITED, `POST /api/v1/invitations/accept` (claim sets `user_id` on the
same row — `member_id` preserved — or creates a new membership for generic
invitations; GRP-5 conflict → `409 ALREADY_MEMBER`), role change (Owner
only), ownership transfer (atomic; demote-then-promote inside one
transaction; `groups.owner_user_id` repointed), deactivate (Admin+, never
the Owner, idempotent, with the Phase 4 balance-rule TODO hook at the
removal seam). Cap: 50 non-INACTIVE members → `422 LIMIT_EXCEEDED`.

### T2.4 Membership resolution — ✅ DONE

`resolveMembership` runs first in every group-scoped service call:
no row / missing or deleted group → `404 GROUP_NOT_FOUND`; INACTIVE →
`403 MEMBER_INACTIVE`; role gate → `403 FORBIDDEN_ROLE`. Verified at both
service level (matrix tests) and HTTP level (route tests + curl).

### T2.5 Categories — ✅ DONE

`GET/POST /api/v1/groups/{id}/categories`,
`POST /api/v1/groups/{id}/categories/{cid}/archive`. Archived rows are
hidden from the default list (`?include_archived=1` shows them); all
lookups are composite-scoped `(id, group_id)` — a category id from another
group returns `404 CATEGORY_NOT_FOUND` (tested).

### T2.6 RLS — ✅ DONE

Membership policies on all five Phase 2 tables via the `SECURITY DEFINER`
helper `app_is_group_member(group_id, user_id)` (owned by the migration
role; reads as table owner, so no policy recursion; unset `app.user_id`
fails closed). `groups`: visible to owner/active members, insert only as
own `owner_user_id`. `group_members`: visible to active members **or** the
row's own user (so INACTIVE callers get `MEMBER_INACTIVE`, not 404);
writes by active members plus the single bootstrap case (the OWNER row of
a group the caller owns) — deliberately no generic "own row" write
allowance, so the app role cannot self-insert into foreign groups.
`dong_app` stays NOBYPASSRLS and has **no DELETE grant** on any Phase 2
table. Raw-query isolation is integration-tested through the app role.

### T2.7 Permission-matrix tests — ✅ DONE

24 new tests (21 service-level in `groups.members.test.ts`, 3 HTTP-level
in `groups.routes.test.ts`) on real `dong_test` Postgres: matrix across
OWNER/ADMIN/MEMBER/non-member/inactive/guest fixtures, DB-level second
owner → `23505`, transfer atomicity (exactly one OWNER afterwards, old
owner is ADMIN, old owner loses the right), claim keeps `member_id`,
expired invitation leaves the guest unclaimed, GRP-5 double-membership
rejection, 50-member cap, cross-group category isolation, RLS raw-query
scoping (member sees exactly their group; outsider and no-context see 0
rows), audit-event coverage, and "no member emails in any response".

### T2.8 Pages — ✅ DONE

`/app` (own groups with role badges + create form), `/app/groups/[id]`
(member list with role/status/type badges, add-guest + per-guest invite
forms, role/deactivate/transfer controls for Admin+/Owner, category list
with add/archive), `/accept-invite` (consumes the emailed token while
logged in). All RTL, strings from `src/i18n/fa.json`.

### T2.9 Audit events — ✅ DONE

`audit_events` rows for GROUP_CREATED, GROUP_RENAMED, GROUP_DELETED,
MEMBER_ADDED, MEMBER_INVITED, MEMBER_CLAIMED, MEMBER_DEACTIVATED,
MEMBER_ROLE_CHANGED, OWNERSHIP_TRANSFERRED — actor user + member, target,
and a small summary (no snapshots, no emails), asserted in tests.

## Design choices & deviations (recorded, not silent)

1. **Default categories: 7, not 6.** The brief said "the 6 default
   categories", but CAT-1 in both `docs/spec.md` and the feature spec names
   seven (غذا، حمل‌ونقل، اقامت، خرید، تفریح، قبوض، سایر). The explicit list
   won; all seven are seeded.
2. **Invitations table used for invite tokens** (spec §۴٫۱, plan §۷)
   instead of Phase 1's `auth_tokens` INVITE purpose: an invitation must
   bind group + member, which `auth_tokens` cannot express. Semantics
   (hash-only, single-use, TOKEN_INVALID/USED/EXPIRED) mirror the token
   service; TTL 7 days.
3. **Categories are per-group copies** (`is_system=true`), per the brief's
   "seeded in the same transaction", instead of shared `group_id NULL`
   system rows from the §۴٫۱ sketch — archiving is therefore per-group and
   `categories.group_id` is NOT NULL in v1.
4. **Outbox INSERT-only access for `dong_app`** (policy
   `email_outbox_app_insert`, `FOR INSERT WITH CHECK (true)` + INSERT
   grant): Phase 2 domain transactions run as `dong_app` and ADR-002
   requires the email row in the same transaction. The app role still
   cannot read/update/delete the outbox. Consequence: `enqueueEmail` now
   generates the row id client-side (`randomUUID`) because
   `INSERT … RETURNING` would require SELECT privilege on the outbox.
5. **Invitation email binding:** the one-time link is the credential; the
   accepting account's email is not required to equal the invited email
   (spec does not require it). Recorded in the feature plan.
6. **Error codes not named by api-spec/financial-rules §۱۱** were chosen
   api-spec-consistently and are listed in `specs/002-groups-members/plan.md`:
   `LIMIT_EXCEEDED` 422, `MEMBER_NOT_FOUND` 404, `CATEGORY_NOT_FOUND` 404,
   `MEMBER_NAME_TAKEN` 409, `CATEGORY_NAME_TAKEN` 409,
   `INVITE_NOT_APPLICABLE` 422, `ALREADY_MEMBER` 409,
   `OWNER_ROLE_LOCKED` 422, `GUEST_CANNOT_BE_ADMIN` 422,
   `CANNOT_DEACTIVATE_OWNER` 422, `INVALID_TRANSFER_TARGET` 422.

## Tests

Full suite: **72 passed, 1 skipped** (Testcontainers, Docker-gated) —
48 pre-existing (incl. the new TTL boundary test) + 24 new Phase 2 tests.
`npm run build` ✅ (all Phase 2 routes + pages listed), `npm run typecheck` ✅,
`npm run lint` ✅, Prettier check ✅ on touched files.

## Acceptance evidence (curl, production standalone build, dong_dev)

1. `GET /api/health` → `200 {"status":"ok","db":"up",…}`.
2. Users A/B/C registered via the two-step link flow (tokens read from
   outbox rows; FakeEmailAdapter).
3. A `POST /api/v1/groups {"name":"سفر شمال"}` → `201`, `my_role: "OWNER"`, `currency_code: "IRR"`.
4. A adds guest «مهمان ب» → `201`; A invites `b@walk.example` → member
   `status: "INVITED"`, `expires_at` exactly +7 days.
5. B `POST /api/v1/invitations/accept` → `200`: **same `member_id` as the
   guest row**, `member_type: "REGISTERED"`, `status: "ACTIVE"`.
6. Member list as A shows OWNER + claimed B; no emails anywhere.
7. B (plain MEMBER) `POST …/members` → `403 {"error":{"code":"FORBIDDEN_ROLE",…}}`.
8. C (non-member) `GET /api/v1/groups/{id}` → `404 {"error":{"code":"GROUP_NOT_FOUND",…}}`.
9. Pages: `/app` 200 (A), `/app/groups/{id}` 200 (A), 404 (C).
