# Phase 4 — Balances (feature 004-balances): Verification Report

Executed 2026-11-16 on the Muse VM (Ubuntu 24.04, Node v24.22.1).
Normative sources followed: `docs/financial-rules.md` §۶ (balance formula +
invariant) and §۷ (settlement effect), `docs/spec.md` BAL-1 + §۲ matrix,
`docs/api-spec.md` (Balances), `docs/plan.md` §۳/§۴/§۷, `docs/DECISIONS.md`
ADR-003 (settlement semantics) + ADR-007 (RLS), `specs/004-balances/spec.md`.
Work was TDD-style (constitution working rule 2): the finance tests encode
the §۵/§۶ golden scenario before/alongside the implementation.
Spec-kit artifacts written: `specs/004-balances/plan.md`, `tasks.md`.

**Environment note:** the VM had been reset — PostgreSQL was not installed.
It was restored from the local .deb cache (PostgreSQL 16.15, all 24 cached
packages), the cluster started, `scripts/setup-db.sql` re-run and
`npm run db:migrate` re-applied 0001–0003 to `dong_dev`/`dong_test`.
Docker is still unavailable; the Testcontainers suite stays skipped.

## Per-task status (brief numbering)

### T4.1 `computeBalances` (finance) — ✅ DONE
`src/modules/finance/balances.ts`: pure bigint function,
`balance = paid − share + settlementsReceived − settlementsSent`, output
sorted by `member_id` ascending; duplicate member → `DUPLICATE_MEMBER`;
empty input → empty output. The settlement aggregates are OPTIONAL inputs
(default 0n), so Phase 5 plugs its SQL aggregates in without changing the
signature.

**ADR-003 aggregate mapping (decided here, binding for Phase 5):** ADR-003
and financial-rules §۷ pin the *effect* — an active settlement from payer
to receiver **increases the payer's** balance and **decreases the
receiver's** (debtor pays → debt shrinks; creditor is paid → claim
shrinks). The ratified formula is written `+received −sent`, so the
aggregates are defined over balance movement: `settlementsReceived[m]` =
Σ active settlements where m is the **payer**, `settlementsSent[m]` = Σ
where m is the **receiver**. Documented in the module header and encoded
in a dedicated unit test (C settles 30,000 to A: C −30,000 → 0, A +40,000
→ +10,000).

**Golden scenario** (expenses e1–e4, shares derived with
`computeSimpleSplit` in the test): e1 A pays 90,000 EQUAL; e2 B pays
60,000 EQUAL; e3 multi-payer A 20,000 + B 10,000 EQUAL; e4 C pays 60,000
SHARES 1:2:3 ⇒ **A +40,000 / B −10,000 / C −30,000, Σ = 0** — asserted
both from raw aggregates and expense-by-expense. Property test
(fast-check, 1000 runs, test-plan §۳ properties 5/7): random consistent
expense sets + random settlement pairs ⇒ Σ balances = 0 exactly and every
balance matches independently accumulated arithmetic.

### T4.2 Balances endpoint — ✅ DONE
`GET /api/v1/groups/{id}/balances` + `src/modules/balances/service.ts`.
Session auth + `resolveMembership` (Phase 2 contract). SQL aggregates ONLY
the paid/share sums over **non-deleted** expenses (`deleted_at IS NULL`,
joined on the composite `(expense_id, group_id)`); the formula itself runs
in `computeBalances` (P1). ALL members are returned — active, inactive,
guests — including zero-activity members at 0 (BAL-4) — each with
`paid_total`, `share_total`, `balance`, plus the group `total` (0). No
balance is stored anywhere (P4). A shared `aggregateGroupBalances(client,
groupId)` helper (used by the endpoint and by T4.4) does the work inside
the caller's RLS transaction; a non-zero total would be logged as an
invariant violation (unreachable while the Phase 3 triggers hold).

### T4.3 Balances UI — ✅ DONE
The group page (`/app/groups/[id]`) gained a «بالانس‌ها» section fed by
`getGroupBalances`: every member with a status chip — طلبکار (creditor,
balance > 0), بدهکار (debtor, < 0), تسویه (settled, 0) — and the
Persian-formatted amount (`formatToman` of the absolute value; direction
is carried by the chip). Strings added under `balances.*` in
`src/i18n/fa.json`. Verified live in the curl walkthrough (page 200,
section + both chips present).

### T4.4 Deactivation balance rule — ✅ DONE (per brief; see ⚠️ below)
`deactivateMember` (members service) now, after the Phase 2 checks
(Admin+, target exists, never the Owner, already-INACTIVE stays an
idempotent no-op), computes the target's balance via
`aggregateGroupBalances` in the same transaction: balance ≠ 0 →
`422 MEMBER_HAS_BALANCE` in the standard error shape with the exact
balance in `fields.balance` (Toman string, sign included); zero balance →
deactivation proceeds exactly as in Phase 2. Integration tests cover a
debtor (−10,000, member stays ACTIVE), a creditor guest (+30,000), and
zero-balance deactivation. **Phase 2 test expectations: no conflicts** —
all Phase 2/3 fixtures deactivate members of expense-free groups (zero
balance), and the full suite stayed green without touching them.

⚠️ **Recorded tension for owner ratification:** `docs/spec.md` line 30
reads «عضو دارای بالانس غیرصفر فقط غیرفعال می‌شود (حذف از لیست ممنوع)»
— "a member with a non-zero balance may only be *deactivated* (removal
from the list is forbidden)" — and the Phase 2 hook note framed the
balance rule as attaching to a future *removal* path. The Phase 4 brief
instructs the opposite operational rule (block deactivation on non-zero
balance). The brief's rule is implemented; if the spec reading is the
intended one, the change is a one-line removal of the check in
`deactivateMember` (the balance computation it uses stays for the
endpoint). Flagged in `specs/004-balances/plan.md` as well.

### T4.5 Integration tests — ✅ DONE
21 new tests (9 unit + 11 service-level + 1 route-level):
- Golden scenario end-to-end through the Phase 3 expense service →
  endpoint returns exactly A +40,000 / B −10,000 / C −30,000, paid/share
  totals per member, total 0; any active member may read.
- Soft-delete of e2 → balances recompute to A +60,000 / B −50,000 /
  C −10,000, Σ still 0 (test-plan §۳ property 7).
- Empty group → all 5 members at 0, total 0; inactive member still listed
  with status INACTIVE (BAL-4).
- Non-member → 404 GROUP_NOT_FOUND; deactivated caller → 403
  MEMBER_INACTIVE; route-level: 401 without session, 200 payload shape,
  404 for an outsider's cookie.
- Performance: 1000 expenses bulk-inserted in one transaction (deferred
  triggers verified the sums at commit); after `ANALYZE` (see note) the
  balances call measures **≈30 ms**, well under the 300 ms target.

**Performance note (measured, worth knowing):** against a just-bulk-loaded,
never-analyzed table the same query took ~12 s — `EXPLAIN ANALYZE` showed
the planner choosing a nested loop over the RLS-filtered `expenses` scan
(500 rows visited per child row) for lack of statistics. After `ANALYZE`
all query shapes (JOIN / EXISTS / IN-subquery) plan to ~30 ms. Production
autovacuum/ANALYZE keeps statistics fresh and real groups accumulate
expenses gradually, so this is a bulk-load artifact, not a service defect;
the perf test refreshes statistics after its bulk insert and documents
why. No schema or query change was needed.

## Results

- **Full suite: 174 passed, 1 skipped** (Testcontainers, Docker-gated) —
  up from 153 (+21 new Phase 4 tests).
- **Finance coverage: 100% statements / branches / functions / lines**
  (`balances.ts` included; `index.ts` is the zero-statement barrel, as in
  Phase 3) — thresholds enforced by `npm run test:coverage`.
- `npm run build` ✅ · `npm run typecheck` ✅ · `npm run lint` ✅ ·
  Prettier applied to all touched files.
- **Curl walkthrough** (production standalone build, `dong_dev`): register
  → create group → add guests B, C → create e1–e4 over HTTP (splits
  30000×3 / 20000×3 / 10000×3 / SHARES 10000·20000·30000) →
  `GET /balances` returned A paid 110,000 / share 70,000 / **+40,000**,
  B 70,000 / 80,000 / **−10,000**, C 60,000 / 90,000 / **−30,000**,
  **total 0** (asserted programmatically) → group page 200 with the
  balances section and طلبکار/بدهکار chips rendered.
