// Aja: node --test tests/attention.test.mjs (ei asennettavia riippuvuuksia).
// Vaatii huomiota -osion kaksoiskappaleen poisto: kuittaus "Uusi kopio poistettu." vain, kun tiedosto on varmasti poissa.
// Taustaskriptin funktiot ajetaan background.js:n tekstistä erillisessä ympäristössä (kuten stall.test.mjs).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { bind, render } from "../views/attentionView.js";

const source = await readFile(new URL("../background.js", import.meta.url), "utf8");

function slice(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to);
  assert.ok(start >= 0 && end > start, `background.js: ${from} … ${to}`);
  return source.slice(start, end);
}

// removeCopy testin korvikkeilla: opintokansion removeFile toimii kuten annettu funktio
function backgroundRemove(removeFile) {
  const data = { downloads: {
    d1: { id: "d1", stored: "folder", state: "complete", path: "Kurssi/Luento.pdf" },
    d2: { id: "d2", stored: "folder", state: "complete", path: "Kurssi/Luento (2).pdf", duplicateOf: "d1" }
  } };
  const saves = [];
  const sandbox = vm.createContext({ loadAll: async () => data, save: async changes => saves.push(changes), folder: { removeFile }, removeDownload: async () => {} });
  vm.runInContext(slice("async function removeCopy(", "async function updateEntry("), sandbox); // removeCopy ja removeCopyError
  return { removeCopy: sandbox.removeCopy, data, saves };
}

test("kaksoiskappaleen merkintä poistuu vain, kun tiedosto on varmasti poissa", async () => {
  let bg = backgroundRemove(async () => {});
  await bg.removeCopy("d2");
  assert.equal(bg.data.downloads.d2, undefined, "poisto onnistui");

  bg = backgroundRemove(async () => { throw new DOMException("Tiedostoa ei löydy.", "NotFoundError"); });
  await bg.removeCopy("d2");
  assert.equal(bg.data.downloads.d2, undefined, "tiedosto oli jo poistettu käsin");

  bg = backgroundRemove(async () => { throw Object.assign(new Error("Kurssikaveri tarvitsee luvan opintokansioon."), { code: "permission" }); });
  await assert.rejects(bg.removeCopy("d2"), /Kopiota ei poistettu, koska Kurssikaveri tarvitsee luvan opintokansioon\. Anna lupa ja yritä uudelleen\./);
  assert.ok(bg.data.downloads.d2, "lupa puuttuu: merkintä jää, jotta poistoa voi yrittää uudelleen");
  assert.equal(bg.saves.length, 0);

  bg = backgroundRemove(async () => { throw new DOMException("Tiedosto on käytössä.", "NoModificationAllowedError"); });
  await assert.rejects(bg.removeCopy("d2"), /Tiedosto voi olla auki toisessa ohjelmassa/);
  assert.ok(bg.data.downloads.d2, "tiedosto auki toisessa ohjelmassa: merkintä jää");
  assert.ok(bg.data.downloads.d1, "alkuperäiseen ei kosketa");
});

test("Windowsin ilmoituksen Poista uusi kopio avaa kortin Kurssikaverissa, jos poisto ei onnistu", async () => {
  const code = slice("function buttonsFor(entry) {", "function notifyResult(")
    + slice("chrome.notifications.onButtonClicked.addListener(", "chrome.notifications.onClicked.addListener(");
  for (const fails of [true, false]) {
    const listeners = [], opened = [], cleared = [];
    const sandbox = vm.createContext({
      chrome: { notifications: { onButtonClicked: { addListener: fn => listeners.push(fn) }, clear: id => cleared.push(id) }, downloads: { show() {} } },
      loadAll: async () => ({ downloads: { 7: { id: "7", stored: "folder", duplicateOf: "3" } } }),
      withLock: task => Promise.resolve().then(task),
      removeCopy: async () => { if (fails) throw new Error("Kopiota ei poistettu."); },
      openPage: path => opened.push(path)
    });
    vm.runInContext(code, sandbox);
    await listeners[0]("dl-7", 0); // painike 0 = Poista uusi kopio
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(opened, fails ? ["library.html#fix=7"] : []);
    assert.deepEqual(cleared, ["dl-7"]);
  }
});

// Opintokansion kahva IndexedDB:ssä (shared/fsstore.js), testissä muistissa
function fakeIndexedDb(value) {
  const request = result => { const r = {}; setTimeout(() => { r.result = result; r.onsuccess?.(); }); return r; };
  const db = { transaction: () => ({ objectStore: () => ({ get: () => request(value) }) }) };
  return { open: () => request(db) };
}

test("Poista uusi kopio kysyy luvan painalluksesta ja kuittaa onnistumisen vain, kun poisto onnistui", async t => {
  const calls = [];
  let permission = "prompt";
  const handle = {
    queryPermission: async () => permission,
    requestPermission: async () => { calls.push("lupa"); permission = "granted"; return "granted"; }
  };
  let reply = { ok: true };
  globalThis.indexedDB = fakeIndexedDb({ handle, subdir: "" });
  globalThis.chrome = { runtime: { sendMessage: async message => { calls.push(message.action); return reply; } } };
  t.after(() => { delete globalThis.indexedDB; delete globalThis.chrome; });

  const messages = [];
  const ctx = {
    data: { settings: { storage: "folder", folderName: "Opinnot" }, courses: [], moodleMap: {}, downloads: {
      d1: { id: "d1", stored: "folder", state: "complete", path: "Kurssi/Luento.pdf", time: Date.now() },
      d2: { id: "d2", stored: "folder", state: "complete", path: "Kurssi/Luento (2).pdf", duplicateOf: "d1", time: Date.now() }
    } },
    exists: {}, state: { drafts: {} }, renders: 0, render() { this.renders++; }, showMessage: (kind, text) => messages.push([kind, text])
  };
  let click;
  bind({ querySelector: () => null, addEventListener: (type, fn) => { if (type === "click") click = fn; } }, ctx);
  const press = () => click({ target: { closest: () => ({ dataset: { action: "remove-copy", id: "d2" }, disabled: false }) } });

  await press();
  assert.deepEqual(calls, ["lupa", "removeCopy"], "lupa kysytään ennen poistoa");
  assert.deepEqual(messages.at(-1), ["ok", "Uusi kopio poistettu."]);

  reply = { ok: false, error: "Kopiota ei poistettu. Tiedosto voi olla auki toisessa ohjelmassa: sulje se ja yritä uudelleen." };
  const renders = ctx.renders;
  await press();
  assert.deepEqual(calls.slice(2), ["removeCopy"], "voimassa olevaa lupaa ei kysytä uudelleen");
  assert.equal(messages.length, 1, "epäonnistumisesta ei tule onnistumisilmoitusta");
  assert.equal(ctx.renders, renders + 1);
  // Syy näkyy kortissa painikkeiden alla, koska kortti voi olla sivun alaosassa
  const card = render(ctx).match(/<div class="card danger[^]*?<\/p>\s*<\/div>/)?.[0] || "";
  assert.match(card, /data-action="remove-copy" data-id="d2"/);
  assert.match(card, /<p class="error">Kopiota ei poistettu\. Tiedosto voi olla auki toisessa ohjelmassa: sulje se ja yritä uudelleen\.<\/p>/);

  reply = { ok: true };
  await press();
  assert.deepEqual(messages.at(-1), ["ok", "Uusi kopio poistettu."]);
  assert.equal(ctx.state.copyErrors.d2, undefined, "onnistunut poisto poistaa vanhan syyn");
});
