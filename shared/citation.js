// citation.js – SAMK-lähdeviite (SAMKin lähdeviittausohje, päivitetty 18.3.2025, APA 7 -pohjainen).
//
// citationParts muodostaa lähteestä kaksi tekstiä:
//  - tekstiviittaus:        (Meikäläinen & Teikäläinen, 2025, s. 8)
//  - lähdeluettelomerkintä: Meikäläinen, M. & Teikäläinen, T. (2025). Otsikko. Julkaisija. https://…
// Lähde on muotoa { title, authors, type, date, accessed, changing, publisher, url }
// (views/citationFields.js: draftSource). Kohtanumerot viittaavat SAMKin ohjeeseen.

// Ohje 1.4: henkilötekijä kirjoitetaan muodossa "Sukunimi, Etunimet". Lähdeluetteloon tulee sukunimi ja
// etukirjaimet (Anna-Liisa → A.-L.), tekstiviittaukseen pelkkä sukunimi. Yhteisön nimessä ei ole pilkkua,
// ja se säilyy kokonaisena.
function personName(name) {
  const comma = name.indexOf(",");
  if (comma < 0) return { full: name, short: name };
  const surname = name.slice(0, comma).trim();
  const initials = name.slice(comma + 1).trim().split(/\s+/).filter(Boolean)
    .map(word => word.split("-").map(part => part.charAt(0).toUpperCase() + ".").join("-"))
    .join(" ");
  return { full: surname + ", " + initials, short: surname };
}

// Nimet luetteloksi: "A", "A & B", "A, B & C".
function joinNames(names) {
  if (names.length > 1) return names.slice(0, -1).join(", ") + " & " + names.at(-1);
  return names[0] || "";
}

// Ohje 1.4: tekijöiden määrä.
//  - Lähdeluetteloon kaikki tekijät. Jos tekijöitä on yli 20, 19 ensimmäistä, "..." ja viimeinen.
//  - Tekstiviittaukseen yksi tai kaksi tekijää nimeltä, kolmesta alkaen ensimmäinen ja "ym.".
function authorNames(authors) {
  const people = authors.map(personName);
  const full = people.length > 20
    ? people.slice(0, 19).map(p => p.full).join(", ") + ", ... " + people.at(-1).full
    : joinNames(people.map(p => p.full));
  const short = people.length > 2 ? people[0].short + " ym." : joinNames(people.map(p => p.short));
  return { full, short };
}

// Ohje 1.2: viitattu kohta tekstiviittauksessa.
//  - pelkkä sivunumero tai sivuväli: "s. 8", "s. 12–15"
//  - valmiiksi merkitty kohta (s., luku, kohta, taulukko, kuva, kuvio, liite) tai aikakohta (12:30) sellaisenaan
//  - muu teksti on väliotsikko: "kohta Väliotsikko"
function citedPoint(location) {
  if (/^\d+(?:\s*[-–]\s*\d+)?$/.test(location)) return "s. " + location;
  if (!location || /^(s\.|luku|kohta|taulukko|kuva|kuvio|liite)\s/i.test(location) || /^\d+:\d/.test(location)) return location;
  return "kohta " + location;
}

// Päiväys vvvv-kk-pp suomalaiseen muotoon p.k.vvvv (2025-03-01 → 1.3.2025).
const finnishDay = value => value.split("-").reverse().map(Number).join(".");

// Lisää otsikon perään pisteen, ellei otsikko jo pääty välimerkkiin.
const endSentence = text => /[.!?]$/.test(text) ? text + " " : text + ". ";

export function citationParts(source, location = "") {
  const authors = authorNames(source.authors);
  const title = source.title.trim();

  // Ohje 1.3 ja 1.5: vuosi, tai n.d. kun julkaisuaika puuttuu. Raportissa vain vuosi; uutisessa ja
  // verkkosivulla lähdeluetteloon koko päiväys, jos se on tiedossa. Tekstiviittauksessa aina vuosi.
  const year = source.date.slice(0, 4) || "n.d.";
  const date = source.type === "report" || source.date.length !== 10 ? year : finnishDay(source.date);

  // Julkaisija jätetään pois, jos se on sama kuin tekijä (esim. yhteisö julkaisee oman ohjeensa).
  const sameAsAuthor = source.authors.some(name => name.toLowerCase() === source.publisher.toLowerCase());
  const publisher = source.publisher && !sameAsAuthor ? source.publisher + ". " : "";

  // Ohje 1.3: "Haettu p.k.vvvv osoitteesta", kun sivun sisältö päivittyy samassa osoitteessa tai julkaisuaika puuttuu.
  const retrieved = source.changing || !source.date ? "Haettu " + finnishDay(source.accessed) + " osoitteesta " : "";

  // Ilman tekijää otsikko siirtyy tekijän paikalle (ohje 1.5), eikä sitä toisteta.
  const heading = authors.full || title;
  const entry = (/[.!?]$/.test(heading) ? heading + " (" : heading + ". (") + date + "). "
    + (authors.full ? endSentence(title) : "")
    + publisher + retrieved + source.url;
  const inline = "(" + [authors.short || title, year, citedPoint(location)].filter(Boolean).join(", ") + ")";
  return { entry, inline };
}

// Popupin Viimeksi tallennettu lähde -kortti. Kortti näkyy viisi minuuttia viimeisimmän lähdeviitteellisen
// tallennuksen jälkeen (recentCitationId), kunnes viite on kopioitu kortista (citationCopiedId).
// Uusi lähdeviitteellinen tallennus vaihtaa recentCitationId:n, jolloin kortti näkyy taas.
export function recentCitation(data, openedAt) {
  if (!data.recentCitationId || data.citationCopiedId === data.recentCitationId) return null;
  const item = data.savedTexts.find(t => t.id === data.recentCitationId);
  if (!item || openedAt - item.saved >= 300000 || !data.publications?.[item.publicationId]) return null;
  return item;
}
