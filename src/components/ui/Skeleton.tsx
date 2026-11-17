/**
 * Loading placeholder block (Redesign R4): a pulsing raised-surface
 * rounded block. Compose several into a route `loading.tsx` that mirrors
 * the page's real layout, so navigation shows the page's shape instead
 * of a blank wait. Purely decorative (aria-hidden).
 */
export default function Skeleton({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={`animate-pulse rounded-control bg-surface-raised ${className}`.trim()}
    />
  );
}
