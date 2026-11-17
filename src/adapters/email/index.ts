/**
 * Email adapter boundary (constitution P6, ADR-002).
 * Domain code depends only on this interface — never on a provider SDK.
 * Phase 1 added the Mailjet implementation (./mailjet); 2026-11-17 added
 * the SendPulse implementation (./sendpulse) after Mailjet refused
 * activation. Persian templates live in ./templates and the outbox worker
 * in src/jobs/email-outbox.ts.
 */
import { MailjetEmailAdapter, mailjetConfigFromEnv } from "./mailjet";
import { SendPulseEmailAdapter, sendpulseConfigFromEnv } from "./sendpulse";

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html?: string;
}

export interface EmailAdapter {
  send(message: EmailMessage): Promise<void>;
}

/** Test double: records messages instead of sending them. */
export class FakeEmailAdapter implements EmailAdapter {
  readonly sent: EmailMessage[] = [];

  async send(message: EmailMessage): Promise<void> {
    this.sent.push(message);
  }
}

let cachedAdapter: EmailAdapter | null = null;

/**
 * Adapter selection (ADR-002): EMAIL_PROVIDER pins the provider when set
 * ("sendpulse" | "mailjet"); a pinned provider whose credentials are
 * missing falls back to the Fake adapter rather than crashing the worker.
 * When EMAIL_PROVIDER is unset, SendPulse wins when its API key is
 * configured (2026-11-17: Mailjet activation was refused, SendPulse is the
 * live provider), otherwise Mailjet when its keys are configured, otherwise
 * the Fake adapter (local dev / tests). The outbox worker is the only
 * production caller; in dev the fake simply records-and-drops, and the
 * email content remains inspectable in the email_outbox table.
 */
export function getEmailAdapter(): EmailAdapter {
  if (cachedAdapter) return cachedAdapter;
  const provider = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (provider === "sendpulse") {
    const config = sendpulseConfigFromEnv();
    cachedAdapter = config ? new SendPulseEmailAdapter(config) : new FakeEmailAdapter();
    return cachedAdapter;
  }
  if (provider === "mailjet") {
    const config = mailjetConfigFromEnv();
    cachedAdapter = config ? new MailjetEmailAdapter(config) : new FakeEmailAdapter();
    return cachedAdapter;
  }
  const sendpulseConfig = sendpulseConfigFromEnv();
  if (sendpulseConfig) {
    cachedAdapter = new SendPulseEmailAdapter(sendpulseConfig);
    return cachedAdapter;
  }
  const config = mailjetConfigFromEnv();
  cachedAdapter = config ? new MailjetEmailAdapter(config) : new FakeEmailAdapter();
  return cachedAdapter;
}
