import type { SVGProps } from "react";

/**
 * Inline SVG icon set (Redesign R4). One consistent visual language:
 * 24×24 grid, stroke = currentColor (so icons take the surrounding token
 * color), 1.8 stroke width, round caps/joins, no fills. Everything is
 * inline SVG — no icon fonts, no external assets (constitution: all
 * assets self-hosted). Icons are decorative next to a text label, so
 * they are aria-hidden; pass className to resize (default size-5).
 */

export type IconProps = SVGProps<SVGSVGElement>;

function Svg({ children, ...props }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      className="size-5"
      {...props}
    >
      {children}
    </svg>
  );
}

/** هزینه‌ها tab — a receipt. */
export function IconReceipt(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 3h12v18l-2-1.4L14 21l-2-1.4L10 21l-2-1.4L6 21z" />
      <path d="M9.5 8h5M9.5 12h5" />
    </Svg>
  );
}

/** بالانس‌ها tab — a balance scale. */
export function IconScale(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 3v18M8 21h8" />
      <path d="M12 6H6m6 0h6" />
      <path d="M6 6 3.6 12a2.9 2.9 0 0 0 4.8 0L6 6z" />
      <path d="M18 6l-2.4 6a2.9 2.9 0 0 0 4.8 0L18 6z" />
    </Svg>
  );
}

/** تسویه‌ها tab / تسویه actions — two-way exchange arrows. */
export function IconExchange(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 7h13m0 0-3.5-3.5M17 7l-3.5 3.5" />
      <path d="M20 17H7m0 0 3.5-3.5M7 17l3.5 3.5" />
    </Svg>
  );
}

/** اعضا tab — two people. */
export function IconUsers(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="9" cy="8" r="3.4" />
      <path d="M3.6 20c.6-3.1 2.7-4.9 5.4-4.9s4.8 1.8 5.4 4.9" />
      <path d="M15.8 4.9a3.4 3.4 0 0 1 0 6.2M17.6 15.5c1.5.7 2.5 2.2 2.8 4.5" />
    </Svg>
  );
}

/** دسته‌بندی‌ها tab + generic/custom category fallback — a tag. */
export function IconTag(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3.5 3.5H11L20.5 13a2 2 0 0 1 0 2.8l-4.7 4.7a2 2 0 0 1-2.8 0L3.5 11z" />
      <circle cx="8" cy="8" r="1.5" />
    </Svg>
  );
}

/** بستن — dialog/dismiss close mark. */
export function IconClose(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 6l12 12M18 6L6 18" />
    </Svg>
  );
}

/** غذا — fork and knife. */
export function IconFood(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6.5 3v5a2 2 0 0 0 4 0V3M8.5 3v18M8.5 10v11" />
      <path d="M17.5 3c1.7 2.6 1.7 6.3 0 9h-2V3M15.5 12v9" />
    </Svg>
  );
}

/** حمل‌ونقل — a car, front view. */
export function IconCar(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 17.5V19h1.8M20 17.5V19h-1.8M4 17.5l1.5-6.3A2 2 0 0 1 7.4 9.7h9.2a2 2 0 0 1 1.9 1.5L20 17.5M4 17.5h16" />
      <circle cx="7.4" cy="17.5" r="1.5" />
      <circle cx="16.6" cy="17.5" r="1.5" />
      <path d="M8.9 17.5h6.2" />
    </Svg>
  );
}

/** اقامت — a bed. */
export function IconBed(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M3 18.5v-10a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v10M3 18.5h18M3 21v-2.5m18 2.5v-2.5" />
      <path d="M3 14.5h18v-1.2a2 2 0 0 0-2-2H9.5v3.2" />
      <circle cx="6.8" cy="9.8" r="1.5" />
    </Svg>
  );
}

/** خرید — a shopping bag. */
export function IconBag(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M5 8h14l-1.1 11.2a2 2 0 0 1-2 1.8H8.1a2 2 0 0 1-2-1.8L5 8z" />
      <path d="M9 10.5V6.5a3 3 0 0 1 6 0v4" />
    </Svg>
  );
}

/** تفریح — a ticket with a perforated edge. */
export function IconTicket(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 8.5V7a1.5 1.5 0 0 1 1.5-1.5h13A1.5 1.5 0 0 1 20 7v1.5a2.75 2.75 0 0 0 0 5.5V17a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 17v-3.5a2.75 2.75 0 0 0 0-5z" />
      <path d="M13.5 8v1.6m0 3.4v1.6m0 3.4v.5" />
    </Svg>
  );
}

/** قبوض — a document with lines. */
export function IconFileText(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12.5h6M9 16.5h6" />
    </Svg>
  );
}

/** سایر — three dots. */
export function IconDots(props: IconProps) {
  return (
    <Svg {...props}>
      <circle cx="5" cy="12" r="1.4" />
      <circle cx="12" cy="12" r="1.4" />
      <circle cx="19" cy="12" r="1.4" />
    </Svg>
  );
}

/** Notifications bell. */
export function IconBell(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M18 8a6 6 0 1 0-12 0c0 7-3 8-3 8h18s-3-1-3-8" />
      <path d="M13.7 20a2 2 0 0 1-3.4 0" />
    </Svg>
  );
}

/** ثبت هزینه and other "add" CTAs. */
export function IconPlus(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M12 5v14M5 12h14" />
    </Svg>
  );
}

/** Confirm/done actions. */
export function IconCheck(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="m4.5 12.5 5 5L19.5 6.5" />
    </Svg>
  );
}

/** Reports / chart contexts — rising bars. */
export function IconChart(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4 20v-6m5.3 6V5M14.7 20v-9M20 20V8" />
    </Svg>
  );
}

/** Generic empty-state mark — an open inbox tray. */
export function IconInbox(props: IconProps) {
  return (
    <Svg {...props}>
      <path d="M4.5 13 6.6 5.5h10.8L19.5 13v5a1.8 1.8 0 0 1-1.8 1.8H6.3A1.8 1.8 0 0 1 4.5 18z" />
      <path d="M4.5 13H9l1.6 2h2.8L15 13h4.5" />
    </Svg>
  );
}

/**
 * Category glyph by category NAME: the seven CAT-1 system defaults get
 * their own icon; anything else (custom categories) falls back to the
 * generic tag. Matching ignores ZWNJ so the map cannot silently miss
 * over a joiner difference in the stored name. Keep the names in sync
 * with DEFAULT_CATEGORY_NAMES (src/modules/groups/service.ts).
 */
export function CategoryIcon({
  name,
  ...props
}: { name?: string | null } & Omit<IconProps, "name">) {
  const key = name?.replace(/\u200c/g, "");
  switch (key) {
    case "غذا":
      return <IconFood {...props} />;
    case "حملونقل":
      return <IconCar {...props} />;
    case "اقامت":
      return <IconBed {...props} />;
    case "خرید":
      return <IconBag {...props} />;
    case "تفریح":
      return <IconTicket {...props} />;
    case "قبوض":
      return <IconFileText {...props} />;
    case "سایر":
      return <IconDots {...props} />;
    default:
      return <IconTag {...props} />;
  }
}
