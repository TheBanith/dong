/**
 * Email adapter boundary (constitution P6, ADR-002).
 * Domain code depends only on this interface — never on the Mailjet SDK.
 * Phase 1 adds the Mailjet implementation (./mailjet), Persian templates
 * (./templates) and the outbox worker (src/jobs/email-outbox.ts).
 */
import { MailjetEmailAdapter, mailjetConfigFromEnv } from "./mailjet";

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
 * Adapter selection (ADR-002): Mailjet when API keys are configured,
 * otherwise the Fake adapter (local dev / tests). The outbox worker is the
 * only production caller; in dev the fake simply records-and-drops, and the
 * email content remains inspectable in the email_outbox table.
 */
export function getEmailAdapter(): EmailAdapter {
  if (cachedAdapter) return cachedAdapter;
  const config = mailjetConfigFromEnv();
  cachedAdapter = config ? new MailjetEmailAdapter(config) : new FakeEmailAdapter();
  return cachedAdapter;
}
