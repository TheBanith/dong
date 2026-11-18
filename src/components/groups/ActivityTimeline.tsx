import { Ban, Handshake, Pencil, ReceiptText, Trash2, UserPlus, type LucideIcon } from "lucide-react";

import { Avatar } from "@/components/ui";
import { t } from "@/i18n";
import { formatToman } from "@/lib/digits";
import { formatJalaliDateTime } from "@/lib/jalali";
import type { ActivityEventType, PublicActivityEvent } from "@/modules/activity/service";

/**
 * A1 «تایم‌لاین» — the Timeline (DEC-2026-11-18-C, Hadi's pick from the
 * dong-totals-bar-activity-feed-previews artifact): the group's events
 * on one vertical line, newest first, each node a Lucide icon dot that
 * says the event kind before a word is read. Actor avatar + name come
 * from the event payload; summaries were rendered server-side from
 * i18n at read time (same pattern as notifications); the timestamp is
 * Jalali via formatJalaliDateTime. Icons are the real lucide-react
 * library — no hand-drawn SVG paths (Hadi's instruction).
 */
const EVENT_ICONS: Record<ActivityEventType, LucideIcon> = {
  EXPENSE_CREATED: ReceiptText,
  EXPENSE_UPDATED: Pencil,
  EXPENSE_DELETED: Trash2,
  SETTLEMENT_CREATED: Handshake,
  SETTLEMENT_VOIDED: Ban,
  MEMBER_CLAIMED: UserPlus,
  MEMBER_ADDED: UserPlus,
};

export default function ActivityTimeline({ events }: { events: PublicActivityEvent[] }) {
  return (
    <ol className="relative flex flex-col gap-5 border-s-2 border-border ps-6 ms-3">
      {events.map((event) => {
        const Icon = EVENT_ICONS[event.type];
        return (
          <li key={event.id} className="relative">
            <span
              aria-hidden="true"
              className="absolute -start-10 top-0 flex size-8 items-center justify-center rounded-full border border-border bg-surface-raised text-accent"
            >
              <Icon className="size-4" />
            </span>
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 flex-col gap-1">
                <p className="flex items-center gap-2">
                  {event.actor_member_id && event.actor_name ? (
                    <Avatar seed={event.actor_member_id} name={event.actor_name} size="sm" />
                  ) : null}
                  <span>{event.summary}</span>
                </p>
                <p className="text-sm text-muted">{formatJalaliDateTime(event.created_at)}</p>
              </div>
              {event.amount !== null ? (
                <span className="shrink-0 font-semibold">
                  {formatToman(BigInt(event.amount))} {t("money.toman")}
                </span>
              ) : null}
            </div>
          </li>
        );
      })}
    </ol>
  );
}
