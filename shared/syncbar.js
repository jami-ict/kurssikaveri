// syncbar.js – Päivitä- ja tallennuspainike Tänään-, Kalenteri- ja Kurssit-sivuilla.
//
// Päivitä hakee Moodlesta määräajat ja aktiivisten kurssien materiaaliluettelot (shared/courseFetch.js:
// vain kurssisivut ja niiden välilehdet). Tallenna koneelle tallentaa kurssien puuttuvat tiedostot.
// Tilat: ei uutta ("Päivitetty 9.42") → päivitetään ("Päivitetään 3/8 · Kurssi…") → uusia löytyi
// ("Tallenna koneelle (N)" liukuu esiin ja viereen "N tiedostoa ei vielä koneellasi") → tallennettu ("N tiedostoa tallennettu" hetken ajan).
// Käyttö: renderSync(ctx) palauttaa HTML:n, handleSync(action, ctx) hoitaa painallukset.

import { escapeHtml, refreshMoodle, saveCourseFiles, courseSaveNotice, ask } from "./ui.js";
import { courseSummary, formatDay } from "./status.js";
import { mt } from "./barState.js";
import { icon } from "./icons.js";
import { moodleBase } from "./store.js";
import { fetchCourseLists, pageMessage, listResultMessage } from "./courseFetch.js";
import * as folder from "./fsstore.js";

let refreshing = false;
let saving = false;
let savedNote = "";
let progressText = ""; // materiaaliluetteloiden haun eteneminen
let saveProgress = null; // tallennus kesken: { ids: kurssit, start: niiden tallennetut tiedostot alussa, since: alkuaika, loads: kesken olevat videot }
let saveHint = false;   // haku tehty: painikkeen viereen "N tiedostoa ei vielä koneellasi" (haku ei tallenna mitään)

// Materiaaliluetteloiden haku. courses = kurssit, onProgress(teksti) haun etenemisestä.
// hint = false: ei käynnissä olevien kurssien tallennuskehotetta (esim. päättyneiden kurssien haku).
// Palauttaa haun tuloksen (shared/courseFetch.js: fetchCourseLists).
// Haun aikana sivua ei piirretä uudelleen jokaisen tallennetun välilehden jälkeen (state.holdRedraw, library.js):
// jatkuva uudelleenpiirto käynnistäisi animaatiot alusta ja sivu nykisi. Kutsuja piirtää sivun lopuksi (ctx.refresh).
export async function fetchMaterialLists(ctx, courses, onProgress = () => {}, { hint = true } = {}) {
  ctx.state.holdRedraw = true;
  try {
    const result = await fetchCourseLists(courses, {
      base: moodleBase(ctx.data.settings),
      report: (parsed, url) => ask("pageContent", pageMessage(parsed, url)),
      onProgress: (index, total, course) => onProgress(total > 1
        ? `Päivitetään ${index}/${total} · ${course.name}…` : `Päivitetään ${course.name}…`)
    });
    if (hint) saveHint = true;
    return result;
  } finally {
    ctx.state.holdRedraw = false;
  }
}

// Haun jälkeen: kurssit, joilta osa välilehdistä jäi lukematta (haku onnistui, mutta välilehden sisältöä ei saatu).
// Kerrotaan nimeltä, jotta painiketta ei paineta turhaan uudelleen. Palauttaa { kind, text } tai null.
export function partialMessage(ctx, courses = null) {
  const rows = activeSummaries(ctx)
    .filter(({ course, s }) => course.moodleId && s.collectedTabs && s.unreadTabs.length && (!courses || courses.some(c => c.id === course.id)));
  if (!rows.length) return null;
  const list = rows.map(({ course, s }) => `${course.name} (${s.unreadTabs.join(", ")})`).join("; ");
  return { kind: "info", text: `Tiedostot etsittiin, mutta osa välilehdistä jäi lukematta: ${list}. Muiden kurssien tiedostot voit tallentaa normaalisti; puuttuvan osan näet Moodlessa.` };
}

// Etenemisteksti paikalleen ilman koko sivun uudelleenpiirtoa
function showProgress(ctx, text) {
  progressText = text;
  const el = document.querySelector("[data-sync-status]");
  if (el) el.textContent = text;
  else ctx.render();
}

// Tallennettavaa: tallentamattomia tiedostoja tai kansioita, joiden sisältö selviää tallennettaessa
const hasWork = s => s.unsaved > 0 || s.unknownFolders > 0;

function clock(ms) { const d = new Date(ms); return `${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`; }
function sameDay(a, b) { return new Date(a).toDateString() === new Date(b).toDateString(); }

function activeSummaries(ctx) {
  return ctx.data.courses
    .filter(course => course.status === "active")
    .map(course => ({ course, s: courseSummary(ctx.data, course, ctx.exists) }));
}

function unsavedNote(unsaved, files) {
  if (!files.length) return "";
  const target = files.length === 1 ? `#course=${encodeURIComponent(files[0].course.id)}` : "#courses-unsaved";
  return `<div class="material-notes"><span>${files.length} kurssilla on <strong>${unsaved} ${unsaved === 1 ? "tiedosto" : "tiedostoa"} tallentamatta</strong>.
    <a href="${target}">Näytä ${files.length === 1 ? "kurssi" : "kurssit"}</a></span></div>`;
}

export function renderSync(ctx, { homeSummaries } = {}) {
  const active = homeSummaries ? homeSummaries.filter(({ course }) => course.status === "active") : activeSummaries(ctx);
  const files = active.filter(({ s }) => s.unsaved > 0);
  const work = active.some(({ s }) => hasWork(s));
  const unsaved = files.reduce((sum, { s }) => sum + s.unsaved, 0);
  const fetched = ctx.data.deadlines.fetched;
  // Kurssit, joilta ei ole haettu vielä mitään: Päivitä-painike vaihtuu korostetuksi "Etsi tiedostot Moodlesta (N)".
  // Vieressä selite "Mitään ei vielä tallenneta.": haku ei tallenna, tallennus on oma painikkeensa.
  // Kurssi, jolta puuttuu vain osa välilehdistä, ei lukitse pääpainiketta hakutilaan: puuttuva osa näkyy
  // kurssin kortissa ja sivulla, ja haun jälkeinen ilmoitus kertoo sen (partialMessage).
  const missing = active.filter(({ course, s }) => course.moodleId && !s.collectedTabs);
  const fetchFirst = missing.length > 0 && !refreshing && !saving;
  let text = "";
  if (refreshing) text = progressText || "Päivitetään…";
  else if (saving) text = saveProgressText(ctx);
  else if (savedNote && (!homeSummaries || !unsaved)) text = savedNote;
  else if (fetchFirst) {
    text = "Mitään ei vielä tallenneta.";
  }
  // Haun jälkeen kerrotaan, että löydetyt tiedostot ovat vielä tallentamatta. Häviää tallennuksen alkaessa.
  // Tänään-sivulla sama tieto on jo rivillä "N kurssilla on X tiedostoa tallentamatta" (unsavedNote).
  else if (saveHint && unsaved && !homeSummaries) text = `${unsaved} ${unsaved === 1 ? "tiedosto" : "tiedostoa"} ei vielä koneellasi`;
  // Sama aikateksti kaikilla sivuilla: Päivitä hakee sekä määräajat että kurssien tiedostot
  else if (fetched) text = `Päivitetty ${sameDay(fetched, Date.now()) ? "" : formatDay(fetched) + " klo "}${clock(fetched)}`;

  const saveLabel = `Tallenna koneelle${unsaved ? ` (${unsaved})` : ""}`;
  const saveButton = (homeSummaries ? work : unsaved > 0) && (homeSummaries || !savedNote)
    ? `<button class="sync-s${saving ? " busy" : ""}" type="button" data-action="save-all" ${saving || refreshing ? "disabled" : ""}>${icon("download")}${saving ? "Tallennetaan…" : saveLabel}</button>`
    : "";
  return `${homeSummaries ? unsavedNote(unsaved, files) : ""}
    <span class="sync-wrap">
      <span class="muted" aria-live="polite" data-sync-status>${escapeHtml(text)}</span>
      <span class="sync" role="group" aria-label="Moodle">
        ${fetchFirst
          ? `<button class="sync-s" type="button" data-action="refresh"
              title="Kurssikaveri katsoo Moodlesta, mitä tiedostoja, linkkejä ja videoita kursseillasi on. Tiedostot tallennat koneelle sen jälkeen erikseen.">${icon("refresh")}Etsi tiedostot Moodlesta (${missing.length} ${missing.length === 1 ? "kurssi" : "kurssia"})</button>`
          : `<button class="sync-r${refreshing ? " spin" : ""}" type="button" data-action="refresh" ${refreshing || saving ? "disabled" : ""}
              title="Päivitä määräajat ja etsi kurssien uudet tiedostot Moodlesta. Mitään ei vielä tallenneta.">${icon("refresh")}<span>Päivitä</span></button>`}
        ${saveButton}
      </span>
    </span>`;
}

// Tallennettujen ja tallentamattomien tiedostojen määrä annetuilla kursseilla
function fileCountsOf(ctx, ids) {
  let saved = 0, unsaved = 0;
  for (const course of ctx.data.courses) {
    if (!ids.has(course.id)) continue;
    const s = courseSummary(ctx.data, course, ctx.exists);
    saved += s.saved; unsaved += s.unsaved;
  }
  return { saved, unsaved };
}

// Tämän tallennuksen aikana tallennettujen tiedostojen koko (background.js kirjaa koon tallennukseen: entry.size)
function savedBytesOf(ctx, ids, since) {
  let bytes = 0;
  for (const entry of Object.values(ctx.data.downloads)) {
    if (ids.has(entry.courseId) && entry.state === "complete" && entry.time >= since && entry.size) bytes += entry.size;
  }
  return bytes;
}

// Koko: "84 Mt", "8,4 Mt", yli gigatavu "1,2 Gt"
function sizeText(bytes) {
  return bytes >= 1073741824 ? `${(bytes / 1073741824).toFixed(1).replace(".", ",")} Gt` : `${mt(bytes)} Mt`;
}

// Tallennuksen eteneminen painikkeen viereen: "1,2 Gt tallennettu · 34 / 92 tiedostoa · video 84 / 158 Mt".
// Videon nimeä ei näytetä: nimen pituuden vaihtelu siirtäisi tekstiä painikkeiden vierestä niiden alle ja takaisin.
// Megatavut kasvavat myös ison videon aikana (kesken oleva video mukana), joten eteneminen näkyy, vaikka tiedostomäärä
// seisoo. Kokonaiskokoa ei tiedetä etukäteen: Moodle kertoo tiedoston koon vasta, kun sen lataus alkaa.
// Tiedostojen kokonaismäärä = tallennetut + vielä puuttuvat, koska kansioiden sisältö voi selvitä vasta tallennettaessa.
function saveProgressText(ctx) {
  if (!saveProgress) return "Tallennetaan…";
  const { ids, since, loads } = saveProgress;
  const { saved, unsaved } = fileCountsOf(ctx, ids);
  const done = Math.max(0, saved - saveProgress.start);
  const total = done + unsaved;
  // Ei koskaan taaksepäin: valmistunut video poistuu kesken olevista hetkeä ennen kuin se näkyy tallennettuna
  const bytes = saveProgress.bytes = Math.max(saveProgress.bytes, savedBytesOf(ctx, ids, since) + loads.reduce((sum, load) => sum + load.loaded, 0));
  const parts = [];
  if (bytes) parts.push(`${sizeText(bytes)} tallennettu`);
  if (total) parts.push(`${done} / ${total} ${total === 1 ? "tiedosto" : "tiedostoa"}`);
  const video = loads[0];
  if (video) parts.push(`video ${mt(video.loaded)}${video.total ? ` / ${mt(video.total)}` : ""} Mt`);
  return parts.join(" · ") || "Tallennetaan…";
}

// Kesken olevan videon eteneminen sekunnin välein: tila päivittyy ilman sivun uudelleenpiirtoa
function watchSaveProgress(ctx) {
  const timer = setInterval(async () => {
    if (!saveProgress) return;
    let loads;
    try { loads = await ask("videoProgress"); } catch (error) { return; }
    if (!saveProgress || !Array.isArray(loads)) return;
    saveProgress.loads = loads;
    const el = document.querySelector("[data-sync-status]");
    if (el && saveProgress) el.textContent = saveProgressText(ctx);
  }, 1000);
  return () => clearInterval(timer);
}

// Onko päivitys tai tallennus kesken (painikkeiden estämiseen muualla sivulla)
export function syncBusy() { return refreshing || saving; }

// Tallentamattomien tiedostojen määrä käynnissä olevilla kursseilla
export function unsavedCount(ctx) {
  return activeSummaries(ctx).reduce((sum, { s }) => sum + s.unsaved, 0);
}

// Palauttaa true, jos painallus kuului tälle painikeryhmälle
export async function handleSync(action, ctx) {
  if (action === "refresh") {
    if (refreshing || saving) return true;
    refreshing = true; savedNote = ""; progressText = "Päivitetään määräajat…"; ctx.state.message = null; ctx.render();
    let result = null;
    try {
      ctx.state.holdRedraw = true; // määräaikojen tallennus ei piirrä sivua uudelleen kesken päivityksen
      const moodle = await refreshMoodle({ force: true });
      if (moodle?.result?.login) {
        // Moodle-istunto on vanhentunut: jokainen kurssisivun haku ohjautuisi koulun kertakirjautumiseen ja epäonnistuisi
        result = { done: [], failed: [], login: true };
      } else {
        const courses = activeSummaries(ctx).map(({ course }) => course);
        result = await fetchMaterialLists(ctx, courses, text => showProgress(ctx, text));
      }
    } catch (error) {
      result = null;
      ctx.state.message = { kind: "error", text: error.message };
    } finally { refreshing = false; progressText = ""; ctx.state.holdRedraw = false; }
    await ctx.refresh();
    const message = listResultMessage(result) || (result ? partialMessage(ctx) : null);
    if (message) ctx.showMessage(message.kind, message.text, message);
    return true;
  }
  if (action === "open-login") { // kirjautumisilmoituksen painike (shared/ui.js: noticeHtml)
    chrome.tabs.create({ url: `${moodleBase(ctx.data.settings)}/my/` });
    return true;
  }
  if (action === "save-all") {
    await saveCourses(ctx, activeSummaries(ctx).filter(({ s }) => hasWork(s)).map(({ course }) => course));
    return true;
  }
  return false;
}

// Tallentaa annettujen kurssien puuttuvat tiedostot (Tallenna koneelle; Kurssit-sivulla myös päättyneen lukukauden kurssit).
// Pyytää ensin kansion luvan, näyttää lopuksi yhteenvedon. Kutsu suoraan painalluksesta (Chromen lupakysely).
export async function saveCourses(ctx, courses) {
  if (refreshing || saving) return;
  ctx.state.message = null;
  // Kansion lupa kysytään heti painalluksesta (Chrome sallii kyselyn vain käyttäjän toiminnon jälkeen)
  if (ctx.data.settings.storage === "folder" && await folder.permissionState() !== "granted") {
    let state = "denied";
    try { state = await folder.requestPermission(); } catch (error) { /* käsitellään alla */ }
    if (state !== "granted") {
      ctx.showMessage("error", "Tiedostoja ei tallennettu, koska Chrome ei antanut lupaa opintokansioon. Paina Tallenna koneelle uudelleen ja valitse Salli.");
      return;
    }
  }
  const ids = new Set(courses.map(course => course.id));
  saveProgress = { ids, start: fileCountsOf(ctx, ids).saved, since: Date.now(), loads: [], bytes: 0 };
  const stopWatch = watchSaveProgress(ctx);
  saving = true; saveHint = false;
  // Sivu piirretään tallennuksen aikana harvakseltaan (library.js): kortit ja eteneminen päivittyvät, sivu ei nyi
  ctx.state.slowRedraw = true;
  ctx.render();
  const totals = { done: 0, total: 0, waiting: 0, failed: [] };
  const errors = [];
  try {
    for (const course of courses) {
      try {
        const result = await saveCourseFiles(course.moodleId);
        totals.done += result.done;
        totals.total += result.total;
        totals.waiting += result.waiting;
        totals.failed.push(...result.failed.map(f => ({ ...f, where: `${course.name} › ${f.where}` })));
      } catch (error) {
        errors.push(`${course.name}: ${error.message}`);
      }
    }
  } finally { saving = false; saveProgress = null; ctx.state.slowRedraw = false; stopWatch(); }
  const hasNotice = totals.waiting || totals.failed.length || errors.length;
  savedNote = !hasNotice && totals.done ? `${totals.done} ${totals.done === 1 ? "tiedosto" : "tiedostoa"} tallennettu` : "";
  if (savedNote) setTimeout(() => { savedNote = ""; ctx.render(); }, 4000);
  await ctx.refresh();
  if (hasNotice) {
    const notice = courseSaveNotice(totals);
    const messages = totals.done || totals.waiting || totals.failed.length ? [notice.text, ...errors] : errors;
    ctx.showMessage(errors.length ? "error" : notice.kind, messages.join(" "));
  }
}
