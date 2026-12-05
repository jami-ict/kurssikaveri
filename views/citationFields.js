import { escapeHtml as esc } from "../shared/ui.js";
import { citationParts } from "../shared/citation.js";

export function draftSource(draft) {
  return {title:draft.refTitle.trim(), authors:draft.refAuthors.split("\n").map(a=>a.trim()).filter(Boolean),
    type:draft.refType, date:draft.refDate.trim(), accessed:draft.refAccessed, changing:draft.refChanging,
    publisher:draft.refPublisher.trim(), url:draft.refUrl.trim()};
}

// Esikatselu. Ilman lähdetyyppiä viitettä ei muodosteta: uskottavan näköinen väärä viite olisi huonompi kuin pyyntö valita.
export const TYPE_MISSING = "Valitse lähdetyyppi, niin viite muodostetaan.";
export function previewParts(draft) {
  if (!draft.refType) return { inline: TYPE_MISSING, entry: TYPE_MISSING };
  return citationParts(draftSource(draft), draftLocation(draft));
}

// Sivu kysytään vain raportilta. Verkkosivun, uutisen ja blogin tekstiviittaus on SAMKin ohjeen esimerkeissä
// pelkkä (Tekijä, vuosi); tyypin vaihdon jälkeen aiemmin kirjoitettu sivu ei siirry viitteeseen.
export function draftLocation(draft) {
  return draft.refType === "report" ? String(draft.refLocation || "").trim() : "";
}

export function citationFields(draft, publications) {
  const toggle = '<label class="pp-check"><input type="checkbox" name="withCitation" id="with-citation" ' + (draft.withCitation ? 'checked' : '') + '> Lisää SAMK-lähdeviite</label>';
  if (!draft.withCitation) return toggle;
  const items = Object.entries(publications || {});
  const fields = [
    ["refTitle","Julkaisun otsikko",true],["refDate","Päiväys (vvvv tai vvvv-kk-pp)",false],
    ["refPublisher","Julkaisija",false],["refUrl","Viitteen osoite (DOI, URN tai URL)",true]
  ].map(([name,label,required])=>`<label>${label}<input name="${name}" value="${esc(draft[name])}" ${required ? "required" : ""} ${name === "refUrl" ? 'type="url" pattern="https?://.+"' : name === "refDate" ? 'pattern="[0-9]{4}(-[0-9]{2}-[0-9]{2})?"' : ""}></label>`).join("");
  // Lähdetyyppi on ensimmäinen päätös ja aina näkyvissä. Esikatselu tulee vasta sen jälkeen, ja Sivu vain raportille.
  const types = [["web","Verkkosivu"],["news","Uutinen tai blogikirjoitus"],["report","Raportti tai ohje (usein PDF)"]];
  const parts = previewParts(draft);
  return toggle + `<fieldset class="sel-citation"><legend>Lähdetiedot</legend>
    ${items.length ? `<label>Lähde<select name="refId"><option value="">Uusi lähde</option>${items.map(([id,p])=>`<option value="${esc(id)}" ${id===draft.refId?"selected":""}>${esc(p.title)}</option>`).join("")}</select></label>` : ""}
    <label>Lähdetyyppi<select id="ref-type" name="refType" required aria-describedby="ref-type-hint"><option value="" disabled ${draft.refType ? "" : "selected"}>Valitse lähdetyyppi</option>${types.map(([key,title])=>`<option value="${key}" ${draft.refType===key?"selected":""}>${title}</option>`).join("")}</select></label>
    <p class="sel-hint" id="ref-type-hint">${({report:"Myös selaimessa avattu PDF-julkaisu. Viitteeseen tulee julkaisuvuosi.", web:"Viitteeseen tulee sivun päivityspäivä, jos se on tiedossa.", news:"Viitteeseen tulee julkaisupäivä."})[draft.refType] || "Valitse ensin lähdetyyppi. Sen mukaan muodostuu viite."}</p>
    <details data-detail="refOpen" ${draft.refOpen ? "open" : ""}><summary>Muokkaa lähdetietoja</summary>
    <label>Tekijät (Sukunimi, Etunimet tai yhteisön nimi, yksi riville)<textarea name="refAuthors" rows="2" placeholder="Sukunimi, Etunimet tai yhteisön nimi">${esc(draft.refAuthors)}</textarea></label>
    ${fields}<label>Hakupäivä<input type="date" name="refAccessed" value="${esc(draft.refAccessed)}" required></label>
    <label class="pp-check"><input name="refChanging" type="checkbox" aria-describedby="ref-changing-hint" ${draft.refChanging?"checked":""}> Lisää viitteeseen hakupäivä</label>
    <p class="sel-hint" id="ref-changing-hint">Kun sivun sisältöä päivitetään samassa osoitteessa. Ilman päiväystä hakupäivä lisätään aina.</p></details>
    ${draft.refType === "report" ? `<label>Sivu<input id="ref-location" name="refLocation" value="${esc(draft.refLocation)}" placeholder="42" aria-describedby="ref-location-hint"></label>
    <p class="sel-hint" id="ref-location-hint">Lähteeseen painettu sivunumero, esim. 42 tai 12–15. PDF-katselimen sivunumero voi olla eri.</p>` : ""}
    ${draft.refType ? `<small>Tekstiviittaus</small><output id="ref-preview">${esc(parts.inline)}</output>
    <details><summary>Lähdeluettelomerkintä</summary><output id="ref-entry">${esc(parts.entry)}</output></details>` : ""}
  </fieldset>`;
}
