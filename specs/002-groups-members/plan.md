# Feature 002 — Groups, Members & Categories: Technical Plan

- **Feature spec:** `specs/002-groups-members/spec.md` · **Normative contracts:** `docs/api-spec.md` (Groups/Members/Categories, base `/api/v1`), `docs/plan.md` §۳ (layering), §۷ (Phase 2 tables), `docs/spec.md` §۲ (permission matrix), §۴٫۱ (data model), `docs/DECISIONS.md` (ADR-006/007, CLARIFY C4, DEC-2026-11-16-C).
- **Constitution gates:** P5 (defence in depth: Zod → service role checks → DB constraints → RLS), P7 (Persian-first), P10 (member emails never exposed — AUTH-6).

## Summary

Groups are the container for currency, membership and permissions. A group has
exactly one OWNER (enforced at DB level), ADMIN/MEMBER roles, guest members
(display name only) that can later be *claimed* by a real account through a
one-time email invitation without changing `member_id`, and per-group
categories (system defaults materialized at creation + custom ones, archive
only). Every group-scoped route resolves the caller's ACTIVE membership
first; all domain queries run inside `withUserTransaction` so RLS
(membership-based policies, ADR-007) is a real second layer.

## Decisions & choices

### API surface (api-spec)
- `POST /api/v1/groups` `{name, currency_id?}` → creator becomes OWNER; v1 accepts only `IRR` — anything else → `422 CURRENCY_NOT_SUPPORTED`; the group's default categories are seeded in the same transaction.
- `GET /api/v1/groups` → only groups where the caller is an ACTIVE member.
- `GET /api/v1/groups/{id}` (member), `PATCH` `{name}` (Admin+), `DELETE` (Owner; soft delete via `deleted_at`).
- `GET /api/v1/groups/{id}/members` (member; **no emails in the response**), `POST` `{display_name}` adds a guest (Admin+).
- `POST /api/v1/groups/{id}/members/{mid}/invite` `{email}` (Admin+) → invitation + outbox email.
- `POST /api/v1/invitations/accept` `{token}` (logged-in user) → claim or join.
- `POST /api/v1/groups/{id}/members/{mid}/deactivate` (Admin+; never the Owner).
- `PUT /api/v1/groups/{id}/members/{mid}/role` `{role: ADMIN|MEMBER}` (Owner only).
- `POST /api/v1/groups/{id}/transfer-ownership` `{member_id}` (Owner only; atomic).
- `GET/POST /api/v1/groups/{id}/categories` (member / Admin+), `POST /api/v1/groups/{id}/categories/{cid}/archive` (Admin+).

### Membership resolution & error contract (brief T2.4)
Every group-scoped handler resolves the caller's membership first:
no membership row (or group missing/deleted) → `404 GROUP_NOT_FOUND`
(existence is never leaked); membership `INACTIVE` → `403 MEMBER_INACTIVE`;
insufficient role → `403 FORBIDDEN_ROLE`. Guests are not users and can never
call the API; an `INVITED` guest row has `user_id NULL` and is only resolved
by the accept flow.

### Data model (hand-written SQL, ADR-006) — `db/migrations/0002_phase2_groups.sql`
Tables (plan §۷ Phase 2, spec §۴٫۱ shapes):
- `groups(id, owner_user_id FK, name, currency_code FK→currencies, created_at, updated_at, deleted_at)`.
- `group_members(id, group_id FK, user_id FK NULL, display_name, member_type[GUEST|REGISTERED], role[OWNER|ADMIN|MEMBER], status[ACTIVE|INVITED|INACTIVE], created_at, updated_at)` with `UNIQUE(id, group_id)` (composite-FK target for later phases), `UNIQUE(group_id, user_id) WHERE user_id IS NOT NULL`, display name unique per group among non-inactive members, and the **partial unique index `(group_id) WHERE role='OWNER' AND status='ACTIVE'`** guaranteeing exactly one active owner.
- `invitations(id, group_id FK, member_id NULL, email, token_hash, expires_at, used_at, created_at)` — composite FK `(member_id, group_id) → group_members(id, group_id)`; only the SHA-256 hash of the token is stored; TTL 7 days (GRP-4). `member_id NULL` = a generic group invitation (accept creates a new membership); the api-spec invite endpoint always targets a member (claim path).
  *Note:* Phase 1's `auth_tokens` also has an `INVITE` purpose; group
  invitations live in this dedicated table because they must bind
  group + member (spec §۴٫۱), which `auth_tokens` cannot express.
- `categories(id, group_id FK, name, is_system, archived_at, created_at, updated_at)` with `UNIQUE(id, group_id)` and name unique per group among non-archived rows. Default categories (CAT-1: غذا، حمل‌ونقل، اقامت، خرید، تفریح، قبوض، سایر) are **copied into each group at creation** (`is_system=true`) instead of shared `group_id NULL` rows, so archiving is per-group and composite scoping is total; the column stays non-null in v1 (deviation from the §۴٫۱ NULL sketch, recorded in the Phase 2 report).
- `audit_events(id, group_id FK, actor_user_id FK, actor_member_id, event_type, entity_type, entity_id, summary jsonb, created_at)` — who/when/what only, no snapshots (spec §۴٫۱).

### Invitations & claim (GRP-3/4/5)
- Invite (Admin+): target must be a GUEST member of the group in status ACTIVE/INVITED. Previous unused invitations for the member are invalidated; member status → `INVITED`; email with `/accept-invite?token=…` link goes through the outbox (ADR-002) in the same transaction.
- Accept runs on the **privileged path** (token flows are an auth boundary, ADR-007 — the accepting user is not a member yet, so membership RLS cannot see the rows). Token consume is one atomic UPDATE (single-use); classification mirrors the token service: `TOKEN_INVALID` / `TOKEN_USED` / `TOKEN_EXPIRED`.
- Claim: `user_id` is set on the guest row, `member_type → REGISTERED`, `status → ACTIVE`; `member_id` never changes (GRP-5). If the user already has **another** membership in the group → `409 ALREADY_MEMBER` (GRP-5). Generic invitation (no member): a new REGISTERED/ACTIVE membership is created (subject to the 50-member cap); already-a-member → `409 ALREADY_MEMBER`.
- The invitation is bound to the invited email by delivery (the link is the capability); the accepting account's email is **not** required to match — spec does not require it, and the one-time token is the credential (recorded choice).

### Roles & guards (spec §۲ matrix)
- Role change: Owner only; the Owner's own role cannot change here (use transfer) → `422 OWNER_ROLE_LOCKED`; a GUEST can never become ADMIN → `422 GUEST_CANNOT_BE_ADMIN`; target must not be INACTIVE → `422 MEMBER_INACTIVE`.
- Transfer ownership: Owner only; target must be an ACTIVE REGISTERED member (not a guest, not self) → otherwise `422 INVALID_TRANSFER_TARGET`. Atomic in one transaction: demote old owner → ADMIN first, then promote target → OWNER (order avoids tripping the one-owner partial unique index), update `groups.owner_user_id`.
- Deactivate: Admin+; the Owner can never be deactivated → `422 CANNOT_DEACTIVATE_OWNER`; already-inactive is idempotent. **TODO(phase-4) hook:** balance rules (GRP-6) attach where a future *removal* path would live — v1 has no removal, deactivation is always allowed.
- Member cap (CLARIFY C4): at most 50 non-INACTIVE members per group → `422 LIMIT_EXCEEDED` (financial-rules §۱۱ has no cap code; `LIMIT_EXCEEDED` chosen as the api-spec-consistent generic — recorded choice).
- Other recorded code choices (api-spec/financial-rules §۱۱ name only the common codes): `MEMBER_NOT_FOUND` 404, `CATEGORY_NOT_FOUND` 404, `MEMBER_NAME_TAKEN` 409, `CATEGORY_NAME_TAKEN` 409, `INVITE_NOT_APPLICABLE` 422.

### RLS (ADR-007 binding rules)
- `app_is_group_member(group_id, user_id)` — `SECURITY DEFINER` helper owned by the migration role; reads `group_members` as table owner (no FORCE, so no policy recursion) and checks an ACTIVE membership.
- Policies: `groups` — visible to owner or active members, insert only as own `owner_user_id`, update by owner/active member, **no DELETE grant** (soft delete is an UPDATE). `group_members` — visible to active members of the group **or** the row's own user (so INACTIVE callers can be told `MEMBER_INACTIVE` instead of 404); insert by active members, plus the bootstrap case (the OWNER row of a group the caller owns); update by active members / own row (claim itself is privileged). `categories`, `invitations` — active-member scoped. `audit_events` — insert/select by active members.
- FORCE remains reserved for Phase 3 financial tables (Phase 1 choice, ADR-007 wording).

### Layering (plan §۳)
`route handler → service → repository queries in the same file's transaction`.
Services: `src/modules/groups/` (groups, categories, membership resolution,
audit) and `src/modules/members/` (member lifecycle, invitations). All
group-scoped services take the caller's `userId` and open
`withUserTransaction(userId, …)`; accept-invitation opens
`withPrivilegedTransaction` after the route's session guard.

### Pages (RTL, strings from `src/i18n/fa.json`)
`/app` — own groups + create-group form; `/app/groups/[id]` — group detail,
member list with role/status badges, add-guest + invite forms, category list
with add/archive (Admin+/Owner controls rendered conditionally);
`/accept-invite` — consumes an invitation token while logged in.

## Testing (test-plan §۴/§۵ + brief T2.7)
Permission-matrix integration tests on real `dong_test` Postgres across
OWNER/ADMIN/MEMBER/non-member/inactive/guest fixtures; DB-level one-owner
guarantee; transfer atomicity; invite→claim keeps `member_id`; 50-member
cap; cross-group category isolation; RLS raw-query isolation through the
app role; audit rows written for the listed events.
