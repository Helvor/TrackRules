// Progression et session enregistrées ensemble dans le navigateur, rien n'est envoyé ailleurs.
export const PROGRESS_KEY = "rookierules:v3";
const LEGACY_V2 = "rookierules:v2";
const LEGACY_V1 = "rookierules:v1";
const DAY = 24 * 60 * 60 * 1000;
const INTERVALS = [1, 3, 7, 14, 30].map((days) => days * DAY);
const count = (n) => Number.isSafeInteger(n) && n >= 0;
const timestamp = (n) => count(n) && n <= 8_640_000_000_000_000;
const own = (value, key) => Object.hasOwn(value, key);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const normalized = (a) => {
  // Les compteurs v1/v2 restent intacts ; aucune maîtrise n'est supposée.
  const streak = a.last === true
    ? (count(a.streak) ? Math.min(a.streak, INTERVALS.length, a.right) : 1)
    : 0;
  const ts = timestamp(a.ts) ? a.ts : 0;
  const dueAt = a.last === false ? ts
    : timestamp(a.dueAt) ? a.dueAt : ts ? ts + INTERVALS[Math.max(0, streak - 1)] : 0;
  return { ...a, ts, streak, dueAt };
};
const empty = () => ({ answers: {}, history: [], session: null });

function decode(raw) {
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === "object") return {
      answers: record(data.answers) ? Object.fromEntries(Object.entries(data.answers).filter(([, a]) => record(a)).map(([id, a]) => [id, normalized(a)])) : {},
      history: Array.isArray(data.history) ? data.history : [],
      session: data.session ?? null,
    };
  } catch {
    // stockage corrompu
  }
  return empty();
}

function load() {
  try {
    const current = localStorage.getItem(PROGRESS_KEY);
    if (current !== null) return decode(current);
    // Migration unique : v2 conserve sa session, v1 ne connaissait pas les sessions.
    // Ne jamais réécrire les anciennes clés, même si un ancien onglet est ouvert.
    const v2 = localStorage.getItem(LEGACY_V2);
    const migrated = v2 !== null ? decode(v2) : { ...decode(localStorage.getItem(LEGACY_V1)), session: null };
    const concurrent = localStorage.getItem(PROGRESS_KEY);
    if (concurrent !== null) return decode(concurrent);
    try { localStorage.setItem(PROGRESS_KEY, JSON.stringify(migrated)); } catch {}
    return migrated;
  } catch {
    return empty();
  }
}

let state = load();
let volatile = false;

export function reload() {
  if (!volatile) state = load();
}

function save() {
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(state));
    volatile = false;
  } catch {
    // Si le navigateur refuse l'écriture, la session continue dans cet onglet seulement.
    volatile = true;
  }
}

function addAnswer(qid, correct, ts) {
  const a = state.answers[qid] || { seen: 0, right: 0, last: null, streak: 0, dueAt: 0 };
  // Une répétition immédiate correcte ne gonfle pas la maîtrise et ne décale
  // pas l'échéance : seule une réponse à échéance (ou après une erreur) compte.
  if (!correct) {
    a.streak = 0;
    a.dueAt = ts;
  } else if (a.last !== true || a.dueAt <= ts) {
    a.streak = Math.min(INTERVALS.length, a.streak + 1);
    a.dueAt = ts + INTERVALS[a.streak - 1];
  }
  a.seen += 1;
  if (correct) a.right += 1;
  a.last = correct;
  a.ts = ts;
  state.answers[qid] = a;
}

export function savedSession() {
  reload();
  return state.session;
}

// Un seul enregistrement contient le nouvel état et ses effets statistiques.
export function putSession(snapshot, { start = false, answers = [], history = null } = {}) {
  reload();
  const old = state.session;
  if (start ? old?.status === "active"
    : old?.id !== snapshot.id || old?.revision !== snapshot.revision || old?.status !== "active") return false;
  state.session = { ...snapshot, revision: snapshot.revision + 1 };
  const ts = Date.now();
  for (const [qid, correct] of answers) addAnswer(qid, correct, ts);
  if (history) {
    state.history.push({ ...history, status: "completed", sessionId: snapshot.id, ts });
    state.history = state.history.slice(-100);
  }
  save();
  return true;
}

export function clearInvalidSession(snapshot) {
  reload();
  if (JSON.stringify(state.session) !== JSON.stringify(snapshot)) return;
  state.session = null;
  save();
}

export function answerOf(qid) {
  return own(state.answers, qid) ? state.answers[qid] : undefined;
}

export function reviewInfo(qid, now = Date.now()) {
  const a = answerOf(qid);
  if (!a || !a.seen) return { due: false, mastered: false, streak: 0, dueAt: null, errors: 0, missed: false };
  return {
    due: a.last === false || a.dueAt <= now,
    mastered: a.last === true && a.streak >= 3,
    streak: a.streak,
    dueAt: a.dueAt,
    errors: Math.max(0, a.seen - a.right),
    missed: a.last === false,
  };
}

// Les erreurs fréquentes et toujours non corrigées passent en premier, suivies
// des rappels arrivés à échéance. Les questions jamais vues restent distinctes.
export function reviewOrder(a, b, now = Date.now()) {
  const x = reviewInfo(a, now), y = reviewInfo(b, now);
  return Number(y.missed) - Number(x.missed) || y.errors - x.errors || (x.dueAt ?? 0) - (y.dueAt ?? 0);
}

export function toReview(now = Date.now()) {
  reload();
  return Object.keys(state.answers).filter((id) => reviewInfo(id, now).due).sort((a, b) => reviewOrder(a, b, now));
}

export function summary(questions, examSize, now = Date.now()) {
  reload();
  let seen = 0;
  let right = 0;
  let total = 0;
  let mastered = 0;
  let due = 0;
  for (const q of questions) {
    const a = answerOf(q.id);
    if (!a?.seen) continue;
    seen += 1;
    right += a.right;
    total += a.seen;
    const review = reviewInfo(q.id, now);
    if (review.mastered) mastered += 1;
    if (review.due) due += 1;
  }
  // Les anciennes versions pouvaient inscrire un examen abandonné, tronqué avant la fin.
  const exams = state.history.filter((h) => h.mode === "exam" && h.total === examSize
    && (h.status === undefined || h.status === "completed")
    && Number.isInteger(h.score) && h.score >= 0 && h.score <= examSize);
  const best = exams.reduce((m, h) => Math.max(m, h.score), 0);
  return {
    seen, coverage: questions.length ? Math.round(seen / questions.length * 100) : 0,
    rate: total ? Math.round((right / total) * 100) : null,
    mastered, due, mastery: questions.length ? Math.round(mastered / questions.length * 100) : 0,
    exams: exams.length, best,
  };
}

export function themeRate(questions) {
  const { rate } = summary(questions);
  return rate === null ? null : rate / 100;
}

const FORMAT = "TrackRules-progress";
const SCHEMA = 1;
const MAX_SIZE = 200_000;
const MAX_ATTEMPTS = 1_000_000_000;
const fail = () => { throw new Error("Invalid TrackRules progress"); };
const allowedKeys = (object, keys) => Object.keys(object).every((key) => keys.includes(key));

// Exporter uniquement les statistiques : jamais la session ni les réglages.
export function exportProgress() {
  reload();
  return JSON.stringify({ format: FORMAT, version: SCHEMA, answers: state.answers, history: state.history }, null, 2);
}

function validateProgress(data, validIds, examSize) {
  if (!record(data) || data.format !== FORMAT || data.version !== SCHEMA
    || !allowedKeys(data, ["format", "version", "answers", "history"])
    || !record(data.answers) || !Array.isArray(data.history) || data.history.length > 100) fail();
  // a15 appartient exclusivement à la banque FR officielle, mais son historique
  // reste valable si l'utilisateur importe un fichier en anglais.
  const ids = new Set([...validIds, "a15"]);
  const answers = {};
  for (const [id, a] of Object.entries(data.answers)) {
    if (!ids.has(id) || !/^[a-z][a-z0-9_-]*$/i.test(id) || !record(a)
      || !allowedKeys(a, ["seen", "right", "last", "ts", "streak", "dueAt"])
      || !count(a.seen) || a.seen < 1 || a.seen > MAX_ATTEMPTS || !count(a.right) || a.right > a.seen
      || typeof a.last !== "boolean" || (a.last ? a.right < 1 : a.right === a.seen)
      || !timestamp(a.ts) || !count(a.streak) || a.streak > Math.min(a.right, INTERVALS.length)
      || (a.last ? a.streak < 1 : a.streak !== 0)
      || !timestamp(a.dueAt) || (a.last === false && a.dueAt !== a.ts)
      || (a.last && a.dueAt > a.ts + INTERVALS.at(-1))) fail();
    // Copie explicite : aucune propriété arbitraire ou clé prototype.
    answers[id] = { seen: a.seen, right: a.right, last: a.last, ts: a.ts, streak: a.streak, dueAt: a.dueAt };
  }
  const sessionIds = new Set();
  const history = data.history.map((h) => {
    if (!record(h) || !allowedKeys(h, ["mode", "score", "total", "ts", "status", "sessionId"])
      || !["train", "exam", "review"].includes(h.mode) || !count(h.score)
      || !count(h.total) || !h.total || h.total > ids.size || h.score > h.total
      || (h.mode === "exam" && h.total > examSize)
      || (own(h, "status") && h.status !== "completed")
      || (h.mode === "exam" && h.status === "completed" && h.total !== examSize)
      || (own(h, "ts") && !timestamp(h.ts))
      || (own(h, "sessionId") && (typeof h.sessionId !== "string" || !/^[\w.-]{1,128}$/.test(h.sessionId)))) fail();
    if (own(h, "sessionId")) {
      if (sessionIds.has(h.sessionId)) fail();
      sessionIds.add(h.sessionId);
    }
    return { ...h };
  });
  return { format: FORMAT, version: SCHEMA, answers, history };
}

export function parseProgress(raw, validIds, examSize) {
  if (typeof raw !== "string" || raw.length > MAX_SIZE) fail();
  return validateProgress(JSON.parse(raw), validIds, examSize);
}

// L'appelant doit faire confirmer le remplacement et présenter le snapshot
// obtenu AVANT la confirmation. Si un autre onglet a changé entre-temps,
// ou si une session est en cours, ne rien écraser.
export function importProgress(data, expectedSnapshot, validIds, examSize) {
  reload();
  if (state.session?.status === "active" || JSON.stringify(state) !== expectedSnapshot) return false;
  let imported;
  try {
    imported = validateProgress(data, validIds, examSize);
  } catch {
    return false;
  }
  const next = { answers: imported.answers, history: imported.history, session: null };
  try {
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(next));
    state = next;
    volatile = false;
    return true;
  } catch {
    return false;
  }
}

export function resetSnapshot() {
  reload();
  return JSON.stringify(state);
}

export function reset(expectedSnapshot) {
  reload();
  if (JSON.stringify(state) !== expectedSnapshot) return false;
  state = empty();
  save();
  return true;
}
