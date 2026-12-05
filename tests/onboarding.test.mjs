import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import vm from "node:vm";
import * as backup from "../shared/backup.js";
import { icon } from "../shared/icons.js";
import { materialPath, suggestName } from "../shared/rules.js";
import { DEFAULT_SETTINGS } from "../shared/store.js";
import { escapeHtml, ORGANIZE_LABELS } from "../shared/ui.js";

const source = (await readFile(new URL("../onboarding.js", import.meta.url), "utf8"))
  .replace(/^import .*;\r?\n/gm, "")
  .replace(/render\(\);\s*$/, "globalThis.initialRender = render();");

async function openGuide({ settings, backupText = null, vault = false, cancelFirst = false } = {}) {
  let stored = {
    settings: { ...DEFAULT_SETTINGS, ...settings },
    courses: [], bookmarks: [], savedTexts: [], downloads: {}, ownEntries: []
  };
  let destination = "";
  const handle = { name: "Opinnot", isSameEntry: async other => other === handle };
  const listeners = new Map();
  const button = (key, go) => ({
    dataset: { go }, focus: () => {}, addEventListener: (_, listener) => listeners.set(key, listener)
  });
  const preview = { innerHTML: "" };
  const box = {
    get innerHTML() { return this.html; },
    set innerHTML(html) { this.html = html; listeners.clear(); },
    querySelector(selector) {
      if (selector === "#organize-preview") return preview;
      if (selector === "h1" || selector === 'input[name="organize"]:checked') return button(selector);
      if (selector === '[data-go="1"]') return this.html.includes('data-go="1"') ? button("1", 1) : null;
      return this.html.includes(`id="${selector.slice(1)}"`) ? button(selector) : null;
    },
    querySelectorAll(selector) {
      if (selector === "[data-go]") return [...this.html.matchAll(/data-go="(-?1)"/g)].map(([, go]) => button(go, go));
      return ["topic", "type"].filter(value => this.html.includes(`id="organize-${value}"`))
        .map(value => ({ ...button(value), value }));
    }
  };
  const count = {};
  const steps = {};
  const sandbox = vm.createContext({
    ...backup, icon, escapeHtml, ORGANIZE_LABELS, suggestName, materialPath,
    document: { getElementById: id => ({ step: box, count, steps })[id] },
    window: { showDirectoryPicker: async () => {
      if (cancelFirst) {
        cancelFirst = false;
        throw Object.assign(new Error("Peruutettu"), { name: "AbortError" });
      }
      return handle;
    } },
    chrome: { runtime: { getURL: route => route } },
    location: { replace: route => { destination = route; } },
    loadAll: async () => structuredClone(stored),
    save: async changes => { stored = { ...stored, ...changes }; },
    withLock: async task => task(),
    folder: { isObsidianVault: async () => vault, setRoot: async () => {},
      inspectStudyFolder: async () => ({ handle, hasEntries: Boolean(backupText || vault), text: backupText }) }
  });
  vm.runInContext(source, sandbox);
  await sandbox.initialRender;
  return {
    box, count, steps, preview,
    click: async key => { await listeners.get(key)(); await new Promise(setImmediate); },
    result: () => ({ destination, ...stored })
  };
}

test("uusi käyttäjä valitsee kansion, näkee oikean esikatselun ja etenee Moodle-tuontiin", async () => {
  const guide = await openGuide({ cancelFirst: true });
  assert.equal(guide.count.textContent, "Vaihe 1 / 3");
  assert.match(guide.box.html, /Jos Chrome kysyy, saako Kurssikaveri muokata tiedostoja, salli muokkaaminen/);
  assert.doesNotMatch(guide.box.html, /Obsidian|Käytä latauskansiota|data-go="1"/);
  await guide.click("#pick");
  assert.match(guide.box.html, /Paina Valitse kansio uudelleen/);
  // Lupa jäi antamatta: huomiovärinen varoitus, lihavoitu otsikko ja ruudunlukijalle ilmoitus
  assert.match(guide.box.html, /<div class="notice warn" role="alert"><strong class="notice-title"><svg[\s\S]*?<\/svg>Kansiota ei otettu käyttöön\.<\/strong>Paina Valitse kansio uudelleen/);
  assert.doesNotMatch(guide.box.html, /data-go="1"/);
  await guide.click("#pick");
  assert.doesNotMatch(guide.box.html, /Obsidian/);
  assert.match(guide.box.html, /Valitse tiedostojen järjestys/);
  await guide.click("1");
  assert.equal(guide.count.textContent, "Vaihe 2 / 3");
  assert.match(guide.steps.innerHTML, /<li class="done"><span class="wz-num" aria-hidden="true">✓<\/span>Kansio<span class="sr-only"> \(valmis\)<\/span><\/li>/);
  assert.match(guide.steps.innerHTML, /<li aria-current="step"><span class="wz-num" aria-hidden="true">2<\/span>Järjestys<\/li>/);
  assert.match(guide.steps.innerHTML, /<li><span class="wz-num" aria-hidden="true">3<\/span>Tarkistus<\/li>/);
  assert.match(guide.box.html, /Näin tiedostot näkyvät koneellasi/);
  assert.match(guide.box.html, /class="wz-example-path">[^<]+<span aria-hidden="true"> › <\/span>Perushoito</);
  assert.match(guide.box.html, /Jokaiselle Moodlen välilehdelle oma kansio/);
  assert.match(guide.box.html, /Käsihygienia\.pdf/);
  await guide.click("type");
  assert.match(guide.preview.innerHTML, /Näin tiedostot näkyvät koneellasi/);
  assert.match(guide.preview.innerHTML, /<strong>Muut<\/strong>[\s\S]*Käsihygienia\.pdf/);
  assert.match(guide.box.html, /value="type" id="organize-type" checked/);
  await guide.click("1");
  assert.equal(guide.count.textContent, "Vaihe 3 / 3");
  assert.match(guide.box.html, /Valitse kurssit Moodlesta/);
  assert.match(guide.box.html, /<span class="wz-num" aria-hidden="true">1<\/span>\s*<div><small>Kansio<\/small><b>[^<]+<\/b><p class="wz-summary-hint">[^<]*Jokainen kurssi saa tähän kansioon oman alikansionsa\./);
  assert.match(guide.box.html, /<span class="wz-num" aria-hidden="true">2<\/span>\s*<div><small>Järjestys<\/small><b>Materiaalin mukaan<\/b><p class="wz-summary-hint">Luennot ja harjoitukset omiin kansioihinsa\./);
  await guide.click("#library");
  const saved = guide.result();
  assert.equal(saved.destination, "library.html#start");
  assert.equal(saved.settings.onboarded, true);
  assert.equal(saved.settings.organizeBy, "type");
  assert.equal(saved.settings.obsidian.enabled, false);
});

test("aiempi opintokansio näyttää holvin ja palauttaa varmuuskopion järjestyksen", async () => {
  const backupText = JSON.stringify({ app: "Kurssikaveri", version: 1, settings: { organizeBy: "type" },
    courses: [{ id: "c1", name: "Perushoito" }] });
  const guide = await openGuide({ backupText, vault: true });
  await guide.click("#pick");
  assert.match(guide.box.html, /Valitsit Obsidian-holvin\. Kurssikaveri tallentaa kurssimateriaalit tähän kansioon\./);
  assert.doesNotMatch(guide.box.html, /Ota Obsidian käyttöön/);
  await guide.click("1");
  assert.match(guide.box.html, /Varmuuskopiosta palautettava järjestys: <strong>Materiaalin mukaan/);
  assert.match(guide.box.html, /<strong>Muut<\/strong>/);
  assert.doesNotMatch(guide.box.html, /name="organize"/);
  await guide.click("1");
  assert.match(guide.box.html, /Palauta tiedot ja avaa Kurssikaveri/);
  await guide.click("#library");
  assert.equal(guide.result().settings.organizeBy, "type");
  assert.equal(guide.result().settings.obsidian.vault, "Opinnot");
  assert.equal(guide.result().courses[0].name, "Perushoito");
});

test("käytössä oleva latauskansio säilyy, kun opas avataan myöhemmin", async () => {
  const guide = await openGuide({ settings: { storage: "downloads", onboarded: true } });
  assert.equal(guide.count.textContent, "Vaihe 1 / 2");
  assert.match(guide.box.html, /Downloads\/Kurssikaveri/);
  assert.doesNotMatch(guide.box.html, /id="pick"/);
  await guide.click("1");
  assert.equal(guide.count.textContent, "Vaihe 2 / 2");
  await guide.click("#library");
  assert.equal(guide.result().settings.storage, "downloads");
});
