import type { EmailAdapter, EmailMessage } from "./index";

/**
 * Mailjet adapter (ADR-002): Send API v3.1 over plain fetch — domain code
 * never depends on the Mailjet SDK (constitution P6). Credentials come from
 * the environment only (MAILJET_API_KEY / MAILJET_API_SECRET); the sender
 * comes from MAIL_FROM ("Name <email>" or a bare email) with fallback to
 * MAILJET_FROM_EMAIL / MAILJET_FROM_NAME.
 */
export interface MailjetConfig {
  apiKey: string;
  apiSecret: string;
  fromEmail: string;
  fromName: string;
}

export function parseFromAddress(raw: string | undefined): { email: string; name: string } | null {
  if (!raw) return null;
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(raw);
  if (match) return { name: match[1] || "Dong", email: match[2] };
  if (raw.includes("@")) return { name: "Dong", email: raw.trim() };
  return null;
}

export function mailjetConfigFromEnv(env: NodeJS.ProcessEnv = process.env): MailjetConfig | null {
  const apiKey = env.MAILJET_API_KEY;
  const apiSecret = env.MAILJET_API_SECRET;
  if (!apiKey || !apiSecret) return null;
  const from =
    parseFromAddress(env.MAIL_FROM) ??
    (env.MAILJET_FROM_EMAIL
      ? { email: env.MAILJET_FROM_EMAIL, name: env.MAILJET_FROM_NAME ?? "Dong" }
      : null);
  if (!from) return null;
  return { apiKey, apiSecret, fromEmail: from.email, fromName: from.name };
}

export class MailjetEmailAdapter implements EmailAdapter {
  constructor(private readonly config: MailjetConfig) {}

  async send(message: EmailMessage): Promise<void> {
    const auth = Buffer.from(`${this.config.apiKey}:${this.config.apiSecret}`).toString("base64");
    const res = await fetch("https://api.mailjet.com/v3.1/send", {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        Messages: [
          {
            From: { Email: this.config.fromEmail, Name: this.config.fromName },
            To: [{ Email: message.to }],
            Subject: message.subject,
            TextPart: message.text,
            ...(message.html ? { HTMLPart: message.html } : {}),
          },
        ],
      }),
    });
    if (!res.ok) {
      // Never log the message body or credentials — status only.
      throw new Error(`Mailjet send failed with status ${res.status}`);
    }
  }
}
