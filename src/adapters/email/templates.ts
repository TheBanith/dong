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

/** Phase 9 event notification (NTF-2): title + one-line summary + link to
 *  the in-app notifications page. No amounts beyond the summary the user
 *  would see in-app, and never other members' emails (P10). */
export function notificationEmail(
  to: string,
  title: string,
  summary: string,
  link: string,
): EmailMessage {
  return {
    to,
    subject: t("email.notification.subject").replace("{title}", title),
    text: t("email.notification.body").replace("{summary}", summary).replace("{link}", link),
  };
}

export function passwordResetEmail(to: string, link: string): EmailMessage {
  return {
    to,
    subject: t("email.reset.subject"),
    text: t("email.reset.body").replace("{link}", link),
  };
}
