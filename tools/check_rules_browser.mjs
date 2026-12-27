// Browser regression for the real static app. No external network or account.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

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

let browser;
try {
  const executablePath = process.env.CHROMIUM_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const context = await browser.newContext({ locale: "fr-BE" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url + "#/regles?q=Jammeuse");
  await page.locator(".result").first().waitFor();
  assert.ok(await page.locator(".result").count() > 60);
  await page.locator('.result a[href*="--b"]').first().click();
  await page.locator("#chapter mark").first().waitFor();
  assert.ok(await page.evaluate(() => document.activeElement.id.startsWith("r-")));
  assert.ok(await page.evaluate(() => {
    const target = document.activeElement.getBoundingClientRect();
    const header = document.querySelector(".topbar").getBoundingClientRect();
    return target.top >= header.bottom - 1 && target.top < window.innerHeight;
  }), "Exact search result is visible below sticky header");
  const hash = new URL(page.url()).hash;
  await page.locator(".skip").evaluate((el) => el.click());
  assert.equal(new URL(page.url()).hash, hash);
  await page.goto(url + "#/regles/g-jammeur-se");
  await page.locator("#r-g-jammeur-se").waitFor();
  await page.locator("#lang-btn").click();
  await page.locator("#r-g-jammer").waitFor();
  const figureRoute = await page.evaluate(async () => {
    const data = await (await fetch("data/rules.en.json")).json();
    return data.chapters.find((c) => c.sections.some((s) => s.blocks.some((b) => b.type === "figure"))).id;
  });
  await page.goto(url + "#/regles/" + encodeURIComponent(figureRoute));
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  const zoom = page.locator("#chapter .zoom-toggle").first();
  await zoom.waitFor();
  await zoom.focus();
  await page.keyboard.press("Enter");
  assert.equal(await zoom.getAttribute("aria-expanded"), "true");
  assert.ok(await zoom.evaluate((el) => {
    const diagram = el.closest(".diagram");
    return diagram.scrollWidth > diagram.clientWidth && document.documentElement.scrollWidth <= innerWidth + 1;
  }), "Zoom overflows the diagram only, not the mobile page");
  await page.keyboard.press("Enter");
  assert.equal(await zoom.getAttribute("aria-expanded"), "false");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Collapsed diagram fits 320px");
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(url + "#/regles/%zz");
  await page.locator("h1").waitFor();
  await page.goto(url + "#/quiz?mode=train&n=2");
  await page.locator(".choice").first().waitFor();
  const wrong = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("rookierules:v3")).session;
    return s.items[0].order.findIndex((i) => i !== 0);
  });
  await page.locator("#lang-btn").focus();
  await page.keyboard.press(String(wrong + 1));
  assert.equal(await page.locator(".feedback").count(), 0, "Shortcut ignored outside quiz");
  await page.locator(".choice").first().focus();
  await page.keyboard.press(String(wrong + 1));
  await page.locator(".feedback .ref-link").click();
  await page.locator("#sheet:not([hidden])").waitFor();
  assert.ok(await page.locator("#app").evaluate((el) => el.inert));
  await page.keyboard.press("Shift+Tab");
  assert.ok(await page.evaluate(() => document.activeElement.closest("#sheet") !== null));
  await page.keyboard.press("Escape");
  assert.ok(await page.locator("#app").evaluate((el) => !el.inert));
  assert.ok(await page.locator(".feedback .ref-link").evaluate((el) => document.activeElement === el));
  await page.evaluate(async () => { await navigator.serviceWorker.ready; await caches.open("unrelated-app"); });
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  if (process.env.GITHUB_SHA && process.env.TRACKRULES_BUILD_DIR) {
    assert.ok(await page.evaluate((sha) => caches.has("trackrules:" + new URL("./", location.href).href + ":" + sha), process.env.GITHUB_SHA));
  }
  await context.setOffline(true);
  await page.reload();
  await page.locator(".feedback").waitFor();
  assert.equal(await page.evaluate(() => caches.has("unrelated-app")), true);
  assert.equal(await page.evaluate(() => fetch("not-present.json").then(() => false, () => true)), true);
  assert.deepEqual(errors, []);
  // Deliberately hold the language data response while navigating elsewhere.
  const race = await browser.newContext({ locale: "fr-BE", serviceWorkers: "block" });
  const racePage = await race.newPage();
  let unblock, requested;
  const release = new Promise((ok) => { unblock = ok; });
  const started = new Promise((ok) => { requested = ok; });
  await racePage.route("**/data/rules.en.json", async (route) => {
    requested();
    await release;
    await route.continue();
  });
  await racePage.goto(url + "#/regles/g-jammeur-se");
  await racePage.locator("#r-g-jammeur-se").waitFor();
  await racePage.locator("#lang-btn").click();
  await started;
  await racePage.evaluate(() => { location.hash = "#/"; });
  await racePage.locator(".hero").waitFor();
  unblock();
  await racePage.waitForFunction(() => document.documentElement.lang === "en");
  assert.equal(new URL(racePage.url()).hash, "#/");
  await racePage.locator(".hero").waitFor();
  await race.close();
  console.log("TrackRules browser: search, anchor, keyboard sheet and offline subpath OK");
} finally {
  await browser?.close();
  await new Promise((ok) => server.close(ok));
}
