// popupView.js – popupin HTML (Kurssikaverin kuvake selaimen työkalupalkissa).
//
// Popupin kortit järjestyksessä:
//  1. Seuraava määräaika. Viisi minuuttia lähdeviitteellisen tallennuksen jälkeen sen tilalla on
//     Viimeksi tallennettu lähde (shared/citation.js: recentCitation).
//  2. Tallennus: avoimen sivun linkki, avoimen Moodle-kurssin tiedostot tai avoin Moodle-tiedosto.
//     Asetuksella popupFirst = "save" kortit 1 ja 2 vaihtavat paikkaa.
//  3. Uutta kursseilla
//  4. Vaatii huomiota
// Ennen käyttöönottoa ja ennen kurssien tuontia näytetään vain aloituskortti.
//
// Tiedosto muodostaa vain HTML:n saamastaan tilasta (state). Tiedot luetaan ja tapahtumat liitetään popup.js:ssä.

import { moodleBase } from "../shared/store.js";
import { escapeHtml as esc, attentionCount, attentionItems, courseImportNotice } from "../shared/ui.js";
import { courseSummary, relativeDays, formatDay } from "../shared/status.js";
import { upcomingEvents, dateKey, eventTimeText } from "../shared/agenda.js";
import { colorVars } from "../shared/colors.js";
import { videoInfo, formatStart } from "../shared/contents.js";
import { saveCourseText } from "../shared/barState.js";
import { changeText, submissionLabels } from "../shared/courseOverview.js";

// ---------- Apufunktiot ----------

const pageUrl = page => `library.html#${page}`;
const coursePage = id => `course=${encodeURIComponent(id)}`;
const safeWebUrl = value => /^https?:\/\//i.test(value || "") ? value : "";
const capitalize = text => text.charAt(0).toUpperCase() + text.slice(1);

// Linkki Kurssikaverin sivulle. popup.js avaa sen välilehteen (data-go) ja sulkee popupin.
function pageLink(page, text, className = "pp-link") {
  return `<a class="${className}" href="${esc(pageUrl(page))}" data-go="${esc(page)}">${esc(text)}</a>`;
}

// Kortti: välilehti (otsikko) ja sen alla sisältö.
function folder(id, title, body, kind = "") {
  return `<section class="pp-folder ${kind}" aria-labelledby="pp-${id}"><h2 class="pp-tab" id="pp-${id}">${esc(title)}</h2>`
    + `<div class="pp-face">${body}</div></section>`;
}

function notice(text, kind = "info") {
  return `<p class="pp-notice ${kind}" role="status">${esc(text)}</p>`;
}

// Kurssivalinnoissa käynnissä olevat kurssit ensin aakkosjärjestyksessä, päättyneet viimeisinä.
const byStatusAndName = (a, b) => (a.status === "completed") - (b.status === "completed") || a.name.localeCompare(b.name, "fi");

function courseOptions(courses, selectedId) {
  return `<option value="">Valitse kurssi</option>` + courses.map(c => `<option value="${esc(c.id)}" ${c.id === selectedId ? "selected" : ""}>`
    + `${esc(c.name)}${c.status === "completed" ? " (päättynyt)" : ""}</option>`).join("");
}

// Moodlen kurssi päätellään avoimen sivun osoitteesta tai sille kirjatusta kurssista.
// Viimeksi avattua kurssia ei arvata tämän sivun kurssiksi.
//   { kind: "bookmark" }           muu verkkosivu: tallennetaan linkkinä
//   { kind: "course", course }     tuodun kurssin sivu Moodlessa
//   { kind: "pdf", name, pdf }     Moodlen tiedosto (pdf = false, jos tiedosto ei ole PDF)
//   { kind: "none" }               selaimen oma sivu tai tunnistamaton Moodle-sivu
export function popupContext(data, tab) {
  if (!safeWebUrl(tab?.url)) return { kind: "none" };
  let url, base;
  try { url = new URL(tab.url); base = new URL(moodleBase(data.settings)); } catch { return { kind: "none" }; }
  const basePath = base.pathname.replace(/\/$/, "");
  const inMoodle = url.origin === base.origin && (url.pathname === basePath || url.pathname.startsWith(`${basePath}/`));
  if (!inMoodle) return { kind: "bookmark" };
  if (url.pathname.includes("/pluginfile.php/")) {
    let name = url.pathname.split("/").pop();
    try { name = decodeURIComponent(name); } catch { /* Näytetään alkuperäinen nimi. */ }
    return { kind: "pdf", name, pdf: /\.pdf$/i.test(name) };
  }
  const moodleId = /\/course\/view\.php$/.test(url.pathname) ? Number(url.searchParams.get("id")) : data.pageCourses[tab.url]?.moodleId;
  const course = data.courses.find(c => Number(c.moodleId) === Number(moodleId) && moodleId);
  return course ? { kind: "course", course } : { kind: "none" };
}

// Opintokansion lupa puuttuu tai tiedostoja odottaa tallennusta (renderPopup: needsPermission).
function permissionNotice(state) {
  if (!state.needsPermission) return "";
  const waiting = state.pending ? ` (${state.pending} tiedostoa odottaa)` : "";
  return `<aside class="pp-notice error"><strong>Tallennus odottaa lupaasi</strong>`
    + `<p>Anna lupa kansioon ”${esc(state.data.settings.folderName)}”${waiting}.</p>`
    + `<button class="btn small" type="button" data-action="grant">Anna tallennuslupa</button></aside>`;
}

// ---------- Tallennuskortti: verkkosivun linkki ----------

// Tallennuksen jälkeen: tulos, kumoaminen ja huomautuksen muokkaus.
function savedBookmark(state) {
  const { draft, bookmarkResult: result, busy } = state;
  const undo = result.undoToken
    ? `<button class="link" type="button" data-action="undo" ${busy ? "disabled" : ""}>${result.clipSaved ? "Kumoa linkki" : "Kumoa"}</button>`
    : "";
  return folder("save", "Tallennettu",
    `<p class="pp-success" role="status">${esc(result.text)}</p><p class="pp-course">${esc(result.course)}</p>`
    + `<p class="pp-page-title">${esc(result.title)}</p>`
    + (result.note ? `<p class="muted small">Huomautus: ${esc(result.note)}</p>` : "")
    + (result.warning ? notice(result.warning, "error") : "")
    + (result.clipSaved ? `<p class="muted small">Kumoaminen koskee linkkiä. Tallennettu tekstitiedosto säilyy kansiossa.</p>` : "")
    + `<div class="pp-result-actions">${undo}<button class="link" type="button" data-action="edit">${draft.note ? "Muokkaa huomautusta" : "Lisää huomautus"}</button>`
    + `${pageLink(coursePage(result.courseId), "Kurssin linkit")}</div>`,
    "pp-saved");
}

// Lisävalinnat: linkin otsikko sekä tavalliselle sivulle koko sivun teksti ja tulostusversio (ei videolle).
function bookmarkExtras(draft, video, busy) {
  const page = video ? "" : `<label class="pp-check"><input type="checkbox" id="bm-clip" name="clip" ${draft.clip ? "checked" : ""}>`
    + `<span>Tallenna myös koko sivun teksti<small>Markdown-tiedostona kurssin kansioon.</small></span></label>`
    + `<button class="btn" type="button" data-action="print" ${busy ? "disabled" : ""}>Avaa tulostusversio</button>`;
  return `<details data-draft-detail="extrasOpen" ${draft.extrasOpen ? "open" : ""}><summary>Lisävalinnat</summary>`
    + `<label for="bm-title">Linkin otsikko<input id="bm-title" name="title" value="${esc(draft.title)}" maxlength="200" required></label>`
    + `${page}</details>`;
}

// Lomake: sivun otsikko ja lähde, kurssi, Tallenna-painike, huomautus ja lisävalinnat.
// Valitun kurssin koko nimi (#bm-selected) näkyy vain, jos nimi ei mahdu listaan (popup.js: fitSelectedCourse).
function bookmarkForm(state) {
  const { data, draft, bookmarkResult, busy } = state;
  const video = videoInfo(draft.url);
  let host = "";
  try { host = new URL(draft.url).hostname.replace(/^www\./, ""); } catch { /* Osoite tarkistetaan ennen luonnoksen luontia. */ }
  const source = video ? `${video.site}${video.start ? ` · alkaen ${formatStart(video.start)}` : ""}` : host;
  const already = data.bookmarks.some(b => b.url === draft.url && b.courseId === draft.courseId);
  const texts = data.savedTexts.filter(t => t.url === draft.url && t.courseId === draft.courseId).length;
  const courses = [...data.courses].sort(byStatusAndName);
  const selected = courses.find(c => c.id === draft.courseId);
  const label = `${already ? "Päivitä" : "Tallenna"} ${draft.clip ? "linkki ja teksti" : "linkki"}`;

  const form = `<form id="bookmark-form"><div class="pp-save-row">`
    + `<label for="bm-course">Kurssi<select id="bm-course" name="courseId" required>${courseOptions(courses, draft.courseId)}</select></label>`
    + `<button class="btn primary" type="submit" ${busy ? "disabled" : ""}>${busy === "bookmark" ? "Tallennetaan…" : label}</button></div>`
    + `<p class="pp-selected-course" id="bm-selected">${esc(selected?.name || "")}</p><div class="pp-options">`
    + `<details data-draft-detail="noteOpen" ${draft.noteOpen ? "open" : ""}><summary>${draft.note ? "Muokkaa huomautusta" : "Lisää huomautus"}</summary>`
    + `<label for="bm-note">Huomautus (valinnainen)<textarea id="bm-note" name="note" maxlength="300">${esc(draft.note)}</textarea></label></details>`
    + `${bookmarkExtras(draft, video, busy)}</div></form>`;

  return folder("save", video ? "Tallenna videon linkki" : "Tallenna sivu",
    `<p class="pp-page-title" id="bm-preview">${esc(draft.title)}</p><p class="pp-source">${esc(source)}</p>`
    + permissionNotice(state)
    + form
    + (bookmarkResult && !bookmarkResult.ok ? notice(bookmarkResult.text, "error") : "")
    + (!bookmarkResult && already ? `<p class="muted small">Sivu on jo tämän kurssin linkeissä.</p>` : "")
    + (texts ? `<p class="muted small">Tältä sivulta on ${texts} ${texts === 1 ? "teksti" : "tekstiä"} kurssin Omissa tallennuksissa.</p>` : ""),
    "pp-save");
}

// ---------- Tallennuskortti: Moodle-kurssi tai Moodle-tiedosto ----------

// Avoimen Moodle-tiedoston kohdekurssi (background.js: tabTarget). Varma päättely näytetään tekstinä.
// Viimeksi avatusta kurssista päätelty tai tunnistamaton kohde valitaan itse ennen tallennusta.
//   state.fileTarget = { basis, courseId } (courseId = käyttäjän valinta tai päätelty kurssi), null = haetaan vielä
// Palauttaa { html, blocked }; blocked estää tallennuksen, kunnes kurssi on tiedossa.
function fileTarget(state) {
  const { data, fileTarget: target } = state;
  if (!target) return { html: `<p class="pp-course">Tunnistetaan kurssia…</p>`, blocked: true };
  const courses = data.courses.filter(c => c.moodleId && data.moodleMap[c.moodleId] === c.id).sort(byStatusAndName);
  const chosen = courses.find(c => c.id === target.courseId);
  if (chosen && ["folder", "activity", "opener"].includes(target.basis)) {
    return { html: `<p class="pp-course">Tallennetaan kurssille: <strong>${esc(chosen.name)}</strong></p>`, blocked: false };
  }
  const hint = target.basis === "recent"
    ? "Kurssi on päätelty viimeksi avaamastasi Moodle-kurssista. Tarkista se."
    : "Kurssia ei tunnistettu. Valitse kurssi.";
  return {
    blocked: !chosen,
    html: `<label class="pp-target" for="pdf-course">Tallennetaan kurssille<select id="pdf-course">${courseOptions(courses, target.courseId)}</select></label>`
      + `<p class="muted small">${hint}</p>`
  };
}

// Avoimen Moodle-kurssin tiedostot tai avoin Moodle-tiedosto. Muilla sivuilla tallennuskorttia ei ole.
function moodleSaveSection(state) {
  const { context, data, exists, now, busy, tabResult } = state;
  const course = context.course;
  const summary = course ? courseSummary(data, course, exists, now) : null;
  const file = context.pdf === false;
  const title = course ? "Avoin Moodle-kurssi" : file ? "Avoin Moodle-tiedosto" : "Avoin Moodle-PDF";
  const label = course ? saveCourseText(summary) : file ? "Tallenna tiedosto kurssille" : "Tallenna PDF kurssille";
  const target = course ? null : fileTarget(state);
  const allSaved = summary && !summary.unsaved && !summary.unknownFolders;
  const disabled = busy || state.needsPermission || target?.blocked;
  const button = `<button class="btn primary pp-save-wide" type="button" data-action="${course ? "save-course" : "save-tab"}" ${disabled ? "disabled" : ""}>`
    + `${busy === "files" ? "Tallennetaan…" : esc(label)}</button>`;
  return folder("save", title,
    `<p class="pp-page-title">${esc(course?.name || context.name)}</p>${target ? target.html : ""}${permissionNotice(state)}`
    + (summary?.materialsUnchecked ? `<p class="muted small">Osaa kurssin sisällöstä ei ole vielä luettu. Paina Kurssikaverin kurssisivulla Päivitä tämä kurssi.</p>` : "")
    // Opintokansiota ei voitu tarkistaa: tiedostot ovat tallessa vain aiemman tiedon mukaan (lupailmoitus näkyy yllä)
    + (allSaved ? (summary.unverified
      ? `<p class="muted small">Kurssin tiedostot on tallennettu aiemmin. Kurssikaveri voi tarkistaa ne, kun annat luvan opintokansioon.</p>`
      : `<p class="pp-success">Kaikki tunnetut tiedostot ovat tallessa.</p>`) : button)
    + (tabResult ? notice(tabResult.text, tabResult.kind) : "")
    + (course ? pageLink(coursePage(course.id), "Avaa kurssi") : ""),
    "pp-save");
}

function saveSection(state) {
  if (state.context.kind === "bookmark") {
    if (!state.draft) return "";
    return state.bookmarkResult?.ok && !state.editing ? savedBookmark(state) : bookmarkForm(state);
  }
  return ["pdf", "course"].includes(state.context.kind) ? moodleSaveSection(state) : "";
}

// ---------- Määräaikakortti ----------

// Moodlen tehtävä avautuu Moodlessa, oma merkintä Kurssikaverin kalenterissa.
function eventLink(event, className, body) {
  if (safeWebUrl(event.url)) return `<a class="${className}" href="${esc(event.url)}" data-external>${body}</a>`;
  const page = `calendar=${dateKey(event.time)}`;
  return `<a class="${className}" href="${esc(pageUrl(page))}" data-go="${esc(page)}">${body}</a>`;
}

// "ti 8.12. klo 14.00" tai "ti 8.12. päivän loppuun" (kellonaika vain kerran kortissa)
function eventDate(event) {
  const weekday = new Date(event.time).toLocaleDateString("fi-FI", { weekday: "short" });
  return `${weekday} ${formatDay(event.time)} ${eventTimeText(event)}`;
}

// Kurssiton oma merkintä näkyy samalla nimellä kuin kalenterissa
const courseLabel = event => event.courseName || (event.source === "own" ? "Ei liity kurssiin" : "");

// Hakutilanne ja Päivitä-painike. Hakuvirheessä näytetään viimeksi haetut määräajat ja ohje Moodleen.
function syncStatus(state) {
  const { data, refreshing, refreshError } = state;
  const fetched = data.deadlines.fetched;
  const date = fetched ? new Date(fetched).toLocaleString("fi-FI", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
  const status = refreshing ? "Päivitetään…" : fetched ? `Viimeisin haku ${esc(date)}` : "Määräaikoja ei ole vielä haettu";
  const error = data.deadlines.error || refreshError;
  const login = error === "login";
  const errorNotice = !error ? "" : `<aside class="pp-notice error"><p>${login
    ? "Kirjaudu Moodleen, jotta määräajat voidaan päivittää."
    : "Tarkistus jäi kesken. Näytetään viimeksi haetut määräajat; tarkista ajantasaiset tiedot Moodlesta."}</p>`
    + `<a class="pp-link" href="${esc(moodleBase(data.settings))}/my/" data-external>${login ? "Kirjaudu Moodleen" : "Tarkista Moodlesta"}</a></aside>`;
  return `<div class="pp-sync"><span>${status}</span><button class="link" type="button" data-action="refresh" ${refreshing ? "disabled" : ""}>Päivitä</button></div>`
    + errorNotice;
}

// Lähin määräaika: nimi, tila (luonnos, avattu uudelleen, muuttunut), päivä ja kurssi.
function nearestDeadline(event, now) {
  const flags = [["draft", "reopened"].includes(event.status) ? submissionLabels[event.status] : "", changeText(event, now, true)]
    .filter(Boolean).map(text => `<p class="pp-flag">${esc(text)}</p>`).join("");
  const own = event.source === "own" ? `<span class="pp-own">Oma määräaika</span>` : "";
  return `<div class="pp-nearest" style="--course-dot:${colorVars(event.color).dot}">${eventLink(event, "pp-event-title", esc(event.title))}`
    + flags
    + `<p class="pp-date"><span class="pp-relative ${event.time < now ? "late" : ""}">${esc(capitalize(relativeDays(event.time, now)))}</span> · ${esc(eventDate(event))}</p>`
    + `<p class="pp-course">${esc(courseLabel(event))}${own}</p></div>`;
}

function deadlinesSection(state, events) {
  const more = events.length ? moreDeadlinesText(events) : "";
  return folder("next", "Seuraava määräaika",
    syncStatus(state)
    + (events.length ? nearestDeadline(events[0], state.now) : "<p>Ei tiedossa olevia määräaikoja.</p>")
    + (more ? `<p class="pp-more">${esc(more)}</p>` : "")
    + pageLink("calendar", "Avaa kalenteri"),
    "pp-next");
}

// Muut määräajat yhtenä rivinä seuraavan määräajan alla:
// samana päivänä erääntyvät nimeltä, muuten seuraavan 7 päivän määrä. Ei muita → tyhjä.
export function moreDeadlinesText(events) {
  const [first, ...rest] = events;
  if (!first) return "";
  const sameDay = rest.filter(e => dateKey(e.time) === dateKey(first.time));
  if (sameDay.length === 1) return `Samana päivänä myös: ${sameDay[0].title}`;
  if (sameDay.length > 1) return `Samana päivänä myös: ${sameDay[0].title} ja ${sameDay.length - 1} ${sameDay.length === 2 ? "muu" : "muuta"}`;
  const week = rest.filter(e => e.time - first.time < 7 * 86400000).length;
  return week ? `+${week} ${week === 1 ? "muu määräaika" : "muuta määräaikaa"} 7 päivän sisällä` : "";
}

// ---------- Viimeksi tallennettu lähde ----------

// Näkyy määräaikakortin paikalla. Kopioinnin jälkeen painike kuittaa kopioinnin (state.copied).
function citationCard(state, item, source) {
  const details = [source.authors.join(", "), source.date.slice(0, 4)].filter(Boolean).join(" · ");
  const savedPage = "course-saved=" + encodeURIComponent(item.courseId) + "&text=" + encodeURIComponent(item.id);
  // Painikkeen ja linkin välinen rivinvaihto jättää niiden väliin välilyönnin (molemmat ovat rivin sisäisiä).
  return folder("next", "Viimeksi tallennettu lähde",
    `<h3>${esc(source.title)}</h3><p class="pp-course">${esc(details)}</p>`
    + `<button class="btn primary" type="button" data-action="copy-reference" data-id="${esc(item.id)}" ${state.copied ? "disabled" : ""}>`
    + `${state.copied ? "✓ Kopioitu" : "Kopioi lähdeluettelomerkintä"}</button>
    ${pageLink(savedPage, "Avaa tallennus")}`
    + (state.citationError ? notice(state.citationError, "error") : ""),
    "pp-next");
}

// ---------- Uutta kursseilla ja Vaatii huomiota ----------

// Enintään kolme kurssia, joilla on uutta tai Moodlessa päivitettyä materiaalia.
function newSection(summaries) {
  const withNew = summaries.filter(({ s }) => s.newItems.length || s.updated.length).slice(0, 3);
  if (!withNew.length) return "";
  return folder("new", "Uutta kursseilla", withNew.map(({ course, s }) => {
    const counts = [s.newItems.length ? `${s.newItems.length} uutta` : "", s.updated.length ? `${s.updated.length} päivitetty` : ""].filter(Boolean).join(" · ");
    return pageLink(coursePage(course.id), `${course.name} · ${counts}`, "pp-material");
  }).join(""));
}

// Tarkistettavat tiedostot, päättyneet, Moodlessa näkymästä poistetut tai pian päättyvät kurssit tallentamattomine tiedostoineen
// sekä Moodlesta löytyneet tuomattomat kurssit.
function attentionSection(state, summaries) {
  const { data, exists } = state;
  const count = attentionCount(data, exists);
  const ended = summaries.filter(({ s }) => s.ended || s.hiddenInMoodle || (s.endingSoon && s.unsaved > 0));
  const importNotice = courseImportNotice(data);
  if (!count && !ended.length && !importNotice) return "";
  const files = count ? `<p>${count} ${count === 1 ? "tiedosto vaatii" : "tiedostoa vaatii"} tarkistamista.</p>${pageLink("home", "Tarkista tiedostot")}` : "";
  const courses = ended.map(({ course, s }) => {
    const text = s.ended ? "kurssi on päättynyt" : s.hiddenInMoodle ? "poistettu näkymästä Moodlessa" : `päättyy ${s.daysLeft} päivän kuluttua, ${s.unsaved} tiedostoa tallentamatta`;
    return `<p>${esc(course.name)}: ${text}. ${pageLink(coursePage(course.id), "Avaa kurssi")}</p>`;
  }).join("");
  const imports = importNotice ? `<p>${esc(importNotice)}</p>${pageLink("import", "Tarkista kurssit")}` : "";
  return folder("attention", "Vaatii huomiota", files + courses + imports);
}

// ---------- Koko popup ----------

export function renderPopup(state) {
  const { data, exists, now } = state;
  if (!data.settings.onboarded) {
    return folder("start", "Tervetuloa", `<p>Valitse ensin, mihin opintosi tallennetaan.</p>`
      + `<button class="btn primary" type="button" data-action="onboarding">Avaa aloitusopas</button>`);
  }
  if (!data.courses.length) {
    const text = courseImportNotice(data) || "Tuo kurssisi Moodlesta. Sen jälkeen voit tallentaa materiaaleja kurssikansioihin.";
    return folder("start", "Lisää kurssisi", `<p>${esc(text)}</p>${pageLink("import", "Tuo kurssit Moodlesta", "btn primary")}`);
  }

  // Lupailmoitus näytetään, kun opintokansion lupa puuttuu tai tiedostoja odottaa tallennusta.
  const pending = attentionItems(data, exists).pending.length;
  state = { ...state, pending, needsPermission: data.settings.storage === "folder" && (state.permission !== "granted" || pending > 0) };

  const item = state.citationItem;
  const source = item && data.publications?.[item.publicationId];
  const next = source ? citationCard(state, item, source) : deadlinesSection(state, upcomingEvents(data, now));
  const saving = saveSection(state);
  let html = data.settings.popupFirst === "save" ? saving + next : next + saving;
  if (!saving) html += permissionNotice(state); // muuten ilmoitus on tallennuskortissa
  if (state.permissionResult) html += notice(state.permissionResult.text, state.permissionResult.kind);

  const summaries = data.courses.map(course => ({ course, s: courseSummary(data, course, exists, now) }));
  return html + newSection(summaries) + attentionSection(state, summaries);
}
