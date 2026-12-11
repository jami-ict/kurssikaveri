// courseFetch.js – kurssien materiaaliluettelot Moodlesta ilman, että opiskelija avaa kursseja Moodlessa.
//
// Kurssikaverin sivu (Tänään, Kalenteri, kurssisivu) hakee kurssisivun ja sen välilehdet verkosta, tulkitsee ne
// samalla koodilla kuin Moodle-sivun sisältöskripti (shared/coursePage.js) ja kertoo sisällön taustaskriptille.
//
// Haku lukee vain kurssisivuja (course/view.php). Se ei avaa tiedosto-, kansio- tai linkkiaktiviteetteja
// (mod/...): Moodle kirjaa niiden avaamisen katseluksi, ja katselu voi täyttää aktiviteetin suoritusehdon.
// Omalle sivulleen aukeavan kansion tiedostot selviävät vasta, kun opiskelija tallentaa ne.

import { parseCoursePage } from "./coursePage.js";
import { pageProblem, problemText } from "./barState.js";
import { loginStatus } from "./moodle.js";

const PAUSE_MS = 300; // tauko hakujen välillä, ettei Moodlea kuormiteta
const TIMEOUT_MS = 30000; // yksi sivu: jos Moodle ei vastaa, haku ei jää jumiin vaan kurssi merkitään epäonnistuneeksi

export class LoginNeeded extends Error {
  constructor() {
    super("Moodle pyysi kirjautumista. Kirjaudu Moodleen ja yritä sitten uudelleen.");
    this.code = "login";
  }
}

// Sallitut osoitteet: kurssisivu ja sen välilehdet (course/view.php?id=…&section=…), ei aktiviteettisivuja
export function isCoursePageUrl(url, base) {
  return typeof url === "string" && url.startsWith(`${base}/course/view.php?`);
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// Onko Moodle-istunto vanhentunut? Tarkistus ei seuraa ohjausta kertakirjautumiseen (shared/moodle.js: loginStatus).
// Pelkkä loggedIn: false ei riitä, koska se tulee myös verkkovirheestä.
async function sessionExpired(base) {
  return (await loginStatus(base)).reason === "login";
}

// Moodlen sivuilla on tapahtumankäsittelijöitä HTML-attribuutteina (onclick="…"). Kurssikaverin sivun
// tietoturvasääntö (CSP) estää ne, ja Chrome kirjaa jokaisen estetyn käsittelijän virheeksi jo DOMParserin
// tulkitessa sivua, vaikka mitään ei ajeta. Tulkintaan niitä ei tarvita, joten ne poistetaan tagien sisältä
// ennen tulkintaa. Sivun teksti säilyy ennallaan.
export function stripInlineHandlers(html) {
  const pattern = /(<[^>]*?)\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi;
  let previous;
  let result = String(html);
  do { previous = result; result = result.replace(pattern, (match, before) => before); } while (result !== previous);
  return result;
}

// Yhden kurssin luettelo: ensimmäinen sivu ja sen jälkeen muut välilehdet.
// report(parsed, url) kertoo tulkitun sivun taustaskriptille.
export async function fetchCourseList(moodleId, {
  base, report, fetchImpl = fetch, parse = parseCoursePage,
  parseHtml = html => new DOMParser().parseFromString(stripInlineHandlers(html), "text/html"),
  onTab = () => {}, pause = PAUSE_MS, timeout = TIMEOUT_MS, needsLogin = sessionExpired
}) {
  moodleId = Number(moodleId);
  async function read(url) {
    let response, html;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      response = await fetchImpl(url, { credentials: "include", cache: "no-store", signal: controller.signal });
      html = await response.text();
    } catch (error) {
      if (controller.signal.aborted) throw new Error("Moodle ei vastannut ajoissa.");
      // Katkennut haku voi johtua myös vanhentuneesta istunnosta: Moodle ohjaa kurssisivun koulun kertakirjautumiseen
      // toiselle palvelimelle (SAMKissa idp.samk.fi), ja Chrome katkaisee haun (CORS). Se näyttää verkkovirheeltä.
      if (await needsLogin(base)) throw new LoginNeeded();
      throw new Error(problemText(null));
    } finally { clearTimeout(timer); }
    const doc = parseHtml(html);
    const problem = pageProblem({ ok: response.ok, status: response.status, url: response.url || url }, doc);
    if (problem?.code === "login") throw new LoginNeeded();
    if (problem) throw new Error(problemText(problem));
    const parsed = parse(doc, { url: response.url || url, moodle: base });
    if (Number(parsed.moodleId) !== moodleId) {
      throw new Error("Kurssisivua ei voitu lukea. Tarkista Moodlessa, että pääset kurssille.");
    }
    return parsed;
  }

  const first = `${base}/course/view.php?id=${moodleId}`;
  const page = await read(first);
  await report(page, first);
  const others = (page.tabUrls || []).filter(tab => !tab.active && isCoursePageUrl(tab.url, base));
  for (const tab of others) {
    await wait(pause);
    onTab(tab.name);
    await report(await read(tab.url), tab.url);
  }
  return { pages: others.length + 1 };
}

// Usean kurssin luettelot peräkkäin. Kirjautumispyyntö keskeyttää koko haun (muut kurssit epäonnistuisivat samoin),
// muu virhe vain kyseisen kurssin. onProgress(index, total, course) ennen jokaista kurssia (index alkaa 1:stä).
// Palauttaa { done: [kurssi], failed: [{ course, error }], login: true/false }.
export async function fetchCourseLists(courses, { onProgress = () => {}, pause = PAUSE_MS, ...options }) {
  const done = [];
  const failed = [];
  const list = courses.filter(course => course.moodleId);
  for (let i = 0; i < list.length; i++) {
    const course = list[i];
    if (i > 0) await wait(pause);
    onProgress(i + 1, list.length, course);
    try {
      await fetchCourseList(course.moodleId, { pause, ...options });
      done.push(course);
    } catch (error) {
      if (error.code === "login") return { done, failed, login: true };
      failed.push({ course, error: error.message });
    }
  }
  return { done, failed, login: false };
}

// Tulkittu sivu taustaskriptille samassa muodossa kuin Moodle-sivun sisältöskripti sen lähettää.
// Linkkien kohteita (missingTargets) ei selvitetä: se avaisi linkkiaktiviteetin sivun.
export function pageMessage(parsed, url) {
  return {
    moodleId: parsed.moodleId,
    title: parsed.title,
    url,
    isCurrent: false,
    section: parsed.activeSection,
    sectionOrder: parsed.activeOrder,
    tabs: parsed.tabs,
    dimTabs: parsed.dimTabs,
    sections: parsed.sections
  };
}

// Yhteenveto haun tuloksesta käyttäjälle. Palauttaa { kind, text } tai null, jos kaikki onnistui.
export function listResultMessage(result) {
  if (!result) return null;
  // Vanhentunut istunto ei ole vika: rauhallinen ilmoitus ja kirjautumispainike (login: true, shared/ui.js: noticeHtml)
  if (result.login) {
    const n = result.done.length;
    const what = n ? `Moodle kirjautui ulos kesken päivityksen. ${n} ${n === 1 ? "kurssi ehdittiin" : "kurssia ehdittiin"} päivittää.`
      : "Moodle on kirjautunut ulos, joten kurssitietoja ei päivitetty.";
    return { kind: "info", login: true, text: `${what} Aiemmin haetut tiedot ovat tallella. Kirjaudu Moodleen ja yritä sitten uudelleen.` };
  }
  if (result.failed.length) {
    const list = result.failed.map(f => `${f.course.name} (${f.error})`).join("; ");
    const n = result.failed.length;
    return { kind: "error", text: `Tiedostojen etsiminen epäonnistui ${n === 1 ? "yhdeltä kurssilta" : `${n} kurssilta`}: ${list} Yritä uudelleen.` };
  }
  return null;
}
