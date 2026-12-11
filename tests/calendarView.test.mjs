// Aja: node --test tests/calendarView.test.mjs (ei asennettavia riippuvuuksia).
// Kalenterin "Näytä:"-suodattimet: käynnissä olevat kurssit aina, muut vain, jos niillä on merkintöjä ruudulla
// näkyvinä päivinä (kuukausiruudukko reunapäivineen tai valittu päivä). Muuten päättyneet kurssit kertyisivät riville.
import test from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_SETTINGS } from "../shared/store.js";
import { render, bind } from "../views/calendarView.js";

// Joulukuu 2026 alkaa tiistaina, joten joulukuun ruudukon ensimmäinen päivä on maanantai 30.11.
function fixture(t, { hidden = [] } = {}) {
  const data = {
    settings: { ...DEFAULT_SETTINGS, onboarded: false },
    courses: [
      { id: "a", name: "Backend-ohjelmointi", status: "active" },
      { id: "w", name: "Web-sivut", status: "completed" },
      { id: "t", name: "Työyhteisöosaaminen", status: "completed" }
    ],
    deadlines: { items: [] },
    ownEntries: [
      { id: "e1", title: "Web-sivujen palautus", courseId: "w", type: "deadline", date: "2026-10-12", time: "" },
      { id: "e2", title: "Työyhteisöosaamisen essee", courseId: "t", type: "deadline", date: "2026-11-30", time: "" }
    ],
    calendarPrefs: { hidden, lastCourse: null }
  };
  const state = { view: "calendar" };
  const events = new Map();
  const ctx = { data, state, render() { this.html = render(this); }, showMessage() {} };
  globalThis.document = { addEventListener: () => {} };
  t.after(() => { delete globalThis.document; });
  bind({ querySelector: () => null, addEventListener: (name, handler) => events.set(name, handler) }, ctx);
  const show = day => { state.calDate = day; ctx.render(); return chips(ctx.html); };
  const click = async (action, dataset = {}) => {
    await events.get("click")({ target: { closest: () => ({ dataset: { action, ...dataset }, getAttribute: () => null }) } });
    return chips(ctx.html);
  };
  return { ctx, show, click };
}

// Suodatinrivin painikkeet: { kurssiavain: näkyykö merkinnät (aria-pressed) }
function chips(html) {
  return Object.fromEntries([...html.matchAll(/data-action="toggle-filter" data-key="([^"]+)" aria-pressed="(true|false)"/g)]
    .map(([, key, pressed]) => [key, pressed === "true"]));
}

test("päättyneen kurssin painike näkyy vain kuukaudessa, jonka ruudukossa sillä on merkintöjä", t => {
  const { show } = fixture(t);
  assert.deepEqual(Object.keys(show("2026-12-10")).sort(), ["a", "t"], "joulukuussa ei lokakuun kurssia");
  assert.deepEqual(Object.keys(show("2026-10-12")).sort(), ["a", "w"], "lokakuussa sama kurssi näkyy");
  assert.deepEqual(Object.keys(show("2026-09-10")), ["a"], "käynnissä oleva kurssi näkyy aina");
});

test("ruudukon reunapäivän merkintä tuo painikkeen, vaikka päivä kuuluu edelliseen kuukauteen", t => {
  const { show } = fixture(t);
  assert.ok("t" in show("2026-12-01"), "30.11. näkyy joulukuun ruudukossa");
  assert.ok(!("t" in show("2027-01-10")), "tammikuun ruudukossa 30.11. ei enää näy");
});

test("piilotetun kurssin painike säilyy, jotta merkinnät saa takaisin samalla painikkeella", t => {
  const { show } = fixture(t, { hidden: ["t"] });
  assert.equal(show("2026-12-10").t, false);
});

test("valitun päivän kurssi säilyy rivillä, kun selataan toiseen kuukauteen, ja katoaa, kun valitaan uusi päivä", async t => {
  const { ctx, show, click } = fixture(t);
  show("2026-10-12");
  await click("next-month");
  const december = await click("next-month");
  assert.match(ctx.html, /<h1>Joulukuu 2026<\/h1>/);
  assert.match(ctx.html, /class="cal-panel"[\s\S]*Web-sivujen palautus/);
  assert.ok("w" in december, "lokakuun 12. päivä on yhä valittuna ja sen merkintä näkyy paneelissa");
  const after = await click("select-day", { date: "2026-12-10" });
  assert.ok(!("w" in after));
  assert.ok("t" in after);
});
