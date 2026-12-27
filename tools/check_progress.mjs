import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const memory = new Map();
let denied = false;
globalThis.localStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => { if (denied) throw Error("Storage blocked"); memory.set(key, value); },
};
globalThis.location = { search: "" };
globalThis.fetch = async (path) => ({
  json: async () => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8")),
});
const store = await import("../assets/js/store.js");
const quiz = await import("../assets/js/quiz.js");
const { setLang } = await import("../assets/js/i18n.js");
const { EXAM } = quiz;
const DAY = 86_400_000;
const now = 1_800_000_000_000;
const saved = () => JSON.parse(memory.get(store.PROGRESS_KEY));
const ids = (qs) => qs.map((q) => q.id);

async function setup() {
  memory.clear();
  denied = false;
  store.reload();
  setLang("fr");
  return (await quiz.loadQuestions()).questions;
}
function at(ts, fn) {
  const previous = Date.now;
  Date.now = () => ts;
  try { return fn(); }
  finally { Date.now = previous; }
}
function attempt(question, right, ts) {
  return at(ts, () => {
    const s = quiz.createSession({ mode: "train", questions: [question] });
    const correct = s.items[0].correct;
    assert.equal(quiz.answer(s, right ? correct : (correct + 1) % 4), true);
    assert.equal(quiz.finish(s), true);
    return s;
  });
}

test("v2 migration preserves exact active exam session, historical counts and old-tab isolation", async () => {
  const all = await setup();
  attempt(all[0], true, now);
  const exam = quiz.createSession({ mode: "exam", questions: all.slice(0, EXAM.size) });
  assert.equal(quiz.openDeadline(exam, now), true);
  assert.equal(quiz.selectAnswer(exam, exam.items[0].correct, now + 10), true);
  const legacy = saved();
  delete legacy.answers[all[0].id].streak;
  delete legacy.answers[all[0].id].dueAt;
  memory.delete(store.PROGRESS_KEY);
  memory.set("rookierules:v2", JSON.stringify(legacy));
  store.reload();
  assert.deepEqual(saved().session, legacy.session);
  assert.deepEqual(saved().history, legacy.history);
  assert.equal(saved().answers[all[0].id].seen, 1);
  assert.equal(saved().answers[all[0].id].streak, 1);
  assert.equal(saved().answers[all[0].id].dueAt, now + DAY);
  memory.set("rookierules:v2", JSON.stringify({ answers: {}, history: [], session: null }));
  store.reload();
  assert.equal(quiz.restoreSession().revision, exam.revision);
  assert.equal(quiz.restoreSession().deadline, exam.deadline);
  assert.equal(quiz.restoreSession().selection, exam.selection);
  assert.equal(store.answerOf(all[0].id).seen, 1);
});

test("mastery requires spaced successes; early retries count for accuracy but not mastery; missed items reset", async () => {
  const all = await setup();
  const q = all[0], other = all[1];
  attempt(q, true, now);
  attempt(q, true, now + 100);
  assert.equal(store.answerOf(q.id).seen, 2);
  assert.equal(store.reviewInfo(q.id, now + 100).streak, 1);
  assert.equal(store.reviewInfo(q.id, now + 100).dueAt, now + DAY);
  assert.equal(store.reviewInfo(q.id, now + DAY).due, true);
  attempt(q, true, now + DAY);
  assert.equal(store.reviewInfo(q.id, now + DAY).streak, 2);
  assert.equal(store.reviewInfo(q.id, now + DAY).dueAt, now + 4 * DAY);
  attempt(q, true, now + 4 * DAY);
  assert.equal(store.reviewInfo(q.id, now + 4 * DAY).mastered, true);
  assert.equal(store.reviewInfo(q.id, now + 11 * DAY).due, true);
  assert.equal(store.reviewInfo(q.id, now + 11 * DAY).mastered, true);
  const s = store.summary([q, other], EXAM.size, now + 4 * DAY);
  assert.deepEqual([s.coverage, s.rate, s.mastered, s.mastery, s.due], [50, 100, 1, 50, 0]);
  attempt(q, false, now + 4 * DAY + 1);
  assert.equal(store.reviewInfo(q.id, now + 4 * DAY + 1).mastered, false);
  assert.equal(store.reviewInfo(q.id, now + 4 * DAY + 1).due, true);
  assert.equal(store.reviewInfo(q.id, now + 4 * DAY + 1).streak, 0);
  assert.equal(store.summary([q, other], EXAM.size, now + 4 * DAY + 1).rate, 80);
});

test("adaptive training prioritizes frequent mistakes and overdue; exam draw ignores progress", async () => {
  const all = await setup();
  const [a, b, c, d] = all;
  attempt(a, false, now);
  attempt(a, false, now + 10);
  attempt(b, false, now);
  attempt(c, true, now - 2 * DAY);
  assert.deepEqual(store.toReview(now + 100), [a.id, b.id, c.id]);
  assert.equal(quiz.pick([d, b, c, a], 1, { now: now + 100 })[0].id, a.id);
  assert.deepEqual(new Set(ids(quiz.pick([d, b, c, a], 3, { now: now + 100 }))), new Set([a.id, b.id, c.id]));
  assert.deepEqual(ids(quiz.pick([c, b, a], 3, { mode: "review", now: now + 100 })), [a.id, b.id, c.id]);
  const crypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  // For a four-item pool, 11 gives modulo 4/3/2 = 3/2/1.
  Object.defineProperty(globalThis, "crypto", { configurable: true, value: { getRandomValues: (b) => { b[0] = 11; return b; } } });
  try { assert.equal(quiz.pick([d, b, c, a], 1, { mode: "exam", now: now + 100 })[0].id, d.id); }
  finally {
    if (crypto) Object.defineProperty(globalThis, "crypto", crypto);
    else delete globalThis.crypto;
  }
});

test("retake targets only completed-series errors including an intentionally unavailable a15 fallback", async () => {
  const all = await setup();
  attempt(all[0], false, now);
  const a15 = all.find((q) => q.id === "a15");
  const pool = [all[1], a15];
  const s = quiz.createSession({ mode: "train", questions: pool });
  assert.deepEqual(quiz.retakeQuestions(s, all), []);
  assert.equal(quiz.answer(s, s.items[0].correct), true);
  assert.equal(quiz.advance(s), true);
  assert.equal(quiz.answer(s, (s.items[1].correct + 1) % 4), true);
  assert.equal(quiz.finish(s), true);
  assert.deepEqual(ids(quiz.retakeQuestions(s, all)), ["a15"]);
  assert.deepEqual(ids(quiz.retakeQuestions(s, all.filter((q) => q.id !== "a15"))), ["a15"]);
});

test("progress import rejects invalid schema, unknown IDs, corrupt counters, sessions and stale confirmation", async () => {
  const all = await setup();
  const a15 = all.find((q) => q.id === "a15");
  attempt(a15, false, now);
  const enIds = ids(all.filter((q) => q.id !== "a15"));
  const raw = store.exportProgress();
  const valid = store.parseProgress(raw, enIds, EXAM.size);
  assert.ok(valid.answers.a15);
  assert.equal(Object.hasOwn(valid, "session"), false);
  for (const bad of [
    { ...valid, version: 99 },
    { ...valid, session: {} },
    { ...valid, answers: { unknown: valid.answers.a15 } },
    { ...valid, answers: { a15: { ...valid.answers.a15, seen: -1 } } },
    { ...valid, answers: { a15: { ...valid.answers.a15, right: 2 } } },
    { ...valid, answers: { a15: { ...valid.answers.a15, streak: 3 } } },
    { ...valid, history: [{ mode: "exam", score: 19, total: 19, status: "completed" }] },
    JSON.parse('{"format":"TrackRules-progress","version":1,"answers":{"__proto__":{}},"history":[]}'),
  ]) {
    assert.throws(() => store.parseProgress(JSON.stringify(bad), enIds, EXAM.size));
  }
  assert.throws(() => store.parseProgress(" ".repeat(200001), enIds, EXAM.size));
  const snapshot = store.resetSnapshot();
  const s = quiz.createSession({ mode: "exam", questions: all.slice(0, EXAM.size) });
  assert.equal(store.importProgress(valid, snapshot, enIds, EXAM.size), false);
  assert.equal(store.importProgress(valid, store.resetSnapshot(), enIds, EXAM.size), false);
  assert.equal(quiz.restoreSession().revision, s.revision);
  assert.equal(quiz.abandon(s), true);
  assert.equal(store.importProgress(valid, snapshot, enIds, EXAM.size), false);
  const safeSnapshot = store.resetSnapshot();
  denied = true;
  assert.equal(store.importProgress(valid, safeSnapshot, enIds, EXAM.size), false);
  denied = false;
  assert.equal(store.resetSnapshot(), safeSnapshot);
  assert.equal(store.importProgress(valid, safeSnapshot, enIds, EXAM.size), true);
  assert.equal(saved().session, null);
  assert.deepEqual(store.parseProgress(store.exportProgress(), enIds, EXAM.size), valid);
});

test("legacy exports round-trip even without timestamps or completion flags", async () => {
  const all = await setup();
  memory.delete(store.PROGRESS_KEY);
  memory.set("rookierules:v2", JSON.stringify({
    answers: { [all[0].id]: { seen: 3, right: 2, last: true } },
    history: [{ mode: "exam", score: 9, total: 20 }, { mode: "exam", score: 19, total: 19 }],
    session: null,
  }));
  store.reload();
  const data = store.parseProgress(store.exportProgress(), ids(all), EXAM.size);
  assert.equal(data.answers[all[0].id].ts, 0);
  assert.equal(data.answers[all[0].id].streak, 1);
  assert.equal(data.answers[all[0].id].seen, 3);
  assert.equal(store.reviewInfo(all[0].id).due, true);
  assert.equal(store.importProgress(data, store.resetSnapshot(), ids(all), EXAM.size), true);
  assert.equal(store.summary(all, EXAM.size).exams, 1);
  assert.equal(store.summary(all, EXAM.size).best, 9);
  assert.equal(saved().history.length, 2);
});
