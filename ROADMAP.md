# دنگ / Dong — Roadmap: from master docs to spec-kit features

Approved by Hadi on 2026-11-16: v1 is split into per-phase spec-kit features instead of one mega-feature.
The master docs in `docs/` remain the normative source (constitution > spec > financial-rules > plan > tasks).
Each feature folder under `specs/` was extracted from them; per-feature `plan.md` / `tasks.md` are generated later, one feature at a time, following spec-kit's loop: specify → clarify → plan → tasks → analyze → implement.

## Layout
```
.specify/memory/constitution.md   ← docs/constitution.md (project-wide, outranks all)
docs/                             ← master documents (normative)
specs/001…008/                    ← feature specs extracted from the master spec
```

## Feature map (master phase → feature)
| Feature | Master phase(s) | Depends on | Gate |
|---|---|---|---|
| — Setup & foundations (shared, not a feature) | Phase 0 | — | `docker compose up` + CI green; RLS experiment decided (ADR-007, task T0.7) |
| 001-auth-users | Phase 1 | Phase 0 | Auth/rate-limit/token tests; Mailjet deliverability check (T1.9) |
| 002-groups-members | Phase 2 | 001 | Permission-matrix tests; Claim test |
| 003-simple-expenses | Phase 3 | 002 | Finance unit/property tests; DB constraint tests |
| 004-balances | Phase 4 | 003 | Property Σ balances = 0; <300ms @ 1000 expenses |
| 005-settlements | Phases 5–6 | 004 | Settlement + simplify properties |
| ⛔ FINANCIAL GATE | after Phase 6 | 003–005 | `docs/test-plan.md` §8 in full — no 006+ work before this passes (constitution P8) |
| 006-itemized-expenses | Phase 7 | 003 + Gate | Golden example financial-rules §4.3 reproduced exactly |
| 007-receipt-scan | Phase 8 | 006 | No expense ever auto-posted; AI provider decision (T8.5) |
| 008-notifications-reports | Phase 9 | 001, 002, 005 | CSV opens correctly in Persian Excel |
| — Release & QA (cross-cutting, not a feature) | Phase 10 | all | Security review, Iran-server deploy, TLS, backup + restore test |

## Clarify status — RESOLVED 2026-11-16 (all C1–C5 confirmed by Hadi as recommended; see docs/DECISIONS.md CLARIFY-2026-11-16)
Master spec §6 assumptions are tracked as [NEEDS CLARIFICATION] C1–C5 across the feature specs:
- C1 → 003 (SHARES & EXACT in v1?)
- C2 → 001 (password min length 8; Argon2id already fixed by ADR-001)
- C3 → 003 (expense_date up to +1 day in future?)
- C4 → 002/003/006 (caps: 50 members/group, 100 items/expense, 500-char note)
- C5 → 006 (max one adjustment per type; PROPORTIONAL base = net share after discount)
- Assumption §6.2 (UI Toman-only, structure multi-currency-ready) is treated as already settled by the constitution + spec §4 (currency per group, IRR seed) and is not in the clarify list.

Answers will be written back into `docs/spec.md` §6 and recorded in `docs/DECISIONS.md`, per constitution rule 3.
