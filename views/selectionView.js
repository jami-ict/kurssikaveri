// selectionView.js – Tallenna valittu teksti -ikkunan HTML (hiiren oikean painikkeen valikosta).
//
// Tiedosto vain muodostaa HTML:n. Tapahtumat ja tallennus ovat selection.js:ssä, ulkoasu popup.css:ssä
// ja selection.css:ssä. Ikkunassa on kaksi tilaa:
//  - lomake: valittu teksti, kurssi, huomautus, tagit ja valinnainen SAMK-lähdeviite (citationFields.js)
//  - tallennuksen jälkeen: mitä tallennettiin, onnistuiko kopiointi leikepöydälle ja tallennuksen tiedot

import { citationFields } from "./citationFields.js";
import { escapeHtml as esc } from "../shared/ui.js";

// ---------- Apufunktiot ----------

// Esikatselun alku: enintään max merkkiä, katkaisu viimeisen sanavälin kohdalta (ei kesken sanan).
// Jos ensimmäinen sana on hyvin pitkä (esim. osoite), katkaistaan merkkirajalta.
export function previewText(text, max = 300) {
  if (text.length <= max) return text;
  const cut = text.slice(0, max + 1);
  const space = cut.search(/\s\S*$/);
  const end = space > max * 0.6 ? space : max;
  return text.slice(0, end).trimEnd().replace(/[\s,.;:–-]+$/, "") + "…";
}

// Osoite kelpaa linkiksi vain, jos se on tavallinen verkko-osoite (ei esim. file:// tai javascript:).
export const webAddress = value => /^https?:\/\//i.test(String(value || "")) ? String(value) : "";

// Uudet valinnat sisältävät selaimen antaman tekstin. Vanhassa istuntotiedossa
// poistetaan tavallisimmat Markdown-merkinnät vain esikatselusta, ei tallennuksesta.
export function selectionText(selection) {
  if (String(selection?.text || "").trim()) return String(selection.text);
  return String(selection?.markdown || "")
    .replace(/!\[([^\]]*)\]\([^\n]*?\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^\n]*?\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/\*\*([^\n]+?)\*\*/g, "$1")
    .replace(/~~([^\n]+?)~~/g, "$1")
    .replace(/`([^`\n]+)`/g, "$1")
    .trim();
}

// Ikkunan kehys: kansion kieleke (otsikko) ja etulevy (sisältö), sama ilme kuin popupissa.
function folder(title, body, saved = false) {
  return `<section class="pp-folder ${saved ? "pp-saved" : "pp-save"}" aria-labelledby="sel-heading">`
    + `<h1 class="pp-tab" id="sel-heading">${title}</h1><div class="pp-face">${body}</div></section>`;
}

// ---------- Tallennuksen jälkeen ----------

// Tallennuksen ja kopioinnin tulos. Kopiointi alkaa jo Tallenna-painalluksesta (selection.js), joten se voi
// epäonnistua, vaikka tiedosto tallentui. Silloin Kopioi uudelleen yrittää vain leikepöydälle kirjoittamista;
// tiedostoa ei tallenneta toista kertaa.
// saved.copyError: false = kopioitu, true = kopiointi epäonnistui.
function savedStatus(saved) {
  let copied = "";
  if (saved.copyError === false) copied = saved.inline ? " ja kopioitu viitteineen" : " ja kopioitu";
  const status = `<p class="pp-success" role="status">Valittu teksti tallennettu${copied}</p>`;
  if (!saved.copyError) return status;
  return status
    + `<p class="pp-notice error" role="alert">Teksti on tallessa. Kopiointi leikepöydälle epäonnistui.</p>`
    + `<button class="btn primary" data-action="retry-copy">Kopioi uudelleen</button>`;
}

// Huomautus, tagit ja tieto siitä, lisättiinkö sivu kurssin linkkeihin.
function savedDetails(saved) {
  const note = saved.note ? `<p><strong>Huomautus</strong><br>${esc(saved.note)}</p>` : "";
  const tags = saved.tags?.length
    ? `<p><strong>Tagit</strong><br>${saved.tags.map(tag => `#${esc(tag)}`).join(" ")}</p>`
    : "";
  const link = saved.linked ? "Sivu lisättiin myös kurssin linkkeihin."
    : saved.alreadyLinked ? "Sivu on jo tämän kurssin linkeissä."
    : "Sivua ei lisätty kurssin linkkeihin.";
  return `<div class="sel-saved-info">${note}${tags}<p>${link}</p></div>`;
}

function savedView(saved, selection) {
  const title = saved.title || selection.title || "Tallennettu teksti";
  return folder("Tallennettu", [
    savedStatus(saved),
    `<p class="pp-course">${esc(saved.course)} → Omat tallennukset</p>`,
    `<h2 class="sel-saved-title">${esc(title)}</h2>`,
    `<p class="sel-hint">Tekstitiedosto · lähde ja tallennusaika mukana</p>`,
    savedDetails(saved),
    `<div class="sel-saved-actions">`
      + `<button class="btn primary" data-action="saved-preview">Näytä tallennus</button>`
      + `<button class="link" data-action="course">Kurssin omat tallennukset</button></div>`,
    `<button class="btn sel-close" data-action="close">Sulje</button>`
  ].join(""), true);
}

// ---------- Lomake ----------

// Lähde ylärivillä: sivusto ja sen alla sivun otsikko linkkinä alkuperäiselle sivulle (yksi rivi, koko osoite
// vihjeenä). Sama otsikko ja osoite tallentuvat tekstitiedostoon lähteeksi.
function sourceLine(selection) {
  let host = "";
  try { host = new URL(selection.url).hostname.replace(/^www\./, ""); } catch { /* Osoite tarkistetaan ennen avaamista ja tallennusta. */ }
  const title = selection.title && selection.title !== host ? selection.title : "";
  let titleHtml = "";
  if (title && webAddress(selection.url)) {
    titleHtml = `<a class="sel-title" href="${esc(selection.url)}" title="${esc(`${title}\n${selection.url}`)}" data-action="source">${esc(title)}</a>`;
  } else if (title) {
    titleHtml = `<span class="sel-title" title="${esc(title)}">${esc(title)}</span>`;
  }
  return `<p class="sel-origin">Valinta sivulta ${esc(host || "avoin sivu")}${titleHtml}</p>`;
}

// Oman opintokansion tilassa tallennus tarvitsee kansion käyttöluvan. Jos kansiota ei ole valittu,
// ohjataan asetuksiin; muuten lupa pyydetään suoraan tästä ikkunasta.
function permissionNotice(data, permission, busy) {
  const missing = permission === "missing";
  const folderName = data.settings.folderName ? ` ”${esc(data.settings.folderName)}”` : "";
  const text = missing ? "Valitse opintokansio Kurssikaverin asetuksissa." : `Anna lupa opintokansioon${folderName} ennen tallennusta.`;
  const button = `<button class="btn" data-action="${missing ? "settings" : "grant"}" ${busy ? "disabled" : ""}>`
    + `${missing ? "Avaa tallennusasetukset" : "Anna tallennuslupa"}</button>`;
  return `<aside class="pp-notice error"><strong>Tallennus odottaa lupaasi</strong><p>${text}</p>${button}</aside>`;
}

// Tallennuspainike. Ilman lähdeviitettä se on kurssivalinnan vieressä, lähdeviitteen kanssa lomakkeen lopussa
// (lähdetiedot täytetään ennen tallennusta).
function saveButton(withCitation, busy, disabled) {
  const label = withCitation ? "Tallenna ja kopioi teksti viitteineen" : "Tallenna ja kopioi teksti";
  const busyNow = withCitation ? busy : busy === "save";
  return `<button class="btn primary" id="sel-save" type="submit" ${disabled ? "disabled" : ""}>${busyNow ? "Tallennetaan…" : label}</button>`;
}

// Kurssivalinta: päättyneet kurssit listan loppuun, muuten aakkosjärjestys.
function courseRow(courses, draft, busy, needsPermission) {
  const options = courses.map(c => `<option value="${esc(c.id)}" ${c.id === draft.courseId ? "selected" : ""}>`
    + `${esc(c.name)}${c.status === "completed" ? " (päättynyt)" : ""}</option>`).join("");
  const select = `<label for="sel-course">Kurssi<select id="sel-course" name="courseId" required ${busy ? "disabled" : ""}>${options}</select></label>`;
  const button = draft.withCitation ? "" : saveButton(false, busy, busy || needsPermission);
  return `<div class="pp-save-row">${select}${button}</div>`;
}

function noteDetails(draft, busy) {
  return `<details data-detail="noteOpen" ${draft.noteOpen ? "open" : ""}>`
    + `<summary>${draft.note ? "Muokkaa huomautusta" : "Lisää huomautus"}</summary>`
    + `<label for="sel-note">Huomautus (valinnainen)<textarea id="sel-note" name="note" rows="2" maxlength="300" ${busy ? "disabled" : ""}>${esc(draft.note)}</textarea></label>`
    + `</details>`;
}

// Lisävalinnat: tagit (ehdotukset täyttää selection.js elementtiin #sel-tag-hints) ja sivun lisäys kurssin linkkeihin.
function extrasDetails(draft, busy, obsidian, linked) {
  const off = busy ? "disabled" : "";
  const tags = `<label for="sel-tags">Tagit (valinnainen)`
    + `<input type="text" id="sel-tags" name="tags" maxlength="400" placeholder="esim. #projekti, #lähde" autocomplete="off" value="${esc(draft.tags)}" aria-describedby="sel-tags-help" ${off}>`
    + `<small id="sel-tags-help">Erota pilkulla.${obsidian ? " Tagit tallentuvat Obsidianin tags-ominaisuuteen." : ""}</small></label>`
    + `<div id="sel-tag-hints" class="sel-tags"></div>`;
  const addLink = linked
    ? `<p class="muted small">Sivu on jo tämän kurssin linkeissä.</p>`
    : `<label class="pp-check"><input type="checkbox" name="addLink" id="sel-addlink" ${draft.addLink ? "checked" : ""} ${off}>`
      + `<span>Lisää sivu myös kurssin linkkeihin<small>Tekstivalinta säilyy Omissa tallennuksissa.</small></span></label>`;
  return `<details data-detail="extrasOpen" ${draft.extrasOpen ? "open" : ""}><summary>Lisävalinnat</summary>`
    + `<div class="sel-meta">${tags}${addLink}</div></details>`;
}

function formView(state) {
  const { data, selection, draft, busy, error, permission } = state;
  const courses = [...data.courses].sort((a, b) => (a.status === "completed") - (b.status === "completed") || a.name.localeCompare(b.name, "fi"));
  const course = courses.find(c => c.id === draft.courseId);
  const linked = data.bookmarks.some(b => b.courseId === draft.courseId && b.url === selection.url);
  const obsidian = data.settings.storage === "folder" && Boolean(data.settings.obsidian?.enabled);
  const needsPermission = data.settings.storage === "folder" && permission !== "granted";
  const errorHtml = error ? `<p class="pp-notice error" role="alert" tabindex="-1" id="sel-error">${esc(error)}</p>` : "";
  const bottomButton = draft.withCitation ? saveButton(true, busy, busy || needsPermission) : "";

  return folder("Tallenna valittu teksti", [
    sourceLine(selection),
    `<blockquote class="sel-quote">${esc(previewText(selectionText(selection)))}</blockquote>`,
    `<button class="link sel-preview-link" data-action="preview">Näytä koko valinta</button>`,
    needsPermission ? permissionNotice(data, permission, busy) : "",
    `<form id="selection-form">`,
    courseRow(courses, draft, busy, needsPermission),
    `<p class="sel-destination">${esc(course?.name || "")} → Omat tallennukset</p>`,
    `<div class="pp-options">${noteDetails(draft, busy)}${extrasDetails(draft, busy, obsidian, linked)}</div>`,
    citationFields(draft, data.publications),
    `<p class="sel-hint">Tekstitiedostoon tulevat valinta, lähde ja tallennusaika.</p>`,
    errorHtml,
    `<div class="sel-bottom"><button class="link" type="button" data-action="close" ${busy ? "disabled" : ""}>Peruuta</button>${bottomButton}</div>`,
    `</form>`
  ].join(""));
}

// ---------- Ikkunan sisältö ----------

export function renderSelection(state) {
  const { data, selection, saved } = state;
  if (!selection?.markdown?.trim()) {
    return folder("Valittu teksti puuttuu",
      `<p>Valittua tekstiä ei löytynyt. Maalaa teksti sivulta ja valitse hiiren oikealla painikkeella uudelleen.</p>`
      + `<button class="btn" data-action="close">Sulje</button>`);
  }
  if (!data.courses.length) {
    return folder("Lisää kurssisi",
      `<p>Lisää ensin kurssi Kurssikaveriin, niin voit tallentaa tekstiä sen materiaaleihin.</p>`
      + `<button class="btn primary" data-action="import">Tuo kurssit Moodlesta</button>`
      + `<button class="link sel-close" data-action="close">Sulje</button>`);
  }
  if (saved) return savedView(saved, selection);
  return formView(state);
}
