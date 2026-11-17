import { describe, expect, it, vi } from "vitest";

import { FakeEmailAdapter } from "@/adapters/email";
import { mailjetConfigFromEnv, parseFromAddress } from "@/adapters/email/mailjet";
import { SendPulseEmailAdapter, sendpulseConfigFromEnv } from "@/adapters/email/sendpulse";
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

describe("SendPulse config from env (ADR-002)", () => {
  it("is null when the API key is absent", () => {
    expect(sendpulseConfigFromEnv({} as unknown as NodeJS.ProcessEnv)).toBeNull();
    expect(
      sendpulseConfigFromEnv({
        SENDPULSE_FROM_EMAIL: "no-reply@dong.cestmoi.ir",
      } as unknown as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it("is null when a key exists but no sender is configured", () => {
    expect(
      sendpulseConfigFromEnv({
        SENDPULSE_API_KEY: "sp_test_key",
      } as unknown as NodeJS.ProcessEnv),
    ).toBeNull();
  });

  it("builds a config from the API key + MAIL_FROM", () => {
    const cfg = sendpulseConfigFromEnv({
      SENDPULSE_API_KEY: "sp_test_key",
      MAIL_FROM: "Dong <no-reply@dong.cestmoi.ir>",
    } as unknown as NodeJS.ProcessEnv);
    expect(cfg).toEqual({
      apiKey: "sp_test_key",
      fromEmail: "no-reply@dong.cestmoi.ir",
      fromName: "Dong",
    });
  });

  it("falls back to SENDPULSE_FROM_* with the «دنگ» default name", () => {
    const cfg = sendpulseConfigFromEnv({
      SENDPULSE_API_KEY: "sp_test_key",
      SENDPULSE_FROM_EMAIL: "no-reply@dong.cestmoi.ir",
    } as unknown as NodeJS.ProcessEnv);
    expect(cfg).toEqual({
      apiKey: "sp_test_key",
      fromEmail: "no-reply@dong.cestmoi.ir",
      fromName: "دنگ",
    });
  });
});

describe("SendPulseEmailAdapter", () => {
  type CapturedCall = { url: string; init: RequestInit };
  function stubFetch(calls: CapturedCall[], behaviour: () => Response): typeof fetch {
    return (async (url: string, init?: RequestInit) => {
      calls.push({ url, init: init ?? {} });
      return behaviour();
    }) as unknown as typeof fetch;
  }

  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });

  const config = {
    apiKey: "sp_test_key",
    fromEmail: "no-reply@dong.cestmoi.ir",
    fromName: "دنگ",
  };

  it("sends in ONE call with the API key as Bearer — no OAuth exchange", async () => {
    const calls: CapturedCall[] = [];
    const adapter = new SendPulseEmailAdapter(
      config,
      stubFetch(calls, () => json({ result: true, id: "msg-1" })),
    );
    await adapter.send({
      to: "a@example.com",
      subject: "s",
      text: "body https://dong.cestmoi.ir/x",
    });

    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe("https://api.sendpulse.com/smtp/emails");
    expect(calls[0].init.method).toBe("POST");
    expect(calls[0].init.headers).toMatchObject({
      Authorization: "Bearer sp_test_key",
      "Content-Type": "application/json",
    });
    const payload = JSON.parse(String(calls[0].init.body));
    expect(payload.email.subject).toBe("s");
    expect(payload.email.text).toBe("body https://dong.cestmoi.ir/x");
    expect(payload.email.from).toEqual({
      name: "دنگ",
      email: "no-reply@dong.cestmoi.ir",
    });
    expect(payload.email.to).toEqual([{ email: "a@example.com" }]);
    const html = Buffer.from(payload.email.html, "base64").toString("utf-8");
    expect(html).toContain("body");
    expect(html).toContain('<a href="https://dong.cestmoi.ir/x">https://dong.cestmoi.ir/x</a>');
    expect(html).toContain('dir="rtl"');
  });

  it("uses a provided html part verbatim (base64-encoded)", async () => {
    const calls: CapturedCall[] = [];
    const adapter = new SendPulseEmailAdapter(
      config,
      stubFetch(calls, () => json({ result: true })),
    );
    await adapter.send({
      to: "a@example.com",
      subject: "s",
      text: "t",
      html: "<p>سلام</p>",
    });
    const payload = JSON.parse(String(calls[0].init.body));
    expect(Buffer.from(payload.email.html, "base64").toString("utf-8")).toBe("<p>سلام</p>");
  });

  it("throws on a non-200 status so the outbox retry policy applies", async () => {
    const adapter = new SendPulseEmailAdapter(
      config,
      stubFetch([], () => json({ message: "bad sender" }, 422)),
    );
    await expect(adapter.send({ to: "a@example.com", subject: "s", text: "body" })).rejects.toThrow(
      "SendPulse send failed with status 422",
    );
  });

  it("throws when SendPulse answers result:false", async () => {
    const adapter = new SendPulseEmailAdapter(
      config,
      stubFetch([], () => json({ result: false })),
    );
    await expect(adapter.send({ to: "a@example.com", subject: "s", text: "body" })).rejects.toThrow(
      "SendPulse send was rejected (result: false)",
    );
  });

  it("propagates network failures", async () => {
    const adapter = new SendPulseEmailAdapter(config, (async () => {
      throw new Error("socket hang up");
    }) as unknown as typeof fetch);
    await expect(adapter.send({ to: "a@example.com", subject: "s", text: "body" })).rejects.toThrow(
      "socket hang up",
    );
  });
});

describe("getEmailAdapter selection (ADR-002)", () => {
  const KEYS = [
    "EMAIL_PROVIDER",
    "SENDPULSE_API_KEY",
    "SENDPULSE_FROM_EMAIL",
    "SENDPULSE_FROM_NAME",
    "MAIL_FROM",
    "MAILJET_API_KEY",
    "MAILJET_API_SECRET",
    "MAILJET_FROM_EMAIL",
  ] as const;

  async function selectWith(env: Record<string, string>) {
    const saved = new Map<string, string | undefined>();
    for (const k of KEYS) {
      saved.set(k, process.env[k]);
      delete process.env[k];
    }
    Object.assign(process.env, env);
    try {
      vi.resetModules();
      const index = await import("@/adapters/email");
      const sp = await import("@/adapters/email/sendpulse");
      const mj = await import("@/adapters/email/mailjet");
      return { adapter: index.getEmailAdapter(), index, sp, mj };
    } finally {
      for (const k of KEYS) {
        const v = saved.get(k);
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  }

  it("EMAIL_PROVIDER=sendpulse + API key selects SendPulse", async () => {
    const { adapter, sp } = await selectWith({
      EMAIL_PROVIDER: "sendpulse",
      SENDPULSE_API_KEY: "sp_test_key",
      SENDPULSE_FROM_EMAIL: "no-reply@dong.cestmoi.ir",
    });
    expect(adapter).toBeInstanceOf(sp.SendPulseEmailAdapter);
  });

  it("EMAIL_PROVIDER=sendpulse without a key falls back to Fake", async () => {
    const { adapter, index } = await selectWith({ EMAIL_PROVIDER: "sendpulse" });
    expect(adapter).toBeInstanceOf(index.FakeEmailAdapter);
  });

  it("EMAIL_PROVIDER=mailjet + keys selects Mailjet", async () => {
    const { adapter, mj } = await selectWith({
      EMAIL_PROVIDER: "mailjet",
      MAILJET_API_KEY: "k",
      MAILJET_API_SECRET: "s",
      MAIL_FROM: "Dong <no-reply@example.com>",
    });
    expect(adapter).toBeInstanceOf(mj.MailjetEmailAdapter);
  });

  it("no provider env at all selects Fake", async () => {
    const { adapter, index } = await selectWith({});
    expect(adapter).toBeInstanceOf(index.FakeEmailAdapter);
  });
});
