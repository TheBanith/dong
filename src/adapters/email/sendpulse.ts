import type { EmailAdapter, EmailMessage } from "./index";
import { parseFromAddress } from "./mailjet";

/**
 * SendPulse adapter (ADR-002): SMTP Service API over plain fetch — domain
 * code never depends on a SendPulse SDK (constitution P6).
 *
 * Auth (SendPulse API docs, verified 2026-11-17): a static API key
 * generated in Account Settings > API > API keys is sent directly as
 * `Authorization: Bearer <key>` — no token exchange. (The API also accepts
 * OAuth client-credentials tokens in the same header; Dong uses the static
 * key.) The key comes from the environment only (SENDPULSE_API_KEY).
 *
 * Sending: POST https://api.sendpulse.com/smtp/emails with JSON body
 * `{ email: { html, text, subject, from: { name, email }, to: [{ email }] } }`
 * where `html` is Base64-encoded (the API requires the html+text pair).
 * Success is HTTP 200 with `{ result: true, id }`; any non-200 status or
 * `result: false` throws, so the outbox retry/backoff policy applies
 * unchanged. Error text never includes the key or the message body.
 *
 * The sender comes from MAIL_FROM ("Name <email>" or a bare email) with
 * fallback to SENDPULSE_FROM_EMAIL / SENDPULSE_FROM_NAME (default «دنگ»).
 * The sender address must exist on the authenticated domain
 * (dong.cestmoi.ir — DKIM/SPF/DMARC verified 2026-11-17) under
 * SMTP > Settings > Sender emails in the SendPulse dashboard.
 */
export interface SendPulseConfig {
  apiKey: string;
  fromEmail: string;
  fromName: string;
}

export function sendpulseConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): SendPulseConfig | null {
  const apiKey = env.SENDPULSE_API_KEY;
  if (!apiKey) return null;
  const from =
    parseFromAddress(env.MAIL_FROM) ??
    (env.SENDPULSE_FROM_EMAIL
      ? { email: env.SENDPULSE_FROM_EMAIL, name: env.SENDPULSE_FROM_NAME ?? "دنگ" }
      : null);
  if (!from) return null;
  return { apiKey, fromEmail: from.email, fromName: from.name };
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * Dong's templates are text-only, but the SendPulse API requires an HTML
 * part alongside the text part. Build a minimal RTL HTML rendering of the
 * text: escaped, URLs linkified (the registration/reset links must be
 * clickable), line breaks preserved.
 */
export function textToHtml(text: string): string {
  const linked = escapeHtml(text).replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1">$1</a>');
  const withBreaks = linked.replace(/\n/g, "<br>\n");
  return `<div dir="rtl" lang="fa" style="font-family: Tahoma, Arial, sans-serif; line-height: 1.8;">${withBreaks}</div>`;
}

type FetchFn = typeof fetch;

export class SendPulseEmailAdapter implements EmailAdapter {
  constructor(
    private readonly config: SendPulseConfig,
    private readonly fetchFn: FetchFn = globalThis.fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const html = Buffer.from(message.html ?? textToHtml(message.text), "utf-8").toString("base64");
    const res = await this.fetchFn("https://api.sendpulse.com/smtp/emails", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.config.apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: {
          html,
          text: message.text,
          subject: message.subject,
          from: { name: this.config.fromName, email: this.config.fromEmail },
          to: [{ email: message.to }],
        },
      }),
    });
    if (!res.ok) {
      // Never log the message body or credentials — status only.
      throw new Error(`SendPulse send failed with status ${res.status}`);
    }
    const data = (await res.json().catch(() => null)) as { result?: boolean } | null;
    if (data && data.result === false) {
      throw new Error("SendPulse send was rejected (result: false)");
    }
  }
}
