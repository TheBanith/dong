import { describe, expect, it } from "vitest";

import { FixedClock, systemClock } from "@/adapters/clock";
import { ApiError } from "@/lib/errors";
import { t } from "@/i18n";

describe("phase 0 smoke", () => {
  it("test runner works", () => {
    expect(1 + 1).toBe(2);
  });

  it("clock adapter: fixed clock is deterministic and advances", () => {
    const clock = new FixedClock(new Date("2026-11-16T00:00:00.000Z"));
    expect(clock.now().toISOString()).toBe("2026-11-16T00:00:00.000Z");
    clock.advance(60_000);
    expect(clock.now().toISOString()).toBe("2026-11-16T00:01:00.000Z");
    expect(systemClock.now()).toBeInstanceOf(Date);
  });

  it("error shape matches plan §8", () => {
    const err = new ApiError("VALIDATION_FAILED", "bad input", 400, { amount: "required" });
    const body = err.toBody("req-1");
    expect(body).toEqual({
      error: {
        code: "VALIDATION_FAILED",
        message: "bad input",
        fields: { amount: "required" },
        request_id: "req-1",
      },
    });
  });

  it("i18n resolves Persian strings from the translation file", () => {
    expect(t("app.name")).toBe("دنگ");
    expect(t("money.toman")).toBe("تومان");
    expect(t("missing.key")).toBe("missing.key");
  });
});
