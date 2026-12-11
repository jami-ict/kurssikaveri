import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, MOODLE_URL } from "../shared/store.js";
import { fileKey } from "../shared/contents.js";
import { handleSync, partialMessage, fetchMaterialLists } from "../shared/syncbar.js";
import { bind, render } from "../views/coursesView.js";
import { render as renderHome } from "../views/homeView.js";
import { bind as bindSettings, render as renderSettings } from "../views/settingsView.js";

function fixture(t, moodleCourses = [], { signedIn = true, pastCourses = [] } = {}) {
  const data = {
    settings: { ...DEFAULT_SETTINGS, storage: "folder" },
    courses: [], moodleMap: {}, viewPrefs: {}, deadlines: { items: [] }, ownEntries: [],
    courseContent: {}, downloads: {}
  };
  const state = { view: "courses", search: "", importRows: null };
  const events = new Map();
  const sent = [];
  const opened = [];
  const root = {
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener: (name, handler) => events.set(name, handler)
  };
  const ctx = {
    data, state, exists: {},
    render() { this.html = render(this); },
    async refresh() { this.render(); },
    showMessage(kind, text, { login = false } = {}) { state.message = login ? { kind, text, login } : { kind, text }; this.render(); }
  };
  globalThis.chrome = {
    storage: { local: { get: async () => structuredClone(data), set: async changes => Object.assign(data, changes) } },
    runtime: { sendMessage: async message => { sent.push(message); return { ok: true }; } },
    tabs: { create: ({ url }) => opened.push(url) }
  };
  t.after(() => { delete globalThis.chrome; });
  t.mock.method(globalThis, "fetch", async (url, options = {}) => {
    if (!signedIn) return new Response(null, { status: 401 });
    if (url.endsWith("/my/courses.php")) return new Response('{"sesskey":"test"}');
    // Menneet-luokittelu (fetchMoodlePastIds): pastCourses-tunnukset
    const past = String(options.body || "").includes('"classification":"past"');
    return Response.json([{ data: { courses: past ? moodleCourses.filter(c => pastCourses.includes(c.id)) : moodleCourses } }]);
  });
  bind(root, ctx);
  ctx.render();
  return {
    ctx, sent, opened, events,
    signIn: () => { signedIn = true; },
    click: action => events.get("click")({ target: { closest: () => ({ dataset: { action } }) } }),
    select: (row, checked) => events.get("change")({
      target: { dataset: { row, field: "selected" }, type: "checkbox", checked }
    })
  };
}

test("tuonti näyttää vain valintanäkymän ja luo valitun kurssin kansion automaattisesti", async t => {
  const view = fixture(t, [
    { id: 11, fullname: "Anatomia", shortname: "ANA" },
    { id: 22, fullname: "Perushoito", shortname: "PER" }
  ]);
  assert.match(view.ctx.html, /id="course-search"/);
  assert.match(view.ctx.html, /data-action="import"/);

  const loading = view.click("import");
  assert.match(view.ctx.html, /Haetaan kursseja Moodlesta/);
  assert.doesNotMatch(view.ctx.html, /id="course-search"|data-action="refresh"|data-action="import"|Ei vielä kursseja/);
  await loading;
  assert.match(view.ctx.html, /Valitse kurssit Moodlesta/);
  assert.match(view.ctx.html, /Lisää valitut kurssit \(2\)/);
  assert.doesNotMatch(view.ctx.html, /id="imp-folders"|id="course-search"|data-action="refresh"|data-action="import"|Ei vielä kursseja/);

  await view.click("import-cancel");
  assert.match(view.ctx.html, /data-action="import"/);
  assert.match(view.ctx.html, /id="course-search"/);
  await view.click("import");
  view.select(1, false);
  assert.match(view.ctx.html, /Lisää valitut kurssit \(1\)/);
  const importing = view.click("import-confirm");
  assert.match(view.ctx.html, /Tuodaan valittuja kursseja/);
  await importing;

  assert.deepEqual(view.ctx.data.courses.map(course => course.moodleId), [11]);
  assert.deepEqual(view.sent, [{ action: "createCourseFiles", courseIds: [view.ctx.data.courses[0].id] }]);
  assert.match(view.ctx.html, /Lisättiin 1 kurssi/);
  assert.match(view.ctx.html, /id="course-search"/);
  assert.match(view.ctx.html, /class="cr-refresh"[\s\S]*?data-action="fetch-lists"/);
  assert.doesNotMatch(view.ctx.html, /data-action="refresh"/);
});

test("Moodlen tyhjä lista näyttää yhden ilmoituksen ja mahdollisuuden yrittää uudelleen", async t => {
  const view = fixture(t);
  await view.click("import");
  assert.match(view.ctx.html, /Moodlesta ei löytynyt yhtään kurssia/);
  assert.match(view.ctx.html, /Valitse kurssit Moodlesta/);
  assert.match(view.ctx.html, /Yritä uudelleen/);
  assert.doesNotMatch(view.ctx.html, /Kaikki kurssisi ovat jo Kurssikaverissa|open-login|id="course-search"|data-action="layout"|Ei vielä kursseja/);
  await view.click("import-cancel");
  assert.match(view.ctx.html, /id="course-search"/);
  assert.doesNotMatch(view.ctx.html, /Moodlesta ei löytynyt yhtään kurssia/);
});

test("kirjautumisvirhe pysyy tuontinäkymässä, josta voi avata Moodlen ja yrittää uudelleen", async t => {
  const view = fixture(t, [{ id: 11, fullname: "Anatomia", shortname: "ANA" }], { signedIn: false });
  await view.click("import");
  assert.match(view.ctx.html, /Valitse kurssit Moodlesta/);
  assert.match(view.ctx.html, /Avaa Moodle ja kirjaudu/);
  assert.match(view.ctx.html, /Palaa sitten tälle välilehdelle ja paina Yritä uudelleen/);
  assert.match(view.ctx.html, /Palaa kursseihin/);
  assert.doesNotMatch(view.ctx.html, /id="course-search"|data-action="layout"|Ei vielä kursseja/);

  await view.click("open-login");
  assert.deepEqual(view.opened, [`${MOODLE_URL}/my/`]);
  view.signIn();
  await view.click("import");
  assert.match(view.ctx.html, /Lisää valitut kurssit \(1\)/);
  assert.doesNotMatch(view.ctx.html, /open-login|Yritä uudelleen|id="course-search"/);
});

test("Tänään-sivun Päivitä vaihtuu painikkeeksi Etsi tiedostot Moodlesta, kun materiaalit puuttuvat", t => {
  const { ctx } = fixture(t);
  ctx.data.settings.onboarded = true;
  ctx.data.settings.showHomeCalendar = false;
  ctx.data.courses.push(
    { id: "ignored", name: "Päättynyt kurssi", moodleId: 31, status: "completed" },
    { id: "manual", name: "Oma kurssi", moodleId: null, status: "active" }
  );
  let html = renderHome(ctx);
  assert.match(html, /<span>Päivitä<\/span>/);
  assert.doesNotMatch(html, /Etsi tiedostot Moodlesta|materials-notice/);
  ctx.data.deadlines.fetched = Date.now();
  html = renderHome(ctx);
  assert.match(html, /data-sync-status>Päivitetty \d/, "sama aikateksti kuin Kalenteri- ja Kurssit-sivulla");
  delete ctx.data.deadlines.fetched;
  ctx.data.courses.push({ id: "one", name: "Perushoito & anatomia", moodleId: 32, status: "active" });
  html = renderHome(ctx);
  assert.match(html, /Mitään ei vielä tallenneta./);
  assert.match(html, /class="sync-s" type="button" data-action="refresh"[\s\S]*?Etsi tiedostot Moodlesta \(1 kurssi\)/);
  assert.doesNotMatch(html, /<span>Päivitä<\/span>|materials-notice/);

  ctx.data.courses.push({ id: "two", name: "Anatomia", moodleId: 33, status: "active" });
  html = renderHome(ctx);
  assert.match(html, /Mitään ei vielä tallenneta./);
  assert.match(html, /Etsi tiedostot Moodlesta \(2 kurssia\)/);
  assert.equal((html.match(/data-action="refresh"/g) || []).length, 1, "yksi hakupainike");
  ctx.state.view = "courses-unchecked";
  ctx.render();
  assert.match(ctx.html, /Paina Tänään-sivulla <strong>Etsi tiedostot Moodlesta<\/strong>/);
  assert.match(ctx.html, /<a class="backbtn" href="#home"[^>]*>[\s\S]*?<span>Tänään<\/span><\/a>/);
  assert.doesNotMatch(ctx.html, /Päättynyt kurssi|Oma kurssi/);
});

test("Kurssit-sivun päivitys hakee materiaaliluettelon ja säilyttää haun sekä näkymävalinnan", async t => {
  const { ctx, click, sent } = fixture(t);
  ctx.data.courses.push({ id: "one", moodleId: 32, name: "Anatomia", status: "active" });
  ctx.data.viewPrefs.coursesLayout = "list";
  ctx.state.search = "luento";
  const section = { parentElement: null, getAttribute: () => "0", querySelectorAll: () => [] };
  globalThis.document = { querySelector: () => null };
  globalThis.DOMParser = class {
    parseFromString() {
      return { title: "Anatomia", body: { className: "course-32" }, querySelector: () => null,
        querySelectorAll: selector => selector.startsWith("li.section") ? [section] : [] };
    }
  };
  t.after(() => { delete globalThis.document; delete globalThis.DOMParser; });
  const send = chrome.runtime.sendMessage;
  t.mock.method(chrome.runtime, "sendMessage", async message => {
    if (message.action === "pageContent") {
      ctx.data.courseContent[32] = { tabs: [], sections: { Yleistä: { order: 0, items: [] } } };
    }
    return send(message);
  });
  ctx.render();
  assert.match(ctx.html, /<h1>Kurssit<\/h1>[\s\S]*?aria-label="Hae kurssimateriaaleja"[\s\S]*?class="cr-refresh"/);
  assert.match(ctx.html, /Kokeile kurssin, tiedoston tai videon nimeä, tagia tai omaa huomautusta/);
  assert.match(ctx.html, /Etsi tiedostot Moodlesta \(1 kurssi\)/);
  assert.match(ctx.html, /paina <strong>Päivitä<\/strong> sivun yläreunasta ja hae uudelleen/);
  assert.doesNotMatch(ctx.html, /data-action="layout"|data-action="save-all"/);

  await click("refresh");
  assert.deepEqual(sent.map(message => message.action), ["refreshMoodle", "pageContent"]);
  assert.match(ctx.html, /<span>Päivitä<\/span>/);
  assert.match(ctx.html, /id="course-search"[^>]+value="luento"/);
  assert.equal(ctx.data.viewPrefs.coursesLayout, "list");
});

test("vanhentunut Moodle-istunto: Päivitä ei hae kurssisivuja vaan kehottaa kirjautumaan", async t => {
  const { ctx, click, sent, opened } = fixture(t);
  ctx.data.courses.push({ id: "one", moodleId: 32, name: "Anatomia", status: "active" },
    { id: "two", moodleId: 33, name: "Fysiologia", status: "active" });
  globalThis.document = { querySelector: () => null };
  t.after(() => { delete globalThis.document; });
  const pages = [];
  t.mock.method(globalThis, "fetch", async url => { pages.push(url); throw new TypeError("Failed to fetch"); });
  t.mock.method(chrome.runtime, "sendMessage", async message => {
    sent.push(message);
    return message.action === "refreshMoodle" ? { ok: true, result: { login: true, error: "Et ole kirjautunut Moodleen." } } : { ok: true };
  });
  await click("refresh");
  assert.deepEqual(sent.map(message => message.action), ["refreshMoodle"]);
  assert.equal(pages.length, 0, "kurssisivuja ei haettu");
  assert.equal(ctx.state.message.kind, "info", "ei punaista virheilmoitusta");
  assert.match(ctx.state.message.text, /^Moodle on kirjautunut ulos, joten kurssitietoja ei päivitetty\. Aiemmin haetut tiedot ovat tallella\./);
  assert.doesNotMatch(ctx.state.message.text, /verkkoyhteys|Anatomia/);
  assert.match(ctx.html, /<div class="notice info">Moodle on kirjautunut ulos[^<]*<button class="link" type="button" data-action="open-login">Avaa Moodle ja kirjaudu<\/button><\/div>/);
  await click("open-login");
  assert.deepEqual(opened, [`${MOODLE_URL}/my/`]);
});

test("Tänään-sivulla kirjautumiskehotus näkyy kerran, vaikka myös määräajat jäivät hakematta", t => {
  const { ctx } = fixture(t);
  ctx.data.settings.onboarded = true;
  ctx.data.settings.showHomeCalendar = false;
  ctx.state.message = { kind: "info", text: "Moodle on kirjautunut ulos, joten kurssitietoja ei päivitetty.", login: true };
  ctx.data.deadlines.error = "login";
  let html = renderHome(ctx);
  assert.equal((html.match(/Avaa Moodle ja kirjaudu/g) || []).length, 1);
  assert.match(html, /joten määräaikoja ei voitu päivittää/);
  ctx.data.deadlines.error = "";
  html = renderHome(ctx);
  assert.equal((html.match(/Avaa Moodle ja kirjaudu/g) || []).length, 1);
  assert.match(html, /data-action="open-login">Avaa Moodle ja kirjaudu/);
});

test("Kurssien näkymän voi valita Ulkoasu-asetuksissa ja valinta näkyy Kurssit-sivulla", async t => {
  const { ctx } = fixture(t);
  ctx.data.settings.storage = "downloads";
  ctx.data.courses.push({ id: "one", name: "Anatomia", status: "active" });
  ctx.data.viewPrefs = { coursesLayout: "list", bookmarkCourse: "one" };
  const handlers = new Map();
  globalThis.document = { getElementById: () => null };
  t.after(() => { delete globalThis.document; });
  bindSettings({ addEventListener: (name, handler) => handlers.set(name, handler) }, ctx);
  await handlers.get("click")({ target: { closest: () => ({ dataset: { action: "fold", id: "ulkoasu" } }) } });
  assert.match(renderSettings(ctx), /aria-label="Kurssien näkymä"[\s\S]*?name="set-courses-layout" value="list" checked/);
  assert.match(render(ctx), /role="table"/);
  await handlers.get("change")({ target: { name: "set-courses-layout", value: "cards" } });
  assert.deepEqual(ctx.data.viewPrefs, { coursesLayout: "cards", bookmarkCourse: "one" });
  assert.match(render(ctx), /class="cr-cards"/);
  await handlers.get("change")({ target: { name: "set-courses-layout", value: "list" } });
  await handlers.get("click")({ target: { closest: () => ({ dataset: { action: "defaults" } }) } });
  assert.deepEqual(ctx.data.viewPrefs, { coursesLayout: "cards", bookmarkCourse: "one" });
});

test("Tänään-sivun yhteenveto laskee onnistuneet ja lupaa odottavat kurssitallennukset erikseen", async t => {
  const { ctx } = fixture(t);
  ctx.data.settings.storage = "downloads";
  ctx.data.courses.push(
    { id: "one", moodleId: 32, name: "Anatomia", status: "active" },
    { id: "two", moodleId: 33, name: "Perushoito", status: "active" }
  );
  for (const id of [32, 33]) {
    ctx.data.courseContent[id] = { tabs: [], sections: { Alku: { order: 0, items: [{ cmid: id, kind: "file" }] } } };
  }
  t.mock.method(chrome.runtime, "sendMessage", async message => {
    assert.equal(message.action, "saveCourseFiles");
    return { ok: true, result: message.moodleId === 32
      ? { done: 1, total: 1, waiting: 0, failed: [] }
      : { done: 0, total: 1, waiting: 1, failed: [] } };
  });

  await handleSync("save-all", ctx);
  assert.deepEqual(ctx.state.message, {
    kind: "info", text: "Tallennettiin 1 tiedosto. 1 tiedosto odottaa lupaa opintokansioon."
  });
});

test("haku löytää omat tallennukset otsikosta, huomautuksesta ja tagista", () => {
  const data = {
    settings: { ...DEFAULT_SETTINGS, storage: "folder" },
    courses: [{ id: "c1", moodleId: 5, name: "Backend", status: "active" }], moodleMap: {}, viewPrefs: {}, deadlines: { items: [] }, ownEntries: [],
    courseContent: {}, downloads: {}, bookmarks: [],
    savedTexts: [
      { id: "t1", courseId: "c1", url: "https://yle.fi/a/1", title: "Oonan tarina", note: "Näkyykötämänythaulla?", tags: ["testi"], saved: 2 },
      { id: "t2", courseId: "poistettu", url: "https://yle.fi/a/2", title: "Ei kurssia", note: "näkyykö", tags: [], saved: 1 }
    ]
  };
  const state = { view: "courses", search: "näkyykö", importRows: null };
  const html = () => render({ data, state, exists: {} });
  assert.match(html(), /Omat tallennukset \(1\)[\s\S]*Oonan tarina[\s\S]*data-action="open-saved" data-course="c1"/);
  assert.doesNotMatch(html(), /Ei kurssia/);
  state.search = "#testi"; assert.match(html(), /Omat tallennukset \(1\)/);
  state.search = "yle oonan"; assert.match(html(), /Omat tallennukset \(1\)/);
  state.search = "ei löydy mitään"; assert.match(html(), /Ei tuloksia/);
});

test("osittain haettu kurssi ei lukitse pääpainiketta eikä piilota Tallenna koneelle -painiketta", t => {
  const { ctx } = fixture(t);
  ctx.data.settings.onboarded = true;
  ctx.data.settings.showHomeCalendar = false;
  ctx.data.courses.push({ id: "math", name: "Differentiaalilaskenta", moodleId: 40, status: "active" });
  ctx.data.courseContent[40] = { tabs: ["Yleistä", "Viikko 2"], sections: {
    "Yleistä": { order: 0, items: [{ cmid: 1, key: "1", modtype: "resource", kind: "file", name: "Luento 1", moodleUrl: "https://moodle.example.test/mod/resource/view.php?id=1" }] } } };
  let html = renderHome(ctx);
  assert.match(html, /<span>Päivitä<\/span>/);
  assert.doesNotMatch(html, /Etsi tiedostot Moodlesta/);
  assert.match(html, /data-action="save-all"[\s\S]*?Tallenna koneelle \(1\)/);
  const message = partialMessage(ctx);
  assert.equal(message.kind, "info");
  assert.match(message.text, /Differentiaalilaskenta \(Viikko 2\)/);

  // Kokonaan hakematon kurssi: hakutila, mutta toisen kurssin tallennus on silti mahdollinen
  ctx.data.courses.push({ id: "new", name: "Fysiikka", moodleId: 41, status: "active" });
  html = renderHome(ctx);
  assert.match(html, /Etsi tiedostot Moodlesta \(1 kurssi\)/);
  assert.match(html, /Tallenna koneelle \(1\)/);

  ctx.state.view = "courses"; ctx.render();
  assert.match(ctx.html, /0 \/ 1 tiedostoa koneellasi · osa välilehdistä lukematta/);
  // Kurssit-sivulla sama tallennuspainike kuin muilla sivuilla
  assert.match(ctx.html, /class="cr-refresh"[\s\S]*?data-action="save-all"[\s\S]*?Tallenna koneelle \(1\)/);
  ctx.data.courseContent[40].sections["Viikko 2"] = { order: 1, items: [] };
  assert.equal(partialMessage(ctx), null);
});

test("Moodlen menneisiin siirtynyt kurssi ehdotetaan päättyneisiin myös Kurssit-sivulla", async t => {
  const view = fixture(t);
  const { ctx } = view;
  ctx.data.settings.onboarded = true;
  ctx.data.courses.push({ id: "lab", name: "Fysiikan laboraatiot 1", moodleId: 50, status: "active", moodlePast: true });
  ctx.state.view = "courses"; ctx.render();
  assert.match(ctx.html, /Moodle näyttää kurssin Fysiikan laboraatiot 1 menneissä kursseissa\.[\s\S]*?data-action="complete" data-course="lab"[\s\S]*?<h2>Käynnissä<\/h2>/);
  await view.click("complete");
  // click-apuri ei anna data-course-arvoa; tarkistetaan, että pyyntö lähti oikealla toiminnolla
  assert.ok(view.sent.some(message => message.action === "setCourseStatus" && message.status === "completed"));
});

test("Moodlessa näkymästä poistettu kurssi ehdotetaan päättyneisiin Kurssit- ja Tänään-sivulla", async t => {
  const view = fixture(t);
  const { ctx } = view;
  ctx.data.settings.onboarded = true;
  const ended = Math.floor(Date.now() / 1000) - 10 * 86400;
  ctx.data.courses.push(
    { id: "opas", name: "Opiskelijan opas", moodleId: 50, status: "active", moodleHidden: true },
    // Päättynyt ja näkymästä poistettu: vain päättymisehdotus, ei kahta korttia samasta kurssista
    { id: "eng", name: "Englanti", moodleId: 51, status: "active", end: ended, moodleHidden: true });
  ctx.state.view = "courses"; ctx.render();
  assert.match(ctx.html, /Poistit kurssin Opiskelijan opas näkymästä Moodlessa\.<\/strong>\s*Siirretäänkö se Kurssikaverissa päättyneisiin\?[\s\S]*?data-action="complete" data-course="opas">Siirrä päättyneisiin[\s\S]*?data-action="keep-active" data-course="opas">Pidä käynnissä[\s\S]*?<h2>Käynnissä<\/h2>/);
  assert.match(ctx.html, /Englanti päättyi/);
  assert.doesNotMatch(ctx.html, /Poistit kurssin Englanti/);
  const home = renderHome(ctx);
  assert.match(home, /Poistit kurssin Opiskelijan opas näkymästä Moodlessa[\s\S]*?data-action="keep-active"/);
  assert.doesNotMatch(home, /Poistit kurssin Englanti/);

  await view.click("keep-active");
  const message = view.sent.find(m => m.action === "setCourseStatus");
  assert.equal(message.hiddenHandled, true);
  assert.equal(message.status, undefined, "Pidä käynnissä ei muuta tilaa");
  assert.equal(message.endHandled, undefined, "eikä estä myöhempää päättymisehdotusta");

  ctx.data.courses[0].hiddenHandled = true;
  ctx.render();
  assert.doesNotMatch(ctx.html, /Poistit kurssin/);
  assert.doesNotMatch(renderHome(ctx), /Poistit kurssin/);
});

test("haun jälkeen tallennuspainikkeen vieressä kerrotaan, että tiedostot ovat vielä tallentamatta", async t => {
  const view = fixture(t);
  const { ctx } = view;
  ctx.data.settings.onboarded = true;
  ctx.data.courses.push({ id: "math", name: "Differentiaalilaskenta", moodleId: 40, status: "active" });
  ctx.data.courseContent[40] = { tabs: ["Yleistä"], sections: {
    "Yleistä": { order: 0, items: [{ cmid: 1, key: "1", modtype: "resource", kind: "file", name: "Luento 1", moodleUrl: "https://moodle.example.test/mod/resource/view.php?id=1" }] } } };
  ctx.state.view = "courses"; ctx.render();
  assert.doesNotMatch(ctx.html, /ei vielä koneellasi/, "ei tekstiä ennen hakua");
  await fetchMaterialLists(ctx, []);
  ctx.render();
  assert.match(ctx.html, /data-sync-status>1 tiedosto ei vielä koneellasi<[\s\S]*?data-action="save-all"[\s\S]*?Tallenna koneelle \(1\)/);
  assert.equal((ctx.html.match(/data-action="save-all"/g) || []).length, 1, "tallennuspainike vain kerran");
  const home = renderHome(ctx);
  assert.match(home, /1 kurssilla on <strong>1 tiedosto tallentamatta<\/strong>/, "Tänään-sivulla oma rivi");
  assert.doesNotMatch(home, /ei vielä koneellasi/, "ei samaa tietoa kahdesti Tänään-sivulla");
});

test("tuonnin jälkeinen haku laskee vain käynnissä olevat kurssit, kuten Tänään-sivu", t => {
  const { ctx } = fixture(t);
  ctx.data.settings.onboarded = true;
  ctx.data.courses.push(
    { id: "a", name: "Backend", moodleId: 60, status: "active" },
    { id: "b", name: "Web-sivut", moodleId: 61, status: "active" },
    { id: "c", name: "Työyhteisöosaaminen", moodleId: 62, status: "completed" });
  ctx.state.listOffer = { courseIds: ["a", "b", "c"], busy: false, progress: "" };
  ctx.state.view = "courses"; ctx.render();
  assert.match(ctx.html, /data-action="fetch-lists"[\s\S]*?Etsi tiedostot Moodlesta \(2 kurssia\)/);
  assert.match(renderHome(ctx), /Etsi tiedostot Moodlesta \(2 kurssia\)/);
});

test("Moodlen menneissä oleva kurssi tulee tuontiin Päättynyt-tilassa, vaikka loppupäivä on tulevaisuudessa", async t => {
  const future = Math.floor(Date.now() / 1000) + 30 * 86400;
  const past = Math.floor(Date.now() / 1000) - 120 * 86400;
  const view = fixture(t, [
    { id: 11, fullname: "Fysiikan laboraatiot 1", shortname: "FYS", startdate: past, enddate: future },
    { id: 22, fullname: "Backend-ohjelmointi", shortname: "BE", startdate: past, enddate: future }
  ], { pastCourses: [11] });
  await view.click("import");
  const html = view.ctx.html;
  const row = id => html.slice(html.indexOf(`id="imp-status-${id}"`), html.indexOf("</select>", html.indexOf(`id="imp-status-${id}"`)));
  assert.match(row(0), /value="completed" selected/);
  assert.match(row(1), /value="active" selected/);
  assert.match(html, /Fysiikan laboraatiot 1 · Moodlessa menneissä kursseissa/);
  await view.click("import-confirm");
  const fys = view.ctx.data.courses.find(course => course.moodleId === 11);
  assert.equal(fys.status, "completed");
  assert.equal(fys.moodlePast, true);
  assert.equal(view.ctx.data.courses.find(course => course.moodleId === 22).moodlePast, false);
});

test("tuonti ei valitse Moodlessa näkymästä poistettua kurssia valmiiksi, mutta sen voi valita itse", async t => {
  const start = Math.floor(Date.now() / 1000) - 900 * 86400;
  const view = fixture(t, [
    { id: 11, fullname: "Anatomia", shortname: "ANA" },
    { id: 50, fullname: "Opiskelijan opas", shortname: "opas", startdate: start, enddate: 0, hidden: true }
  ]);
  await view.click("import");
  const html = view.ctx.html;
  assert.match(html, /Opiskelijan opas · poistettu näkymästä Moodlessa/);
  assert.doesNotMatch(html, /piilotettu Moodlessa/);
  assert.match(html, /id="imp-sel-0"[^>]* checked/);
  assert.doesNotMatch(html, /id="imp-sel-1"[^>]* checked/);
  assert.match(html, /Lisää valitut kurssit \(1\)/);

  view.select(1, true);
  await view.click("import-confirm");
  const opas = view.ctx.data.courses.find(course => course.moodleId === 50);
  assert.equal(opas.status, "active");
  assert.deepEqual([opas.moodleHidden, opas.hiddenHandled], [true, true]);
  view.ctx.state.view = "courses"; view.ctx.render();
  assert.match(view.ctx.html, /<h2>Käynnissä<\/h2>/);
  assert.doesNotMatch(view.ctx.html, /Poistit kurssin/, "itse valitusta kurssista ei kysytä heti tuonnin jälkeen");
});

test("päättyneen lukukauden kursseilla on omat Etsi- ja Tallenna-painikkeet, jotka koskevat vain niitä", async t => {
  const view = fixture(t);
  const { ctx } = view;
  ctx.data.settings.onboarded = true;
  ctx.data.settings.storage = "downloads";
  const autumn = Math.floor(new Date(2026, 8, 1).getTime() / 1000);
  ctx.data.courses.push(
    { id: "fys", name: "Fysiikan laboraatiot 1", moodleId: 70, status: "completed", start: autumn, semester: "2026-2027" },
    { id: "tyo", name: "Työyhteisöosaaminen", moodleId: 71, status: "completed", start: autumn, semester: "2026-2027" },
    { id: "be", name: "Backend", moodleId: 72, status: "active" });
  const file = id => ({ tabs: [], sections: { Alku: { order: 0, items: [{ cmid: id, key: String(id), kind: "file", name: `Luento ${id}` }] } } });
  ctx.data.courseContent[71] = file(71);
  ctx.data.courseContent[72] = file(72);
  ctx.state.view = "courses"; ctx.render();
  const past = ctx.html.slice(ctx.html.indexOf("<h2>Päättyneet</h2>"));
  assert.match(past, /Fysiikan laboraatiot 1<\/span>\s*<span class="af">Tiedostoja ei vielä etsitty<\/span>/);
  assert.match(past, /Työyhteisöosaaminen<\/span>\s*<span class="af">0 \/ 1 tiedostoa koneellasi<\/span>/);
  assert.match(past, /data-action="fetch-term"[^>]*>[\s\S]*?Etsi tiedostot Moodlesta \(1 kurssi\)/);
  assert.match(past, /data-action="save-term"[^>]*>[\s\S]*?Tallenna koneelle \(1\)/);

  const saved = [];
  let during = "";
  t.mock.method(chrome.runtime, "sendMessage", async message => {
    saved.push(message.moodleId);
    during = ctx.html; // tallennus kesken: painike kertoo sen ja latauskuvake liikkuu (luokka busy)
    return { ok: true, result: { done: 1, total: 1, waiting: 0, failed: [] } };
  });
  const term = past.match(/data-action="save-term" data-term="([^"]+)"/)[1];
  await view.events.get("click")({ target: { closest: () => ({ dataset: { action: "save-term", term } }) } });
  assert.deepEqual(saved, [71], "vain lukukauden kurssi, ei käynnissä olevaa Backendiä");
  assert.match(during, /class="btn primary busy" type="button" data-action="save-term"[^>]*>[\s\S]*?Tallennetaan…/);
  assert.doesNotMatch(ctx.html, /class="btn primary busy"/, "tallennuksen jälkeen painike palaa ennalleen");
});

test("tallennuksen aikana painikkeen vieressä näkyy eteneminen megatavuina eikä toista Tallennetaan-tekstiä", async t => {
  const { fileKey } = await import("../shared/contents.js");
  const { saveCourses } = await import("../shared/syncbar.js");
  const { ctx } = fixture(t);
  ctx.data.settings.onboarded = true;
  ctx.data.settings.storage = "downloads";
  const course = { id: "be", name: "Backend", moodleId: 80, status: "active" };
  ctx.data.courses.push(course);
  const item = cmid => ({ cmid, key: String(cmid), kind: "file", name: `Luento ${cmid}` });
  ctx.data.courseContent[80] = { tabs: [], sections: { Alku: { order: 0, items: [item(1), item(2)] } } };
  ctx.state.view = "courses";
  let during = "", live = "";
  const status = { textContent: "" };
  globalThis.document = { querySelector: selector => (selector === "[data-sync-status]" ? status : null) };
  t.after(() => { delete globalThis.document; });
  const MiB = 1048576;
  t.mock.method(chrome.runtime, "sendMessage", async message => {
    // Kesken oleva video (background.js: videoProgress)
    if (message.action === "videoProgress") return { ok: true, result: [{ name: "Luento 2.mp4", loaded: 84 * MiB, total: 158 * MiB }] };
    // Taustaskripti on tallentanut ensimmäisen tiedoston (koko kirjattu), toinen on vielä kesken
    ctx.data.downloads.d1 = { id: "d1", courseId: "be", moodleId: 80, fileKey: fileKey(1), status: "filed", state: "complete",
      stored: "folder", size: 5 * MiB, time: Date.now() };
    ctx.render();
    during = ctx.html;
    await new Promise(resolve => setTimeout(resolve, 1100)); // tila päivittyy sekunnin välein ilman uudelleenpiirtoa
    live = status.textContent;
    return { ok: true, result: { done: 2, total: 2, waiting: 0, failed: [] } };
  });
  await saveCourses(ctx, [course]);
  assert.match(during, /data-sync-status>5,0 Mt tallennettu · 1 \/ 2 tiedostoa</);
  assert.equal(live, "89 Mt tallennettu · 1 / 2 tiedostoa · video 84 / 158 Mt");
  assert.equal(ctx.state.slowRedraw, false, "harvennettu piirto päättyy tallennuksen jälkeen");
});

test("ilman opintokansion lupaa Kurssit-sivu ei väitä tiedostoja koneella oleviksi ja tarjoaa luvan antamista", t => {
  const { ctx } = fixture(t);
  ctx.data.settings.folderName = "Opinnot";
  ctx.data.courses.push({ id: "k1", moodleId: 50, name: "Opiskelijan opas", status: "active" });
  ctx.data.courseContent[50] = { tabs: ["Yleistä"], sections: { Yleistä: { order: 0, items: [{ cmid: 601, kind: "file", name: "Opiskelijan ohje" }] } } };
  ctx.data.downloads = { d1: { id: "d1", courseId: "k1", moodleId: 50, fileKey: fileKey(601), status: "filed", state: "complete", stored: "folder", path: "Opiskelijan opas/Yleistä/Opiskelijan-ohje.pdf" } };

  ctx.render();
  assert.match(ctx.html, /Kaikki tiedostot koneellasi/);
  assert.doesNotMatch(ctx.html, /data-action="grant-folder"/);

  ctx.exists = { folderFiles: null, unverified: true };
  ctx.render();
  assert.doesNotMatch(ctx.html, /Kaikki tiedostot koneellasi/);
  assert.match(ctx.html, /Kaikki tiedostot tallennettu aiemmin · kansiota ei voitu tarkistaa/);
  assert.match(ctx.html, /ei pääse opintokansioon "Opinnot"/);
  assert.match(ctx.html, /data-action="grant-folder">Anna lupa</);

  ctx.data.viewPrefs.coursesLayout = "list";
  ctx.render();
  assert.match(ctx.html, /1\/1 · ei tarkistettu/);
  assert.doesNotMatch(ctx.html, /cr-ok/);
});
