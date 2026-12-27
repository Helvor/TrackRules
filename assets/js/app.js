// Track Rules : routeur et vues de l'application.
import { esc, norm, parseHash } from "./util.js";
import { feminize, masculinize } from "./ecriture.js";
import * as store from "./store.js";
import * as prefs from "./prefs.js";
import { getLang, setLang, t, translatePage } from "./i18n.js";
import {
  EXAM, abandon, advance, answer, answered, createSession, finish, getBank, isActive, isRight,
  loadQuestions, openDeadline, pick, restoreSession, score, selectAnswer, themeById, translateSession, retakeQuestions,
} from "./quiz.js";
import {
  PARTS, chapterLabel, findById, getRules, loadRules, refLabel, renderChapter, renderFragment, resolve, search, matchingRanges, queryTerms, translatedAnchor,
} from "./rules.js";

const app = document.getElementById("app");
let session = null; // quiz en cours
let timer = null;
let renderedChapter = null;

// ---------- Routeur ----------

const routes = {
  "": viewHome,
  entrainement: viewTrainSetup,
  examen: viewExamIntro,
  quiz: viewQuiz,
  resultats: viewResults,
  regles: viewRules,
  revisions: viewReview,
  "a-propos": viewAbout,
  reglages: viewSettings,
};

const NAV = { "": "home", entrainement: "train", examen: "exam", regles: "rules", revisions: "review", reglages: "settings" };

function route() {
  // Retirer le focus avant de remplacer le champ (notamment après une
  // recherche : Safari doit pouvoir fermer son clavier normalement).
  blurSearchInput();
  let { parts, params } = parseHash();
  let name = parts[0] ?? "";
  const locked = isActive(session) && session.mode === "exam";
  if (locked && name !== "quiz" && name !== "") {
    history.replaceState(null, "", "#/quiz");
    parts = ["quiz"];
    params = new URLSearchParams();
    name = "quiz";
  }
  syncExamNavigation();
  const view = routes[name] || viewHome;
  if (name !== "quiz") {
    stopTimer();
    document.onkeydown = null;
  }
  if (name !== "regles") renderedChapter = null;
  for (const a of document.querySelectorAll("[data-nav]")) {
    if (a.dataset.nav === NAV[name]) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  closeSheet();
  view(parts.slice(1), params);
}

function syncExamNavigation() {
  const locked = isActive(session) && session.mode === "exam";
  document.body.classList.toggle("exam-active", locked);
  document.querySelector(".brand").inert = locked;
}

function restoreAndRoute() {
  session = restoreSession();
  route();
}

document.querySelector(".skip").addEventListener("click", (e) => {
  e.preventDefault();
  app.focus();
});

function go(hash) {
  if (location.hash === hash) route();
  else location.hash = hash;
}

function setTitle(title) {
  document.title = title ? `${title} · Track Rules` : "Track Rules";
}

// Les titres reçoivent le focus pour annoncer la nouvelle page, mais
// seule une navigation clavier doit afficher un indicateur sur ce titre.
document.addEventListener("pointerdown", () => document.documentElement.classList.add("pointer-nav"), true);
document.addEventListener("keydown", (e) => {
  if (!e.metaKey && !e.ctrlKey && !e.altKey) document.documentElement.classList.remove("pointer-nav");
}, true);

function focusMain() {
  window.scrollTo(0, 0);
  const heading = app.querySelector("h1, h2, .quiz[tabindex]");
  const target = heading || app;
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
}

// Sur iOS, le clavier déplace/redimensionne le viewport visuel alors que le
// viewport de mise en page (et donc le sticky) peut rester inchangé. Pendant
// l'édition et la fermeture du clavier, laisser le header dans le flux normal.
// Aucun verrouillage du défilement, aucune détection d'iPhone, aucun zoom forcé.
const searchSelector = "#home-q, #rules-q";
const touchLayout = matchMedia("(max-width: 760px), (pointer: coarse)");
let editingSearch = false;
let searchSettleTimer = null;
let searchSettleStart = null;
let searchViewportChanged = null;

function blurSearchInput() {
  if (!document.activeElement?.matches(searchSelector)) return;
  document.activeElement.blur();
  // Normalement focusout a déjà lancé la transition ; garder un filet de
  // sécurité au cas où le navigateur n'a pas émis cet événement.
  if (!document.activeElement?.matches(searchSelector)) finishSearchEditing();
}

function beginSearchEditing() {
  clearTimeout(searchSettleTimer);
  searchSettleStart = null;
  searchViewportChanged = null;
  editingSearch = true;
  document.body.classList.toggle("search-editing", touchLayout.matches);
}

function finishSearchEditing() {
  if (!editingSearch) return;
  editingSearch = false;
  if (!document.body.classList.contains("search-editing")) return;
  searchSettleStart = performance.now();
  searchViewportChanged = searchSettleStart;
  settleSearchHeader();
}

function settleSearchHeader() {
  if (editingSearch || searchSettleStart === null) return;
  clearTimeout(searchSettleTimer);
  const now = performance.now();
  // Laisser le temps à l'animation de fermeture de commencer, puis attendre
  // un court calme du viewport. La limite évite qu'un pan/zoom maintienne
  // l'en-tête défixé indéfiniment (même si resize/scroll continue).
  const at = Math.min(searchSettleStart + 1000,
    Math.max(searchSettleStart + 350, searchViewportChanged + 160));
  const restoreSticky = () => {
    if (editingSearch) return;
    document.body.classList.remove("search-editing");
    searchSettleStart = null;
    searchViewportChanged = null;
    searchSettleTimer = null;
  };
  if (now >= at) restoreSticky();
  else searchSettleTimer = setTimeout(restoreSticky, at - now);
}

document.addEventListener("focusin", (e) => {
  if (e.target.matches(searchSelector)) beginSearchEditing();
});
document.addEventListener("focusout", (e) => {
  if (e.target.matches(searchSelector)) finishSearchEditing();
});
// Un tap sur du texte non focalisable peut laisser l'input actif dans Safari.
// Ne pas intercepter le geste ni effacer sa valeur ; ne pas fermer le clavier
// sur un simple scroll/touchstart ou un clic à l'intérieur du formulaire.
document.addEventListener("click", (e) => {
  const input = document.activeElement;
  if (input?.matches(searchSelector) && !input.form?.contains(e.target)) blurSearchInput();
});
function onSearchViewportChange() {
  if (!editingSearch && searchSettleStart !== null) {
    searchViewportChanged = performance.now();
    settleSearchHeader();
  }
}
window.visualViewport?.addEventListener("resize", onSearchViewportChange);
window.visualViewport?.addEventListener("scroll", onSearchViewportChange);
window.addEventListener("resize", onSearchViewportChange);

// ---------- Accueil ----------

function viewHome() {
  setTitle("");
  const active = isActive(session);
  const resume = active ? `
    <div class="card" id="resume-session">
      <h1>${t(session.mode === "exam" ? "session.examActive" : "session.active")}</h1>
      <p>${t("quiz.count", { i: session.index + 1, total: session.items.length })}</p>
      ${progressBar(session.items.filter(answered).length, session.items.length)}
      ${session.mode === "exam" ? `<p>${t("session.examLock")}</p>` : ""}
      <div class="btn-row"><a class="btn primary" href="#/quiz">${t("session.resume")}</a>
        <button class="btn ghost" type="button" id="quit">${t("quiz.quit")}</button></div>
    </div>` : "";
  if (active && session.mode === "exam") {
    app.innerHTML = resume;
    document.getElementById("quit").addEventListener("click", quitSession);
    focusMain();
    return;
  }
  const bank = getBank();
  const s = store.summary(bank.questions, EXAM.size);
  const reviewIds = new Set(store.toReview());
  const review = bank.questions.filter((q) => reviewIds.has(q.id)).length;
  app.innerHTML = `
    ${resume}
    <section class="hero">
      ${active ? `<h2 class="hero-title">${t("home.title")}</h2>` : `<h1>${t("home.title")}</h1>`}
      <p class="lead">${t("home.lead")}</p>
      <form class="search-hero" role="search" id="home-search">
        <input id="home-q" type="search" aria-label="${t("search.label")}" placeholder="${t("home.searchPlaceholder")}" autocomplete="off">
        <button class="btn primary" type="submit">${t("search.submit")}</button>
      </form>
    </section>
    <div class="grid mode-grid">
      <a class="card mode-card featured" href="#/quiz?mode=train&n=20">
        <span class="mode-picto" aria-hidden="true">⚡</span><span class="mode-label">${t("mode.recommended")}</span><h3>${t("home.quick")}</h3>
        <p class="mode-meta">${t("mode.quickMeta")}</p>
        <p>${t("home.quickText")}</p>
      </a>
      <a class="card mode-card" href="#/examen">
        <span class="mode-picto" aria-hidden="true">◴</span><h3>${t("home.exam")}</h3>
        <p class="mode-meta">${t("mode.examMeta")}</p>
        <p>${t("home.examText", EXAM)}</p>
      </a>
      <a class="card mode-card" href="#/entrainement">
        <span class="mode-picto" aria-hidden="true">◎</span><h3>${t("home.themes")}</h3>
        <p class="mode-meta">${t("mode.themesMeta")}</p>
        <p>${t("home.themesText")}</p>
      </a>
      <a class="card mode-card" href="#/revisions">
        <span class="mode-picto" aria-hidden="true">↻</span><h3>${t("home.mistakes")}</h3>
        <p class="mode-meta">${t("mode.reviewMeta")}</p>
        <p>${review ? t("home.mistakesCount", { n: review }) : t("home.noMistakes")}</p>
      </a>
    </div>

    <h2>${t("home.progress")}</h2>
    <div class="card stats">
      <div class="stat"><b>${s.seen}/${bank.questions.length}</b><span>${t("stats.coverage")}</span></div>
      <div class="stat"><b>${s.rate === null ? "–" : percent(s.rate)}</b><span>${t("stats.accuracy")}</span></div>
      <div class="stat"><b>${s.mastered}/${bank.questions.length}</b><span>${t("stats.mastery")}</span></div>
      <div class="stat"><b>${s.exams ? `${s.best}/${EXAM.size}` : "–"}</b><span>${t("home.best")}</span></div>
    </div>

    <p class="muted small">${t("stats.explain")}</p>
    <h2>${t("home.themeList")}</h2>
    <div class="theme-list">${themeRows()}</div>
  `;
  document.getElementById("quit")?.addEventListener("click", quitSession);
  document.getElementById("home-search").addEventListener("submit", (e) => {
    e.preventDefault();
    const q = document.getElementById("home-q").value.trim();
    blurSearchInput();
    go(q ? `#/regles?q=${encodeURIComponent(q)}` : "#/regles");
  });
  focusMain();
}

function percent(n) {
  return getLang() === "fr" ? `${n} %` : `${n}%`;
}

function themeRows() {
  const bank = getBank();
  return bank.themes.map((theme) => {
    const qs = bank.questions.filter((q) => q.theme === theme.id);
    const stats = store.summary(qs, EXAM.size);
    const pct = stats.rate;
    return `<a class="card theme-row" href="#/quiz?mode=train&themes=${theme.id}&n=10">
      <span class="t">${esc(theme.label)}</span>
      <span class="muted small">${t("themes.count", { n: qs.length })}</span>
      <span class="theme-metrics small">
        <span>${t("stats.coverage")} <b>${stats.seen}/${qs.length}</b></span>
        <span>${t("stats.accuracy")} <b>${pct === null ? "–" : percent(pct)}</b></span>
        <span>${t("stats.mastery")} <b>${stats.mastered}/${qs.length}</b></span>
      </span>
      <span class="bar" aria-hidden="true"><i style="width:${stats.coverage}%"></i></span>
    </a>`;
  }).join("");
}

// ---------- Entraînement ----------

function viewTrainSetup() {
  setTitle(t("train.title"));
  const bank = getBank();
  app.innerHTML = `
    <h1>${t("train.title")}</h1>
    <p class="lead">${t("train.lead")}</p>
    <form class="card" id="train-form">
      <fieldset>
        <legend>${t("train.themes")}</legend>
        <div class="chips">
          ${bank.themes.map((theme) => `<label class="chip"><input type="checkbox" name="theme" value="${theme.id}" checked><span>${esc(theme.label)}</span></label>`).join("")}
        </div>
        <div class="btn-row"><button class="btn ghost" type="button" id="all-themes">${t("train.all")}</button><button class="btn ghost" type="button" id="no-themes">${t("train.none")}</button></div>
      </fieldset>
      <fieldset>
        <legend>${t("train.count")}</legend>
        <div class="chips">
          ${[10, 20, 40].map((n) => `<label class="chip"><input type="radio" name="n" value="${n}" ${n === 20 ? "checked" : ""}><span>${n}</span></label>`).join("")}
          <label class="chip"><input type="radio" name="n" value="all"><span>${t("train.everything")}</span></label>
        </div>
      </fieldset>
      <p class="muted small" id="train-count"></p>
      <button class="btn primary" type="submit">${t("train.start")}</button>
    </form>`;
  const form = document.getElementById("train-form");
  const update = () => {
    const themes = [...form.querySelectorAll("input[name=theme]:checked")].map((i) => i.value);
    const count = bank.questions.filter((q) => themes.includes(q.theme)).length;
    document.getElementById("train-count").textContent = t("train.available", { n: count });
    form.querySelector("[type=submit]").disabled = count === 0;
  };
  form.addEventListener("change", update);
  document.getElementById("all-themes").onclick = () => { form.querySelectorAll("input[name=theme]").forEach((i) => { i.checked = true; }); update(); };
  document.getElementById("no-themes").onclick = () => { form.querySelectorAll("input[name=theme]").forEach((i) => { i.checked = false; }); update(); };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const themes = [...form.querySelectorAll("input[name=theme]:checked")].map((i) => i.value);
    const n = form.querySelector("input[name=n]:checked").value;
    go(`#/quiz?mode=train&themes=${themes.join(",")}&n=${n}`);
  });
  update();
  focusMain();
}

// ---------- Examen ----------

function viewExamIntro() {
  setTitle(t("exam.title"));
  app.innerHTML = `
    <h1>${t("exam.title")}</h1>
    <div class="card">
      <ul>
        <li>${t("exam.rule1", EXAM)}</li>
        <li>${t("exam.rule2", EXAM)}</li>
        <li>${t("exam.rule3")}</li>
        <li>${t("exam.rule4", EXAM)}</li>
        <li>${t("session.examLock")}</li>
      </ul>
      <div class="btn-row"><a class="btn primary" href="#/quiz?mode=exam">${t("exam.start")}</a></div>
    </div>`;
  focusMain();
}

// ---------- Quiz ----------

function startSession(params) {
  const bank = getBank();
  const requested = params.get("mode");
  const mode = ["train", "exam", "review"].includes(requested) ? requested : "train";
  if (params.has("retake")) {
    if (session?.status !== "completed" || params.get("retake") !== session.id) return null;
    return createSession({ mode: "review", questions: retakeQuestions(session, bank.questions) });
  }
  let pool = bank.questions;
  let n = EXAM.size;
  if (mode === "exam") {
    n = EXAM.size;
  } else if (mode === "review") {
    const ids = new Set(store.toReview());
    pool = pool.filter((q) => ids.has(q.id));
    n = pool.length;
  } else {
    const themes = (params.get("themes") || "").split(",").filter(Boolean);
    if (themes.length) pool = pool.filter((q) => themes.includes(q.theme));
    const raw = params.get("n");
    n = raw === "all" ? pool.length : Number(raw) || 20;
  }
  if (!pool.length) return null;
  return createSession({ mode, questions: pick(pool, Math.min(n, pool.length), { mode }) });
}

function viewQuiz(_parts, params) {
  // Un nouveau lien reprend toujours la session active, même s'il demande un autre mode.
  const resumeExisting = params.has("mode") && isActive(session);
  if (params.has("mode")) {
    if (!isActive(session)) session = startSession(params) ?? restoreSession();
    history.replaceState(null, "", "#/quiz");
    syncExamNavigation();
  }
  if (!isActive(session)) {
    if (session?.status === "completed") return go("#/resultats");
    app.innerHTML = `<h1>${t("quiz.none")}</h1><p class="lead">${t("quiz.noneText")}</p><a class="btn primary" href="#/">${t("quiz.backHome")}</a>`;
    return;
  }
  setTitle(session.mode === "exam" ? t("exam.title") : t("quiz.title"));
  renderQuestion(resumeExisting);
  focusMain();
}

const LETTERS = ["A", "B", "C", "D"];

const validIndex = (i, buttons) => Number.isInteger(i) && i >= 0 && i < buttons.length;

function progressBar(value, total) {
  return `<div class="progress-label"><span>${t("quiz.progress")}</span><span data-progress-number>${value}/${total}</span></div>
    <progress class="progress" aria-label="${t("quiz.progress")}" value="${value}" max="${total}"></progress>`;
}
function refreshProgress(s) {
  const count = s.items.filter(answered).length;
  app.querySelector("progress.progress").value = count;
  app.querySelector("[data-progress-number]").textContent = count + "/" + s.items.length;
  const badge = app.querySelector("[data-score]");
  if (badge) badge.textContent = score(s) + " ✓";
}
function diagram(src, alt) {
  return `<div class="diagram" tabindex="0" role="group" aria-label="${esc(alt)}"><button class="btn ghost zoom-toggle" type="button" aria-expanded="false">${t("quiz.zoom")}</button><img src="${esc(src)}" alt="${esc(alt)}"></div>`;
}
function reportLink(item) {
  const id = item.fallback.id;
  const ref = item.q.ref;
  const url = "https://github.com/Helvor/TrackRules/issues/new?" + new URLSearchParams({
    title: "Question " + id + " (" + ref + ")",
    body: "Question ID: " + id + "\nRule/reference: " + ref + "\nLanguage: " + getLang() + "\n\n",
  });
  return `<p class="small report"><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${t("quiz.report")} (${esc(id)} · ${esc(ref)}) ↗</a></p>`;
}

function renderQuestion(resumeExisting = false) {
  stopTimer();
  const s = session;
  const item = s.items[s.index];
  const total = s.items.length;
  const exam = s.mode === "exam";
  const done = answered(item);
  if (exam && !done && !document.hidden && !openDeadline(s)) return restoreAndRoute();
  const theme = themeById(item.q.theme);
  app.innerHTML = `
    <div class="quiz" tabindex="-1" role="region" aria-labelledby="q-text">
      ${resumeExisting ? `<p class="muted" role="status">${t("session.alreadyActive")}</p>` : ""}
      ${exam ? `<p class="muted small">${t("session.examLock")}</p>` : ""}
      <div class="quiz-top">
        <span class="count">${t("quiz.count", { i: s.index + 1, total })}</span>
        <span class="badge">${esc(theme?.label ?? item.q.theme)}</span>
        <span class="grow"></span>
        ${exam && !done ? `<span class="timer" id="timer" aria-live="off"></span>` : exam ? "" : `<span class="badge accent" data-score>${score(s)} ✓</span>`}
      </div>
      ${progressBar(s.items.filter(answered).length, total)}
      ${exam && !done ? `<progress id="timer-gauge" class="timer-gauge" max="${EXAM.seconds}" value="${EXAM.seconds}" aria-label="${t("quiz.timeLeft")}"></progress><p id="timer-warning" role="status" class="timer-warning"></p>` : ""}
      <p class="muted small">${t(exam ? "quiz.examInstruction" : "quiz.trainInstruction")}</p>
      ${getLang() === "en" && !getBank().questions.some((q) => q.id === item.q.id) ? `<p class="muted small">${t("session.frenchSource")}</p>` : ""}
      <p class="question" id="q-text">${esc(item.q.q)}</p>
      ${item.q.img ? `<div class="qimg">${diagram(item.q.img, t("quiz.image"))}</div>` : ""}
      <ul class="choices" role="list" aria-labelledby="q-text">
        ${item.choices.map((c, i) => `<li><button class="choice${exam && s.selection === i ? " selected" : ""}" type="button" data-i="${i}" ${exam ? `aria-pressed="${s.selection === i}"` : ""} ${done && exam ? "disabled" : ""}><span class="letter">${LETTERS[i]}</span><span>${esc(c)}</span></button></li>`).join("")}
      </ul>
      <div id="feedback" aria-live="polite"></div>
      <div class="quiz-actions">
        <button class="btn ghost" type="button" id="quit">${t("quiz.quit")}</button>
        <button class="btn primary" type="button" id="next" ${done || (exam && s.selection !== null) ? "" : "disabled"}>${exam && !done ? t("quiz.validate") : nextLabel()}</button>
      </div>
      <p class="kbd-hint">${t("quiz.keys")}</p>
    </div>`;

  const buttons = [...app.querySelectorAll(".choice")];
  const nextBtn = document.getElementById("next");

  const choose = (i) => {
    if (answered(item) || !validIndex(i, buttons)) return;
    if (exam) {
      if (s.deadline !== null && Date.now() >= s.deadline) return next();
      if (!selectAnswer(s, i)) return restoreAndRoute();
      buttons.forEach((b, j) => {
        b.classList.toggle("selected", j === i);
        b.setAttribute("aria-pressed", String(j === i));
      });
      nextBtn.disabled = false;
      return;
    }
    if (!answer(s, i)) return restoreAndRoute();
    refreshProgress(s);
    showCorrection(item, buttons);
    nextBtn.disabled = false;
    nextBtn.focus();
  };
  buttons.forEach((b) => b.addEventListener("click", () => choose(Number(b.dataset.i))));

  const next = () => {
    if (exam && !answered(item)) {
      if (s.deadline === null || (s.selection === null && Date.now() < s.deadline)) return;
      if (!answer(s, s.selection)) return restoreAndRoute();
    }
    if (!answered(item)) return;
    if (s.index + 1 < total) {
      if (!advance(s)) return restoreAndRoute();
      renderQuestion();
      focusMain();
    } else {
      endSession();
    }
  };
  nextBtn.addEventListener("click", next);
  document.getElementById("quit").addEventListener("click", quitSession);

  const quizRegion = app.querySelector(".quiz");
  document.onkeydown = (e) => {
    if (e.target !== quizRegion && !e.target.closest?.(".quiz .choice, .quiz #next")) return;
    if (!document.getElementById("sheet").hidden || e.target.closest?.("input, textarea, select, [contenteditable=true]") || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.isComposing) return;
    const k = e.key.toUpperCase();
    const idx = "1234".includes(k) && k.length === 1 ? Number(k) - 1 : LETTERS.indexOf(k);
    if (idx >= 0 && idx < buttons.length && k.length === 1) { e.preventDefault(); choose(idx); }
    else if (e.key === "Enter" && !nextBtn.disabled && e.target.tagName !== "BUTTON") { e.preventDefault(); next(); }
  };

  if (done && !exam) showCorrection(item, buttons);
  if (exam && !done && s.deadline !== null) startTimer(s, next);
}

function nextLabel() {
  return session.index + 1 < session.items.length ? t("quiz.next") : t("quiz.results");
}

function showCorrection(item, buttons) {
  buttons.forEach((b, j) => {
    b.disabled = true;
    if (j === item.correct || j === item.chosen) {
      const right = j === item.correct;
      b.classList.add(right ? "correct" : "wrong");
      const marker = document.createElement("span");
      marker.className = "choice-marker";
      marker.textContent = right ? "✓ " + t("quiz.right") : "✗ " + t("quiz.wrong");
      b.append(marker);
    }
  });
  const ok = isRight(item);
  // En cas de bonne réponse, l'explication est repliée pour enchaîner plus vite.
  const explanation = `<p>${esc(item.q.why)}</p>${refButton(item.q.ref)}${reportLink(item)}`;
  const feedback = document.getElementById("feedback");
  feedback.innerHTML = `
    <div class="card feedback ${ok ? "ok" : "ko"}">
      <h3>${ok ? t("quiz.right") : item.timedOut ? t("quiz.timeUp") : t("quiz.wrong")}</h3>
      ${ok ? `<details class="why">
        <summary>${t("quiz.showWhy")}</summary>
        ${explanation}
      </details>` : `<p>${t("quiz.expected")} <strong>${esc(item.q.a)}</strong></p>${explanation}`}
    </div>`;
  bindRefButtons(feedback);
  // Fait apparaître la correction au-dessus de la barre d'actions collée en bas.
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  feedback.firstElementChild.scrollIntoView({ block: "nearest", behavior: smooth ? "smooth" : "auto" });
}

function refButton(ref) {
  if (!resolve(ref)) return `<span class="muted small">${t("session.refUnavailable")}</span>`;
  return `<button class="ref-link" type="button" data-ref="${esc(ref)}">${esc(refLabel(ref))} →</button>`;
}

function bindRefButtons(root) {
  root.querySelectorAll("[data-ref]").forEach((b) => b.addEventListener("click", () => openSheet(b.dataset.ref)));
}

function startTimer(s, next) {
  const el = document.getElementById("timer");
  const gauge = document.getElementById("timer-gauge");
  const warning = document.getElementById("timer-warning");
  const tick = () => {
    if (document.hidden || s !== session) return;
    const left = Math.max(0, Math.ceil((s.deadline - Date.now()) / 1000));
    el.textContent = t("quiz.timer", { left });
    el.classList.toggle("low", left <= 5);
    gauge.value = left;
    gauge.classList.toggle("low", left <= 5);
    if (left <= 5 && !warning.textContent) warning.textContent = t("quiz.warning");
    if (left === 0) next();
  };
  timer = setInterval(tick, 250);
  tick();
}

function stopTimer() {
  if (timer !== null) clearInterval(timer);
  timer = null;
}

function quitSession() {
  if (!isActive(session) || !confirm(t(session.mode === "exam" ? "session.quitExam" : "quiz.quitConfirm"))) return;
  if (!abandon(session)) return restoreAndRoute();
  stopTimer();
  syncExamNavigation();
  go("#/");
}

function endSession() {
  stopTimer();
  if (!finish(session)) return restoreAndRoute();
  syncExamNavigation();
  go("#/resultats");
}

// ---------- Résultats ----------

function viewResults() {
  if (session?.status !== "completed") return go("#/");
  setTitle(t("results.title"));
  const s = session;
  const total = s.items.length;
  const pts = score(s);
  const exam = s.mode === "exam";
  const passed = exam ? pts >= EXAM.pass : pts / total >= 0.85;
  const available = new Set(getBank().questions.map((q) => q.id));
  const wrongIds = retakeQuestions(s, getBank().questions).length;
  const themes = new Map();
  for (const item of s.items) {
    const row = themes.get(item.q.theme) || { right: 0, total: 0 };
    row.total++;
    if (isRight(item)) row.right++;
    themes.set(item.q.theme, row);
  }
  app.innerHTML = `
    <div class="quiz">
      <div class="card score-box ${passed ? "pass" : "fail"}">
        <div class="big">${pts}/${total}</div>
        <p class="verdict">${exam ? (passed ? t("results.examPassed") : t("results.examFailed")) : passed ? t("results.great") : pts / total >= 0.6 ? t("results.ok") : t("results.bad")}</p>
        <p class="muted">${exam ? t("results.needed", EXAM) : t("results.rate", { pct: Math.round((pts / total) * 100) })}</p>
        <div class="btn-row" style="justify-content:center">
          <a class="btn primary" href="${exam ? "#/quiz?mode=exam" : "#/quiz?mode=train&n=20"}">${exam ? t("results.newExam") : t("results.newSeries")}</a>
          ${wrongIds ? `<a class="btn" href="#/quiz?mode=review&retake=${encodeURIComponent(s.id)}">${t("results.reviewMistakes")} (${wrongIds})</a>` : ""}
          <a class="btn ghost" href="#/">${t("results.home")}</a>
        </div>
      </div>
      <h2>${t("results.topics")}</h2>
      <div class="theme-list result-topics">${[...themes].map(([id, row]) => `<div class="card theme-row"><span>${esc(themeById(id)?.label || id)}</span><b>${row.right}/${row.total}</b><span class="bar" aria-hidden="true"><i style="width:${row.right / row.total * 100}%"></i></span></div>`).join("")}</div>
      <h2>${t("results.correction")}</h2>
      <label class="filter-errors"><input type="checkbox" id="only-wrong"> ${t("results.onlyWrong")}</label>
      <p id="no-wrong" role="status" hidden>${t("results.noWrong")}</p>
      <ol class="review-list">
        ${s.items.map((it, i) => {
          const ok = isRight(it);
          const mine = it.chosen === null ? t("results.noAnswer") : it.choices[it.chosen];
          return `<li class="card review-item ${ok ? "ok" : "ko"}">
            ${getLang() === "en" && !available.has(it.q.id) ? `<p class="muted small">${t("session.frenchSource")}</p>` : ""}
            <p class="q">${i + 1}. ${esc(it.q.q)}</p>
            ${ok ? `<p class="ans-ok">✓ ${esc(it.q.a)}</p>` : `<p class="ans-ko">✗ ${t("results.yourAnswer")} ${esc(mine)}</p><p class="ans-ok">✓ ${esc(it.q.a)}</p>`}
            <p class="muted small">${esc(it.q.why)}</p>
            ${refButton(it.q.ref)}${reportLink(it)}
          </li>`;
        }).join("")}
      </ol>
    </div>`;
  bindRefButtons(app);
  document.getElementById("only-wrong").addEventListener("change", (e) => {
    for (const item of app.querySelectorAll(".review-item.ok")) item.hidden = e.target.checked;
    document.getElementById("no-wrong").hidden = !e.target.checked || s.items.some((it) => !isRight(it));
  });
  focusMain();
}

// ---------- Révisions ----------

function viewReview() {
  setTitle(t("review.pageTitle"));
  const bank = getBank();
  const byId = new Map(bank.questions.map((q) => [q.id, q]));
  const list = store.toReview().map((id) => byId.get(id)).filter(Boolean);
  app.innerHTML = `
    <h1>${t("review.title")}</h1>
    <p class="lead">${t("review.lead")}</p>
    ${list.length ? `
      <div class="btn-row"><a class="btn primary" href="#/quiz?mode=review">${t("review.start", { n: list.length })}</a></div>
      <h2>${t("review.todo")}</h2>
      <ul class="review-list">
        ${list.map((q) => {
          const info = store.reviewInfo(q.id);
          return `<li class="card review-item ${info.missed ? "ko" : "due"}"><p class="small ${info.missed ? "ans-ko" : "muted"}">${t(info.missed ? "review.missed" : "review.due")} ${info.errors ? " · " + t("review.errorCount", { n: info.errors }) : ""}</p><p class="q">${esc(q.q)}</p>${refButton(q.ref)}</li>`;
        }).join("")}
      </ul>` : `<div class="card"><p>${t("review.empty")}</p></div>`}
    <h2>${t("review.progress")}</h2>
    <div class="theme-list">${themeRows()}</div>
    <div class="btn-row"><a class="btn" href="#/reglages">${t("settings.data")}</a><button class="btn ghost" type="button" id="reset">${t("review.reset")}</button></div>
    <p class="muted small">${t("review.local")}</p>`;
  bindRefButtons(app);
  document.getElementById("reset").addEventListener("click", () => {
    const snapshot = store.resetSnapshot();
    if (confirm(t("review.resetConfirm"))) {
      if (!store.reset(snapshot)) {
        alert(t("session.resetChanged"));
        return restoreAndRoute();
      }
      session = null;
      route();
    }
  });
  focusMain();
}

// ---------- Règles ----------

function tocHtml(activeChapter) {
  const rules = getRules();
  return PARTS.map((part) => {
    const chapters = rules.chapters.filter((c) => c.part === part.id);
    if (!chapters.length) return "";
    return `<h3>${esc(part.label)}</h3>${chapters.map((c) => {
      const active = activeChapter && c.id === activeChapter.id;
      const subs = active ? c.sections.filter((s) => s.level === 2) : [];
      return `<a href="#/regles/${esc(c.id)}" class="${active ? "active" : ""}" ${active ? 'aria-current="location"' : ""}>${esc(part.id === "casebook" ? `${c.num}. ${c.title}` : chapterLabel(c))}</a>
        ${subs.length ? `<div class="sub">${subs.map((s) => `<a href="#/regles/${esc(s.id)}">${esc(s.num)} ${esc(s.title)}</a>`).join("")}</div>` : ""}`;
    }).join("")}`;
  }).join("");
}

function backToQuiz() {
  return isActive(session) ? `<div class="btn-row" style="margin-top:0;margin-bottom:12px"><a class="btn" href="#/quiz">${t("rules.backToQuiz")}</a></div>` : "";
}

function searchBar(value = "", part = "") {
  return `<form class="searchbar" role="search" id="rules-search">
      <input type="search" id="rules-q" value="${esc(value)}" placeholder="${t("rules.searchPlaceholder")}" aria-label="${t("search.label")}" autocomplete="off">
      <select id="rules-part" aria-label="${t("rules.filterPart")}">
        <option value="">${t("rules.allParts")}</option>
        ${PARTS.map((p) => `<option value="${p.id}" ${p.id === part ? "selected" : ""}>${esc(p.label)}</option>`).join("")}
      </select>
      <button class="btn primary" type="submit">${t("search.submit")}</button>
    </form>`;
}

function bindSearch() {
  const form = document.getElementById("rules-search");
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = document.getElementById("rules-q").value.trim();
    const part = document.getElementById("rules-part")?.value || "";
    blurSearchInput();
    go(q ? `#/regles?q=${encodeURIComponent(q)}${part ? "&part=" + encodeURIComponent(part) : ""}` : "#/regles");
  });
}

function viewRules(parts, params) {
  const id = parts[0];
  const q = params.get("q");
  const part = PARTS.some((p) => p.id === params.get("part")) ? params.get("part") : "";
  if (id) return showRule(id, params.get("hl"));
  setTitle(t("rules.title"));
  renderedChapter = null;
  const rules = getRules();
  if (q) {
    const direct = findById(q);
    const hits = search(q, Infinity, part);
    app.innerHTML = `
      ${backToQuiz()}
      <h1>${t("rules.searchTitle")}</h1>
      ${searchBar(q, part)}
      ${direct ? `<div class="btn-row" style="margin-top:0"><a class="btn primary" href="#/regles/${esc(direct)}">${t("rules.goTo", { label: esc(refLabel(direct)) })}</a></div>` : ""}
      <p class="muted">${hits.length ? t("rules.hits", { n: hits.length, q: esc(q) }) : t("rules.noHits", { q: esc(q) })}</p>
      ${hits.length ? "" : `<p>${t("rules.searchHelp")}</p>`}
      <ul class="results">
        ${hits.map((h) => `<li class="result"><a class="card" href="#/regles/${esc(h.anchor)}?hl=${encodeURIComponent(h.words.join(" "))}">
            <div class="where">${esc(h.where)}</div><p class="snip">${h.html}</p></a></li>`).join("")}
      </ul>`;
    bindSearch();
    focusMain();
    return;
  }
  app.innerHTML = `
    ${backToQuiz()}
    <h1>${t("rules.heading")}</h1>
    <p class="lead">${t("rules.lead", { title: esc(rules.title.trim()), version: esc(rules.version) })}</p>
    ${searchBar()}
    <div class="grid">
      ${PARTS.map((part) => {
        const chapters = rules.chapters.filter((c) => c.part === part.id);
        if (!chapters.length) return "";
        return `<div class="card"><h3 style="margin-top:0">${esc(part.label)}</h3>${chapters.map((c) =>
          `<p style="margin:6px 0"><a href="#/regles/${esc(c.id)}">${esc(part.id === "casebook" ? `${c.num}. ${c.title}` : chapterLabel(c))}</a></p>`).join("")}</div>`;
      }).join("")}
    </div>`;
  bindSearch();
  focusMain();
}

function showRule(id, hl) {
  if (!resolve(id)) id = translatedAnchor(id, getLang());
  const target = resolve(id);
  if (!target) {
    app.innerHTML = `<h1>${t("rules.notFound")}</h1><p>${t("rules.notFoundText", { id: esc(id) })}</p><p>${t("rules.tryLanguage")}</p><a class="btn" href="#/regles">${t("rules.back")}</a>`;
    focusMain();
    return;
  }
  const chapter = target.chapter;
  setTitle(target.label);
  { // reconstruire évite les anciens surlignages et marque la cible courante
    const rules = getRules();
    const idx = rules.chapters.indexOf(chapter);
    const prev = rules.chapters[idx - 1];
    const next = rules.chapters[idx + 1];
    app.innerHTML = `
      ${backToQuiz()}
      ${searchBar()}
      <button class="btn toc-toggle" type="button" id="toc-toggle" aria-expanded="false" aria-controls="toc">${t("rules.toc")}</button>
      <div class="rules-layout">
        <nav class="card toc" id="toc" aria-label="${t("rules.tocLabel")}">${tocHtml(chapter)}</nav>
        <article class="rules-text" id="chapter">
          ${renderChapter(chapter)}
          <div class="chap-nav">
            ${prev ? `<a class="btn" href="#/regles/${esc(prev.id)}">← ${esc(chapterLabel(prev))}</a>` : "<span></span>"}
            ${next ? `<a class="btn" href="#/regles/${esc(next.id)}">${esc(chapterLabel(next))} →</a>` : "<span></span>"}
          </div>
          <p class="source-note">${t("rules.source", { copyright: esc(getRules().copyright), url: esc(getRules().source), page: chapter.page })}${feminineNote()}</p>
        </article>
      </div>`;
    bindSearch();
    const toggle = document.getElementById("toc-toggle");
    toggle.addEventListener("click", () => {
      const toc = document.getElementById("toc");
      toc.classList.toggle("open");
      toggle.setAttribute("aria-expanded", toc.classList.contains("open"));
    });
    renderedChapter = chapter.id;
  }
  const el = id === chapter.id ? null : document.getElementById(`r-${id}`);
  if (el) {
    el.scrollIntoView({ block: "start" });
    el.classList.remove("flash");
    void el.offsetWidth;
    el.classList.add("flash");
    el.tabIndex = -1;
    el.focus({ preventScroll: true });
    if (hl) highlight(el, hl);
  } else {
    focusMain();
    if (hl) highlight(document.querySelector("#chapter .chap"), hl);
  }
}

// Surligne les mots recherchés dans l'élément ciblé (et le paragraphe qui suit un titre).
function highlight(root, words) {
  if (!root) return;
  const terms = queryTerms(words);
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const texts = [];
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (!root.matches("li") || node.parentElement.closest("li") === root) texts.push(node);
  }
  for (const text of texts) {
    for (const [from, to] of matchingRanges(text.data, terms).reverse()) {
      const after = text.splitText(from);
      after.splitText(to - from);
      const mark = document.createElement("mark");
      after.parentNode.replaceChild(mark, after);
      mark.appendChild(after);
    }
  }
}

// Diagrammes : agrandissement dans une zone défilable, sans nouveau dialogue.
document.addEventListener("click", (e) => {
  const button = e.target.closest(".zoom-toggle");
  if (!button) return;
  const expanded = button.getAttribute("aria-expanded") !== "true";
  button.setAttribute("aria-expanded", String(expanded));
  button.textContent = t(expanded ? "quiz.zoomClose" : "quiz.zoom");
  button.closest(".diagram").classList.toggle("zoomed", expanded);
});

// ---------- Feuille « voir la règle » ----------

let returnFocus = null;
let inertBefore = [];

function openSheet(ref) {
  if (isActive(session) && session.mode === "exam") return;
  const sheet = document.getElementById("sheet");
  const frag = renderFragment(ref);
  document.getElementById("sheet-title").textContent = frag.title;
  document.getElementById("sheet-body").innerHTML = `${frag.html}
    <div class="btn-row"><a class="btn" href="#/regles/${esc(ref)}">${t("rules.openFull")}</a></div>`;
  returnFocus = document.activeElement;
  inertBefore = [...document.body.children].filter((el) => el !== sheet && !el.matches("script"))
    .map((el) => [el, el.inert]);
  for (const [el] of inertBefore) el.inert = true;
  sheet.hidden = false;
  sheet.querySelector(".sheet-head [data-close]").focus();
}

function closeSheet() {
  const sheet = document.getElementById("sheet");
  if (sheet.hidden) return;
  sheet.hidden = true;
  for (const [el, inert] of inertBefore) el.inert = inert;
  inertBefore = [];
  if (returnFocus?.isConnected) returnFocus.focus();
  returnFocus = null;
}

document.getElementById("sheet").addEventListener("click", (e) => {
  if (e.target.closest("[data-close]")) closeSheet();
  if (e.target.closest("a[href^='#/']")) closeSheet();
});
document.addEventListener("keydown", (e) => {
  const sheet = document.getElementById("sheet");
  if (sheet.hidden) return;
  if (e.key === "Escape") { e.preventDefault(); closeSheet(); }
  if (e.key === "Tab") {
    const focusables = [...sheet.querySelectorAll("button:not(:disabled), a[href], input:not(:disabled), [tabindex='0']")]
      .filter((el) => el.getClientRects().length);
    if (!focusables.length) return;
    if (e.shiftKey && document.activeElement === focusables[0]) { e.preventDefault(); focusables.at(-1).focus(); }
    else if (!e.shiftKey && document.activeElement === focusables.at(-1)) { e.preventDefault(); focusables[0].focus(); }
  }
});

function feminineNote() {
  const ecriture = prefs.get("ecriture");
  if (!prefs.converter()) return "";
  const label = ecriture === prefs.ECRITURES.masculin ? "tout au masculin" : "tout au féminin";
  return ` Affiché ici ${label} pour faciliter la lecture ; la version officielle est en écriture inclusive (<a href="#/reglages">réglages</a>).`;
}

// ---------- Réglages ----------

const ECRITURE_CHOICES = [
  {
    id: prefs.ECRITURES.inclusive,
    label: "Écriture inclusive",
    hint: "Par défaut. Avec le point médian, comme la traduction officielle des règles.",
  },
  {
    id: prefs.ECRITURES.feminin,
    label: "Tout au féminin",
    hint: "Lecture facilitée (dys-friendly) : sans point médian, tous les rôles et accords au féminin. Plus confortable avec une dyslexie ou un lecteur d’écran. Le sens des règles ne change pas.",
  },
  {
    id: prefs.ECRITURES.masculin,
    label: "Tout au masculin",
    hint: "Lecture facilitée (dys-friendly) : sans point médian, tous les rôles et accords au masculin. Le sens des règles ne change pas.",
  },
];

const ECRITURE_EXAMPLE = "Le·la Jammeur·se est envoyé·e en Penalty Box : ielle doit s’asseoir avant que son·sa coéquipier·ère ne reprenne l’Étoile.";

function viewSettings() {
  setTitle(t("settings.title"));
  const current = prefs.get("ecriture");
  app.innerHTML = `
    <h1>${t("settings.title")}</h1>
    ${getLang() === "fr" ? "" : `<p class="muted">${t("settings.frOnly")}</p>`}
    <form class="card" id="settings-form" lang="fr">
      <fieldset>
        <legend>Écriture</legend>
        <div class="options">
          ${ECRITURE_CHOICES.map((c) => `<label class="option">
            <input type="radio" name="ecriture" value="${c.id}" ${c.id === current ? "checked" : ""}>
            <span><b>${esc(c.label)}</b><span class="muted small">${esc(c.hint)}</span></span>
          </label>`).join("")}
        </div>
      </fieldset>
      <p class="small"><span class="muted">Exemple :</span> <span id="ecriture-example"></span></p>
      <p class="muted small">S’applique aux questions, aux explications et au texte des règles. Le réglage est enregistré dans ce navigateur.</p>
    </form>
    <section class="card settings-section">
      <h2>${t("settings.font")}</h2>
      <div class="chips" id="text-size">
        ${["normal", "large", "xlarge"].map((size) => `<label class="chip"><input type="radio" name="text-size" value="${size}" ${(prefs.get("textSize") || "normal") === size ? "checked" : ""}><span>${t("settings." + size)}</span></label>`).join("")}
      </div>
    </section>
    <section class="card settings-section">
      <h2>${t("settings.data")}</h2>
      <p class="muted small">${t("settings.backupNote")}</p>
      <div class="btn-row"><button class="btn" type="button" id="export-progress">${t("settings.export")}</button></div>
      <label class="import-label" for="import-progress">${t("settings.import")}</label>
      ${isActive(session) ? `<p class="muted small">${t("settings.importActive")}</p>` : ""}
      <input id="import-progress" type="file" accept=".json,application/json" ${isActive(session) ? "disabled" : ""}>
      <p id="backup-status" role="status"></p>
    </section>`;
  document.getElementById("text-size").addEventListener("change", (e) => {
    prefs.set("textSize", e.target.value);
    prefs.applyTextSize();
  });
  const status = document.getElementById("backup-status");
  document.getElementById("export-progress").addEventListener("click", () => {
    try {
      const blob = new Blob([store.exportProgress()], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = "trackrules-progress.json"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch { status.textContent = t("settings.exportError"); }
  });
  document.getElementById("import-progress").addEventListener("change", async (e) => {
    const file = e.target.files[0];
    e.target.value = "";
    if (!file) return;
    const snapshot = store.resetSnapshot();
    const allowed = new Set(getBank().questions.map((q) => q.id));
    try {
      if (file.size > 1024 * 1024) throw Error("Oversized backup");
      const data = store.parseProgress(await file.text(), allowed, EXAM.size);
      if (!confirm(t("settings.importConfirm"))) return;
      if (!store.importProgress(data, snapshot, allowed, EXAM.size)) throw Error("Import refused");
      session = restoreSession();
      status.textContent = t("settings.importOK");
    } catch { status.textContent = t("settings.importError"); }
  });
  const form = document.getElementById("settings-form");
  const example = document.getElementById("ecriture-example");
  const preview = () => {
    const choice = form.querySelector("input[name=ecriture]:checked").value;
    const convert = { [prefs.ECRITURES.feminin]: feminize, [prefs.ECRITURES.masculin]: masculinize }[choice];
    example.textContent = convert ? convert(ECRITURE_EXAMPLE) : ECRITURE_EXAMPLE;
  };
  form.addEventListener("change", () => {
    const choice = form.querySelector("input[name=ecriture]:checked").value;
    preview();
    if (choice === prefs.get("ecriture")) return;
    prefs.set("ecriture", choice);
    // Les questions et les règles sont converties au chargement : on recharge.
    location.reload();
  });
  preview();
  focusMain();
}

// ---------- À propos ----------

function viewAbout() {
  setTitle(t("about.title"));
  const rules = getRules();
  app.innerHTML = `
    <h1>${t("about.heading")}</h1>
    <div class="card rules-text">${t("about.body", {
      title: esc(rules.title.trim()), version: esc(rules.version), copyright: esc(rules.copyright), source: esc(rules.source),
    })}</div>`;
  focusMain();
}

// ---------- Langue ----------

function updateLangButton() {
  const btn = document.getElementById("lang-btn");
  btn.lang = getLang() === "fr" ? "en" : "fr";
}

async function switchLang() {
  const button = document.getElementById("lang-btn");
  if (button.disabled) return;
  button.disabled = true;
  const previous = getLang();
  const originalHash = location.hash;
  setLang(previous === "fr" ? "en" : "fr");
  try {
    await Promise.all([loadRules(), loadQuestions()]);
  } catch (err) {
    console.error(err);
    setLang(previous); // hors ligne et fichiers pas encore en cache : on garde la langue actuelle
    await Promise.all([loadRules(), loadQuestions()]); // déjà en mémoire
    alert(t("error.text"));
    return;
  } finally {
    button.disabled = false;
  }
  // Un changement explicite prime sur le paramètre de langue d’arrivée.
  const currentUrl = new URL(location.href);
  const { parts } = parseHash();
  if (location.hash === originalHash && parts[0] === "regles" && parts[1]) {
    currentUrl.hash = "#/regles/" + encodeURIComponent(translatedAnchor(parts[1], getLang()));
    history.replaceState(null, "", currentUrl);
  }
  if (currentUrl.searchParams.has("lang")) {
    currentUrl.searchParams.set("lang", getLang());
    history.replaceState(null, "", currentUrl);
  }
  translateSession(session);
  translatePage();
  updateLangButton();
  renderedChapter = null;
  route();
}

document.getElementById("lang-btn").addEventListener("click", switchLang);

// ---------- Démarrage ----------

async function boot() {
  prefs.applyTextSize();
  translatePage();
  updateLangButton();
  try {
    await Promise.all([loadRules(), loadQuestions()]);
  } catch (err) {
    app.innerHTML = `<h1>${t("error.title")}</h1><p>${t("error.text")}</p>`;
    console.error(err);
    return;
  }
  window.addEventListener("hashchange", route);
  window.addEventListener("storage", (e) => {
    if (e.key === store.PROGRESS_KEY || e.key === null) restoreAndRoute();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && isActive(session) && session.mode === "exam" && parseHash().parts[0] === "quiz") route();
  });
  restoreAndRoute();
}

if ("serviceWorker" in navigator && location.protocol !== "file:") {
  window.addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
}

boot();
