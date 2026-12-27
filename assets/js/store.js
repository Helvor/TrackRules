// Progression et session enregistrées ensemble dans le navigateur, rien n'est envoyé ailleurs.
export const PROGRESS_KEY = "rookierules:v2";
const LEGACY_KEY = "rookierules:v1";
const empty = () => ({ answers: {}, history: [], session: null });

function decode(raw) {
  try {
    const data = JSON.parse(raw);
    if (data && typeof data === "object") return {
      answers: data.answers && typeof data.answers === "object" ? data.answers : {},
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
    // Migration unique. Ne jamais réécrire v1 : un ancien onglet peut encore
    // l'utiliser, mais ne peut plus écraser une session de la nouvelle version.
    const migrated = { ...decode(localStorage.getItem(LEGACY_KEY)), session: null };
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
  const a = state.answers[qid] || { seen: 0, right: 0, last: null };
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
  return state.answers[qid];
}

// Questions dont la dernière réponse était fausse.
export function toReview() {
  return Object.entries(state.answers).filter(([, a]) => a.last === false).map(([id]) => id);
}

export function summary(questions, examSize) {
  let seen = 0;
  let right = 0;
  let total = 0;
  for (const q of questions) {
    const a = state.answers[q.id];
    if (!a) continue;
    seen += 1;
    right += a.right;
    total += a.seen;
  }
  // Les anciennes versions pouvaient inscrire un examen abandonné, tronqué avant la fin.
  const exams = state.history.filter((h) => h.mode === "exam" && h.total === examSize
    && (h.status === undefined || h.status === "completed")
    && Number.isInteger(h.score) && h.score >= 0 && h.score <= examSize);
  const best = exams.reduce((m, h) => Math.max(m, h.score), 0);
  return { seen, rate: total ? Math.round((right / total) * 100) : null, exams: exams.length, best };
}

export function themeRate(questions) {
  let right = 0;
  let total = 0;
  for (const q of questions) {
    const a = state.answers[q.id];
    if (a) {
      right += a.right;
      total += a.seen;
    }
  }
  return total ? right / total : null;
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
