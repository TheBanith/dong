/**
 * generate-icons.mjs — renders the PWA/app icons from their committed
 * SVG sources (Redesign R4).
 *
 *   node scripts/generate-icons.mjs
 *
 * Sources:  public/icons/icon.svg, public/icons/icon-maskable.svg
 * Outputs:  public/icons/icon-192.png, public/icons/icon-512.png,
 *           public/icons/icon-maskable-512.png, public/favicon.ico
 *
 * The SVGs carry a «د» text glyph in Vazirmatn, so rendering goes
 * through Chromium (Playwright, already a devDependency) with the
 * self-hosted Vazirmatn-Bold woff2 embedded as a data: @font-face —
 * no network, no external assets. The favicon.ico is a minimal ICO
 * container wrapping a 48×48 PNG render (a valid ICO form).
 */
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium } from "@playwright/test";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const fontB64 = readFileSync(join(root, "public/fonts/Vazirmatn-Bold.woff2")).toString("base64");

function htmlFor(svgPath, px) {
  const svg = readFileSync(svgPath, "utf8");
  return `<!doctype html><meta charset="utf-8">
<style>
  @font-face { font-family: "Vazirmatn"; src: url(data:font/woff2;base64,${fontB64}) format("woff2"); font-weight: 700; }
  html, body { margin: 0; padding: 0; background: transparent; }
  #icon { width: ${px}px; height: ${px}px; }
  #icon svg { width: 100%; height: 100%; display: block; }
</style>
<div id="icon">${svg}</div>`;
}

async function renderPng(page, svgPath, px) {
  await page.setViewportSize({ width: px, height: px });
  await page.setContent(htmlFor(svgPath, px), { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  // Let the font swap settle before the shot.
  await page.waitForTimeout(50);
  return page.locator("#icon").screenshot({ omitBackground: true });
}

function pngToIco(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0); // reserved
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(1, 4); // image count
  const entry = Buffer.alloc(16);
  entry.writeUInt8(48, 0); // width
  entry.writeUInt8(48, 1); // height
  entry.writeUInt8(0, 2); // palette colors
  entry.writeUInt8(0, 3); // reserved
  entry.writeUInt16LE(1, 4); // color planes
  entry.writeUInt16LE(32, 6); // bits per pixel
  entry.writeUInt32LE(png.length, 8);
  entry.writeUInt32LE(6 + 16, 12); // data offset
  return Buffer.concat([header, entry, png]);
}

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const iconSvg = join(root, "public/icons/icon.svg");
  const maskableSvg = join(root, "public/icons/icon-maskable.svg");

  writeFileSync(join(root, "public/icons/icon-512.png"), await renderPng(page, iconSvg, 512));
  writeFileSync(join(root, "public/icons/icon-192.png"), await renderPng(page, iconSvg, 192));
  writeFileSync(
    join(root, "public/icons/icon-maskable-512.png"),
    await renderPng(page, maskableSvg, 512),
  );
  const faviconPng = await renderPng(page, iconSvg, 48);
  writeFileSync(join(root, "public/favicon.ico"), pngToIco(faviconPng));
  console.log("icons generated: icon-192.png, icon-512.png, icon-maskable-512.png, favicon.ico");
} finally {
  await browser.close();
}
