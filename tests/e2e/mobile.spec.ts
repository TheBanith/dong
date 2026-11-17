import path from "node:path";

import { expect, test } from "@playwright/test";

/**
 * Mobile smoke (test-plan §6: «روی موبایل و دسکتاپ، RTL», T10.3): the full
 * scenario suite runs on desktop Chromium (dong.spec.ts); this spec
 * verifies the Persian RTL shell and the logged-in home render correctly
 * on a mobile viewport (Pixel 7), reusing user A's seeded session.
 */
test.use({
  storageState: path.join(process.cwd(), "tests", "e2e", ".auth", "userA.json"),
});

test("mobile: RTL Persian shell and groups home render", async ({ page }) => {
  await page.goto("/app");
  const htmlProps = await page.evaluate(() => ({
    lang: document.documentElement.lang,
    dir: document.documentElement.dir,
  }));
  expect(htmlProps).toEqual({ lang: "fa", dir: "rtl" });
  await expect(page.getByRole("heading", { name: "دنگ" })).toBeVisible();
  await expect(page.getByText("خوش آمدید")).toBeVisible();
  // The groups created by the desktop suite are listed and tappable.
  await expect(page.getByText("گروه سفر آزمایشی")).toBeVisible();
});
