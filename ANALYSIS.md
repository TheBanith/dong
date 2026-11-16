# دنگ / Dong — Muse's analysis (2026-11-16)

Source docs in `docs/` (copied from Hadi's uploads, clean names). This note maps them to GitHub spec-kit, summarises the product, and lists inconsistencies + open questions. It is NOT a project doc — if anything here is adopted, it should be recorded in `docs/DECISIONS.md` per the constitution's own rules.

## 1. What Dong is
Persian (Farsi, RTL) PWA for recording and settling shared group expenses (trips, homes, gatherings).
- One currency per group; v1 = IRR with Toman as input/display unit only.
- Roles: exactly one Owner, Admins, Members; guest members (no account) who can be "claimed" via email invite onto the same member_id.
- Expenses: simple (EQUAL / SHARES / PERCENT / EXACT) and itemized (ITEMIZED) with tax/service/tip/discount adjustments; multi-payer; versioned edits (optimistic locking); soft delete only.
- Balances are NEVER stored — always computed from records; invariant: sum of all balances = 0.
- Settlements are immutable (void-only, with reason); Simplify Debts is display-only (greedy, deterministic).
- Phase 8: AI receipt scan → draft itemized expense (never auto-posted). Phase 9: in-app notifications, email via outbox/worker, monthly (Jalali) reports + CSV.
- Out of scope v1: offline/sync, multi-currency UI, push notifications, PDF export, pairwise (non-simplified) debt mode.

## 2. Non-negotiables (constitution P1–P10)
- Money = integer Toman, `bigint` in DB; floats/decimals for money forbidden; intermediate overflow-risk math in BigInt; ALL money math server-side and ONLY in `src/modules/finance`.
- Splitting = deterministic Largest Remainder, ties broken by member_id ascending.
- History immutable: no hard delete of financial rows; EXPENSE_VERSIONS = full content history; AUDIT_EVENTS = who/when/what only.
- Defence in depth: Zod at API boundary → domain logic in DB transactions → DB constraints (CHECK, composite FKs, deferred constraint triggers for sums) → query scoping to active membership (+ RLS if Phase-0 experiment passes).
- Vendor independence: auth/session, email, storage, AI all behind adapters. Dev on local Docker + PostgreSQL; production = personal server in Iran, Docker + PostgreSQL.
- Persian-first: RTL, Persian digits in display (both digit types accepted on input), Jalali calendar in UI, times stored UTC / shown Asia/Tehran, all strings in translation files.
- FINANCIAL GATE (P8): no Phase 7+ work until Phases 3–6 and ALL finance tests (incl. property-based) are green.
- Simplicity: modular monolith; nothing outside spec.md gets built.

## 3. Stack (plan.md)
Next.js + TypeScript (strict) monolith · PostgreSQL · Drizzle (advanced constraints via hand-written SQL migrations) · Tailwind RTL, local Persian font, no external CDN at runtime · Zod · pg-boss jobs (no Redis) · in-house auth (Argon2id, DB sessions, hashed one-time tokens — ADR-001, NOT Auth.js) · Mailjet Send API v3.1 behind Email adapter + outbox (ADR-002) · storage adapter (LocalFs / MinIO-S3) · AI adapter (provider TBD Phase 8) · Vitest + fast-check + Playwright, integration on real Postgres via Testcontainers · Docker Compose deploy (proxy/app/worker/postgres[/minio]).

Finance module functions: `splitLargestRemainder`, `computeSimpleSplit`, `computeItemized`, `computeBalances`, `suggestSettlements` — pure, bigint, 100% branch coverage required.

## 4. How the docs map to spec-kit
spec-kit (github/spec-kit, `specify` CLI) = Spec-Driven Development: spec is source of truth; workflow per feature:
`/speckit.constitution → /speckit.specify → /speckit.clarify → /speckit.plan → /speckit.checklist → /speckit.tasks → /speckit.analyze → /speckit.implement → /speckit.converge` (+ optional `/speckit.taskstoissues`).
Layout: `.specify/memory/constitution.md`, `.specify/templates/`, `.specify/scripts/`; per-feature `specs/001-<name>/{spec,plan,research,data-model,tasks}.md`, `contracts/`, `checklists/`, `quickstart.md`.

| Dong doc | spec-kit equivalent | Notes |
|---|---|---|
| constitution.md | `.specify/memory/constitution.md` | Direct match — project-wide, outranks everything. |
| spec.md | `specs/001-.../spec.md` | Diverges: spec-kit specs are what/why only (no stack, no DB schema). Dong's spec embeds the full data model (§4) and DB constraints — that content normally lives in plan's `data-model.md`. |
| financial-rules.md | No standard equivalent | Extra, project-specific normative doc. Closest: part of spec (business rules) + contracts. Sensible as a standalone referenced by both spec and plan. |
| plan.md | `plan.md` + `research.md` + `data-model.md` | Dong merges technical plan + ADRs into one file; spec-kit plan would also produce research.md, data-model.md, quickstart.md — none exist separately here. |
| api-spec.md | `contracts/` | Matches the contracts role (not in OpenAPI format; tables + one JSON example). |
| tasks.md | `tasks.md` | Similar spirit ([P] markers, phased, acceptance criteria per phase) but different shape: spec-kit uses T001… sequential IDs, phases = Setup / Foundational / one per user story ([USn] labels) / Polish. Dong uses per-phase IDs (T0.1…) and product phases 0–10 for the whole v1 as ONE feature. |
| test-plan.md | `checklists/` + tasks test items | Extra standalone doc; spec-kit puts tests inside story phases and quality gates in checklists. Dong's Financial Gate ≈ a stricter, custom analyze/checklist gate. |
| DECISIONS.md | `research.md` / ADR log | Project convention (constitution rule 3: ambiguities → question → record in DECISIONS.md). Only ADR-001…005 present; plan defines ADR-001…010. |

Big structural choice: Dong treats the ENTIRE v1 as a single spec-kit feature. That's workable, but spec-kit expects features to be independently testable story slices; splitting v1 into features (e.g. 001-auth, 002-groups-members, 003-expense-engine, 004-balances-settlements, 005-itemized, 006-receipt-scan, 007-notifications-reports) would align phases 1–9 with spec-kit's per-feature specify→implement loop and its analyze/converge gates.

## 5. Verified while reading
- financial-rules §4.3 worked example recomputed by hand: item shares 250,000/145,000/145,000; discount 54,000; service 24,300; tax 43,740; tip LR 6,667/6,667/6,666; finals 263,167 / 155,437 / 155,436; total 574,040. ✔ Internally consistent, and api-spec's JSON example matches it.
- Balance formula and settlement semantics agree across constitution, financial-rules §6–7, spec BAL, plan ADR-003 and DECISIONS ADR-003 (+received −sent). ✔
- Migration phase table (plan §7) matches tasks phases for tables (items→7, receipts→8, notifications→9), as constitution rule 4 requires. ✔

## 6. Inconsistencies / gaps spotted
1. **Wrong ADR reference:** tasks T0.7 says "RLS experiment (ADR-004)" — RLS is plan ADR-007; ADR-004 (plan + DECISIONS) is dev/prod environment. Also T1.2's wording about recording the Auth decision in DECISIONS is stale — ADR-001 is already there and marked approved.
2. **DECISIONS.md incomplete vs plan:** plan defines ADR-006 (hand-written SQL for triggers), ADR-007 (RLS experiment), ADR-008 (idempotency), ADR-009 (Drizzle connection), ADR-010 (time) — none are in DECISIONS.md yet.
3. **spec.md §6 = unconfirmed assumptions** (in spec-kit terms these are `[NEEDS CLARIFICATION]` items a `/speckit.clarify` pass would force a decision on): SHARES & EXACT methods exist; password min 8 + Argon2id; expense_date may be up to +1 day in future; max 100 items/expense; max 50 members/group; max one adjustment of each type per expense; PROPORTIONAL weight = net share after discount.
4. **No data-model.md / research.md / quickstart.md / checklists** as separate spec-kit artifacts (data model is inside spec §4 instead).
5. **Money in JSON:** api-spec sends amounts as JSON `number` (safe only because of the 100M Toman cap; noted "string if needed in future") while constitution mandates bigint end-to-end inside the server — worth one explicit sentence that parsing converts number→bigint immediately at the Zod boundary.
6. **email_outbox timing:** plan migration table puts email_outbox in Phases 0–1, tasks T9.1 re-lists it for Phase 9 "if not completed in Phase 1" — harmless but redundant.
7. **Repo name:** plan folder tree root is `shared-expenses/` while ADR-005 says the product name is Dong and "Shared Expenses" is only a technical description — confirm intended repo name.

## 7. Open decisions already acknowledged in the docs
- Mailjet deliverability/reachability from the production server in Iran (test task T1.9).
- AI/OCR provider for Phase 8, reachable from Iran, or local OCR (T8.5).
- TLS certificate issuance/renewal method on the production server.
- Domain name and off-server backup location.

## 8. Questions for Hadi
1. Has `specify init` been run anywhere / does a code repo exist yet, or are these 8 docs the whole project so far? Which agent integration (Claude, Copilot, Cursor, Codex…) do you plan to drive spec-kit with?
2. Keep v1 as one mega-feature, or split into per-phase spec-kit features (my recommendation above)?
3. Can we run a clarify pass on spec §6's 8 unconfirmed assumptions now, and record answers in DECISIONS.md (per your own constitution rule 3)?
4. Fix the ADR numbering drift (point 6.1/6.2) — should DECISIONS.md be the single ADR registry, with plan.md referencing it?
5. Repo name: `dong`, `dang`, or `shared-expenses`?
