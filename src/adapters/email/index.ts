/**
 * Email adapter boundary (constitution P6, ADR-002).
 * Domain code depends only on this interface — never on the Mailjet SDK.
 * The Mailjet implementation and the outbox worker land in Phase 1;
 * FakeEmailAdapter is provided now for tests.
 */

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
