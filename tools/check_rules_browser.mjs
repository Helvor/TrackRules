// Browser regression for the real static app. No external network or account.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const root = fileURLToPath(new URL("../", import.meta.url));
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
  await page.locator(".result a").first().click();
  await page.locator("#chapter mark").first().waitFor();
  assert.ok(await page.evaluate(() => document.activeElement.id.startsWith("r-")));
  const hash = new URL(page.url()).hash;
  await page.locator(".skip").evaluate((el) => el.click());
  assert.equal(new URL(page.url()).hash, hash);
  await page.goto(url + "#/regles/g-jammeur-se");
  await page.locator("#r-g-jammeur-se").waitFor();
  await page.locator("#lang-btn").click();
  await page.locator("#r-g-jammer").waitFor();
  await page.goto(url + "#/regles/%zz");
  await page.locator("h1").waitFor();
  await page.goto(url + "#/quiz?mode=train&n=2");
  await page.locator(".choice").first().waitFor();
  const wrong = await page.evaluate(() => {
    const s = JSON.parse(localStorage.getItem("rookierules:v2")).session;
    return s.items[0].order.findIndex((i) => i !== 0);
  });
  await page.locator(".choice").nth(wrong).click();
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
  await context.setOffline(true);
  await page.reload();
  await page.locator(".feedback").waitFor();
  assert.equal(await page.evaluate(() => caches.has("unrelated-app")), true);
  assert.equal(await page.evaluate(() => fetch("not-present.json").then(() => false, () => true)), true);
  assert.deepEqual(errors, []);
  console.log("TrackRules browser: search, anchor, keyboard sheet and offline subpath OK");
} finally {
  await browser?.close();
  await new Promise((ok) => server.close(ok));
}
