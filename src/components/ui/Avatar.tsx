/**
 * Member avatar (Redesign R4): a circle with the member's initial on a
 * color picked DETERMINISTICALLY from the avatar token palette
 * (globals.css --avatar-1…6, AA-contrasted bg/ink pairs in both themes)
 * by hashing the seed — the same member gets the same color on every
 * screen and every render, with no stored state. Decorative: the
 * member's name is always rendered as text next to it, so the circle
 * is aria-hidden.
 */

const BG_CLASSES = [
  "bg-avatar-1",
  "bg-avatar-2",
  "bg-avatar-3",
  "bg-avatar-4",
  "bg-avatar-5",
  "bg-avatar-6",
] as const;

const INK_CLASSES = [
  "text-avatar-1-ink",
  "text-avatar-2-ink",
  "text-avatar-3-ink",
  "text-avatar-4-ink",
  "text-avatar-5-ink",
  "text-avatar-6-ink",
] as const;

const SIZES = {
  sm: "size-7 text-xs",
  md: "size-9 text-sm",
  lg: "size-11 text-base",
} as const;

function paletteIndex(seed: string): number {
  let hash = 0;
  for (const ch of seed) {
    hash = (hash * 31 + (ch.codePointAt(0) ?? 0)) % 9973;
  }
  return hash % BG_CLASSES.length;
}

export default function Avatar({
  seed,
  name,
  size = "md",
  className = "",
}: {
  /** Stable identity the color is derived from — pass the member id. */
  seed: string;
  /** Display name; its first character is the avatar's letter. */
  name: string;
  size?: keyof typeof SIZES;
  className?: string;
}) {
  const i = paletteIndex(seed || name);
  const initial = Array.from(name.trim())[0] ?? "؟";
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full font-semibold ${SIZES[size]} ${BG_CLASSES[i]} ${INK_CLASSES[i]} ${className}`.trim()}
    >
      {initial}
    </span>
  );
}
