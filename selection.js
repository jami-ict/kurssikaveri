// selection.js – Tallenna valittu teksti -ikkuna (hiiren oikean painikkeen valikosta).
//
// Toiminnon kulku:
//  1. Taustaskripti tallentaa maalatun tekstin istuntomuistiin (pendingSelection) ja avaa tämän ikkunan.
//  2. Käynnistys (tiedoston lopussa) lukee valinnan ja Kurssikaverin tiedot, täyttää lähdetiedot sivulta
//     ja piirtää lomakkeen (views/selectionView.js).
//  3. Tallenna: kopiointi leikepöydälle alkaa heti painalluksesta, ja tiedoston tallentaa taustaskripti
//     (viesti saveSelection, background.js).
//  4. Tulos näytetään. Jos kopiointi onnistui, ikkuna sulkeutuu hetken kuluttua itsestään (saveClose).

import { loadAll } from "./shared/store.js";
import { escapeHtml, ask, openPage } from "./shared/ui.js";
import { parseTags, usedTags, MAX_TAGS } from "./shared/rules.js";
import * as folder from "./shared/fsstore.js";
import { renderSelection, selectionText, webAddress } from "./views/selectionView.js";
import { createSaveClose } from "./shared/saveClose.js";
import { scanVaultTags, VAULT_TAGS_KEY, VAULT_TAGS_MAX_AGE } from "./shared/vaultTags.js";
import { draftSource, draftLocation, previewParts } from "./views/citationFields.js";
import { citationParts } from "./shared/citation.js";

// ---------- Ikkunan tila ----------

const content = document.getElementById("content");
const dialog = document.getElementById("sel-preview");

// Onnistuneen tallennuksen jälkeen ikkuna sulkeutuu itsestään. Käyttäjän näppäin tai hiiren painallus perii sen.
const saveClose = createSaveClose(window);
document.addEventListener("pointerdown", saveClose.cancel, true);
document.addEventListener("keydown", saveClose.cancel, true);

let data;               // Kurssikaverin tallennetut tiedot (loadAll)
let selection;          // maalattu teksti: { url, title, markdown, text, time, meta }
let draft = { courseId: "", note: "", tags: "", addLink: false, noteOpen: false, extrasOpen: false }; // lomakkeen tiedot
let permission = "granted"; // opintokansion käyttölupa (vain oman kansion tilassa)
let busy = "";          // "save" tallennuksen ajan, "permission" luvan pyytämisen ajan
let error = "";
let saved = null;       // taustaskriptin vastaus onnistuneen tallennuksen jälkeen
let vaultTags = [];     // Obsidian-holvin tagit ehdotuksiin (välimuistista, päivitetään taustalla)

// ---------- Lähdetiedot sivulta ----------

// Sivun JSON-LD-tyyppi → lähdetyyppi. Muissa tapauksissa käyttäjä valitsee tyypin itse.
const SCHEMA_TYPES = { NewsArticle: "news", BlogPosting: "news", Report: "report", WebPage: "web" };

// Tekijät sivun metatiedoista (clip.js): ensin viitetiedot, sitten tavallinen author-tieto.
// Pois tyhjät, kaksoiskappaleet ja osoitteet (osa sivuista antaa tekijäksi profiilisivun osoitteen).
function pageAuthors(meta) {
  const authors = meta.citationAuthors?.length ? meta.citationAuthors : meta.authors || [];
  return [...new Set(authors.filter(a => a && !/^https?:/i.test(a)))];
}

// Verkkosivun viitteeseen tulee päivityspäivä, muihin julkaisupäivä. Vain vvvv tai vvvv-kk-pp kelpaa.
function pageDate(meta) {
  const value = meta.referenceType === "WebPage" ? meta.modified : meta.published;
  return String(value || "").match(/^\d{4}(?:-\d\d-\d\d)?/)?.[0] ?? "";
}

// Viitteen osoite: DOI-osoite, jos sivu kertoo DOI-tunnisteen (pysyvä osoite), muuten sivun oma osoite.
function pageReferenceUrl(meta) {
  const doi = String(meta.doi || "").replace(/^https?:\/\/doi\.org\//i, "");
  return /^10\.\d{4,9}\/\S+$/.test(doi) ? "https://doi.org/" + doi : selection.url;
}

// Täyttää lähdelomakkeen. Aiemmin tallennetun lähteen (id) tiedot ovat etusijalla, muuten tiedot luetaan sivulta.
// Hakupäivä on aina tämä päivä (sv-SE antaa muodon vvvv-kk-pp). Muokkaa lähdetietoja -osio alkaa kiinni;
// puuttuva pakollinen tieto avaa sen tallennettaessa.
function selectPublication(id = "") {
  const meta = selection.meta || {};
  const stored = data.publications?.[id];
  Object.assign(draft, {
    refId: id,
    refTitle: stored?.title ?? selection.title,
    refType: stored?.type || SCHEMA_TYPES[meta.referenceType] || "",
    refAuthors: stored ? stored.authors.join("\n") : pageAuthors(meta).join("\n"),
    refDate: stored?.date ?? pageDate(meta),
    refUrl: stored?.url || pageReferenceUrl(meta),
    refPublisher: stored?.publisher ?? meta.publisher ?? meta.site ?? "",
    refAccessed: new Date().toLocaleDateString("sv-SE"),
    refChanging: Boolean(stored?.changing),
    refOpen: false
  });
}

// ---------- Piirtäminen ----------

// Piirtää ikkunan uudelleen. Kohdistus ja vierityskohta säilyvät, jotta kirjoittaminen ei keskeydy.
function render() {
  const active = document.activeElement;
  const focusId = content.contains(active) ? active.id : "";
  const scroll = content.scrollTop;
  content.innerHTML = renderSelection({ data, selection, draft, permission, busy, error, saved });
  content.scrollTop = scroll;
  updateTagHints();
  if (focusId) document.getElementById(focusId)?.focus({ preventScroll: true });
}

// Tagiehdotukset kirjoitettavan tagin alla: aiemmin käytetyt tagit, joita ei ole vielä valittu.
// Tagi on pilkkulistan viimeinen osa; ehdotus on alkuosuma siihen.
function updateTagHints() {
  const hints = document.getElementById("sel-tag-hints");
  if (!hints) return;
  const parts = draft.tags.split(",");
  const typing = parts.at(-1).trim().replace(/^#/, "").toLowerCase();
  const chosen = new Set(parseTags(parts.slice(0, -1).join(",")).map(t => t.toLowerCase()));
  const full = parseTags(draft.tags).length >= MAX_TAGS;
  const options = full ? [] : usedTags(data.savedTexts, vaultTags)
    .filter(tag => {
      const lower = tag.toLowerCase();
      return !chosen.has(lower) && lower !== typing && lower.startsWith(typing);
    })
    .slice(0, 12);
  if (!options.length) { hints.innerHTML = ""; return; }
  const buttons = options.map(tag =>
    `<button type="button" data-action="tag" data-tag="${escapeHtml(tag)}" ${busy ? "disabled" : ""}>#${escapeHtml(tag)}</button>`).join("");
  hints.innerHTML = `<span>${typing ? "Ehdotukset:" : "Aiemmin käytetyt:"}</span>${buttons}`;
}

// Holvin tagit vain, kun Obsidian on käytössä ja kansioon on lupa. Välimuisti näytetään heti;
// yli tunnin vanha luetaan uudelleen taustalla. Virhe ei estä tallennusta: ehdotukset tulevat silloin omista tallennuksista.
async function loadVaultTags() {
  if (data.settings.storage !== "folder" || !data.settings.obsidian?.enabled || permission !== "granted") return;
  const cached = (await chrome.storage.local.get(VAULT_TAGS_KEY))[VAULT_TAGS_KEY];
  if (Array.isArray(cached?.tags)) {
    vaultTags = cached.tags;
    updateTagHints();
  }
  if (cached?.scanned && Date.now() - cached.scanned < VAULT_TAGS_MAX_AGE) return;
  const tags = await scanVaultTags(await folder.getStudyRoot());
  await chrome.storage.local.set({ [VAULT_TAGS_KEY]: { tags, scanned: Date.now() } });
  vaultTags = tags;
  updateTagHints();
}

// Koko valinnan esikatselu omassa ikkunassaan, ennen tai jälkeen tallennuksen.
function preview(isSaved = false) {
  saveClose.cancel();
  document.getElementById("sel-preview-title").textContent = isSaved ? "Tallennuksen esikatselu" : "Valitun tekstin esikatselu";
  document.getElementById("sel-preview-meta").textContent = isSaved
    ? `${saved.course} → Omat tallennukset · ${saved.path}`
    : selection.title || selection.url;
  // Tekstisisältöä, ei lähdesivun HTML:ää tai suoritettavia linkkejä.
  document.getElementById("sel-preview-body").textContent = selectionText(selection);
  dialog.showModal();
  document.getElementById("sel-preview-body").focus();
}

// ---------- Tallennus ja kopiointi ----------

// Poistaa tallennetun valinnan istuntomuistista. Jos käyttäjä on sillä välin valinnut toisessa ikkunassa
// uuden tekstin, se säilytetään.
async function clearPendingSelection() {
  try {
    const { pendingSelection } = await chrome.storage.session.get("pendingSelection");
    const same = pendingSelection?.time === selection.time && pendingSelection?.url === selection.url
      && pendingSelection?.markdown === selection.markdown;
    if (same) await chrome.storage.session.remove("pendingSelection");
  } catch { /* Tallennus onnistui: siivousvirhe ei saa tarjota samaa tallennusta uudelleen. */ }
}

// Leikepöydälle kirjoitetaan vain, kun ikkuna on aktiivinen. Siksi kopiointi aloitetaan jo Tallenna-painalluksesta
// eikä vasta tallennuksen jälkeen: jos käyttäjä siirtyy tallennuksen aikana Wordiin, selain hylkäisi myöhäisen kopioinnin.
// Palauttaa lupauksen: true = kopioitu, false = kopiointi epäonnistui.
function startCopy(inline) {
  const text = selectionText(selection);
  return navigator.clipboard.writeText(inline ? text + " " + inline : text).then(() => true, () => false);
}

// Kopioi uudelleen: kirjoittaa vain leikepöydälle taustaskriptin palauttaman viitteen kanssa.
// Tiedostoa ei tallenneta toista kertaa.
async function copySavedSelection() {
  saved.copyError = !(await startCopy(saved.inline));
}

async function save() {
  if (busy || saved) return;
  saveClose.cancel();
  const citation = draft.withCitation
    ? { id: draft.refId, source: draftSource(draft), location: draftLocation(draft) }
    : null;
  // Kopiointi alkaa ennen ensimmäistä odotusta (ks. startCopy). Viite muodostetaan tässä lomakkeen tiedoista.
  const inline = citation ? citationParts(citation.source, citation.location).inline : "";
  const copying = startCopy(inline);
  busy = "save";
  error = "";
  render();
  try {
    const result = await ask("saveSelection", {
      url: selection.url, title: selection.title, markdown: selection.markdown, meta: selection.meta || null,
      courseId: draft.courseId, note: draft.note, tags: parseTags(draft.tags), addLink: draft.addLink, citation
    });
    saved = { ...result, courseId: draft.courseId, copyError: !(await copying) };
    await clearPendingSelection();
    content.scrollTop = 0;
  } catch (cause) {
    error = cause.message || "Tekstin tallennus epäonnistui. Yritä uudelleen.";
    // Kopiointi alkoi jo painalluksesta, joten teksti voi olla leikepöydällä, vaikka tallennus epäonnistui.
    if (await copying) error += " Teksti kopioitiin leikepöydälle.";
    if (data.settings.storage === "folder") permission = await folder.permissionState().catch(() => "denied");
  } finally {
    busy = "";
    render();
  }
  // Ikkuna sulkeutuu itsestään vain, kun sekä tallennus että kopiointi onnistuivat.
  if (saved && !saved.copyError) saveClose.start();
  else document.getElementById("sel-error")?.focus();
}

// ---------- Lomakkeen tapahtumat ----------

content.addEventListener("input", event => {
  saveClose.cancel();
  if (busy || !event.target.name) return;
  const input = event.target;
  draft[input.name] = input.type === "checkbox" ? input.checked : input.value;
  // Nämä valinnat muuttavat lomakkeen rakennetta, joten koko lomake piirretään uudelleen.
  if (input.name === "withCitation") { render(); return; }
  if (input.name === "refId") { selectPublication(input.value); render(); return; }
  if (input.name === "refType") { render(); return; } // sivukenttä ja esikatselu riippuvat tyypistä
  // Muut lähdekentät päivittävät vain esikatselun, jotta kirjoittaminen ei keskeydy.
  if (draft.withCitation && input.name.startsWith("ref")) {
    const parts = previewParts(draft);
    const inline = document.getElementById("ref-preview");
    const entry = document.getElementById("ref-entry");
    if (inline) inline.textContent = parts.inline;
    if (entry) entry.textContent = parts.entry;
  }
  if (input.name === "tags") updateTagHints();
});

content.addEventListener("change", event => {
  saveClose.cancel();
  if (busy || event.target.name !== "courseId") return;
  draft.courseId = event.target.value;
  render();
});

// Avattavien osioiden (details) tila muistetaan luonnoksessa, jotta uudelleenpiirto ei sulje niitä.
content.addEventListener("toggle", event => {
  if (event.target.dataset?.detail) draft[event.target.dataset.detail] = event.target.open;
}, true);

// Selain ei näytä virhettä suljetun osion kentässä: avataan osio, jossa puuttuva pakollinen tieto on.
content.addEventListener("invalid", event => {
  const details = event.target.closest("details");
  if (details) details.open = true;
}, true);

content.addEventListener("submit", event => {
  if (event.target.id !== "selection-form") return;
  event.preventDefault();
  save().catch(showError);
});

content.addEventListener("click", async event => {
  const button = event.target.closest("[data-action]");
  if (!button) return;
  event.preventDefault();
  if (button.disabled) return;
  saveClose.cancel();
  try {
    switch (button.dataset.action) {
      case "close": window.close(); break;
      case "preview": preview(); break;
      case "saved-preview": preview(true); break;
      case "retry-copy":
        button.disabled = true;
        await copySavedSelection();
        render();
        if (!saved.copyError) saveClose.start();
        break;
      case "source": if (webAddress(selection.url)) await chrome.tabs.create({ url: selection.url }); break;
      case "course": await openPage(`course-saved=${encodeURIComponent(saved.courseId)}`); break;
      case "import": await openPage("import"); break;
      case "settings": await openPage("settings"); break;
      case "grant": await grantPermission(); break;
      case "tag": addTag(button.dataset.tag); break;
    }
  } catch (cause) {
    error = cause.message;
    render();
  }
});

// Kansion käyttölupa pyydetään painalluksesta (Chrome sallii kyselyn vain käyttäjän toiminnon jälkeen).
async function grantPermission() {
  if (busy) return;
  busy = "permission";
  render();
  try {
    permission = await folder.requestPermission();
    error = permission === "granted" ? "" : "Lupaa ei annettu. Voit yrittää uudelleen; lomakkeen tiedot säilyvät.";
  } catch (cause) {
    error = cause.message;
  } finally {
    busy = "";
    render();
  }
  if (permission === "granted") loadVaultTags().catch(() => {});
}

// Ehdotetun tagin painallus korvaa kesken kirjoitetun tagin ja jättää pilkun seuraavaa varten.
function addTag(tag) {
  if (busy) return;
  const kept = draft.tags.split(",").slice(0, -1).map(t => t.trim()).filter(Boolean);
  draft.tags = [...kept, tag].join(", ") + ", ";
  const input = document.getElementById("sel-tags");
  input.value = draft.tags;
  input.focus();
  updateTagHints();
}

function showError(cause) {
  saveClose.cancel();
  content.innerHTML = `<p class="pp-notice error" role="alert">${escapeHtml(cause.message || "Tietoja ei voitu lukea.")}</p>`
    + `<button class="btn" data-action="close">Sulje</button>`;
}

// ---------- Käynnistys ----------

(async () => {
  const [session, stored] = await Promise.all([chrome.storage.session.get("pendingSelection"), loadAll()]);
  selection = session.pendingSelection;
  data = stored;
  if (selection) {
    draft.refLocation = "";
    selectPublication();
    // Jos sivu on jo tallennettu lähteeksi (sama viitteen osoite), käytetään sen tietoja.
    const known = Object.keys(data.publications || {}).find(id => data.publications[id].url === draft.refUrl);
    if (known) selectPublication(known);
  }
  // Oletuskurssi: viimeksi käytetty, muuten ensimmäinen käynnissä oleva, muuten ensimmäinen.
  const course = data.courses.find(c => c.id === data.viewPrefs.bookmarkCourse)
    || data.courses.find(c => c.status !== "completed")
    || data.courses[0];
  draft.courseId = course?.id || "";
  if (data.settings.storage === "folder") permission = await folder.permissionState().catch(() => "denied");
  render();
  loadVaultTags().catch(() => {});
})().catch(showError);
