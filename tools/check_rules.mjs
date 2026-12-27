import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";

globalThis.location = { search: "", hash: "" };
const memory = new Map();
globalThis.localStorage = { getItem: (key) => memory.get(key) ?? null, setItem: (k,v) => memory.set(k,v) };
globalThis.fetch = async (path) => ({ json: async () => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), "utf8")) });
const { setLang } = await import("../assets/js/i18n.js");
const { parseHash } = await import("../assets/js/util.js");
const rules = await import("../assets/js/rules.js");

test("French search has variants, punctuation, exact anchors, parts and all hits", async () => {
  setLang("fr");
  await rules.loadRules();
  for (const q of ["Jammeuse", "Bloqueuse", "Jammeur·se", "BLOQUEUSE,"]) {
    const hits = rules.search(q);
    assert.ok(hits.length > 60, q);
    const chapters = new Map();
    for (const hit of hits) {
      const target = rules.resolve(hit.anchor);
      assert.ok(target, hit.anchor);
      const html = chapters.get(target.chapter.id) || rules.renderChapter(target.chapter);
      chapters.set(target.chapter.id, html);
      assert.ok(hit.anchor === target.chapter.id || html.includes('id="r-' + hit.anchor + '"'), hit.anchor);
    }
    assert.ok(hits[0].html.includes("<mark>"));
  }
  assert.ok(rules.search("penalite").length === rules.search("pénalité").length);
  assert.ok(rules.search("pack", Infinity, "glossary").every((hit) => rules.resolve(hit.anchor).chapter.part === "glossary"));
  assert.equal(rules.findById("Section 2.2"), "2.2");
  assert.deepEqual(rules.matchingRanges("Le·la Jammeur·se", ["jammeuse"]), [[6, 16]]);
  assert.equal(rules.translatedAnchor("g-jammeur-se", "en"), "g-jammer");
  assert.equal(rules.translatedAnchor("g-jammer", "fr"), "g-jammeur-se");
  setLang("en"); await rules.loadRules();
  assert.ok(rules.resolve("g-jammer"));
  assert.equal(rules.resolve("g-habituel"), null);
});

test("malformed hash never throws", () => {
  location.hash = "#/regles/%zz";
  assert.deepEqual(parseHash().parts, ["regles", "%zz"]);
});

test("PWA never deletes another cache or substitutes HTML for unknown assets", async () => {
  const handlers = {}, deleted = [];
  const scope = "https://example.test/TrackRules/";
  const keys = ["other-app", "trackrules-v6", "trackrules:" + scope + ":v6", "trackrules:https://example.test/other/:v1", "trackrules:" + scope + ":v7"];
  const shell = scope + "index.html";
  const cache = { match: async (url) => url === shell ? "shell-document" : null };
  vm.runInNewContext(await readFile(new URL("../sw.js", import.meta.url), "utf8"), {
    self: { registration: { scope }, addEventListener: (name, f) => handlers[name] = f, clients: { claim() {} } },
    caches: { keys: async () => keys, delete: async (key) => { deleted.push(key); }, open: async () => cache },
    URL, Request, fetch: async () => { throw Error("offline"); }, Promise, Set,
  });
  let p;
  handlers.activate({ waitUntil: (promise) => { p = promise; } });
  await p;
  assert.deepEqual(deleted, ["trackrules:" + scope + ":v6"]);
  const request = (url, mode = "cors") => {
    let result;
    handlers.fetch({ request: { url, mode, method: "GET" }, respondWith: (response) => { result = response; } });
    return result;
  };
  assert.equal(await request(scope + "?lang=en", "navigate"), "shell-document");
  assert.equal(request(scope + "missing.json"), undefined);
  assert.equal(request("https://example.test/other/foo.js"), undefined);
  await assert.rejects(request(scope + "data/questions.json"));
});
