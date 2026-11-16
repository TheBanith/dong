import { describe, expect, it } from "vitest";

import { FakeEmailAdapter } from "@/adapters/email";
import { mailjetConfigFromEnv, parseFromAddress } from "@/adapters/email/mailjet";
import { outboxBackoffMs, OUTBOX_MAX_BACKOFF_MS } from "@/jobs/email-outbox";

describe("FakeEmailAdapter (T1.10)", () => {
  it("records messages instead of sending", async () => {
    const fake = new FakeEmailAdapter();
    await fake.send({ to: "a@example.com", subject: "s", text: "body" });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0].to).toBe("a@example.com");
  });
});

describe("Mailjet config from env (ADR-002)", () => {
  it("is null when keys are absent (→ Fake adapter is used)", () => {
    expect(mailjetConfigFromEnv({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(
      mailjetConfigFromEnv({ MAILJET_API_KEY: "k" } as unknown as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it("parses MAIL_FROM in both forms", () => {
    expect(parseFromAddress("Dong <no-reply@example.com>")).toEqual({
      name: "Dong",
      email: "no-reply@example.com",
    });
    expect(parseFromAddress("no-reply@example.com")).toEqual({
      name: "Dong",
      email: "no-reply@example.com",
    });
    expect(parseFromAddress(undefined)).toBeNull();
  });

  it("builds a config from keys + MAIL_FROM", () => {
    const cfg = mailjetConfigFromEnv({
      MAILJET_API_KEY: "key",
      MAILJET_API_SECRET: "secret",
      MAIL_FROM: "Dong <no-reply@example.com>",
    } as unknown as NodeJS.ProcessEnv);
    expect(cfg).toMatchObject({ apiKey: "key", fromEmail: "no-reply@example.com" });
  });
});

describe("outbox backoff schedule", () => {
  it("doubles from 30s and caps at 1h", () => {
    expect(outboxBackoffMs(1)).toBe(30_000);
    expect(outboxBackoffMs(2)).toBe(60_000);
    expect(outboxBackoffMs(3)).toBe(120_000);
    expect(outboxBackoffMs(100)).toBe(OUTBOX_MAX_BACKOFF_MS);
  });
});
