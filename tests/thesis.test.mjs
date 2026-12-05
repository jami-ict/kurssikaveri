// Aja: node --test tests/thesis.test.mjs (ei asennettavia riippuvuuksia).
// Opinnäytetyö-kurssin vipu asetusten Ulkoasu-osiossa (shared/thesis.js, views/settingsView.js).
import test from "node:test";
import assert from "node:assert/strict";
import { addThesis, thesisCourse, thesisContent, removeQuestion, removeThesis, THESIS_NAME } from "../shared/thesis.js";

const moodleCourse = { id: "m1", name: "Backend-ohjelmointi", moodleId: 80, status: "active", folder: "Backend-ohjelmointi" };

test("vipu lisää yhden Opinnäytetyö-kurssin omalla kansiolla", () => {
  const courses = addThesis([moodleCourse], "t1", "2026-2027");
  const thesis = thesisCourse(courses);
  assert.deepEqual(thesis, { id: "t1", name: THESIS_NAME, code: "", semester: "2026-2027", status: "active", moodleId: null, thesis: true, folder: "Opinnäytetyö" });
  assert.equal(courses.length, 2);
  assert.equal(addThesis(courses, "t2", "2026-2027"), null, "toista ei lisätä");
});

test("itse lisätty samanniminen kurssi merkitään opinnäytetyöksi eikä kopioida", () => {
  const own = { id: "o1", name: "opinnäytetyö ", moodleId: null, status: "active", folder: "Opinnäytetyö" };
  const courses = addThesis([moodleCourse, own], "t1", "2026-2027");
  assert.equal(courses.length, 2);
  assert.equal(thesisCourse(courses).id, "o1");
  // Moodle-kurssi samalla nimellä ei ole oma kurssi: uusi lisätään eri kansioon
  const moodleThesis = { ...moodleCourse, name: "Opinnäytetyö", folder: "Opinnäytetyö" };
  const withMoodle = addThesis([moodleThesis], "t1", "2026-2027");
  assert.equal(withMoodle.length, 2);
  assert.notEqual(thesisCourse(withMoodle).folder, "Opinnäytetyö", "kansio ei mene päällekkäin");
});

test("poisto kysyy vain, jos kurssilla on omaa sisältöä, ja jättää muiden kurssien tiedot", () => {
  const thesis = { id: "t1", name: THESIS_NAME, moodleId: null, thesis: true };
  const data = {
    courses: [moodleCourse, thesis], moodleMap: { 80: "m1" },
    bookmarks: [{ courseId: "t1" }, { courseId: "m1" }], savedTexts: [{ courseId: "t1" }],
    downloads: { a: { courseId: "t1" }, b: { courseId: "t1" }, c: { courseId: "m1" } }
  };
  assert.equal(removeQuestion(thesisContent({ ...data, bookmarks: [], savedTexts: [], downloads: {} }, thesis)), "");
  assert.equal(removeQuestion(thesisContent(data, thesis)),
    "Poistetaanko Opinnäytetyö Kurssikaverin kursseista? Kurssilla on 1 oma linkki, 1 tekstitallennus, 2 tallennettua tiedostoa. Linkit ja tallennusten luettelo poistuvat Kurssikaverista. Kansio ja tiedostot jäävät koneellesi.");
  const after = removeThesis(data, thesis);
  assert.deepEqual(after.courses, [moodleCourse]);
  assert.deepEqual(after.bookmarks, [{ courseId: "m1" }]);
  assert.deepEqual(after.savedTexts, []);
  assert.deepEqual(after.moodleMap, { 80: "m1" });
});

test("asetusten vipu lisää ja poistaa kurssin, ja sen tila päätellään kursseista", async t => {
  let stored = { courses: [moodleCourse], moodleMap: {}, bookmarks: [], savedTexts: [], downloads: {} };
  const messages = [];
  globalThis.chrome = {
    storage: { local: {
      get: async keys => {
        const list = keys === null || keys === undefined ? Object.keys(stored) : [].concat(keys);
        return structuredClone(Object.fromEntries(list.filter(k => k in stored).map(k => [k, stored[k]])));
      },
      set: async changes => { stored = { ...stored, ...structuredClone(changes) }; }
    } },
    runtime: { getURL: x => x, sendMessage: async message => { messages.push(message); return { ok: true, result: {} }; } }
  };
  globalThis.document = { getElementById: () => null };
  t.after(() => { delete globalThis.chrome; delete globalThis.document; });
  const view = await import("../views/settingsView.js");
  const { DEFAULT_SETTINGS } = await import("../shared/store.js");
  const handlers = {};
  const shown = [];
  const ctx = {
    data: { settings: { ...DEFAULT_SETTINGS, onboarded: true, storage: "downloads" }, courses: stored.courses, viewPrefs: {}, contentsMeta: {} },
    state: { view: "settings", message: null },
    render() {}, showMessage: (kind, text) => shown.push({ kind, text })
  };
  view.bind({ addEventListener: (type, handler) => { handlers[type] = handler; } }, ctx);
  await handlers.click({ target: { closest: () => ({ dataset: { action: "fold", id: "ulkoasu" } }) } });
  assert.match(view.render(ctx), /<input class="sw" type="checkbox" id="set-thesis" role="switch" >/, "pois päältä ilman kurssia");
  assert.deepEqual(shown, [], "kansion avaus ilman virhettä");

  await handlers.change({ target: { id: "set-thesis", checked: true } });
  const thesis = thesisCourse(stored.courses);
  assert.equal(thesis.name, "Opinnäytetyö");
  assert.deepEqual(messages, [{ action: "createCourseFiles", courseIds: [thesis.id] }], "kansio luodaan heti");
  assert.match(shown.at(-1).text, /Opinnäytetyö lisättiin kursseihin/);
  ctx.data.courses = stored.courses;
  assert.match(view.render(ctx), /id="set-thesis" role="switch" checked/);

  // Tyhjä kurssi poistuu kysymättä
  globalThis.confirm = () => { throw new Error("Ei pitänyt kysyä"); };
  t.after(() => { delete globalThis.confirm; });
  await handlers.change({ target: { id: "set-thesis", checked: false } });
  assert.equal(thesisCourse(stored.courses), null);
  assert.deepEqual(stored.courses, [moodleCourse]);

  // Omaa sisältöä: kysytään, ja peruttaessa kurssi ja vipu säilyvät
  await handlers.change({ target: { id: "set-thesis", checked: true } });
  stored.bookmarks = [{ courseId: thesisCourse(stored.courses).id }];
  globalThis.confirm = () => false;
  const input = { id: "set-thesis", checked: false };
  await handlers.change({ target: input });
  assert.equal(input.checked, true, "vipu palaa päälle");
  assert.ok(thesisCourse(stored.courses));
});
