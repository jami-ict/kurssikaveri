// popup.js – popupin toiminta (Kurssikaverin kuvake selaimen työkalupalkissa). HTML on views/popupView.js:ssä.
//
// Kulku:
//  1. Avattaessa luetaan aktiivinen välilehti ja tallennetut tiedot, ja popup piirretään (render).
//  2. Avoimelle Moodle-tiedostolle kysytään taustaskriptiltä kohdekurssi (loadFileTarget).
//  3. Määräajat päivitetään Moodlesta (refresh), kun käyttöönotto on tehty.
//  4. Kun tallennetut tiedot muuttuvat, popup piirretään uudelleen. Luonnos, avoimet osiot ja kohdistus säilyvät.
//
// Onnistuneen tallennuksen tai kopioinnin jälkeen popup sulkeutuu hetken kuluttua (shared/saveClose.js),
// ellei käyttäjä jatka popupin käyttöä.

import { citationParts, recentCitation } from "./shared/citation.js";
import { loadAll, save } from "./shared/store.js";
import { escapeHtml, existsMap, openPage, ask, grantFolderPermission, grantNote, refreshMoodle, courseSaveNotice, watchVideoProgress } from "./shared/ui.js";
import { cleanPageTitle } from "./shared/contents.js";
import { popupContext, renderPopup } from "./views/popupView.js";
import * as folder from "./shared/fsstore.js";
import { createSaveClose, SAVE_CLOSE_DELAY } from "./shared/saveClose.js";

// Tallennetut tiedot, joiden muuttuessa popup piirretään uudelleen.
const WATCHED_KEYS = ["settings", "ownEntries", "deadlines", "courses", "downloads", "bookmarks", "courseContent",
  "savedTexts", "publications", "recentCitationId", "citationCopiedId"];

// ---------- Tila ----------

const content = document.getElementById("content");
const openedAt = Date.now();     // Viimeksi tallennettu lähde -kortti näkyy viisi minuuttia tallennuksesta (recentCitation)

// Sulkeutuminen perutaan heti, kun käyttäjä painaa jotain popupissa.
const saveClose = createSaveClose(window);
document.addEventListener("pointerdown", saveClose.cancel, true);
document.addEventListener("keydown", saveClose.cancel, true);

let data, tab, context;          // tallennetut tiedot, aktiivinen välilehti ja sen tulkinta (popupContext)
let draft = null;                // linkkilomakkeen luonnos { url, tabId, title, courseId, note, clip, noteOpen, extrasOpen }
let editing = false;             // tallennetun linkin huomautusta muokataan
let busy = "";                   // käynnissä oleva toiminto: "bookmark", "files", "undo" tai "print"
let bookmarkResult = null;       // linkin tallennuksen tulos { ok, text, … }
let tabResult = null;            // kurssin tai Moodle-tiedoston tallennuksen tulos { kind, text }
let permissionResult = null;     // tallennusluvan, kumoamisen tai muun toiminnon ilmoitus { kind, text }
let refreshing = false;          // määräaikoja haetaan Moodlesta
let refreshError = "";
let copiedItem = null;           // kopioitu lähde: kortti näkyy Kopioitu-tilassa, kunnes popup sulkeutuu
let copying = false;
let citationError = "";
let fileTarget = null;           // avoimen Moodle-tiedoston kohdekurssi { basis, courseId } (background.js: tabTarget)
let fileTargetAsked = false;
let renderNumber = 0;            // tiedot luetaan asynkronisesti: vain viimeisin render-kutsu piirtää
let renderTimer;

// ---------- Piirtäminen ----------

async function render() {
  const number = ++renderNumber;
  const fresh = await loadAll();
  const exists = await existsMap();
  const permission = fresh.settings.storage === "folder" ? await folder.permissionState().catch(() => "prompt") : "granted";
  if (number !== renderNumber) return;
  data = fresh;
  context = popupContext(data, tab);
  prepareDraft();

  const focus = rememberFocus();
  content.innerHTML = renderPopup({
    data, exists, tab, context, permission, now: Date.now(),
    draft, bookmarkResult, tabResult, permissionResult, editing, busy, refreshing, refreshError, fileTarget,
    citationItem: copiedItem || recentCitation(data, openedAt), copied: Boolean(copiedItem), citationError
  });
  content.scrollTop = focus.scroll;
  fitSelectedCourse();
  // Linkkilomake on lukittu tallennuksen ajan.
  content.querySelectorAll("#bookmark-form input,#bookmark-form select,#bookmark-form textarea,#bookmark-form button").forEach(input => {
    input.disabled = Boolean(busy);
  });
  restoreFocus(focus);
}

// Uudelleenpiirto korvaa koko sisällön. Kohdistus, tekstin valinta ja vierityskohta otetaan talteen ja palautetaan,
// jotta taustapäivitys ei keskeytä kirjoittamista. Kenttä löytyy id:llä, painike data-action-arvolla.
function rememberFocus() {
  const active = document.activeElement;
  const inside = content.contains(active);
  const typing = active?.tagName === "TEXTAREA" || (active?.tagName === "INPUT" && active.type === "text");
  return {
    id: inside ? active.id : "",
    action: inside ? active.dataset.action : "",
    selection: typing ? [active.selectionStart, active.selectionEnd] : null,
    scroll: content.scrollTop
  };
}

function restoreFocus(focus) {
  if (!focus.id && !focus.action) return;
  const replacement = focus.id
    ? document.getElementById(focus.id)
    : [...content.querySelectorAll("[data-action]")].find(item => item.dataset.action === focus.action);
  replacement?.focus({ preventScroll: true });
  if (focus.selection && replacement?.setSelectionRange) replacement.setSelectionRange(...focus.selection);
}

// Valitun kurssin koko nimi näytetään listan alla vain, kun se ei mahdu valintalistaan (pitkä nimi katkeaa).
function fitSelectedCourse() {
  const select = document.getElementById("bm-course"), line = document.getElementById("bm-selected");
  if (!select?.selectedOptions || !line || typeof getComputedStyle !== "function") return;
  const style = getComputedStyle(select);
  const measure = document.createElement("canvas").getContext("2d");
  measure.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
  const room = select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  line.hidden = measure.measureText(select.selectedOptions[0]?.text || "").width <= room;
}

// Taustapäivitys: useampi muutos peräkkäin piirretään kerralla.
function scheduleRender() {
  clearTimeout(renderTimer);
  renderTimer = setTimeout(() => render().catch(showLoadError), 0);
}

function showLoadError(error) {
  saveClose.cancel();
  content.innerHTML = `<p class="pp-notice error" role="alert">${escapeHtml(error.message || "Tietoja ei voitu lukea.")}</p>`
    + `<button class="btn" type="button" data-action="retry">Yritä uudelleen</button>`;
}

// ---------- Linkkiluonnos ja tiedoston kohdekurssi ----------

// Luonnos luodaan, kun avoin sivu vaihtuu. Jos sivu on jo kurssin linkeissä, otsikko, kurssi ja huomautus
// tulevat tallennetusta linkistä; muuten kurssiksi ehdotetaan viimeksi valittua.
function prepareDraft() {
  if (context.kind !== "bookmark" || !data.courses.length) { draft = null; return; }
  if (draft?.url === tab.url) return;
  const saved = data.bookmarks.find(item => item.url === tab.url && data.courses.some(course => course.id === item.courseId));
  const recent = data.courses.find(course => course.id === data.viewPrefs.bookmarkCourse);
  draft = {
    url: tab.url, tabId: tab.id,
    title: saved?.title || cleanPageTitle(tab.title, tab.url),
    courseId: saved?.courseId || recent?.id || "",
    note: saved?.note || "",
    clip: false, noteOpen: false, extrasOpen: false
  };
  bookmarkResult = null;
  editing = false;
}

// Kohde haetaan kerran ikkunan avautuessa. Käyttäjän valinta säilyy taustapäivityksissä.
async function loadFileTarget() {
  if (fileTargetAsked || context?.kind !== "pdf") return;
  fileTargetAsked = true;
  try { fileTarget = await ask("tabTarget", { tabId: tab.id }); }
  catch { fileTarget = { basis: null, courseId: null }; }
  await render();
}

// ---------- Toiminnot ----------

// Kurssikaverin sivu tai muu osoite avataan välilehteen, ja popup suljetaan.
async function go(page) {
  await openPage(page);
  window.close();
}

async function openTab(url) {
  await chrome.tabs.create({ url });
  window.close();
}

// Lukee avoimen sivun tekstin (clip.js). Merkintä __kurssikaveriWholePage kertoo clip.js:lle,
// että halutaan koko sivu eikä valintaa.
async function grabPage() {
  try {
    await chrome.scripting.executeScript({ target: { tabId: draft.tabId }, func: () => { window.__kurssikaveriWholePage = true; } });
    const [frame] = await chrome.scripting.executeScript({ target: { tabId: draft.tabId }, files: ["clip.js"] });
    if (!frame?.result) throw new Error("Sivun tekstiä ei saatu luettua. Lataa sivu uudelleen ja yritä uudestaan.");
    if (frame.result.error) throw new Error(frame.result.error);
    return frame.result;
  } catch (error) {
    throw new Error(`Sivun tekstin lukeminen epäonnistui. ${error.message}`);
  }
}

// Tallentaa linkin kurssille, valittaessa myös koko sivun tekstin.
async function saveBookmark() {
  if (busy || !draft) return;
  saveClose.cancel();
  if (!draft.title.trim()) {
    draft.extrasOpen = true;
    bookmarkResult = { ok: false, text: "Kirjoita linkille otsikko." };
    await render();
    document.getElementById("bm-title")?.focus();
    return;
  }
  busy = "bookmark";
  const fields = { url: draft.url, title: draft.title, courseId: draft.courseId, note: draft.note };
  const wantedClip = draft.clip;
  await render();
  try {
    let clip = null;
    if (wantedClip) {
      const page = await grabPage();
      clip = { title: page.title, meta: page.meta || null, selection: false, markdown: page.markdown };
    }
    const saved = await ask("addBookmark", { ...fields, clip });
    const clipSaved = Boolean(saved.clip && !saved.clip.error);
    bookmarkResult = {
      ok: true,
      text: clipSaved ? "Linkki ja koko sivun teksti tallennettu" : saved.updated ? "Linkin tiedot päivitetty" : "Tallennettu kurssin linkkeihin",
      course: saved.course, courseId: fields.courseId, title: fields.title, note: fields.note,
      undoToken: saved.undoToken, clipSaved, warning: saved.clip?.error || ""
    };
    draft.clip = false; // Huomautuksen muokkaus ei tallenna koko sivua uudelleen.
    editing = false;
  } catch (error) { bookmarkResult = { ok: false, text: error.message }; }
  finally { busy = ""; await render(); }
  // Jos sivun teksti jäi tallentamatta, varoitus jää näkyviin eikä popup sulkeudu.
  if (bookmarkResult?.ok && !bookmarkResult.warning) saveClose.start();
}

// Tallentaa avoimen Moodle-kurssin tiedostot tai avoimen Moodle-tiedoston.
async function saveFiles() {
  if (busy) return;
  saveClose.cancel();
  const target = context;
  busy = "files"; tabResult = null; await render();
  // Pitkä video: painikkeeseen "IOT.mp4 · 84 Mt ladattu" sekunnin välein
  const stop = watchVideoProgress(target.kind === "course" ? target.course.moodleId : null,
    () => content.querySelector('[data-action="save-course"],[data-action="save-tab"]'));
  try {
    if (target.kind === "course") {
      tabResult = courseSaveNotice(await ask("saveCourseFiles", { moodleId: target.course.moodleId }));
    } else {
      const saved = await ask("saveFromTab", { tabId: tab.id, courseId: fileTarget?.courseId || null });
      const text = saved.already ? "Tiedosto on jo tallessa." : saved.pending ? "Tallennus odottaa lupaa opintokansioon." : `Tallennettu: ${saved.path}`;
      tabResult = { kind: saved.pending ? "info" : "ok", text };
    }
  } catch (error) { tabResult = { kind: "error", text: error.message }; }
  finally { stop(); busy = ""; await render(); }
  if (tabResult?.kind === "ok") saveClose.start();
}

// Päivittää määräajat Moodlesta. Päivitä-painike pakottaa haun, avaaminen ei.
async function refresh(force = false) {
  if (refreshing) return;
  refreshing = true; refreshError = ""; await render();
  try {
    const result = await refreshMoodle(force ? { force: true } : {});
    if (!result?.ok) refreshError = result?.error || "Moodlen yhteyttä ei voitu tarkistaa.";
  } catch (error) { refreshError = error.message; }
  finally { refreshing = false; await render(); }
}

// Kopioi Viimeksi tallennettu lähde -kortin lähdeluettelomerkinnän ja kuittaa kopioinnin.
async function copyReference(id) {
  const item = recentCitation(data, openedAt);
  if (!item || item.id !== id || copying || copiedItem) return;
  copying = true;
  citationError = "";
  try {
    await navigator.clipboard.writeText(citationParts(data.publications[item.publicationId]).entry);
    copiedItem = item;
    await render();
    // Ilman yhteistä lukkoa: taustan tiedostokirjoitukset voivat varata sen sekunneiksi tallennuksen jälkeen,
    // ja suljettu popup jättäisi kuittauksen tekemättä. Oma avain ei kilpaile minkään muun tallennuksen kanssa.
    await save({ citationCopiedId: item.id });
    // Popup sulkeutuu kuittauksen jälkeen kuten linkin tallennuksessa: Windowsissa se jäisi muuten auki,
    // kun käyttäjä siirtyy liittämään Wordiin. Popupin käyttö peruu sulkemisen, ja määräaikakortti palaa.
    saveClose.start();
    setTimeout(() => { copiedItem = null; scheduleRender(); }, SAVE_CLOSE_DELAY);
  } catch {
    copiedItem = null;
    citationError = "Kopiointi ei onnistunut. Yritä uudelleen.";
    await render();
  } finally { copying = false; }
}

async function grantPermission(button) {
  button.disabled = true;
  try { permissionResult = grantNote(await grantFolderPermission()); }
  catch (error) { permissionResult = { kind: "error", text: error.message }; }
  await render();
}

// Tallennetun linkin huomautusta muokataan samassa lomakkeessa.
async function editNote() {
  editing = true;
  draft.noteOpen = true;
  await render();
  document.getElementById("bm-note")?.focus();
}

// Kumoaa juuri tallennetun linkin tai sen muutoksen. Tallennettu sivun teksti jää kansioon.
async function undoBookmark(button) {
  if (busy) return;
  busy = "undo";
  const result = bookmarkResult;
  button.disabled = true;
  try {
    const undone = await ask("undoBookmark", { token: result.undoToken });
    draft.title = undone.bookmark?.title || cleanPageTitle(tab.title, tab.url);
    draft.note = undone.bookmark?.note || "";
    bookmarkResult = null; editing = false;
    permissionResult = { kind: "ok", text: "Linkin muutos kumottu." };
  } catch (error) { bookmarkResult = { ...result, warning: error.message }; }
  finally { busy = ""; await render(); }
}

// Tulostusversio: sivun teksti välitetään print.html:lle istunnon muistissa.
async function openPrintVersion(button) {
  if (busy) return;
  busy = "print"; button.disabled = true;
  try {
    const page = await grabPage();
    const printClip = { title: draft.title || page.title, meta: page.meta || null, url: page.url, html: page.html, selection: false, time: Date.now() };
    await chrome.storage.session.set({ printClip });
    await openTab(chrome.runtime.getURL("print.html"));
  } catch (error) { bookmarkResult = { ok: false, text: error.message }; }
  finally { busy = ""; await render(); }
}

// ---------- Tapahtumat ----------

// Lomakkeen kentät päivittävät luonnosta. Otsikon muutos näkyy heti lomakkeen yläpuolella.
content.addEventListener("input", event => {
  saveClose.cancel();
  if (!draft || !event.target.name) return;
  const input = event.target;
  draft[input.name] = input.type === "checkbox" ? input.checked : input.value;
  if (input.name === "title") document.getElementById("bm-preview").textContent = input.value;
});

// Kurssin tai koko sivun tekstin valinta muuttaa painikkeen tekstiä, joten popup piirretään uudelleen.
content.addEventListener("change", event => {
  saveClose.cancel();
  if (event.target.id === "pdf-course") {
    fileTarget = { ...fileTarget, courseId: event.target.value || null };
    tabResult = null;
    render().catch(showLoadError);
    return;
  }
  if (["bm-course", "bm-clip"].includes(event.target.id)) {
    draft[event.target.name] = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    bookmarkResult = null;
    render().catch(showLoadError);
  }
});

// Huomautus- ja Lisävalinnat-osion auki/kiinni-tila säilyy uudelleenpiirrossa.
content.addEventListener("toggle", event => {
  const key = event.target.dataset?.draftDetail;
  if (draft && key) draft[key] = event.target.open;
}, true);

// Puuttuva pakollinen kenttä (esim. otsikko) näytetään avaamalla sen osio.
content.addEventListener("invalid", event => {
  const details = event.target.closest("details");
  if (details) details.open = true;
}, true);

content.addEventListener("submit", event => {
  if (event.target.id !== "bookmark-form") return;
  event.preventDefault();
  saveBookmark().catch(showLoadError);
});

content.addEventListener("click", async event => {
  const target = event.target.closest("[data-action],[data-go],[data-external]");
  if (!target) return;
  event.preventDefault();
  if (target.disabled) return;
  saveClose.cancel();
  try {
    if (target.dataset.go) { await go(target.dataset.go); return; }
    if (target.hasAttribute("data-external")) { await openTab(target.href); return; }
    switch (target.dataset.action) {
      case "copy-reference": await copyReference(target.dataset.id); break;
      case "retry": await render(); break;
      case "onboarding": await openTab(chrome.runtime.getURL("onboarding.html")); break;
      case "refresh": await refresh(true); break;
      case "grant": await grantPermission(target); break;
      case "save-course": case "save-tab": await saveFiles(); break;
      case "edit": await editNote(); break;
      case "undo": await undoBookmark(target); break;
      case "print": await openPrintVersion(target); break;
    }
  } catch (error) {
    permissionResult = { kind: "error", text: error.message };
    render().catch(showLoadError);
  }
});

// Otsikkorivin Avaa Kurssikaveri -painike (popup.html)
document.querySelectorAll("[data-page]").forEach(button => button.addEventListener("click", () => go(button.dataset.page).catch(showLoadError)));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && WATCHED_KEYS.some(key => changes[key])) scheduleRender();
});

// ---------- Käynnistys ----------

(async () => {
  [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  await render();
  await loadFileTarget();
  if (data?.settings.onboarded) await refresh();
})().catch(showLoadError);
