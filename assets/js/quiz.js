// Moteur de quiz : tirage des questions, mélange des réponses, correction.
import { shuffle } from "./util.js";
import { dataFile } from "./i18n.js";
import { answerOf, clearInvalidSession, putSession, savedSession, reload, reviewInfo, reviewOrder } from "./store.js";
import { adapt } from "./prefs.js";

export const EXAM = { size: 20, seconds: 30, pass: 17 };

let bank = null;
const banks = new Map(); // fichier -> questions déjà chargées

// Charge les questions de la langue courante.
export async function loadQuestions() {
  const file = dataFile("questions");
  if (!banks.has(file)) {
    const res = await fetch(file);
    banks.set(file, adapt(await res.json()));
  }
  bank = banks.get(file);
  return bank;
}

export function getBank() {
  return bank;
}

export function themeById(id) {
  return bank.themes.find((t) => t.id === id);
}

// Examen blanc : tirage uniforme, non influencé par la progression personnelle.
// Entraînement : priorité aux erreurs et rappels dus, puis aux questions inédites.
export function pick(pool, n, { mode = "train", now = Date.now() } = {}) {
  const randomized = shuffle(pool);
  if (mode === "exam") return randomized.slice(0, n);
  reload();
  const priority = (q) => reviewInfo(q.id, now).due ? 0 : answerOf(q.id)?.seen ? 2 : 1;
  randomized.sort((a, b) => {
    const pa = priority(a), pb = priority(b);
    return pa - pb || (pa === 0 ? reviewOrder(a.id, b.id, now)
      : (answerOf(a.id)?.seen ?? 0) - (answerOf(b.id)?.seen ?? 0));
  });
  const selected = randomized.slice(0, n);
  return mode === "review" ? selected : shuffle(selected);
}

// Refaire exclusivement les erreurs du dernier résultat, jamais les erreurs
// d'autres sessions. a15 peut conserver son texte FR si la session a changé de langue.
export function retakeQuestions(session, pool) {
  if (session?.status !== "completed") return [];
  const byId = new Map(pool.map((q) => [q.id, q]));
  return session.items.filter((item) => !isRight(item))
    .map((item) => byId.get(item.fallback.id) ?? (item.fallback.id === "a15" ? item.fallback : null))
    .filter(Boolean);
}

const validChoice = (i) => Number.isInteger(i) && i >= 0 && i < 4;
const validQ = (q) => q && typeof q.id === "string" && /^[a-z][a-z0-9_-]*$/i.test(q.id)
  && ["id", "q", "a", "theme", "ref", "why"].every((key) => typeof q[key] === "string")
  && Array.isArray(q.w) && q.w.length === 3 && q.w.every((w) => typeof w === "string");

function choicesOf(q, order) {
  const all = [q.a, ...q.w];
  return order.map((i) => all[i]);
}

function itemOf(fallback, order, chosen = null, timedOut = false) {
  const q = bank?.questions.find((candidate) => candidate.id === fallback.id) ?? fallback;
  return { q, fallback, order, choices: choicesOf(q, order), correct: order.indexOf(0), chosen, timedOut };
}

export const answered = (item) => item.chosen !== null || item.timedOut;
export const isActive = (session) => session?.status === "active";
const isExam = (session) => session.mode === "exam";
const MODES = ["train", "exam", "review"];

function persist(session, effects) {
  const { items, ...rest } = session;
  const snapshot = { ...rest, items: items.map(({ fallback, order, chosen, timedOut }) => ({ fallback, order, chosen, timedOut })) };
  if (!putSession(snapshot, effects)) return false;
  session.revision += 1;
  return true;
}

export function createSession({ mode, questions }) {
  if (!MODES.includes(mode) || !questions.length || questions.some((q) => !validQ(q))
    || (mode === "exam" && questions.length !== EXAM.size)) return null;
  const session = {
    v: 1,
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
    revision: 0,
    mode,
    items: questions.map((q) => itemOf(q, shuffle([0, 1, 2, 3]))),
    index: 0,
    selection: null,
    deadline: null,
    status: "active",
  };
  return persist(session, { start: true }) ? session : null;
}

export function restoreSession() {
  const s = savedSession();
  if (!s) return null;
  const valid = s.v === 1 && typeof s.id === "string" && Number.isInteger(s.revision) && s.revision > 0
    && MODES.includes(s.mode) && ["active", "completed", "abandoned"].includes(s.status)
    && Array.isArray(s.items) && s.items.length > 0 && (s.mode !== "exam" || s.items.length === EXAM.size)
    && Number.isInteger(s.index) && s.index >= 0 && s.index < s.items.length
    && (s.selection === null || (s.mode === "exam" && validChoice(s.selection)))
    && (s.deadline === null || (s.mode === "exam" && Number.isFinite(s.deadline) && s.deadline > 0))
    && s.items.every((it) => validQ(it?.fallback) && Array.isArray(it.order) && it.order.length === 4
      && it.order.every(validChoice) && new Set(it.order).size === 4
      && (it.chosen === null || validChoice(it.chosen)) && typeof it.timedOut === "boolean"
      && (!it.timedOut || (s.mode === "exam" && it.chosen === null)))
    && new Set(s.items.map((it) => it.fallback.id)).size === s.items.length
    && s.items.every((it, i) => i < s.index ? answered(it) : i === s.index || !answered(it))
    && (s.status !== "completed" || s.items.every(answered));
  if (!valid) {
    clearInvalidSession(s);
    return null;
  }
  return { ...s, items: s.items.map((it) => itemOf(it.fallback, it.order, it.chosen, it.timedOut)) };
}

// Seuls les textes changent : identifiants, ordre, choix et échéance restent identiques.
export function translateSession(session) {
  if (!session) return;
  const byId = new Map(bank.questions.map((q) => [q.id, q]));
  for (const item of session.items) {
    item.q = byId.get(item.fallback.id) ?? item.fallback;
    item.choices = choicesOf(item.q, item.order);
  }
}

export function openDeadline(session, now = Date.now()) {
  if (!isActive(session) || !isExam(session) || answered(session.items[session.index])) return false;
  if (session.deadline !== null) return true;
  session.deadline = now + EXAM.seconds * 1000;
  return persist(session);
}

export function selectAnswer(session, choiceIndex, now = Date.now()) {
  if (!isActive(session) || !isExam(session) || !validChoice(choiceIndex)
    || answered(session.items[session.index]) || session.deadline === null || now >= session.deadline) return false;
  session.selection = choiceIndex;
  return persist(session);
}

export function answer(session, choiceIndex, now = Date.now()) {
  const item = session.items[session.index];
  if (!isActive(session) || answered(item)) return false;
  if (isExam(session)) {
    if (session.deadline === null) return false;
    if (now >= session.deadline) item.timedOut = true;
    else if (choiceIndex !== null && validChoice(choiceIndex) && choiceIndex === session.selection) item.chosen = choiceIndex;
    else return false;
    session.selection = null;
    session.deadline = null;
    // Un examen abandonné ne compte pas non plus dans les statistiques par question.
    return persist(session);
  }
  if (!validChoice(choiceIndex)) return false;
  item.chosen = choiceIndex;
  return persist(session, { answers: [[item.fallback.id, isRight(item)]] });
}

export function isRight(item) {
  return !item.timedOut && item.chosen !== null && item.chosen === item.correct;
}

export function score(session) {
  return session.items.filter(isRight).length;
}

export function advance(session) {
  if (!isActive(session) || !answered(session.items[session.index]) || session.index + 1 >= session.items.length) return false;
  session.index += 1;
  return persist(session);
}

export function finish(session) {
  if (!isActive(session) || !session.items.every(answered)) return false;
  session.status = "completed";
  return persist(session, {
    history: { mode: session.mode, score: score(session), total: session.items.length },
    answers: isExam(session) ? session.items.map((item) => [item.fallback.id, isRight(item)]) : [],
  });
}

export function abandon(session) {
  if (!isActive(session)) return false;
  session.status = "abandoned";
  session.selection = null;
  session.deadline = null;
  return persist(session);
}
