/**
 * Tilework identity (Redesign R5, DEC-2026-11-17-C — «کاشی»).
 *
 * The approved pattern from the `dong-theme-concepts` studies, recreated
 * as app assets (never hotlinked): true khatam geometry — the
 * eight-pointed star is the outline of two squares overlapped at 45°,
 * outer points r=34, inner vertices r=24 at 22.5° offsets. Main stars
 * interlock with quarter-stars on every lattice point, double-ruled
 * diamonds sit on every edge midpoint, and pin-dot "grout" points mark
 * the junctions. Each main star carries the inlay rules — brass outer
 * rule, turquoise inner rule, hairline core — around a brass octagon
 * heart; cells alternate turquoise/brass tints over the tile ground
 * (deep lapis in dark, pale glaze in light).
 *
 * The artifact's radial glazes/bevels are simplified here to flat tints
 * + the inlay rules: crisp at small sizes and cheap to render. All
 * colour comes from design tokens (globals.css) via CSS variables, so
 * both themes are correct by construction. The lattice lives in ONE
 * hidden <defs> block (TileDefs, mounted once in the root layout);
 * bands and ghost fields are single <rect> fills — no DOM weight.
 *
 * Everything here is decorative: aria-hidden, pointer-events-none
 * where overlaid, and never a carrier of information.
 */

const STAR_POINTS =
  "34,0 24,10 24,24 10,24 0,34 -10,24 -24,24 -24,10 -34,0 -24,-10 -24,-24 -10,-24 0,-34 10,-24 24,-24 24,-10";
const DIAM_POINTS = "0,-11 11,0 0,11 -11,0";
const OCTA_POINTS = "7,3 3,7 -3,7 -7,3 -7,-3 -3,-7 3,-7 7,-3";
const PETAL_POINTS = "0,-58 5,-40 0,-33 -5,-40";

/** One main star with its full inlay: tinted face, brass outer rule,
 *  turquoise + brass inner rules, brass octagon heart. */
function MainStar({ x, y, tint }: { x: number; y: number; tint: string }) {
  return (
    <g transform={`translate(${x} ${y})`}>
      <use
        href="#dong-star"
        style={{ fill: tint, stroke: "var(--brass-bright)" }}
        fillOpacity={0.16}
        strokeWidth={1.6}
      />
      <use
        href="#dong-star"
        transform="scale(0.66)"
        fill="none"
        style={{ stroke: "var(--accent)" }}
        strokeWidth={1.2}
        opacity={0.85}
      />
      <use
        href="#dong-star"
        transform="scale(0.42)"
        fill="none"
        style={{ stroke: "var(--brass)" }}
        strokeWidth={1.5}
        opacity={0.95}
      />
      <use href="#dong-octa" style={{ fill: "var(--brass)" }} />
      <circle r={2.3} style={{ fill: "var(--tile-ground)" }} />
    </g>
  );
}

/** Quarter-star centred on a lattice point (drawn whole; the pattern
 *  tile clips it) with its fine inner echo. */
function LatticeStar({ x, y }: { x: number; y: number }) {
  return (
    <>
      <use
        href="#dong-star"
        transform={`translate(${x} ${y}) scale(0.76)`}
        style={{ fill: "var(--accent)", stroke: "var(--accent)" }}
        fillOpacity={0.07}
        strokeWidth={1.6}
      />
      <use
        href="#dong-star"
        transform={`translate(${x} ${y}) scale(0.38)`}
        fill="none"
        style={{ stroke: "var(--accent)" }}
        strokeWidth={1.2}
        opacity={0.4}
      />
    </>
  );
}

/** Edge-midpoint diamond, double-ruled like the stars. */
function EdgeDiamond({ x, y }: { x: number; y: number }) {
  return (
    <g transform={`translate(${x} ${y}) scale(0.8)`}>
      <use
        href="#dong-diam"
        style={{ fill: "var(--brass)", stroke: "var(--brass)" }}
        fillOpacity={0.16}
        strokeWidth={1.3}
      />
      <use
        href="#dong-diam"
        transform="scale(0.45)"
        fill="none"
        style={{ stroke: "var(--brass-bright)" }}
        strokeWidth={1.6}
        opacity={0.85}
      />
    </g>
  );
}

const CELLS = [0, 96] as const;
const LATTICE_POINTS = [0, 96, 192] as const;
const EDGE_MIDPOINTS_X = [48, 144] as const;

/**
 * The one hidden pattern library: star/diamond/octagon shapes and the
 * three patterns (full lattice, two-tier frieze, ghost field). Mount
 * once — the root layout does — and reference by id everywhere else.
 */
export function TileDefs() {
  return (
    <svg
      width="0"
      height="0"
      style={{ position: "absolute", overflow: "hidden" }}
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <polygon id="dong-star" points={STAR_POINTS} />
        <polygon id="dong-diam" points={DIAM_POINTS} />
        <polygon id="dong-octa" points={OCTA_POINTS} />

        {/* Full lattice: 192 tile = 2×2 cells of 96. */}
        <pattern id="dong-tile" width="192" height="192" patternUnits="userSpaceOnUse">
          <rect width="192" height="192" style={{ fill: "var(--tile-ground)" }} />
          {/* Checker glaze tints, alternating brass / turquoise. */}
          <rect width="96" height="96" style={{ fill: "var(--brass)" }} opacity={0.04} />
          <rect x="96" y="96" width="96" height="96" style={{ fill: "var(--brass)" }} opacity={0.04} />
          <rect x="96" width="96" height="96" style={{ fill: "var(--accent)" }} opacity={0.05} />
          <rect y="96" width="96" height="96" style={{ fill: "var(--accent)" }} opacity={0.05} />
          {/* Grout pin-dots inside each cell. */}
          <g style={{ fill: "var(--brass-bright)" }} opacity={0.45}>
            {CELLS.map((cx) =>
              CELLS.map((cy) =>
                [21, 75].map((ox) =>
                  [21, 75].map((oy) => (
                    <circle key={`${cx}-${cy}-${ox}-${oy}`} cx={cx + ox} cy={cy + oy} r={1.3} />
                  )),
                ),
              ),
            )}
          </g>
          {/* Diamonds on every edge midpoint. */}
          {EDGE_MIDPOINTS_X.map((x) =>
            LATTICE_POINTS.map((y) => <EdgeDiamond key={`v-${x}-${y}`} x={x} y={y} />),
          )}
          {LATTICE_POINTS.map((x) =>
            EDGE_MIDPOINTS_X.map((y) => <EdgeDiamond key={`h-${x}-${y}`} x={x} y={y} />),
          )}
          {/* Turquoise pins at the diamond junctions. */}
          <g style={{ fill: "var(--accent)" }}>
            {EDGE_MIDPOINTS_X.map((x) =>
              LATTICE_POINTS.map((y) => <circle key={`p-${x}-${y}`} cx={x} cy={y} r={1.5} />),
            )}
            {LATTICE_POINTS.map((x) =>
              EDGE_MIDPOINTS_X.map((y) => <circle key={`q-${x}-${y}`} cx={x} cy={y} r={1.5} />),
            )}
          </g>
          {/* Quarter-stars on every lattice point. */}
          {LATTICE_POINTS.map((x) =>
            LATTICE_POINTS.map((y) => <LatticeStar key={`l-${x}-${y}`} x={x} y={y} />),
          )}
          {/* Main stars, alternating turquoise / brass tints. */}
          <MainStar x={48} y={48} tint="var(--accent)" />
          <MainStar x={144} y={48} tint="var(--brass)" />
          <MainStar x={48} y={144} tint="var(--brass)" />
          <MainStar x={144} y={144} tint="var(--accent)" />
        </pattern>

        {/* Running frieze, two tiers: miniature khatam stars alternate
            with diamonds between double hairlines. Transparent ground —
            the band paints the tile ground beneath it. */}
        <pattern id="dong-frieze" width="48" height="18" patternUnits="userSpaceOnUse">
          <line x1="0" y1="1.2" x2="48" y2="1.2" style={{ stroke: "var(--brass)" }} strokeWidth={0.8} opacity={0.55} />
          <line x1="0" y1="16.8" x2="48" y2="16.8" style={{ stroke: "var(--brass)" }} strokeWidth={0.8} opacity={0.55} />
          <use
            href="#dong-star"
            transform="translate(12 9) scale(0.24)"
            style={{ fill: "var(--brass)", stroke: "var(--brass-bright)" }}
            fillOpacity={0.2}
            strokeWidth={3}
          />
          <use
            href="#dong-diam"
            transform="translate(36 9) scale(0.5)"
            style={{ fill: "var(--brass)", stroke: "var(--brass)" }}
            fillOpacity={0.18}
            strokeWidth={2}
          />
          <use href="#dong-diam" transform="translate(0 9) scale(0.16)" style={{ fill: "var(--accent)" }} opacity={0.85} />
          <use href="#dong-diam" transform="translate(48 9) scale(0.16)" style={{ fill: "var(--accent)" }} opacity={0.85} />
          <use href="#dong-diam" transform="translate(24 9) scale(0.13)" style={{ fill: "var(--brass-bright)" }} opacity={0.7} />
        </pattern>

        {/* Ghost field: the same lattice, outlines only, no ground —
            for under content at ~5% opacity. */}
        <pattern id="dong-ghost" width="96" height="96" patternUnits="userSpaceOnUse">
          <g fill="none" style={{ stroke: "var(--accent)" }} strokeWidth={1.1}>
            <use href="#dong-star" transform="translate(48 48)" />
            <use href="#dong-star" transform="scale(0.76)" />
            <use href="#dong-star" transform="translate(96 0) scale(0.76)" />
            <use href="#dong-star" transform="translate(0 96) scale(0.76)" />
            <use href="#dong-star" transform="translate(96 96) scale(0.76)" />
          </g>
        </pattern>
      </defs>
    </svg>
  );
}

/**
 * The header band: a strip of full lattice ending in the two-tier
 * diamond frieze. Full-bleed width; place at the top of a page shell.
 */
export function TileBand({ className = "" }: { className?: string }) {
  return (
    <div aria-hidden="true" className={`w-full shrink-0 select-none ${className}`.trim()}>
      <svg className="block h-14 w-full">
        <rect width="100%" height="100%" fill="url(#dong-tile)" />
      </svg>
      <svg className="block h-[18px] w-full">
        <rect width="100%" height="100%" style={{ fill: "var(--tile-ground)" }} />
        <rect width="100%" height="100%" fill="url(#dong-frieze)" />
      </svg>
    </div>
  );
}

/**
 * The lattice ghosted at 5% behind content. Absolutely positioned —
 * the parent must be `relative`. Stroke-only pattern over the page
 * background; solid surfaces (cards, rows) cover it, and at 5% the
 * worst-case blend under text stays far inside WCAG AA (verified in
 * REDESIGN-R5-REPORT.md).
 */
export function GhostField({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`pointer-events-none absolute inset-0 h-full w-full opacity-5 ${className}`.trim()}
    >
      <rect width="100%" height="100%" fill="url(#dong-ghost)" />
    </svg>
  );
}

/** A single khatam star with its inlay rules and brass heart — the
 *  balance card's corner motif. Standalone (no defs dependency). */
export function KhatamStar({ className = "" }: { className?: string }) {
  return (
    <svg viewBox="-40 -40 80 80" aria-hidden="true" className={className}>
      <polygon
        points={STAR_POINTS}
        style={{ fill: "var(--accent)", stroke: "var(--brass-bright)" }}
        fillOpacity={0.16}
        strokeWidth={1.6}
      />
      <polygon
        points={STAR_POINTS}
        transform="scale(0.66)"
        fill="none"
        style={{ stroke: "var(--accent)" }}
        strokeWidth={1.2}
        opacity={0.85}
      />
      <polygon
        points={STAR_POINTS}
        transform="scale(0.42)"
        fill="none"
        style={{ stroke: "var(--brass)" }}
        strokeWidth={1.5}
        opacity={0.95}
      />
      <polygon points={OCTA_POINTS} style={{ fill: "var(--brass)" }} />
      <circle r={2.3} style={{ fill: "var(--background)" }} />
    </svg>
  );
}

/**
 * Shamsa: a sun-medallion built only from parts the lattice already
 * owns — sixteen petals radiating from the same khatam star, ringed by
 * the frieze's double hairline with grout pins. For empty states and
 * the landing hero. Standalone (no defs dependency).
 */
export function Shamsa({ className = "" }: { className?: string }) {
  const petals = Array.from({ length: 16 }, (_, i) => i * 22.5);
  const pins = Array.from({ length: 8 }, (_, i) => i * 45);
  return (
    <svg viewBox="-72 -72 144 144" aria-hidden="true" className={className}>
      <circle r={67} fill="none" style={{ stroke: "var(--brass)" }} strokeWidth={1} opacity={0.5} />
      <circle r={61} fill="none" style={{ stroke: "var(--accent)" }} strokeWidth={0.7} opacity={0.45} />
      <g style={{ fill: "var(--accent)" }} opacity={0.8}>
        {pins.map((a) => (
          <circle key={a} r={1.7} transform={`rotate(${a}) translate(0 -64)`} />
        ))}
      </g>
      <g style={{ fill: "var(--accent)", stroke: "var(--brass-bright)" }} fillOpacity={0.1} strokeWidth={1.1}>
        {petals.map((a) => (
          <polygon key={a} points={PETAL_POINTS} transform={`rotate(${a})`} />
        ))}
      </g>
      <polygon
        points={STAR_POINTS}
        transform="scale(0.92)"
        style={{ fill: "var(--accent)", stroke: "var(--brass-bright)" }}
        fillOpacity={0.16}
        strokeWidth={1.7}
      />
      <polygon
        points={STAR_POINTS}
        transform="scale(0.6)"
        fill="none"
        style={{ stroke: "var(--accent)" }}
        strokeWidth={1.4}
        opacity={0.85}
      />
      <polygon
        points={STAR_POINTS}
        transform="scale(0.38)"
        fill="none"
        style={{ stroke: "var(--brass)" }}
        strokeWidth={1.6}
        opacity={0.95}
      />
      <polygon points={OCTA_POINTS} transform="scale(1.5)" style={{ fill: "var(--brass)" }} />
      <circle r={3.4} style={{ fill: "var(--background)" }} />
    </svg>
  );
}
