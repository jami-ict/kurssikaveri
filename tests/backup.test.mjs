// Aja: node --test tests/backup.test.mjs (ei asennettavia riippuvuuksia).
// Opintokansion varmuuskopio (.kurssikaveri/tiedot.json): kun kopio ei päivity (lupa puuttuu tai kirjoitus epäonnistuu),
// opiskelija näkee sen Tänään-sivulla ja Asetuksissa. Taustaskriptin funktiot ajetaan background.js:n tekstistä.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { BACKUP_PATH, BACKUP_OLD_PATH, backupObject, backupFingerprint, parseBackup } from "../shared/backup.js";
import { DEFAULT_SETTINGS } from "../shared/store.js";
import { bind as bindSettings, render as renderSettings } from "../views/settingsView.js";
import { bind as bindHome, render as renderHome } from "../views/homeView.js";

const source = await readFile(new URL("../background.js", import.meta.url), "utf8");

function slice(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to);
  assert.ok(start >= 0 && end > start, `background.js: ${from} … ${to}`);
  return source.slice(start, end);
}

// writeBackup testin korvikkeilla: tallennustila muistissa, opintokansion lupa ja kirjoitus ohjattavissa
function backgroundBackup({ writeFile = async () => {} } = {}) {
  const store = {
    settings: { ...DEFAULT_SETTINGS, onboarded: true, storage: "folder", folderName: "Opinnot", backupId: "" },
    courses: [], moodleMap: {}, ownEntries: [], calendarPrefs: {}, viewPrefs: {}, bookmarks: [], savedTexts: [], publications: {},
    downloads: {}, contentsMeta: {}
  };
  const disk = { permission: "granted", written: [] };
  const sandbox = vm.createContext({
    loadAll: async () => structuredClone(store),
    save: async changes => { Object.assign(store, structuredClone(changes)); },
    withLock: task => task(), setTimeout, clearTimeout, console,
    isFolderMode: settings => settings.storage === "folder",
    newId: prefix => `${prefix}testi`,
    folder: {
      permissionState: async () => disk.permission,
      readText: async () => null,
      writeFile: async (path, text) => { await writeFile(path, text); disk.written.push({ path, text }); }
    },
    BACKUP_PATH, BACKUP_OLD_PATH, backupObject, backupFingerprint, parseBackup
  });
  vm.runInContext(slice("function simpleHash(text) {", "async function writeContents(")
    + slice("let backupTimer = null;", "// ---------- Kurssien värit ----------"), sandbox);
  return { writeBackup: sandbox.writeBackup, store, disk };
}

test("ilman lupaa varmuuskopio ei päivity, ja tila kertoo odottavat muutokset vain, jos tiedot muuttuivat", async () => {
  const bg = backgroundBackup();
  bg.store.ownEntries.push({ id: "o1", date: "2026-12-18", title: "Ensimmäinen merkintä" });
  await bg.writeBackup();
  assert.equal(bg.disk.written.at(-1).path, BACKUP_PATH);
  assert.match(bg.disk.written.at(-1).text, /Ensimmäinen merkintä/);
  const firstCopy = bg.store.contentsMeta._backup.time;
  assert.ok(firstCopy);
  assert.equal(bg.store.contentsMeta._backup.waiting, undefined);

  bg.disk.permission = "prompt"; // esim. selain käynnistettiin uudelleen
  await bg.writeBackup();
  assert.equal(bg.store.contentsMeta._backup.waiting, undefined, "tiedot eivät muuttuneet edellisestä kopiosta");

  bg.store.ownEntries.push({ id: "o2", date: "2026-12-19", title: "Toinen merkintä" });
  const writes = bg.disk.written.length;
  await bg.writeBackup();
  assert.equal(bg.disk.written.length, writes, "ilman lupaa ei kirjoiteta");
  assert.equal(bg.store.contentsMeta._backup.waiting, "permission");
  assert.equal(bg.store.contentsMeta._backup.time, firstCopy, "viimeisin onnistunut kopio säilyy");

  bg.disk.permission = "granted"; // lupa annettu (processPending ajastaa uuden kopion)
  await bg.writeBackup();
  assert.match(bg.disk.written.at(-1).text, /Toinen merkintä/);
  assert.equal(bg.store.contentsMeta._backup.waiting, undefined);
});

test("varmuuskopion kirjoitusvirhe kirjataan syineen ja poistuu onnistuneen kopion jälkeen", async () => {
  let locked = true;
  const bg = backgroundBackup({ writeFile: async () => { if (locked) throw new DOMException("Tiedosto on lukittu.", "NoModificationAllowedError"); } });
  bg.store.ownEntries.push({ id: "o1", date: "2026-12-18", title: "Oma merkintä" });
  await bg.writeBackup();
  assert.equal(bg.store.contentsMeta._backup.waiting, "error");
  assert.equal(bg.store.contentsMeta._backup.error, "Tiedosto voi olla toisen ohjelman käytössä (esimerkiksi virustorjunta tai pilvipalvelun synkronointi).");
  assert.equal(bg.store.contentsMeta._backup.time, undefined);

  locked = false;
  await bg.writeBackup();
  assert.equal(bg.store.contentsMeta._backup.waiting, undefined);
  assert.equal(bg.store.contentsMeta._backup.error, undefined);
  assert.ok(bg.store.contentsMeta._backup.time);
});

// Opintokansion kahva IndexedDB:ssä (shared/fsstore.js), testissä muistissa
function fakeIndexedDb(value) {
  const request = result => { const r = {}; setTimeout(() => { r.result = result; r.onsuccess?.(); }); return r; };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => request(value) }) }) };
  return { open: () => request(db) };
}

async function until(check) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise(resolve => setTimeout(resolve, 5));
  assert.ok(check(), "odotettu tila ei toteutunut");
}

function withoutPermission(t) {
  const handle = { name: "Opinnot", queryPermission: async () => "prompt", requestPermission: async () => "prompt" };
  globalThis.indexedDB = fakeIndexedDb({ handle, subdir: "" });
  globalThis.document = { getElementById: () => null, hidden: false, querySelector: () => null };
  const realSetInterval = globalThis.setInterval; // Tänään-sivun minuuttipäivitys ei saa pitää testiä käynnissä
  globalThis.setInterval = (fn, ms) => realSetInterval(fn, ms).unref();
  t.after(() => { delete globalThis.indexedDB; delete globalThis.document; globalThis.setInterval = realSetInterval; });
}

const lastCopy = new Date(2026, 10, 20, 14, 13).getTime();

test("Asetusten Tiedot kertoo odottavat muutokset, kirjoitusvirheen ja viimeisimmän kopion", async t => {
  withoutPermission(t);
  const ctx = {
    data: { settings: { ...DEFAULT_SETTINGS, onboarded: true, storage: "folder", folderName: "Opinnot" }, courses: [], viewPrefs: {},
      contentsMeta: { _backup: { hash: "h", folder: "Opinnot", time: lastCopy, waiting: "permission", error: "" } } },
    state: {}, renders: 0, render() { this.renders++; }, async refresh() {}, showMessage() {}
  };
  const handlers = new Map();
  bindSettings({ addEventListener: (name, handler) => handlers.set(name, handler) }, ctx);
  await handlers.get("click")({ target: { closest: () => ({ dataset: { action: "fold", id: "tiedot" } }) } });

  let html = renderSettings(ctx);
  assert.match(html, /Varmuuskopio odottaa · Oletusasetukset ja tietojen poisto/);
  assert.match(html, /Uusimmat muutokset odottavat kopiointia, koska Kurssikaverilla ei ole lupaa opintokansioon\. Viimeksi kopioitu 20\.11\. klo 14\.13\./);
  assert.match(html, /data-action="grant">Anna lupa</);

  ctx.data.contentsMeta._backup = { hash: "h", folder: "Opinnot", time: lastCopy, waiting: "error", error: "Tiedosto on lukittu." };
  html = renderSettings(ctx);
  assert.match(html, /Viimeisin kopiointi epäonnistui: Tiedosto on lukittu\. Uusimmat muutokset ovat vain tässä selaimessa\./);
  assert.doesNotMatch(html, /data-action="grant"/);

  ctx.data.contentsMeta._backup = { hash: "h", folder: "Opinnot", time: lastCopy };
  html = renderSettings(ctx);
  assert.match(html, /kopioidaan talteen opintokansioon \(<span class="path">\.kurssikaveri\/tiedot\.json<\/span>\)\. Viimeksi kopioitu 20\.11\. klo 14\.13\./);
  assert.doesNotMatch(html, /Varmuuskopio odottaa/);
});

test("Tänään-sivun lupakortti kertoo varmuuskopiota odottavista muutoksista, ja kirjoitusvirhe näkyy ilmoituksena", async t => {
  withoutPermission(t);
  const ctx = {
    data: {
      settings: { ...DEFAULT_SETTINGS, onboarded: true, storage: "folder", folderName: "Opinnot", showHomeCalendar: false, moodleUrl: "https://moodle.example.test" },
      courses: [{ id: "c1", name: "Käyttöliittymäprojekti", status: "active" }], moodleMap: {}, viewPrefs: {}, calendarPrefs: {},
      deadlines: { items: [] }, ownEntries: [], courseContent: {}, downloads: {},
      contentsMeta: { _backup: { hash: "h", folder: "Opinnot", time: lastCopy, waiting: "permission", error: "" } }
    },
    exists: {}, state: { view: "home", drafts: {} }, renders: 0, render() { this.renders++; }, showMessage() {}
  };
  bindHome({ querySelector: () => null, addEventListener() {} }, ctx);
  await until(() => ctx.renders > 0); // luvan tila haettu

  let html = renderHome(ctx);
  assert.match(html, /Ilman lupaa tiedostot jäävät odottamaan, eivätkä uusimmat muutokset, kuten omat merkinnät, ole vielä varmuuskopiossa\./);

  ctx.data.contentsMeta._backup = { hash: "h", folder: "Opinnot", time: lastCopy };
  html = renderHome(ctx);
  assert.match(html, /Ilman lupaa tiedostot jäävät odottamaan\. Valitse/, "kopio on ajan tasalla");

  ctx.data.contentsMeta._backup = { hash: "h", folder: "Opinnot", time: lastCopy, waiting: "error", error: "Tiedosto on lukittu." };
  html = renderHome(ctx);
  assert.match(html, /Kurssikaveri ei voinut kopioida tietoja opintokansioon \(\.kurssikaveri\/tiedot\.json\): Tiedosto on lukittu\./);
  assert.match(html, /Uusimmat muutokset, kuten omat merkinnät, ovat vain tässä selaimessa\./);
});
