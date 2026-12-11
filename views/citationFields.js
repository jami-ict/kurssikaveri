// citationFields.js – SAMK-lähdeviitteen lomake Tallenna valittu teksti -ikkunassa.
//
// Lomakkeen järjestys:
//  1. Lähde: uusi tai aiemmin tallennettu julkaisu
//  2. Lähdetyyppi: aina näkyvissä, koska viitteen muoto riippuu siitä
//  3. Muokkaa lähdetietoja: sivulta luetut tiedot (oletuksena kiinni)
//  4. Sivu: vain raportille
//  5. Tekstiviittaus ja lähdeluettelomerkintä: esikatselu vasta, kun tyyppi on valittu
//
// Lomakkeen kentät ovat luonnoksessa (draft) nimillä ref…. Viitteen muoto lasketaan shared/citation.js:ssä.

import { escapeHtml as esc } from "../shared/ui.js";
import { citationParts } from "../shared/citation.js";

const TYPES = [["web", "Verkkosivu"], ["news", "Uutinen tai blogikirjoitus"], ["report", "Raportti tai ohje (usein PDF)"]];

// Lähdetyypin alla oleva vihje kertoo, mikä päiväys viitteeseen tulee.
const TYPE_HINTS = {
  report: "Myös selaimessa avattu PDF-julkaisu. Viitteeseen tulee julkaisuvuosi.",
  web: "Viitteeseen tulee sivun päivityspäivä, jos se on tiedossa.",
  news: "Viitteeseen tulee julkaisupäivä."
};
const NO_TYPE_HINT = "Valitse ensin lähdetyyppi. Sen mukaan muodostuu viite.";

// Muokkaa lähdetietoja -osion yksiriviset kentät: [nimi, otsikko, pakollinen].
const SOURCE_FIELDS = [
  ["refTitle", "Julkaisun otsikko", true],
  ["refDate", "Päiväys (vvvv tai vvvv-kk-pp)", false],
  ["refPublisher", "Julkaisija", false],
  ["refUrl", "Viitteen osoite (DOI, URN tai URL)", true]
];

// Lomakkeen tiedot lähteeksi, jonka citationParts osaa muotoilla. Tekijät ovat lomakkeessa yksi riville.
export function draftSource(draft) {
  return {
    title: draft.refTitle.trim(),
    authors: draft.refAuthors.split("\n").map(a => a.trim()).filter(Boolean),
    type: draft.refType,
    date: draft.refDate.trim(),
    accessed: draft.refAccessed,
    changing: draft.refChanging,
    publisher: draft.refPublisher.trim(),
    url: draft.refUrl.trim()
  };
}

// Viitattu sivu kysytään vain raportilta. Verkkosivun, uutisen ja blogin tekstiviittaus on SAMKin ohjeen
// esimerkeissä pelkkä (Tekijä, vuosi). Jos tyyppi vaihdetaan raportista muuksi, aiemmin kirjoitettu sivu
// ei siirry viitteeseen.
export function draftLocation(draft) {
  return draft.refType === "report" ? String(draft.refLocation || "").trim() : "";
}

// Esikatselu. Ilman lähdetyyppiä viitettä ei muodosteta: uskottavan näköinen väärä viite olisi huonompi kuin
// pyyntö valita tyyppi.
export const TYPE_MISSING = "Valitse lähdetyyppi, niin viite muodostetaan.";
export function previewParts(draft) {
  if (!draft.refType) return { inline: TYPE_MISSING, entry: TYPE_MISSING };
  return citationParts(draftSource(draft), draftLocation(draft));
}

// ---------- Lomakkeen osat ----------

// Lähdevalinta näkyy vain, jos lähteitä on tallennettu aiemmin.
function publicationSelect(draft, publications) {
  const items = Object.entries(publications || {});
  if (!items.length) return "";
  const options = items.map(([id, p]) => `<option value="${esc(id)}" ${id === draft.refId ? "selected" : ""}>${esc(p.title)}</option>`).join("");
  return `<label>Lähde<select name="refId"><option value="">Uusi lähde</option>${options}</select></label>`;
}

// Kehotevaihtoehto on disabled: sen voi nähdä valittuna, mutta siihen ei voi palata.
function typeSelect(draft) {
  const options = TYPES.map(([key, title]) => `<option value="${key}" ${draft.refType === key ? "selected" : ""}>${title}</option>`).join("");
  return `<label>Lähdetyyppi<select id="ref-type" name="refType" required aria-describedby="ref-type-hint">`
    + `<option value="" disabled ${draft.refType ? "" : "selected"}>Valitse lähdetyyppi</option>${options}</select></label>`
    + `<p class="sel-hint" id="ref-type-hint">${TYPE_HINTS[draft.refType] || NO_TYPE_HINT}</p>`;
}

function sourceField([name, label, required], draft) {
  let rule = "";
  if (name === "refUrl") rule = `type="url" pattern="https?://.+"`;
  if (name === "refDate") rule = `pattern="[0-9]{4}(-[0-9]{2}-[0-9]{2})?"`;
  return `<label>${label}<input name="${name}" value="${esc(draft[name])}" ${required ? "required" : ""} ${rule}></label>`;
}

// Sivulta luetut lähdetiedot, oletuksena kiinni. Jos pakollinen kenttä puuttuu tallennettaessa, selection.js
// avaa osion (invalid-tapahtuma).
function sourceDetails(draft) {
  const fields = SOURCE_FIELDS.map(field => sourceField(field, draft)).join("");
  return `<details data-detail="refOpen" ${draft.refOpen ? "open" : ""}><summary>Muokkaa lähdetietoja</summary>`
    + `<label>Tekijät (Sukunimi, Etunimet tai yhteisön nimi, yksi riville)<textarea name="refAuthors" rows="2" placeholder="Sukunimi, Etunimet tai yhteisön nimi">${esc(draft.refAuthors)}</textarea></label>`
    + `${fields}<label>Hakupäivä<input type="date" name="refAccessed" value="${esc(draft.refAccessed)}" required></label>`
    + `<label class="pp-check"><input name="refChanging" type="checkbox" aria-describedby="ref-changing-hint" ${draft.refChanging ? "checked" : ""}> Lisää viitteeseen hakupäivä</label>`
    + `<p class="sel-hint" id="ref-changing-hint">Kun sivun sisältöä päivitetään samassa osoitteessa. Ilman päiväystä hakupäivä lisätään aina.</p></details>`;
}

// Sivunumero vain raportille. PDF-katselimen sivunumero voi poiketa julkaisuun painetusta.
function pageField(draft) {
  if (draft.refType !== "report") return "";
  return `<label>Sivu<input id="ref-location" name="refLocation" value="${esc(draft.refLocation)}" placeholder="42" aria-describedby="ref-location-hint"></label>`
    + `<p class="sel-hint" id="ref-location-hint">Lähteeseen painettu sivunumero, esim. 42 tai 12–15. PDF-katselimen sivunumero voi olla eri.</p>`;
}

// Tekstiviittaus ja lähdeluettelomerkintä. selection.js päivittää elementit #ref-preview ja #ref-entry
// kirjoitettaessa piirtämättä koko lomaketta uudelleen.
function citationPreview(draft) {
  if (!draft.refType) return "";
  const parts = previewParts(draft);
  return `<small>Tekstiviittaus</small><output id="ref-preview">${esc(parts.inline)}</output>`
    + `<details><summary>Lähdeluettelomerkintä</summary><output id="ref-entry">${esc(parts.entry)}</output></details>`;
}

export function citationFields(draft, publications) {
  const toggle = `<label class="pp-check"><input type="checkbox" name="withCitation" id="with-citation" ${draft.withCitation ? "checked" : ""}> Lisää SAMK-lähdeviite</label>`;
  if (!draft.withCitation) return toggle;
  return toggle + `<fieldset class="sel-citation"><legend>Lähdetiedot</legend>`
    + publicationSelect(draft, publications)
    + typeSelect(draft)
    + sourceDetails(draft)
    + pageField(draft)
    + citationPreview(draft)
    + `</fieldset>`;
}
