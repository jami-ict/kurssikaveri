// Aja: node --test tests/courseFetch.test.mjs (ei asennettavia riippuvuuksia).
// Materiaaliluetteloiden haku (shared/courseFetch.js): vain kurssisivut ja niiden välilehdet, ei aktiviteettisivuja,
// koska Moodle kirjaa aktiviteetin avaamisen katseluksi ja katselu voi täyttää suoritusehdon.
import test from "node:test";
import assert from "node:assert/strict";
import { fetchCourseList, fetchCourseLists, isCoursePageUrl, pageMessage, listResultMessage, stripInlineHandlers } from "../shared/courseFetch.js";

const base = "https://moodle.example";

// Jäljitelty Moodle: jokaisella kurssilla kolme välilehteä. Välilehtilistassa on myös aktiviteettisivun
// ja toisen sivuston osoite, joita haku ei saa avata.
// sso = kurssit, joiden haku katkeaa kuten SAMKissa: Moodle ohjaa kertakirjautumiseen toiselle palvelimelle ja
// Chrome katkaisee haun (CORS), joten fetch heittää saman virheen kuin verkkokatkos.
function moodle({ login = [], broken = [], sso = [] } = {}) {
  const requested = [];
  const fetchImpl = async url => {
    requested.push(url);
    const id = Number(new URL(url).searchParams.get("id"));
    if (sso.includes(id)) throw new TypeError("Failed to fetch");
    if (login.includes(id)) return { ok: true, status: 200, url: `${base}/login/index.php`, text: async () => "login" };
    if (broken.includes(id)) return { ok: false, status: 500, url, text: async () => "virhe" };
    return { ok: true, status: 200, url, text: async () => url };
  };
  // parse saa "dokumenttina" sivun osoitteen (parseHtml palauttaa tekstin sellaisenaan)
  const parse = (doc, { url }) => {
    const u = new URL(url);
    const id = Number(u.searchParams.get("id"));
    const section = Number(u.searchParams.get("section") || 0);
    const tabs = [0, 1, 2].map(n => ({ name: `Välilehti ${n}`, url: `${base}/course/view.php?id=${id}&section=${n}`, active: n === section }));
    tabs.push({ name: "Tiedosto", url: `${base}/mod/resource/view.php?id=77`, active: false });
    tabs.push({ name: "Muu sivusto", url: "https://muualla.example/course/view.php?id=1", active: false });
    return { moodleId: id, title: `Kurssi ${id}`, tabs: tabs.map(t => t.name), dimTabs: [], tabUrls: tabs,
      activeSection: `Välilehti ${section}`, activeOrder: section, sections: [{ name: `Välilehti ${section}`, order: section, items: [] }] };
  };
  return { requested, options: { base, fetchImpl, parse, parseHtml: html => html, pause: 0 } };
}

test("kurssin luettelo hakee vain kurssisivun ja sen välilehdet", async () => {
  const { requested, options } = moodle();
  const reported = [];
  const result = await fetchCourseList(12, { ...options, report: async (parsed, url) => reported.push([parsed.activeSection, url]) });
  assert.equal(result.pages, 3);
  assert.deepEqual(requested, [
    `${base}/course/view.php?id=12`,
    `${base}/course/view.php?id=12&section=1`,
    `${base}/course/view.php?id=12&section=2`
  ]);
  assert.ok(requested.every(url => isCoursePageUrl(url, base)));
  assert.ok(!requested.some(url => /\/mod\//.test(url)), "aktiviteettisivuja ei avata");
  assert.equal(reported.length, 3);
});

test("kirjautumispyyntö keskeyttää haun, muu virhe vain kyseisen kurssin", async () => {
  const broken = moodle({ broken: [2] });
  const courses = [{ name: "A", moodleId: 1 }, { name: "B", moodleId: 2 }, { name: "C", moodleId: 3 }, { name: "Oma", moodleId: null }];
  const progress = [];
  let result = await fetchCourseLists(courses, { ...broken.options, report: async () => {}, onProgress: (i, n, c) => progress.push(`${i}/${n} ${c.name}`) });
  assert.deepEqual(result.done.map(c => c.name), ["A", "C"]);
  assert.equal(result.failed.length, 1);
  assert.equal(result.failed[0].course.name, "B");
  assert.equal(result.login, false);
  assert.deepEqual(progress, ["1/3 A", "2/3 B", "3/3 C"]);
  assert.match(listResultMessage(result).text, /yhdeltä kurssilta: B/);

  const login = moodle({ login: [2] });
  result = await fetchCourseLists(courses, { ...login.options, report: async () => {} });
  assert.equal(result.login, true);
  assert.deepEqual(result.done.map(c => c.name), ["A"]);
  assert.ok(!login.requested.some(url => url.includes("id=3")), "kirjautumisen jälkeen ei jatketa");
  assert.match(listResultMessage(result).text, /^Moodle kirjautui ulos kesken päivityksen\. 1 kurssi ehdittiin päivittää\. Aiemmin haetut tiedot ovat tallella\. Kirjaudu Moodleen/);
  assert.equal(listResultMessage(result).login, true);
  assert.equal(listResultMessage(result).kind, "info");
});

test("väärän kurssin sivu ei päädy luetteloon", async () => {
  const { options } = moodle();
  const reported = [];
  const wrong = { ...options, parse: (doc, info) => ({ ...options.parse(doc, info), moodleId: 999 }) };
  await assert.rejects(fetchCourseList(5, { ...wrong, report: async () => reported.push(1) }), /Kurssisivua ei voitu lukea/);
  assert.equal(reported.length, 0);
});

test("taustaskriptille lähetetään sama sisältö kuin Moodle-sivulta, ei kurssin avausta", () => {
  const message = pageMessage({ moodleId: 4, title: "T", activeSection: "A", activeOrder: 1, tabs: ["A"], dimTabs: [], sections: [] }, "u");
  assert.equal(message.isCurrent, false);
  assert.deepEqual(Object.keys(message).sort(), ["dimTabs", "isCurrent", "moodleId", "section", "sectionOrder", "sections", "tabs", "title", "url"]);
  assert.equal(listResultMessage({ done: [{}], failed: [], login: false }), null);
});

test("tapahtumankäsittelijät poistetaan tageista ennen tulkintaa, teksti säilyy", () => {
  const html = `<a href="#x" onclick="go()" class="nav-link">A</a><img src="i.png" onerror='f()'><button onClick = b()>B</button><p>Huom: online=hyvä, kun on=jotain</p>`;
  assert.equal(stripInlineHandlers(html),
    `<a href="#x" class="nav-link">A</a><img src="i.png"><button>B</button><p>Huom: online=hyvä, kun on=jotain</p>`);
});

test("vastaamaton Moodle ei jätä hakua jumiin: sivu keskeytetään aikarajan jälkeen", async () => {
  const hanging = (url, { signal }) => new Promise((resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted"))));
  const result = await fetchCourseLists([{ id: "c1", name: "Matematiikka", moodleId: 5 }],
    { base: "https://moodle.example.test", report: async () => {}, fetchImpl: hanging, timeout: 20, pause: 0 });
  assert.equal(result.done.length, 0);
  assert.equal(result.failed[0].error, "Moodle ei vastannut ajoissa.");
});

test("kertakirjautumiseen ohjautuva haku tunnistetaan kirjautumistarpeeksi ja loput kurssit jäävät hakematta", async () => {
  const courses = [{ name: "A", moodleId: 1 }, { name: "B", moodleId: 2 }, { name: "C", moodleId: 3 }];
  const expired = moodle({ sso: [1, 2, 3] });
  let checks = 0;
  const result = await fetchCourseLists(courses, { ...expired.options, report: async () => {}, needsLogin: async () => { checks++; return true; } });
  assert.equal(result.login, true);
  assert.equal(result.failed.length, 0);
  assert.equal(expired.requested.length, 1, "vain ensimmäinen kurssisivu haettiin");
  assert.equal(checks, 1);
  assert.match(listResultMessage(result).text, /Kirjaudu Moodleen/);
  assert.doesNotMatch(listResultMessage(result).text, /verkkoyhteys/);
});

test("oikea verkkokatkos ei kehota kirjautumaan, ja haku jatkuu muihin kursseihin", async () => {
  const courses = [{ name: "A", moodleId: 1 }, { name: "B", moodleId: 2 }];
  const offline = moodle({ sso: [1] });
  const result = await fetchCourseLists(courses, { ...offline.options, report: async () => {}, needsLogin: async () => false });
  assert.equal(result.login, false);
  assert.deepEqual(result.done.map(c => c.name), ["B"]);
  assert.match(result.failed[0].error, /Tarkista verkkoyhteys/);
});

// Oletustarkistus (loginStatus): kirjautumisohjaus on kirjautumistarve, mutta yhteysvirhe ei ole,
// vaikka kummassakin loggedIn on false.
test("istunnon tarkistus erottaa kirjautumisohjauksen yhteysvirheestä", async t => {
  const course = [{ name: "A", moodleId: 1 }];
  let session = "expired";
  t.mock.method(globalThis, "fetch", async () => {
    if (session === "offline") throw new TypeError("Failed to fetch");
    return { type: "opaqueredirect", status: 0, ok: false };
  });
  let result = await fetchCourseLists(course, { ...moodle({ sso: [1] }).options, report: async () => {} });
  assert.equal(result.login, true);
  session = "offline";
  result = await fetchCourseLists(course, { ...moodle({ sso: [1] }).options, report: async () => {} });
  assert.equal(result.login, false);
  assert.match(result.failed[0].error, /Tarkista verkkoyhteys/);
});
