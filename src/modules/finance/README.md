# src/modules/finance

**The ONLY place money is calculated** (constitution P1).

Rules for everything that lands here (Phase 3+):

- Pure functions, no I/O. Inputs/outputs are plain JSON-able values.
- Money is integer Toman as `bigint` (`type Toman = bigint`); floats and
  decimal `Number` math for money are forbidden.
- Splits use deterministic Largest Remainder (docs/financial-rules.md §2),
  ties broken by ascending `member_id`.
- TDD is mandatory: tests first (constitution §3 rule 2), 100% branch
  coverage + property-based tests are part of the Financial Gate.
- Any change to financial rules is made in docs/financial-rules.md FIRST,
  then in code (constitution §3 rule 7).

Planned functions (plan §4): `splitLargestRemainder`, `computeSimpleSplit`,
`computeItemized`, `computeBalances`, `suggestSettlements`.
