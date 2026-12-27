// Affichage, navigation et recherche dans le texte des règles (data/rules.json).
import { esc, inline, norm, normWithMap, stripMd } from "./util.js";
import { dataFile, t } from "./i18n.js";
import { adapt } from "./prefs.js";
import { feminize, masculinize } from "./ecriture.js";

let rules = null;
const aliases = new Map();
const GLOSSARY_PAIRS = [
  ["g-a-l-arret-arrete-e", "g-stopped"],
  ["g-a-terre", "g-down"],
  ["g-absorber-activement", "g-actively-absorbing"],
  ["g-agripper", "g-grasping"],
  ["g-arbitre-en-chef-head-referee", "g-head-referee"],
  ["g-assis-e", "g-sitting"],
  ["g-assistance", "g-assist"],
  ["g-aucun-impact", "g-no-impact"],
  ["g-avertissement", "g-warning"],
  ["g-la-bande", "g-the-stripe"],
  ["g-blocage-positionnel", "g-positional-blocking"],
  ["g-bloqueur-se", "g-blocker"],
  ["g-capitaine", "g-captain"],
  ["g-ceder-l-avantage", "g-ceding"],
  ["g-ceder-le-passage", "g-yielding"],
  ["g-chevaucher", "g-straddling"],
  ["g-contact-puissant-choc", "g-forceful-contact"],
  ["g-contre-blocage", "g-counter-block"],
  ["g-dans-les-limites-de-la-piste", "g-in-bounds"],
  ["g-dans-la-queue", "g-in-queue"],
  ["g-debout-droit", "g-upright"],
  ["g-debout", "g-standing"],
  ["g-depassement", "g-pass"],
  ["g-empechant", "g-impeding"],
  ["g-en-arriere", "g-behind"],
  ["g-en-avant", "g-ahead"],
  ["g-en-jeu", "g-in-play"],
  ["g-en-position", "g-in-position"],
  ["g-engager", "g-engaging"],
  ["g-equipement-de-protection", "g-protective-gear"],
  ["g-l-etoile", "g-the-star"],
  ["g-exclusion-foul-out", "g-fouling-out"],
  ["g-former-un-lien", "g-linking"],
  ["g-hanches", "g-hips"],
  ["g-hors-des-limites-de-la-piste", "g-out-of-bounds"],
  ["g-totalement-hors-des-limites-de-la-piste", "g-out-of-bounds-fully"],
  ["g-hors-jeu", "g-out-of-play"],
  ["g-immediatement", "g-immediately"],
  ["g-impenetrable", "g-impenetrable"],
  ["g-initiateur-trice", "g-initiator"],
  ["g-instance-dirigeante", "g-governing-body"],
  ["g-jammeur-se", "g-jammer"],
  ["g-lead-jammer", "g-lead-jammer"],
  ["g-pas-de-pack-no-pack", "g-no-pack"],
  ["g-passage-a-travers-le-pack", "g-trip-through-the-pack"],
  ["g-patinage-direction-du-deplacement", "g-skating-direction-of-travel"],
  ["g-patineur-se-du-pack", "g-pack-skater"],
  ["g-penalite", "g-penalty"],
  ["g-points-attribues-par-erreur", "g-points-awarded-in-error"],
  ["g-points-refuses-par-erreur", "g-points-denied-in-error"],
  ["g-position-etablie", "g-established-position"],
  ["g-position-relative", "g-relative-position"],
  ["g-procedure-illegale", "g-illegal-procedure"],
  ["g-quitter-la-piste", "g-exiting-the-track"],
  ["g-re-depassement", "g-re-pass"],
  ["g-role", "g-role"],
  ["g-saut-d-apex", "g-apex-jump"],
  ["g-star-pass-passage-de-l-etoile", "g-star-pass"],
  ["g-tomber-en-position-foetale-fall-small", "g-falling-small"],
  ["g-temps-d-alignement", "g-lineup-time"],
  ["g-tour", "g-lap-lapping"],
  ["g-zones-de-blocage", "g-blocking-zones"],
  ["g-zones-cibles", "g-target-zones"],
  ["g-zone-d-engagement", "g-engagement-zone"],
];

const loaded = new Map(); // fichier -> règles déjà chargées
const anchors = new Map(); // id -> { chapter, section, block, label }
const searchIndex = [];

export const PARTS = ["intro", "rules", "appendix", "glossary", "casebook"].map((id) => ({
  id,
  get label() { return t(`part.${id}`); },
}));

// Charge les règles de la langue courante et reconstruit l'index de recherche.
export async function loadRules() {
  const file = dataFile("rules");
  if (!loaded.has(file)) {
    const res = await fetch(file);
    const raw = await res.json();
    if (file === "data/rules.json") {
      const collect = (value) => {
        if (typeof value === "string") {
          for (const token of rawWords(value)) {
            const variants = [token, feminize(token), masculinize(token)].map(norm);
            for (const v of variants) {
              const known = aliases.get(v) ?? new Set();
              variants.forEach((variant) => known.add(variant));
              aliases.set(v, known);
            }
          }
        } else if (value && typeof value === "object") Object.values(value).forEach(collect);
      };
      collect(raw);
    }
    loaded.set(file, adapt(raw));
  }
  if (rules !== loaded.get(file)) {
    rules = loaded.get(file);
    buildIndex();
  }
  return rules;
}

export function getRules() {
  return rules;
}

function sectionLabel(chapter, section) {
  if (section.level === 1) return chapter.title;
  const prefix = chapter.part === "casebook" ? "C" : "";
  return `${prefix}${section.num} ${section.title}`;
}

const blockAnchor = (section, i) => `${section.id}--b${i}`;

function buildIndex() {
  anchors.clear();
  searchIndex.length = 0;
  for (const chapter of rules.chapters) {
    anchors.set(chapter.id, { chapter, section: chapter.sections[0], label: chapterLabel(chapter) });
    for (const section of chapter.sections) {
      if (section.level > 1) anchors.set(section.id, { chapter, section, label: sectionLabel(chapter, section) });
      let anchor = section.level > 1 ? section.id : chapter.id;
      let where = section.level > 1 ? sectionLabel(chapter, section) : chapterLabel(chapter);
      if (section.title) {
        searchIndex.push({ chapter, anchor, where, text: `${section.num ?? ""} ${section.title}`, n: norm(section.title), heading: true });
      }
      section.blocks.forEach((block, i) => {
        if (block.id) {
          anchor = block.id;
          if (block.type === "term") where = t("ref.glossaryWhere", { term: block.text });
          else if (block.type === "scenario") where = t("ref.casebookWhere", { label: block.text });
          else where = `${sectionLabel(chapter, section)} · ${block.text}`;
          anchors.set(block.id, { chapter, section, block: i, label: block.type === "h" ? `${sectionLabel(chapter, section)} · ${block.text}` : where });
        }
        const text = block.type === "table"
          ? block.rows.map((r) => r.join(" : ")).join(" · ")
          : block.type === "figure" ? (block.caption || block.alt) : block.text;
        const exact = block.id || blockAnchor(section, i);
        if (!block.id) anchors.set(exact, { chapter, section, block: i, label: where });
        if (text) searchIndex.push({ chapter, anchor: exact, where, text, heading: ["h", "term", "scenario"].includes(block.type) });
      });
    }
  }
}

export function chapterLabel(chapter) {
  if (chapter.part === "casebook") return t("ref.casebookChapter", { num: chapter.num, title: chapter.title });
  if (chapter.num) return `${chapter.num}. ${chapter.title}`;
  return chapter.title;
}

// Repères traduits explicitement, sans inventer d’équivalence pour les définitions absentes.
export function translatedAnchor(id, nextLang) {
  const section = id.split("--b")[0];
  const pair = GLOSSARY_PAIRS.find(([fr, en]) => (nextLang === "en" ? fr : en) === section);
  return pair ? pair[nextLang === "en" ? 1 : 0] : section;
}

export function resolve(id) {
  return anchors.get(id) || null;
}

export function refLabel(id) {
  const a = anchors.get(id);
  if (!a) return id;
  if (id.startsWith("g-")) return t("ref.glossary", { term: a.section.blocks[a.block].text });
  if (a.section && a.block === undefined && a.section.level > 1) {
    return a.chapter.part === "casebook" ? t("ref.casebook", { label: a.label }) : t("ref.section", { label: a.label });
  }
  return a.label;
}

// ---------- Rendu HTML ----------

function renderBlocks(blocks, { from = 0, to = blocks.length, section = null } = {}) {
  let html = "";
  let list = null; // "ul" ouvert
  let sub = false; // sous-liste ouverte
  let scenario = false;
  const closeList = () => {
    if (sub) { html += "</ul></li>"; sub = false; }
    if (list) { html += list === "li-open" ? "</li></ul>" : "</ul>"; list = null; }
  };
  for (let i = from; i < to; i++) {
    const b = blocks[i];
    const id = section && !b.id ? ` id="r-${esc(blockAnchor(section, i))}"` : "";
    if (b.type !== "li" && b.type !== "li2") closeList();
    if (["scenario", "h", "term"].includes(b.type) && scenario) {
      html += "</div>";
      scenario = false;
    }
    switch (b.type) {
      case "p": html += `<p${id}>${inline(b.text)}</p>`; break;
      case "ol": html += `<p class="ol"${id}>${inline(b.text)}</p>`; break;
      case "caption": html += `<p class="muted small"${id}>${inline(b.text)}</p>`; break;
      case "quote": html += `<blockquote${id}>${inline(b.text)}</blockquote>`; break;
      case "origin": html += `<p class="origin"${id}>${inline(b.text)}</p>`; break;
      case "h": html += `<h4 id="r-${esc(b.id)}">${inline(b.text, { links: false })}</h4>`; break;
      case "term": html += `<h4 class="term" id="r-${esc(b.id)}">${esc(b.text)}</h4>`; break;
      case "scenario":
        html += `<div class="scenario" id="r-${esc(b.id)}"><h4>${esc(b.text)}</h4>`;
        scenario = true;
        break;
      case "li":
        if (sub) { html += "</ul></li>"; sub = false; }
        if (list === "li-open") html += "</li>";
        if (!list) html += "<ul>";
        html += `<li${id}>${inline(b.text)}`;
        list = "li-open";
        break;
      case "li2":
        if (!list) { html += "<ul><li>"; list = "li-open"; }
        if (!sub) { html += "<ul>"; sub = true; }
        html += `<li${id}>${inline(b.text)}</li>`;
        break;
      case "figure":
        html += `<figure${id}><div class="diagram" tabindex="0" role="group" aria-label="${esc(b.alt)}"><button class="btn ghost zoom-toggle" type="button" aria-expanded="false">${t("quiz.zoom")}</button><img src="${esc(b.src)}" alt="${esc(b.alt)}" loading="lazy"></div>${b.caption ? `<figcaption>${esc(b.caption)}</figcaption>` : ""}</figure>`;
        break;
      case "table":
        html += `<table${id}>${b.head.length ? `<thead><tr>${b.head.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>` : ""}<tbody>${b.rows
          .map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`)
          .join("")}</tbody></table>`;
        break;
      default: break;
    }
  }
  closeList();
  if (scenario) html += "</div>";
  return html;
}

export function renderChapter(chapter) {
  let html = `<h2 class="chap">${esc(chapterLabel(chapter))}</h2>`;
  for (const section of chapter.sections) {
    if (section.level > 1) {
      const tag = "h3";
      html += `<${tag} class="sec" id="r-${esc(section.id)}">${esc(sectionLabel(chapter, section))}</${tag}>`;
    }
    html += renderBlocks(section.blocks, { section });
  }
  return html;
}

// Extrait affiché dans la feuille « Voir la règle » du quiz.
export function renderFragment(id) {
  const a = anchors.get(id);
  if (!a) return { title: id, html: `<p>${t("rules.missing")}</p>` };
  const { chapter, section } = a;
  const blocks = section.blocks;
  if (a.block !== undefined) {
    const start = a.block;
    let end = start + 1;
    while (end < blocks.length && !["scenario", "term", "h"].includes(blocks[end].type)) end++;
    if (blocks[start].type === "h") {
      return { title: a.label, html: `<h3 class="sec">${esc(sectionLabel(chapter, section))}</h3>${renderBlocks(blocks, { from: start, to: end })}` };
    }
    return { title: a.label, html: renderBlocks(blocks, { from: start, to: end }) };
  }
  if (section.level === 1 && chapter.sections.length === 1) {
    return { title: chapterLabel(chapter), html: renderBlocks(blocks) };
  }
  return { title: sectionLabel(chapter, section), html: renderBlocks(blocks) || `<p class="muted">${t("rules.seeSubsections")}</p>` };
}

// ---------- Recherche ----------

const ID_QUERY = /^(c)?\s*(\d+(?:\.\d+)*)(?:\.?\s*([a-z]))?\.?$/i;

export function findById(query) {
  if (anchors.has(query.trim())) return query.trim();
  const m = query.trim().replace(/^(?:section|regle|rule)\s+/i, "").match(ID_QUERY);
  if (!m) return null;
  const id = `${m[1] ? "C" : ""}${m[2]}${m[3] ? "." + m[3].toUpperCase() : ""}`;
  return anchors.has(id) ? id : null;
}

// Les variantes concernent des mots, et leurs correspondances gardent
// les positions du mot original, même si sa traduction inclusive change de longueur.
export function queryTerms(query) {
  return (norm(query).match(/[\p{L}\p{N}]+/gu) || []).filter((w) => w.length > 1 || /\d/.test(w));
}
const rawWords = (text) => text.match(/[\p{L}\p{N}·⋅•]+/gu) || [];
function wordVariants(text) {
  return [...text.matchAll(/[\p{L}\p{N}·⋅•]+/gu)].map((m) => ({
    from: m.index, to: m.index + m[0].length,
    variants: [...new Set([m[0], feminize(m[0]), masculinize(m[0])].map(norm).flatMap((v) => [v, ...(aliases.get(v) || [])]))],
  }));
}
export function matchingRanges(text, words) {
  return wordVariants(text).filter((token) => words.some((w) => token.variants.some((v) => v.includes(w))))
    .map(({ from, to }) => [from, to]);
}
function snippet(text, words) {
  const plain = stripMd(text);
  const ranges = matchingRanges(plain, words);
  const first = ranges[0]?.[0] ?? 0;
  const start = Math.max(0, first - 90);
  const end = Math.min(plain.length, first + 190);
  let out = "", pos = start;
  for (const [a, b] of ranges) {
    if (a < pos || b > end) continue;
    out += esc(plain.slice(pos, a)) + `<mark>${esc(plain.slice(a,b))}</mark>`;
    pos = b;
  }
  return (start > 0 ? "… " : "") + out + esc(plain.slice(pos, end)) + (end < plain.length ? " …" : "");
}
export function search(query, limit = Infinity, part = "") {
  const words = queryTerms(query);
  if (!words.length) return [];
  const hits = [];
  for (const entry of searchIndex) {
    if (part && entry.chapter.part !== part) continue;
    const tokens = entry.tokens ??= wordVariants(stripMd(entry.text));
    if (!words.every((w) => tokens.some((token) => token.variants.some((v) => v.includes(w))))) continue;
    const score = (entry.heading ? 5 : 0) + tokens.filter((token) => words.some((w) => token.variants.some((v) => v.includes(w)))).length
      + (entry.chapter.part === "rules" || entry.chapter.part === "glossary" ? 1 : 0);
    hits.push({ entry, score });
  }
  hits.sort((a, b) => b.score - a.score);
  return hits.slice(0, limit).map(({ entry }) => ({
    anchor: entry.anchor, where: entry.where, html: snippet(entry.text, words), words,
  }));
}
