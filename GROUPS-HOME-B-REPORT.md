# Groups Home — Direction B «داشبورد پول» (DEC-2026-11-18-B)

Hadi picked Direction B (Money-First Dashboard) from the `dong-groups-home-previews`
artifact and it is now built. The decision is recorded as **DEC-2026-11-18-B** in
`docs/DECISIONS.md`. Not deployed (parent step, per pattern).

## API — `GET /api/v1/groups` grows additively

Each group in the list response now also carries (existing fields and consumers
unchanged; create/detail responses are untouched):

| Field | Shape | Meaning |
| --- | --- | --- |
| `member_count` | number | ACTIVE members of the group |
| `my_balance` | string | The caller's computed balance in the group, integer Toman serialized as a string (bigint-safe, like money at the API edge). Positive = طلبکار, negative = بدهکار, `"0"` = settled |
| `last_expense` | `{ description, expense_date } \| null` | Most recent NON-DELETED expense (by `expense_date`, then `created_at`); `expense_date` is the Gregorian ISO date, formatted Jalali at render |
| `members_preview` | `{ id, display_name }[]` | First 4 ACTIVE members by join order — feeds the avatar stack |

Implementation (`src/modules/groups/service.ts` `listGroups` +
`src/modules/balances/service.ts` `aggregateBalancesForGroups`):

- A constant number of grouped statements for ALL of the caller's groups —
  no per-group loops: one multi-group balance aggregation, one member scan
  (`COUNT(*) OVER (PARTITION BY …)` + preview capped at 4 in JS), one
  `DISTINCT ON (group_id)` last-expense query.
- The balance aggregation is the Phase 4/5 aggregates SQL widened to many
  groups (subqueries group by `(group_id, member_id)`), and the balance
  formula itself is still exclusively the finance module's `computeBalances`,
  run per group over its totals. Balances remain computed, never stored (P1/P4).

## UI — /app groups home

- **Summary card** (`GroupsSummaryCard`, top of the page, only when the user has
  ≥1 group): «در مجموع» + net position in the personal-balance-card language —
  success «+۲۵٬۰۰۰ تومان طلبکارید» / danger بدهکارید / neutral «در همهٔ گروه‌ها
  تسویه‌اید ✓». Below it, the breakdown: total طلب (sum of positive balances)
  and total بدهی (sum of negative balances as a positive figure) as two figures,
  plus a thin proportional success/danger bar when both are non-zero.
- **Group cards**: name + role badge (kept), member avatar stack (existing
  `Avatar` primitive, ring-overlap) + «{n} عضو», the caller's balance pill
  (signed Persian digits; success/danger Badge variants, neutral «تسویه» at
  zero), and — when the group has expenses — «آخرین هزینه: {description} —
  {Jalali date}» via `formatJalaliDate`. The whole card is still the link into
  the group.
- **Create group**: the permanent form card is REMOVED. A primary
  «+ ساخت گروه جدید» button opens the existing `Dialog` primitive hosting
  `CreateGroupForm` (new `CreateGroupDialog` host, mirroring
  `AddExpenseDialog`, incl. the window-event CTA the EmptyState uses when the
  user has no groups). `CreateGroupForm` gained an optional `onSuccess`
  callback; the host closes the dialog and performs the same navigation to the
  new group the inline form used to do.
- The logout buttons row is untouched. All strings went into
  `src/i18n/fa.json` (`groups.createNew`, `groups.memberCount`,
  `groups.lastExpense`, `groups.summary.*`); R1 tokens + UI primitives only.

## Tests

- **Vitest: 333 passed / 1 skipped** (baseline 332/1, +1).
  - New integration test in `tests/integration/groups.routes.test.ts`
    (describe «GET /groups list fields — Direction B»): seeds an owner +
    guest group and asserts the full life-cycle of the new fields — fresh
    group (`member_count` 2, `my_balance` `"0"`, `last_expense` null, preview
    order), after a 100,000 EQUAL expense paid by the owner (`"50000"`, last
    expense set), after a later-dated 30,000 expense paid by the guest
    (`"35000"`, last expense moves), after soft-deleting that expense (balance
    back to `"50000"`, last expense falls back — soft-deleted expenses are
    excluded from both), plus an untouched second group staying settled/null
    with a 1-member preview. Test-helper changes in the same file:
    `jsonRequest` gained an optional headers param (Idempotency-Key) and the
    `RouteModule` interface a `DELETE` member — both additive.
- **Playwright: 12 passed / 1 skipped** (baseline 11/1, +1).
  - Scenarios 2, 6+7, 12: group creation now goes through the dialog
    («ساخت گروه جدید» → dialog-scoped name field → «ساخت گروه») — meaning
    preserved, mechanics updated; each site carries a Direction B comment.
  - New scenario 13: a fresh user (own context + `x-forwarded-for` bucket)
    registers, sees the empty state and NO summary card, creates a group via
    the dialog, adds a guest, records a 60,000 expense — then on /app asserts
    the summary «در مجموع» + «۳۰٬۰۰۰ تومان طلبکارید» + طلب breakdown, and the
    group card's «+۳۰٬۰۰۰ تومان» pill, «۲ عضو» and «آخرین هزینه: هزینه داشبورد»
    line.
  - Mobile spec unchanged (still passes: group names render on the cards).

Typecheck, lint and the production build (chained by `test:e2e`) are green.

## Environment note

Local Postgres had been wiped again; restored from the self-contained
PostgreSQL 16 binaries (fresh cluster under `/tmp/pgdata` as the `postgres`
user, `setup-db.sql` roles/DBs, `npm run db:migrate` on dev + test).

## Left open

- Nothing in scope. Deployment is the parent step, as usual.

## Deployment addendum (2026-11-18)

Deployed commit `e039b32` to production following the small-VPS deploy
discipline (build alongside the live site, never stop app/worker for
the build; in-build typecheck remains skipped per `bae663f`).

- **Preflight (server, before building):** RAM 957MB total / 300MB
  available; swap 2GB total / 414MB used; disk **875MB free (91%
  used)** — the tightest start yet, so pruning came first: tagged the
  then-current images as `docker-app:pre-directionb`
  (`c9fbe3a04821`) / `docker-worker:pre-directionb` (`2fcdf2fcd95e`)
  — the rollback for this deploy — then retired the `pre-groupdelete`
  tags (freed 0B; their layers were fully shared with the current
  images) and pruned the builder cache down to a 700MB reserve
  (freed 427MB of 14h-old entries, keeping the recent cache). Disk
  before building: **1.3GB free (86%)**, back in the proven band.
- **Rsync:** repo synced to `/opt/dong` excluding `.env`,
  `node_modules`, `backups`, `.git`. Server `.env` untouched; no
  migrations or env changes in this release.
- **Build (alongside, site up):** detached `docker compose build`
  09:26:47Z → ~10:29Z ≈ **63 minutes** (faster than the previous
  ~90; the retained cache helped). Worker image finished early
  (`99d29ac00bca`); the app compile passed `Skipping validation of
  types` cleanly and finished its builder stage in 3061.9s of step
  time, producing app image `47dda26ba3d9`. Swap peaked at ~1.09GB
  of 2GB — slow, never a collapse; disk held 1.1–1.3GB free
  throughout. One transient 502 was sampled at 10:02Z under peak
  static-generation load; the app container never restarted and the
  site answered 200 on every other sample.
- **Deploy:** `scripts/deploy.sh` detached from 10:29:30Z. Notable:
  its internal compose build did **not** fully hit the standalone
  build's cache (different step graph) and re-ran `next build`
  (route table at step-time 2412s), so the deploy phase took ~69
  minutes — a second near-full compile. Pre-deploy backup taken;
  app + worker containers recreated ~11:38Z on the deploy-built
  images (app `f0eb2c4fcc86`, worker `c36f15fb9d11`); smoke tests
  passed (HTTP → 308; HTTPS `/api/health` ok); log ends
  `== deploy OK: https://dong.cestmoi.ir ==`.
- **Independent live verification:** `https://dong.cestmoi.ir` →
  200; `/api/health` → `{"status":"ok","db":"up"}`; `/login` → 200
  (router entry serving); `GET /api/v1/groups` without auth → 401
  (route alive, auth enforced); running containers confirmed on the
  new image IDs.
- **Note for next time:** disk ended at ~863MB free (91%) after the
  new layers landed. The `pre-directionb` rollback tags are the ones
  to retire once this release has soaked, and the superseded
  standalone-build images (`47dda26ba3d9` / `99d29ac00bca`) are now
  dangling for the next prune. Also worth fixing properly one day:
  deploy.sh's build should reuse the standalone build's cache (or
  skip rebuilding when images are already built) instead of paying
  for a second compile.
