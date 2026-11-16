import { t } from "@/i18n";

import type { EmailMessage } from "./index";

/**
 * Persian transactional email templates (ADR-002). Strings live in the
 * translation file (constitution P7); `{link}` is the only interpolation.
 * Passwords are NEVER included in email (constitution P10) — only
 * one-time links.
 */
export function registrationEmail(to: string, link: string): EmailMessage {
  return {
    to,
    subject: t("email.register.subject"),
    text: t("email.register.body").replace("{link}", link),
  };
}

export function groupInvitationEmail(to: string, groupName: string, link: string): EmailMessage {
  return {
    to,
    subject: t("email.invite.subject"),
    text: t("email.invite.body").replace("{group}", groupName).replace("{link}", link),
  };
}

export function passwordResetEmail(to: string, link: string): EmailMessage {
  return {
    to,
    subject: t("email.reset.subject"),
    text: t("email.reset.body").replace("{link}", link),
  };
}
