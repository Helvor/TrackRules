import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const memory = new Map();
globalThis.localStorage = {
  getItem: (key) => memory.get(key) ?? null,
  setItem: (key, value) => memory.set(key, value),
};
globalThis.location = { search: "" };
globalThis.fetch = async (path) => ({
  json: async () => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8")),
});
const store = await import("../assets/js/store.js");
const quiz = await import("../assets/js/quiz.js");
const { setLang } = await import("../assets/js/i18n.js");
const { EXAM } = quiz;
const state = () => JSON.parse(memory.get(store.PROGRESS_KEY));

async function setup() {
  memory.clear();
  store.reload();
  setLang("fr");
  return (await quiz.loadQuestions()).questions;
}

test("training restores the original order and progress and counts a reply only once", async () => {
  const questions = (await setup()).slice(0, 2);
  let s = quiz.createSession({ mode: "train", questions });
  const firstOrder = s.items[0].order.slice();
  assert.equal(quiz.createSession({ mode: "review", questions }), null);
  const stale = quiz.restoreSession();
  assert.equal(quiz.answer(s, s.items[0].correct), true);
  assert.equal(quiz.answer(stale, stale.items[0].correct), false);
  s = quiz.restoreSession();
  assert.deepEqual(s.items[0].order, firstOrder);
  assert.equal(s.index, 0);
  assert.equal(store.answerOf(questions[0].id).seen, 1);
  assert.equal(quiz.advance(s), true);
  s = quiz.restoreSession();
  assert.equal(s.index, 1);
  assert.equal(quiz.finish(s), false);
  assert.equal(quiz.answer(s, s.items[1].correct), true);
  assert.equal(quiz.finish(s), true);
  assert.equal(quiz.finish(s), false);
  assert.equal(quiz.restoreSession().status, "completed");
  assert.equal(state().history.length, 1);
  assert.equal(state().history[0].score, 2);
});

test("exam selection survives language and reload; unconfirmed reply is wrong at the deadline", async () => {
  const all = await setup();
  const a15 = all.find((q) => q.id === "a15");
  const questions = [a15, ...all.filter((q) => q.id !== "a15").slice(0, EXAM.size - 1)];
  let s = quiz.createSession({ mode: "exam", questions });
  const from = 1000;
  assert.equal(quiz.openDeadline(s, from), true);
  const deadline = from + EXAM.seconds * 1000;
  assert.equal(quiz.selectAnswer(s, s.items[0].correct, from + 10), true);
  const savedOrder = s.items[0].order.slice();
  setLang("en");
  await quiz.loadQuestions();
  quiz.translateSession(s);
  s = quiz.restoreSession();
  assert.equal(s.items[0].q.q, a15.q);
  assert.deepEqual(s.items[0].order, savedOrder);
  assert.equal(s.selection, s.items[0].correct);
  assert.equal(quiz.openDeadline(s, from + 100), true);
  assert.equal(s.deadline, deadline);
  assert.equal(quiz.selectAnswer(s, s.items[0].correct, deadline), false);
  assert.equal(quiz.answer(s, s.selection, deadline), true);
  assert.equal(s.items[0].timedOut, true);
  assert.equal(s.items[0].chosen, null);
  assert.equal(quiz.isRight(s.items[0]), false);
  assert.equal(store.answerOf(a15.id), undefined);
  assert.equal(quiz.advance(s), true);
  assert.equal(quiz.restoreSession().deadline, null);
  assert.equal(quiz.abandon(s), true);
  assert.equal(quiz.restoreSession().status, "abandoned");
  assert.equal(state().history.length, 0);
  assert.equal(Object.keys(state().answers).length, 0);
  assert.equal(store.summary(all, EXAM.size).exams, 0);
});

test("only completed exams count; completion affects scores and revision exactly once", async () => {
  const all = await setup();
  const qs = all.slice(0, EXAM.size);
  memory.set(store.PROGRESS_KEY, JSON.stringify({
    history: [{ mode: "exam", score: 19, total: 19 }, { mode: "exam", score: 9, total: EXAM.size }],
    answers: { [qs[0].id]: { seen: 1, right: 1, last: true } },
  }));
  let s = quiz.createSession({ mode: "exam", questions: qs });
  assert.equal(store.summary(all, EXAM.size).best, 9);
  assert.equal(store.summary(all, EXAM.size).exams, 1);
  for (let i = 0; i < EXAM.size; i++) {
    assert.equal(quiz.openDeadline(s, 1000), true);
    assert.equal(quiz.selectAnswer(s, s.items[i].correct, 1001), true);
    assert.equal(quiz.answer(s, s.selection, 1002), true);
    if (i < EXAM.size - 1) assert.equal(quiz.advance(s), true);
  }
  const stale = quiz.restoreSession();
  assert.equal(store.answerOf(qs[0].id).seen, 1);
  assert.equal(quiz.finish(s), true);
  assert.equal(quiz.finish(stale), false);
  s = quiz.restoreSession();
  assert.equal(s.status, "completed");
  assert.equal(store.answerOf(qs[0].id).seen, 2);
  assert.equal(store.summary(all, EXAM.size).exams, 2);
  assert.equal(store.summary(all, EXAM.size).best, EXAM.size);
});

test("corrupt saved session never discards legacy progress", async () => {
  const all = await setup();
  const q = all[0];
  memory.set(store.PROGRESS_KEY, JSON.stringify({
    history: [{ mode: "train", score: 1, total: 1 }],
    answers: { [q.id]: { seen: 1, right: 1, last: true } },
    session: { v: 1, id: "broken", revision: 1, status: "active", items: [] },
  }));
  assert.equal(quiz.restoreSession(), null);
  assert.equal(state().history.length, 1);
  assert.equal(store.answerOf(q.id).seen, 1);
  assert.equal(Boolean(quiz.createSession({ mode: "train", questions: [q] })), true);
});

test("one-time legacy migration protects sessions and keeps historical scores", async () => {
  const all = await setup();
  const legacy = { history: [{ mode: "exam", score: 18, total: EXAM.size }, { mode: "exam", score: 19, total: 19 }],
    answers: { [all[0].id]: { seen: 1, right: 1, last: true } } };
  memory.clear();
  memory.set("rookierules:v1", JSON.stringify(legacy));
  store.reload();
  const s = quiz.createSession({ mode: "exam", questions: all.slice(0, EXAM.size) });
  memory.set("rookierules:v1", JSON.stringify({ answers: {}, history: [] }));
  store.reload();
  assert.equal(quiz.restoreSession().id, s.id);
  assert.equal(store.summary(all, EXAM.size).best, 18);
  assert.equal(store.answerOf(all[0].id).seen, 1);
  assert.deepEqual(JSON.parse(memory.get("rookierules:v1")), { answers: {}, history: [] });
});

test("a stale reset cannot delete a new exam", async () => {
  const all = await setup();
  const confirmation = store.resetSnapshot();
  const s = quiz.createSession({ mode: "exam", questions: all.slice(0, EXAM.size) });
  assert.equal(store.reset(confirmation), false);
  assert.equal(quiz.restoreSession().id, s.id);
  assert.equal(store.reset(store.resetSnapshot()), true);
  assert.equal(quiz.restoreSession(), null);
});
