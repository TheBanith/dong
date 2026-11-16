import * as fc from "fast-check";
import { describe, expect, it } from "vitest";

import { normalizeDigits, toFaDigits } from "@/lib/digits";

/**
 * Phase 0 property tests: prove the fast-check wiring works.
 * The finance property suite (financial-rules invariants) arrives in Phase 3.
 */
describe("digits properties", () => {
  it("normalizeDigits(toFaDigits(x)) === x for any digit string", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{1,15}$/), (digits) => {
        expect(normalizeDigits(toFaDigits(digits))).toBe(digits);
      }),
      { numRuns: 200 },
    );
  });

  it("toFaDigits output contains no Latin digits", () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[0-9]{1,15}$/), (digits) => {
        expect(toFaDigits(digits)).not.toMatch(/[0-9]/);
      }),
      { numRuns: 200 },
    );
  });
});
