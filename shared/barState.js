// barState.js – Moodle-palkin tilaviestit (content.js). Pelkkiä funktioita, joten testattavissa Nodella
// (tests/barState.test.mjs). content.js lataa tämän import()-kutsulla, kuten shared/skins.js:n.
//
// Periaate: palkin viesti kertoo vain sen, minkä Kurssikaveri tietää varmasti. "Kaikki tiedostot koneellasi"
// näkyy vasta, kun koko kurssi on luettu, tiedostoja on ja kaikki lataukset ovat valmiit.

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

// Tallennustilanne. total/saved = tunnetut tiedostot ja niistä koneella olevat (keskeneräiset mukaan lukien),
// downloading = keskeneräiset lataukset, unknownFolders = kansiot, joiden sisältöä ei vielä tiedetä,
// unchecked = osa kurssin välilehdistä on lukematta, unverified = opintokansioon ei ole lupaa, joten tallennettuja
// tiedostoja ei voitu tarkistaa (ne kerrotaan aiemman tiedon mukaan).
// Palauttaa { kind, text, pct? }: kind = busy | unverified | checking | empty | done | partial | progress
export function progressState({ total = 0, saved = 0, downloading = 0, unknownFolders = 0, unchecked = false, unverified = false }) {
  if (downloading > 0) return { kind: "busy", text: `Tallennetaan… (${plural(downloading, "tiedosto", "tiedostoa")} kesken)` };
  if (unverified && saved > 0) {
    const what = saved >= total && unknownFolders === 0 ? "Kaikki tiedostot" : `${saved} / ${total} tiedostoa`;
    return { kind: "unverified", text: `${what} tallennettu aiemmin · Kurssikaveri ei voi tarkistaa kansiota ilman lupaa` };
  }
  if (total === 0 && unknownFolders === 0) {
    return unchecked
      ? { kind: "checking", text: "Kaikkia kurssin välilehtiä ei ole vielä luettu" }
      : { kind: "empty", text: "Kurssilta ei löytynyt tallennettavia tiedostoja" };
  }
  const pct = total ? Math.round(Math.min(saved, total) / total * 100) : 0;
  if (saved >= total && unknownFolders === 0) {
    return unchecked
      ? { kind: "partial", text: `${saved} / ${total} löydettyä tiedostoa koneellasi · osa välilehdistä lukematta`, pct }
      : { kind: "done", text: "Kaikki tiedostot koneellasi", pct: 100 };
  }
  return { kind: "progress", text: `${saved} / ${total} tiedostoa koneellasi${unchecked ? " · osa välilehdistä lukematta" : ""}`, pct };
}

// Kellonaika ja päivä viestiin: "tänään klo 14.20", "eilen klo 9.05", "20.11. klo 14.20"
export function whenText(ms, now = Date.now()) {
  const d = new Date(ms);
  const clock = `klo ${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`;
  const day = date => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const diff = Math.round((day(new Date(now)) - day(d)) / 86400000);
  if (diff === 0) return `tänään ${clock}`;
  if (diff === 1) return `eilen ${clock}`;
  return `${d.getDate()}.${d.getMonth() + 1}. ${clock}`;
}

function agoText(ms, now) {
  const minutes = Math.round((now - ms) / 60000);
  if (minutes < 1) return "juuri nyt";
  if (minutes < 60) return `${minutes} min sitten`;
  return whenText(ms, now);
}

// Tarkistuksen tila palkissa. lastOk = viimeisimmän onnistuneen tarkistuksen aika, error = viimeisimmän
// yrityksen virheteksti (tyhjä, jos onnistui). Epäonnistuminen ei poista aiempaa onnistumisaikaa.
export function checkNote({ reading = false, lastOk = 0, error = "", now = Date.now() }) {
  if (reading) return "Luetaan kurssin sisältöä…";
  if (error) return lastOk ? `${error} Edellinen onnistunut päivitys ${whenText(lastOk, now)}.` : error;
  return lastOk ? `Kurssi päivitetty ${agoText(lastOk, now)}.` : "";
}

// Välilehden haun tulos: null = kunnossa, muuten virheen laji. Kirjautumissivu tunnistetaan osoitteesta
// (Moodle ohjaa /login/-sivulle) tai lomakkeesta (logintoken).
export function pageProblem({ ok, status, url }, doc) {
  if (/\/login\/(index\.php)?/.test(url || "")) return { code: "login" };
  if (doc && doc.querySelector && doc.querySelector('input[name="logintoken"], form#login')) return { code: "login" };
  if (!ok) return { code: "http", status };
  return null;
}

export function problemText(problem) {
  if (problem?.code === "login") return "Päivitys epäonnistui. Kirjaudu Moodleen uudelleen.";
  if (problem?.code === "http") return `Päivitys epäonnistui: Moodle ei vastannut odotetusti${problem.status ? ` (virhe ${problem.status})` : ""}. Yritä myöhemmin uudelleen.`;
  return "Päivitys epäonnistui. Tarkista verkkoyhteys ja yritä uudelleen.";
}

// Tallennuspainikkeet. Luku näytetään vain, kun tiedostojen määrä tiedetään (kansioiden sisältö tunnetaan).
export function savePageLabel({ unsaved, unknownFolders = 0, unsavedVideos = 0, tabs = true }) {
  return `Tallenna tämän ${tabs ? "välilehden" : "sivun"} tiedostot${countText(unsaved, unknownFolders, unsavedVideos)}`;
}

// Painikkeen määrä: "(6)", "(6, joista 2 videota)", "(1 video)"; kansioiden sisällön ollessa tuntematon "(mukana 1 video)" tai ei mitään
function countText(unsaved, unknownFolders, unsavedVideos) {
  const videos = plural(unsavedVideos, "video", "videota");
  if (unknownFolders) return unsavedVideos ? ` (mukana ${videos})` : "";
  if (!unsavedVideos) return ` (${unsaved})`;
  if (unsavedVideos === unsaved) return ` (${videos})`;
  return ` (${unsaved}, joista ${videos})`;
}

export function savedMessage(done, total) {
  if (!total) return "Kaikki kurssin tiedostot on jo tallennettu.";
  return `Tallennettiin ${plural(done, "tiedosto", "tiedostoa")}.`;
}

export function courseSaveSummary({ done, total, waiting, failed }) {
  if (!waiting && !failed.length) return { kind: "ok", text: savedMessage(done, total) };
  const messages = [];
  if (done) messages.push(savedMessage(done, total));
  if (waiting) messages.push(`${plural(waiting, "tiedosto", "tiedostoa")} odottaa lupaa opintokansioon.`);
  if (failed.length) messages.push(`${plural(failed.length, "tallennus", "tallennusta")} epäonnistui.`);
  return { kind: failed.length ? "error" : "info", text: messages.join(" ") };
}

// Megatavut: "8,4" alle kymmenen, muuten kokonaislukuna ("84", "512")
export function mt(bytes) {
  const value = bytes / 1048576;
  return value < 10 ? value.toFixed(1).replace(".", ",") : String(Math.round(value));
}

// Videolatauksen eteneminen: "IOT.mp4 · 84 / 512 Mt ladattu (16 %)". Ilman kokotietoa vain ladattu määrä.
// Prosentti pysyy alle sadan, kunnes tallennus on valmis (kirjoitus päättyy vasta viimeisen palan jälkeen).
export function videoProgressText({ name, loaded = 0, total = 0 }) {
  if (!total) return `${name} · ${mt(loaded)} Mt ladattu`;
  const pct = Math.min(99, Math.floor(loaded / total * 100));
  return `${name} · ${mt(loaded)} / ${mt(total)} Mt ladattu (${pct} %)`;
}

// Sama teksti Moodle-palkissa ja Kurssikaverin kurssisivulla (shared/ui.js: saveCourseLabel)
// Videot mainitaan erikseen, koska ne voivat olla isoja: "(6, joista 2 videota)", "(1 video)"
export function saveCourseText({ unsaved, unknownFolders = 0, unsavedVideos = 0 }) {
  return `Tallenna kurssin tiedostot koneelle${countText(unsaved, unknownFolders, unsavedVideos)}`;
}
