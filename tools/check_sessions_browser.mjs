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
    const path = resolve(root, "." + new URL(req.url, "http://localhost").pathname);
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
const url = `http://127.0.0.1:${server.address().port}/`;
const progress = (page) => page.evaluate(() => JSON.parse(localStorage.getItem("rookierules:v3")));
const byState = (page, index, mode) => page.waitForFunction(([i, m]) => {
  const s = JSON.parse(localStorage.getItem("rookierules:v3"))?.session;
  return s?.index === i && s.mode === m;
}, [index, mode]);
let browser;
try {
  const executablePath = process.env.CHROMIUM_PATH;
  browser = await chromium.launch(executablePath ? { executablePath } : {});
  const context = await browser.newContext({ locale: "fr-BE", serviceWorkers: "block" });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("dialog", (dialog) => dialog.accept());
  await page.goto(url + "?lang=fr#/quiz?mode=train&n=2");
  await page.locator(".choice").first().waitFor();
  const firstWrong = await page.evaluate(() => JSON.parse(localStorage.getItem("rookierules:v3")).session.items[0].order.findIndex((i) => i !== 0));
  await page.locator(".choice").nth(firstWrong).click();
  await page.locator(".feedback").waitFor();
  assert.equal(await page.locator("progress.progress").getAttribute("value"), "1");
  assert.equal(await page.locator("[data-progress-number]").textContent(), "1/2");
  const trainBefore = (await progress(page)).session;
  await page.reload();
  await page.locator(".feedback").waitFor();
  assert.equal((await progress(page)).answers[trainBefore.items[0].fallback.id].seen, 1);
  await page.locator("#next").click();
  await byState(page, 1, "train");
  await page.evaluate(() => { location.hash = "#/"; });
  await page.locator("#resume-session").waitFor();
  await page.evaluate(() => { location.hash = "#/quiz?mode=exam"; });
  await page.getByRole("status").filter({ hasText: /session en cours/ }).waitFor();
  assert.equal((await progress(page)).session.id, trainBefore.id);
  await page.locator("#quit").click();
  await page.locator(".hero").waitFor();
  assert.equal((await progress(page)).session.status, "abandoned");

  await page.clock.install();
  await page.evaluate(() => { location.hash = "#/quiz?mode=exam"; });
  await page.locator("#timer").waitFor();
  await page.locator(".choice").nth(2).click();
  const first = (await progress(page)).session;
  assert.equal(first.selection, 2);
  await page.locator("#lang-btn").click();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  await page.locator(".choice.selected[data-i='2']").waitFor();
  await page.clock.fastForward(10_000);
  await page.reload();
  await page.locator(".choice.selected[data-i='2']").waitFor();
  await page.waitForFunction(() => document.documentElement.lang === "en");
  assert.equal(new URL(page.url()).searchParams.get("lang"), "en");
  const resumed = (await progress(page)).session;
  assert.equal(resumed.deadline, first.deadline);
  assert.deepEqual(resumed.items.map((it) => [it.fallback.id, it.order]), first.items.map((it) => [it.fallback.id, it.order]));
  assert.equal(await page.locator(".mainnav").isVisible(), false);
  await page.evaluate(() => { location.hash = "#/regles"; });
  await page.waitForFunction(() => location.hash === "#/quiz");
  await page.evaluate(() => { location.hash = "#/"; });
  await page.locator("#resume-session").waitFor();
  assert.equal(await page.locator("#home-search").count(), 0);
  await page.locator("#resume-session a").click();
  await page.locator("#timer").waitFor();
  assert.equal((await progress(page)).session.deadline, first.deadline);

  await page.clock.fastForward(15_000);
  await page.waitForFunction(() => Number(document.getElementById("timer-gauge").value) <= 5);
  assert.ok(await page.locator("#timer-warning").textContent());
  await page.evaluate(() => { Object.defineProperty(document, "hidden", { configurable: true, value: true }); });
  await page.clock.fastForward(30_000);
  assert.equal((await progress(page)).session.index, 0);
  await page.evaluate(() => {
    Object.defineProperty(document, "hidden", { configurable: true, value: false });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await byState(page, 1, "exam");
  const expired = (await progress(page)).session;
  assert.equal(expired.items[0].chosen, null);
  assert.equal(expired.items[0].timedOut, true);
  assert.ok(expired.deadline > first.deadline);
  assert.equal((await progress(page)).history.length, 0);
  await page.locator("#quit").click();
  await page.locator(".hero").waitFor();
  assert.equal((await progress(page)).session.status, "abandoned");
  assert.equal((await progress(page)).history.length, 0);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  // a15 exists only in French. After resuming in English, the fallback is
  // still answerable but cannot link to an unavailable rule or empty review.
  const fallback = await page.evaluate(async () => {
    const { questions } = await (await fetch("data/questions.json")).json();
    const q = questions.find((item) => item.id === "a15");
    const quiz = await import("/assets/js/quiz.js");
    const s = quiz.createSession({ mode: "train", questions: [q] });
    return { question: q.q, wrong: s.items[0].order.findIndex((i) => i !== 0) };
  });
  await page.evaluate(() => { location.hash = "#/quiz"; });
  await page.reload();
  await page.locator("#q-text").waitFor();
  assert.equal(await page.locator("#q-text").textContent(), fallback.question);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Quiz fits 320px");
  await page.locator(".choice").nth(fallback.wrong).click();
  await page.locator(".feedback").waitFor();
  assert.equal(await page.locator(".feedback .ref-link").count(), 0);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Correction fits 320px");
  assert.ok(await page.locator(".choice-marker").evaluateAll((markers) => markers.every((mark) => {
    const letter = mark.closest(".choice").querySelector(".letter").getBoundingClientRect();
    const rect = mark.getBoundingClientRect();
    return getComputedStyle(mark).gridColumnStart === "2" && rect.left >= letter.right && rect.width > letter.width;
  })), "Correction labels stay in the answer-text column");
  for (const scheme of ["dark", "light"]) {
    await page.emulateMedia({ colorScheme: scheme });
    const ratios = await page.locator(".choice:is(.correct, .wrong) .letter").evaluateAll((letters) => {
      const luminance = (rgb) => {
        const channels = rgb.match(/\d+(?:\.\d+)?/g).slice(0, 3).map((value) => {
          const s = Number(value) / 255;
          return s <= .04045 ? s / 12.92 : ((s + .055) / 1.055) ** 2.4;
        });
        return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2];
      };
      return letters.map((el) => {
        const color = luminance(getComputedStyle(el).color);
        const background = luminance(getComputedStyle(el.closest(".choice")).backgroundColor);
        return (Math.max(color, background) + .05) / (Math.min(color, background) + .05);
      });
    });
    assert.equal(ratios.length, 2);
    assert.ok(ratios.every((r) => r >= 4.5), scheme + " correction letter contrast: " + ratios.join(", "));
  }
  await page.emulateMedia({ colorScheme: "dark" });
  await page.locator("#next").click();
  await page.locator(".score-box").waitFor();
  assert.equal(await page.locator(".result-topics .theme-row").count(), 1);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), "Results fit 320px");
  await page.locator("#only-wrong").check();
  assert.equal(await page.locator(".review-item:visible").count(), 1);
  assert.ok((await page.locator(".review-item .report a").getAttribute("href")).includes("a15"));
  await page.locator('.score-box a[href*="retake="]').click();
  await page.locator("#q-text").waitFor();
  assert.deepEqual((await progress(page)).session.items.map((it) => it.fallback.id), ["a15"]);
  await page.locator("#quit").click();
  await page.locator(".hero").waitFor();
  // Narrow mobile + dark theme + larger text on actual rendered app.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.evaluate(() => { location.hash = "#/reglages"; });
  await page.locator("#text-size").waitFor();
  await page.locator('label.chip').filter({ has: page.locator('input[name="text-size"][value="large"]') }).click();
  assert.equal(await page.locator("html").getAttribute("data-text-size"), "large");
  await page.reload();
  await page.locator("#text-size").waitFor();
  assert.equal(await page.locator("html").getAttribute("data-text-size"), "large");
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  const backup = await page.evaluate(async () => (await import("/assets/js/store.js")).exportProgress());
  const beforeImport = await progress(page);
  await page.locator("#import-progress").setInputFiles({ name: "bad.json", mimeType: "application/json", buffer: Buffer.from('{"version":99}') });
  await page.locator("#backup-status").filter({ hasText: /Invalid backup/ }).waitFor();
  assert.deepEqual(await progress(page), beforeImport);
  await page.locator("#import-progress").setInputFiles({ name: "valid.json", mimeType: "application/json", buffer: Buffer.from(backup) });
  await page.locator("#backup-status").filter({ hasText: /Progress imported/ }).waitFor();
  const afterImport = await progress(page);
  assert.deepEqual(afterImport.answers, beforeImport.answers);
  assert.deepEqual(afterImport.history, beforeImport.history);
  assert.equal(afterImport.session, null);
  const home = page.locator('[data-nav="home"]');
  await home.click();
  await page.locator(".hero h1").waitFor();
  assert.equal(await page.locator(".hero h1").evaluate((h) => getComputedStyle(h).outlineStyle), "none");
  assert.equal(await page.locator(".hero h1").evaluate((h) => getComputedStyle(h).textDecorationLine), "none");
  const trainNav = page.locator('[data-nav="train"]');
  await trainNav.focus();
  await page.keyboard.press("Enter");
  await page.locator("#train-form").waitFor();
  const heading = page.locator("main h1");
  assert.ok(await heading.evaluate((h) => h === document.activeElement));
  assert.equal(await heading.evaluate((h) => getComputedStyle(h).outlineStyle), "none");
  assert.equal(await heading.evaluate((h) => getComputedStyle(h).textDecorationLine), "underline");
  assert.deepEqual(errors, []);
  console.log("TrackRules browser: training/reload, exam navigation/language/reload/background and abandonment OK");
} finally {
  await browser?.close();
  await new Promise((ok) => server.close(ok));
}
