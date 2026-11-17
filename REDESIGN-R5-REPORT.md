# Redesign R5 — «کاشی» Tilework Identity

**Date:** 2026-11-17 · **Decision:** DEC-2026-11-17-C in `docs/DECISIONS.md`
(identity «کاشی» chosen by Hadi from the `dong-theme-concepts` previews;
the pattern was refined through two further passes and approved by him
as-is — "That's the masterpiece").

**Scope kept:** UI layer only. No API changes, no changes under
`src/modules/finance`, no migrations, no behaviour changes, no visible
text/label changes — both test baselines hold with **zero E2E edits**.

---

## 1. The pattern, as an app asset

New module `src/components/ui/tile.tsx` recreates the approved pattern
in the app (nothing hotlinks the preview artifact):

- **Geometry** — the exact khatam construction from the studies: the
  eight-pointed star is the outline of two squares overlapped at 45°
  (outer points r=34, inner vertices r=24 at 22.5° offsets). In the
  192px lattice tile (2×2 cells of 96), main stars interlock with
  quarter-stars on every lattice point, double-ruled diamonds sit on
  every edge midpoint, and pin-dot "grout" points mark the junctions.
- **Inlay rules** — every main star carries the approved layering:
  brass outer rule (`--brass-bright` stroke), turquoise inner rule
  (×0.66), brass hairline core (×0.42), brass octagon heart with a
  ground-coloured centre dot. Cells alternate turquoise/brass tints
  over the tile ground; checker glaze tints alternate with them.
- **Flat rendering** — the artifact's radial glaze gradients and
  bevels are simplified to flat token tints + the inlay rules: crisp
  at 18px frieze height and cheap to paint.
- **One asset, no DOM weight** — all shapes and the three patterns
  (full lattice `#dong-tile`, two-tier frieze `#dong-frieze`, ghost
  field `#dong-ghost`) live in a single hidden `<defs>` block
  (`TileDefs`), mounted once in the root layout. Bands and fields are
  single `<rect>` pattern fills. All colour flows from CSS variables,
  so the patterns are theme-correct by construction.
- **Two-tier frieze** — miniature khatam stars alternate with diamonds
  between double brass hairlines, exactly as refined in pass two.

Exports: `TileDefs`, `TileBand`, `GhostField`, `KhatamStar`, `Shamsa`
(16 petals around the same star, ringed by the frieze's double
hairline with grout pins — built only from parts the lattice owns).

## 2. Where it applies

| Surface | Treatment |
|---|---|
| Group page | `TileBand` crowns the page (lattice strip ending in the two-tier frieze); `GhostField` ghosts the lattice at 5% behind the content |
| /app shell (groups home) | Same band + ghost field |
| Landing page | `TileBand` on top + the `Shamsa` medallion as the hero mark above «دنگ» |
| Personal balance card | Miniature `KhatamStar` as the end-corner motif (decorative, 50% opacity, clipped by the card) |
| Empty states | `EmptyState` gains an optional `motif` prop (rendered instead of the icon medallion); the Shamsa now marks the no-groups, no-expenses and no-notifications states |
| Primary buttons | The crafted inlay: `.btn-inlay` in globals.css stacks inset shadows into a brass edge hairline, a gap of the button's own ground, and a faint inner hairline — the double-border of inlaid tilework. Applied via the `primary` variant, so every primary button and primary-styled link (landing CTAs, «ثبت هزینه», …) gains it with no API change |

## 3. Tokens (globals.css)

Added to both themes and mapped in `@theme inline` (`bg-brass`,
`text-brass`, `bg-tile-ground`, … utilities now exist):

| Token | Light | Dark | Role |
|---|---|---|---|
| `--brass` | `#9a7c3e` | `#c9a86a` | inlay rules, frieze lines, button edge hairline |
| `--brass-bright` | `#b08d46` | `#dcbc7f` | star outer rules, diamond inner rules |
| `--tile-ground` | `#e7efe9` (pale glaze) | `#0f2c42` (deep lapis) | band/pattern ground |

Light theme is the adapted treatment of the same identity: pale glaze
ground, antique-brass lines, teal rules — verified in screenshots of
both themes (landing page). Brass is **decorative only** — inlay,
dividers, frieze, icon strokes — and is never used for body text.

## 4. Contrast re-verification (R1 method)

A script parsed the real token values out of globals.css and
recomputed the R1 pair set (44 text/background pairs per theme), plus
ghost-field worst cases — text over background/surface **fully**
blended with 5% accent (a strict over-estimate: the ghost is
stroke-only and covers a small fraction of pixels):

| Check | Light | Dark |
|---|---|---|
| 44 R1 pairs, worst | **4.62:1** (success on background) | **5.49:1** (faint on surface-raised) |
| Ghost worst case | **4.75:1** (faint on blended background) | **5.74:1** (faint on blended surface) |
| All ≥ 4.5:1 | ✅ | ✅ |

No existing token values changed, so R1's verification carries over;
the ghost layer regresses nothing. Brass pairs (informational,
decorative only): dark brass on tile-ground 6.37:1, brass-bright
7.91:1; light brass on tile-ground 3.36:1 — above the 3:1 non-text
guideline, and brass never carries text or meaning alone.

## 5. PWA icon

`public/icons/icon.svg` + `icon-maskable.svg` rewritten (and
`src/app/icon.svg` kept in sync): the white khatam star with
turquoise/brass inlay rules and brass octagon heart on a deep-lapis
gradient (`#16405e → #0f2c42`) — rounded square for the standard icon,
full-bleed with the star inside the safe zone for maskable. Regenerated
through the existing `scripts/generate-icons.mjs` pipeline
(icon-192/512, maskable-512, favicon.ico); the 512 and maskable
renders were **visually verified**. Manifest entries unchanged in
shape; `theme_color`/`background_color` and the layout viewport
`themeColor` moved from teal to the lapis ground `#0f2c42` so the
installed app's chrome matches the identity.

## 6. Verification

- Build ✅ · typecheck ✅ · lint ✅ (clean, no warnings)
- **Vitest: 309 passed / 1 skipped** (= baseline)
- **Playwright: 9 passed / 1 skipped** (= baseline, **zero E2E edits** —
  no text, labels, roles or flows changed)
- Landing page screenshotted in both themes: band, frieze, Shamsa
  hero and the button inlay all render as designed; no hard-coded
  palette classes or `dark:` variants in any touched file (grep-clean)

## 7. Left open

- Nothing from the R5 brief. Deliberately untouched: the notifications
  and reports page headers (no band — the brief named the group page,
  the /app shell and the landing page), tab bar styling, and the
  Dialog. Deployment follows the established pattern (parent step).

## Deployment addendum (2026-11-17)

Commit `f23acfb` deployed to production the same day: repo rsynced to
`/opt/dong` (`.env`, `node_modules`, `backups` excluded — the server
`.env` was never touched) and `scripts/deploy.sh` run on the VPS; it
ended with `== deploy OK ==` (no new migrations in this release,
UI-only; app + worker containers recreated; server-side smoke tests
passed: HTTP → 308 redirect, HTTPS `/api/health` ok). The new R5
static assets were confirmed on the server before deploying
(`public/icons/` — icon-192.png, icon-512.png, icon-maskable-512.png
and the SVG sources, byte sizes matching local).
Verified independently from outside: `https://dong.cestmoi.ir` returns
200, `/api/health` → `{"status":"ok","db":"up"}`, and the redesigned
PWA icon `https://dong.cestmoi.ir/icons/icon-512.png` returns 200
(`image/png`, 97,763 bytes — the exact deployed file, replacing the
R4 icon's 105,544 bytes).

## Rollback addendum (2026-11-17)

After seeing the «کاشی» identity live, Hadi said "Don't like it" and
asked for a rollback to the previous version. R5 commit `f23acfb` was
reverted in commit `2100e58` (`git revert`, history preserved; the only
conflict was this report's modify/delete, resolved by keeping the
report as history). The reverted tree matches the fixes release
`e428431` exactly for `src/`, `public/` and `scripts/` (empty diff);
DEC-2026-11-17-C is kept in `docs/DECISIONS.md` with a rollback note.
Unit tests on the reverted tree: 309 passed / 1 skipped (baseline).
The rollback was deployed via the established rsync + `scripts/deploy.sh`
route (server `.env` untouched, no migrations/env changes); app and
worker containers recreated with 0 restarts. Verified from outside:
`https://dong.cestmoi.ir` → 200, `/api/health` →
`{"status":"ok","db":"up"}`, and
`https://dong.cestmoi.ir/icons/icon-512.png` → 200 at **105,544 bytes**
(the pre-R5 R4 icon, white «د» on teal), with no R5 tile markup in the
served landing page. The «کاشی» identity is no longer live.
