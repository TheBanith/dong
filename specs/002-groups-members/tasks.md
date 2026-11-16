# Feature 002 — Groups, Members & Categories: Tasks

Mapping: parent brief T2.1–T2.7 ↔ `docs/tasks.md` فاز ۲ numbering noted per item.
Preliminary (separate commit `6380b6c`): REGISTER token TTL 24h → 30 min per
DEC-2026-11-16-C, with unit + integration boundary tests.

- [x] **T2.1** Migration `db/migrations/0002_phase2_groups.sql`: `groups`, `group_members` (partial unique index: exactly one ACTIVE OWNER per group; `UNIQUE(id, group_id)`; `UNIQUE(group_id, user_id) WHERE user_id IS NOT NULL`), `invitations`, `categories`, `audit_events`; RLS policies + grants; applied to `dong_dev` and `dong_test`. *(docs T2.1)*
- [x] **T2.2** Group service + endpoints: `POST/GET /api/v1/groups`, `GET/PATCH/DELETE /api/v1/groups/{id}` — creator is OWNER, IRR-only (`422 CURRENCY_NOT_SUPPORTED`), default categories seeded in the create transaction, soft delete. *(docs T2.2)*
- [x] **T2.3** Membership service: guest add (Admin+), invite by email → invitation (7d) + outbox, `POST /api/v1/invitations/accept` (claim keeps `member_id`, or new membership), role change (Owner), ownership transfer (atomic), deactivate (Admin+, never Owner, TODO hook for Phase 4 balance rule), 50-member cap → `422 LIMIT_EXCEEDED`. *(docs T2.3/T2.4)*
- [x] **T2.4** Membership resolution guard on every group-scoped route: non-member → `404 GROUP_NOT_FOUND`, inactive → `403 MEMBER_INACTIVE`, wrong role → `403 FORBIDDEN_ROLE`. *(docs T2.6)*
- [x] **T2.5** Categories: `GET/POST /api/v1/groups/{id}/categories`, archive endpoint; archived hidden by default; composite (id, group_id) scoping. *(docs T2.5)*
- [x] **T2.6** RLS: membership policies via `app_is_group_member` SECURITY DEFINER helper on `groups`, `group_members`, `categories`, `invitations`, `audit_events`; app role stays NOBYPASSRLS, no DELETE grants. *(docs T2.6, ADR-007)*
- [x] **T2.7** Permission-matrix integration tests (test-plan §۵) on real Postgres + DB-constraint tests (one owner, transfer atomicity, claim, cap, cross-group isolation, RLS raw query) + audit-event assertions. *(acceptance: docs فاز ۲)*
- [x] **T2.8** UI: `/app` group list + create form, `/app/groups/[id]` detail (members, invite/guest forms, categories), `/accept-invite` page; RTL + i18n. *(docs T2.8)*
- [x] **T2.9** Audit events for group create/delete, member add/invite/claim/deactivate, role change, ownership transfer. *(docs T2.7)*

## Acceptance
`npm run build`, `npm run typecheck`, `npm run lint`, full `npm run test` green;
curl walkthrough against the production build (two users, group create, guest
add, invite → claim, role denial, non-member 404); report in `PHASE2-REPORT.md`.
