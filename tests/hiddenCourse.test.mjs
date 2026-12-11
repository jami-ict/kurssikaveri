// Aja: node --test tests/hiddenCourse.test.mjs (ei asennettavia riippuvuuksia).
// Moodlessa näkymästä poistettu kurssi (Poista näkymästä, Moodlen kenttä hidden): päivitys merkitsee jo tuodun kurssin,
// jotta Tänään- ja Kurssit-sivu voivat ehdottaa siirtoa päättyneisiin, eikä tuomattoman kurssin ilmoitus muistuta siitä.
// Taustaskriptin funktiot ajetaan background.js:n tekstistä. Sivujen kortit: tests/coursesView.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { DEFAULT_SETTINGS, MOODLE_URL } from "../shared/store.js";
import { courseImportNotice } from "../shared/ui.js";

const BASE = MOODLE_URL;
const source = await readFile(new URL("../background.js", import.meta.url), "utf8");

function slice(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to);
  assert.ok(start >= 0 && end > start, `background.js: ${from} … ${to}`);
  return source.slice(start, end);
}

// doRefreshMoodle testin korvikkeilla: Moodlen kurssilista ja menneet-luettelo ohjattavissa.
// Määräaikoja ei haeta (haettu juuri), kurssit haetaan, kun sync.courses on vanha.
function backgroundRefresh() {
  const store = {
    settings: { ...DEFAULT_SETTINGS, onboarded: true },
    courses: [], deadlines: { fetched: Date.now() }, sync: { courses: 0 }, courseDiscovery: null
  };
  const moodle = { courses: [], past: [], fetches: 0 };
  const sandbox = vm.createContext({
    loadAll: async () => structuredClone(store),
    save: async changes => { Object.assign(store, structuredClone(changes)); },
    withLock: task => task(), console,
    moodleBase: () => BASE,
    fetchMoodleCourses: async () => { moodle.fetches++; return structuredClone(moodle.courses); },
    // Kuten Moodlessa: menneet-luettelosta puuttuvat näkymästä poistetut kurssit
    fetchMoodlePastIds: async () => new Set(moodle.past.filter(id => !moodle.courses.find(c => c.id === id)?.hidden)),
    scheduleContents: () => {}
  });
  vm.runInContext(slice("const DEADLINE_MAX_AGE", "// Kun käyttäjä on antanut luvan opintokansioon"), sandbox);
  return { refresh: () => sandbox.doRefreshMoodle(30 * 60 * 1000), store, moodle };
}

function backgroundStatus(courses) {
  const store = { courses };
  const sandbox = vm.createContext({
    loadAll: async () => structuredClone(store),
    save: async changes => { Object.assign(store, structuredClone(changes)); }
  });
  vm.runInContext(slice("async function setCourseStatus(", "// Kun taustaskripti käynnistyy"), sandbox);
  return { setCourseStatus: sandbox.setCourseStatus, store };
}

test("päivitys merkitsee Moodlessa näkymästä poistetun kurssin, ja palautus näkyviin nollaa kuittauksen", async () => {
  const bg = backgroundRefresh();
  bg.store.courses = [
    { id: "be", name: "Backend", moodleId: 60, status: "active", moodlePast: false },
    { id: "fys", name: "Fysiikan laboraatiot 1", moodleId: 61, status: "active", moodlePast: true }
  ];
  bg.moodle.courses = [
    { id: 60, fullname: "Backend", startdate: 1, enddate: 0, hidden: true },
    { id: 61, fullname: "Fysiikan laboraatiot 1", startdate: 1, enddate: 0, hidden: true },
    { id: 62, fullname: "Tietokannat", startdate: 1, enddate: 0, hidden: false }
  ];
  bg.moodle.past = [61];
  await bg.refresh();
  let [be, fys] = bg.store.courses;
  assert.equal(be.moodleHidden, true);
  assert.equal(fys.moodleHidden, true);
  assert.equal(fys.moodlePast, true, "menneet-tieto säilyy, vaikka Moodlen menneet-luettelo jättää näkymästä poistetut pois");
  assert.equal(be.moodlePast, false);
  assert.deepEqual(bg.store.courseDiscovery.courses.map(c => [c.id, c.hidden]), [[60, true], [61, true], [62, false]]);

  // Opiskelija vastasi Pidä käynnissä ja palautti sitten kurssin näkyviin Moodlessa
  bg.store.courses[0].hiddenHandled = true;
  bg.moodle.courses[0].hidden = false;
  bg.store.sync.courses = 0;
  await bg.refresh();
  [be, fys] = bg.store.courses;
  assert.equal(be.moodleHidden, undefined);
  assert.equal(be.hiddenHandled, undefined, "seuraava poisto näkymästä kysytään taas");
  assert.equal(fys.moodleHidden, true);
});

test("aiempi kurssihaun tulos ilman näkymästä poistettu -tietoa haetaan heti uudelleen, sen jälkeen vuorokauden välein", async () => {
  const bg = backgroundRefresh();
  bg.store.courses = [{ id: "be", name: "Backend", moodleId: 60, status: "active", moodlePast: false }];
  bg.store.sync.courses = Date.now();
  bg.store.courseDiscovery = { base: BASE, courses: [{ id: 60, fullname: "Backend" }] }; // vanha muoto
  bg.moodle.courses = [{ id: 60, fullname: "Backend", startdate: 1, enddate: 0, hidden: true }];
  await bg.refresh();
  assert.equal(bg.moodle.fetches, 1);
  assert.equal(bg.store.courses[0].moodleHidden, true);
  await bg.refresh();
  assert.equal(bg.moodle.fetches, 1, "uusi tulos sisältää tiedon, joten kursseja ei haeta joka kerta");
});

test("Pidä käynnissä, tilan valinta ja päättymisehdotuksen vastaus kuittaavat näkymästä poistetun kurssin ehdotuksen", async () => {
  const bg = backgroundStatus([
    { id: "a", status: "active", moodleHidden: true },
    { id: "b", status: "active", moodleHidden: true },
    { id: "c", status: "active", moodleHidden: true },
    { id: "d", status: "active" }
  ]);
  await bg.setCourseStatus({ courseId: "a", hiddenHandled: true });               // Pidä käynnissä
  await bg.setCourseStatus({ courseId: "b", status: "completed", endHandled: true }); // Siirrä päättyneisiin tai Tila
  await bg.setCourseStatus({ courseId: "c", endHandled: true });                  // Ei vielä
  await bg.setCourseStatus({ courseId: "d", status: "completed", endHandled: true });
  const [a, b, c, d] = bg.store.courses;
  assert.deepEqual([a.status, a.hiddenHandled, a.endHandled], ["active", true, undefined],
    "Pidä käynnissä ei estä myöhempää päättymisehdotusta");
  assert.deepEqual([b.status, b.hiddenHandled], ["completed", true]);
  assert.equal(c.hiddenHandled, true);
  assert.equal(d.hiddenHandled, undefined, "näkyvissä olevalle kurssille ei kirjata kuittausta");
});

test("tuomattoman kurssin ilmoitus ohittaa Moodlessa näkymästä poistetut kurssit", () => {
  const data = {
    settings: { ...DEFAULT_SETTINGS }, courses: [], moodleMap: {},
    courseDiscovery: { base: BASE, courses: [{ id: 50, fullname: "Opiskelijan opas", hidden: true }] }
  };
  assert.equal(courseImportNotice(data), "");
  data.courseDiscovery.courses.push({ id: 11, fullname: "Anatomia", hidden: false });
  assert.equal(courseImportNotice(data), "Moodlesta löytyi tuomaton kurssi: Anatomia.");
});
