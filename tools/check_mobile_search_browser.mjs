// Mobile search regression on the real static app. WebKit emulation does not open a native iOS keyboard.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, webkit, devices } from "playwright";

const sourceRoot = fileURLToPath(new URL("../", import.meta.url));
const root = process.env.TRACKRULES_BUILD_DIR ? resolve(sourceRoot, process.env.TRACKRULES_BUILD_DIR) + "/" : sourceRoot;
const types = { ".html": "text/html", ".js": "text/javascript", ".json": "application/json",
  ".css": "text/css", ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".webmanifest": "application/manifest+json" };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, "http://localhost").pathname;
    if (!pathname.startsWith("/TrackRules/")) throw new Error("Unserved path");
    const path = resolve(root, "." + pathname.slice("/TrackRules".length));
    if (path !== root.slice(0, -1) && !path.startsWith(root)) throw new Error("Unserved path");
    const file = path === root.slice(0, -1) ? join(path, "index.html") : path;
    const body = await readFile(file);
    res.writeHead(200, { "Content-Type": types[extname(file)] ?? "application/octet-stream" });
    res.end(body);
  } catch {
    if (!res.headersSent) res.writeHead(404);
    res.end();
  }
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const url = `http://127.0.0.1:${server.address().port}/TrackRules/`;

const full = { width: 393, height: 852 };
const reduced = { width: full.width, height: 460 };
const engines = [
  ["Chromium mobile", chromium, { viewport: full, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }],
  ["WebKit iPhone emulation", webkit, { ...devices["iPhone 15"], viewport: full }],
];
try {
  for (const [label, engine, device] of engines) {
    const browser = await engine.launch(engine === chromium && process.env.CHROMIUM_PATH
      ? { executablePath: process.env.CHROMIUM_PATH } : {});
    try {
      const context = await browser.newContext({ ...device, locale: "fr-BE", serviceWorkers: "block" });
      const page = await context.newPage();
      const errors = [];
      page.on("pageerror", (e) => errors.push(e.message));
      const header = page.locator(".topbar");
      const waitSticky = async () => {
        await page.waitForFunction(() => getComputedStyle(document.querySelector(".topbar")).position === "sticky");
        const top = await header.evaluate((el) => el.getBoundingClientRect().top);
        assert.ok(Math.abs(top) <= 1, label + ": sticky header returned to viewport top (top=" + top + ")");
      };
      await page.goto(url + "#/regles");
      const input = page.locator("#rules-q");
      await input.waitFor();
      await input.tap();
      await input.fill("Jammeuszz");
      assert.equal(await header.evaluate((el) => getComputedStyle(el).position), "relative");
      // A viewport size change exercises the resize/settle handling but is
      // not a simulation of the actual iPhone keyboard/visual viewport.
      await page.setViewportSize(reduced);
      await input.press("Enter");
      await page.getByText("Aucun résultat pour « Jammeuszz ».").waitFor();
      assert.equal(await page.locator(".result").count(), 0);
      assert.equal(await input.evaluate((el) => document.activeElement === el), false);
      assert.ok(await page.locator("main h1").evaluate((el) => el === document.activeElement));
      await page.setViewportSize(full);
      await waitSticky();

      // Reproduce tapping beside a re-opened zero-results search without
      // submitting; the text, previous query, and navigation must be intact.
      await input.tap();
      await input.fill("Jammeusz");
      await page.setViewportSize(reduced);
      await page.locator("main h1").tap();
      assert.equal(await input.evaluate((el) => document.activeElement === el), false);
      assert.equal(await input.inputValue(), "Jammeusz");
      assert.ok(new URL(page.url()).hash.includes("Jammeuszz"));
      await page.setViewportSize(full);
      await waitSticky();

      // Re-focusing during a previous dismissal must not allow its timer
      // to restore sticky while the new input is being edited.
      await input.tap();
      await page.locator("main h1").tap();
      await input.tap();
      await page.waitForTimeout(1100);
      assert.equal(await header.evaluate((el) => getComputedStyle(el).position), "relative");
      await input.fill("Jammeuse");
      await input.press("Enter");
      await page.locator(".result").first().waitFor();
      await waitSticky();
      await page.evaluate(() => window.scrollTo(0, 900));
      assert.ok(await page.evaluate(() => window.scrollY > 500));
      await waitSticky();
      await page.evaluate(() => window.scrollTo(0, 0));
      await waitSticky();
      assert.equal(await page.evaluate(() => Math.round(window.scrollY)), 0);

      // The home search uses the same dismissal path.
      await page.locator('[data-nav="home"]').tap();
      const homeSearch = page.locator("#home-q");
      await homeSearch.tap();
      await homeSearch.fill("Jammeuszz");
      await homeSearch.press("Enter");
      await page.getByText("Aucun résultat pour « Jammeuszz ».").waitFor();
      await waitSticky();

      // Do not disable browser zoom, and don't leave any scroll lock.
      const viewport = await page.locator('meta[name="viewport"]').getAttribute("content");
      assert.ok(!/user-scalable\s*=\s*no|maximum-scale\s*=\s*1(?:\D|$)/i.test(viewport));
      assert.ok(await page.evaluate(() => !document.body.classList.contains("search-editing")
        && getComputedStyle(document.body).overflowY !== "hidden"
        && getComputedStyle(document.documentElement).overflowY !== "hidden"));
      assert.deepEqual(errors, []);
      console.log(label + ": zero-result search, outside tap, header recovery, refocus and scrolling OK");
      await context.close();
    } finally {
      await browser.close();
    }
  }
} finally {
  await new Promise((ok) => server.close(ok));
}
