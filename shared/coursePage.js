// coursePage.js – Moodlen kurssisivun tulkinta. Yhteinen Moodle-sivun sisältöskriptille (content.js lataa
// tämän import()-kutsulla) ja Kurssikaverin omille sivuille, jotka hakevat kurssisivun verkosta
// (shared/courseFetch.js). Tarvitsee selaimen DOMin (DOMParser), ei chrome-rajapintoja.
//
// Tulkinta lukee vain annetun dokumentin. Se ei hae mitään verkosta.

// Sivun osoite ja Moodlen osoite asetetaan jokaisen tulkinnan alussa (parseCoursePage, folderFiles).
let pageUrl = "";
let base = "";

const text = el => (el ? el.textContent.replace(/\s+/g, " ").trim() : "");

// Moodle (ainakin välilehtien title ja data-activityname) voi koodata &-merkin attribuuttiin kahdesti:
// selain purkaa siitä vain toisen kerran, ja nimeen jää "&amp;". Puretaan jäljelle jäänyt koodaus.
// DOMParserin dokumentti on eristetty: se ei aja skriptejä eikä lataa mitään, ja siitä luetaan vain teksti.
function decodeEntities(value) {
  const str = String(value || "");
  if (!/&(#\d+|#x[0-9a-f]+|[a-z]+\d*);/i.test(str)) return str;
  return (new DOMParser().parseFromString(str, "text/html").documentElement.textContent || "").trim();
}
const attr = (el, name) => decodeEntities(el.getAttribute(name) || "");

function courseIdOf(doc) {
  const match = doc.body && doc.body.className.match(/\bcourse-(\d+)\b/);
  return match && match[1] !== "1" ? Number(match[1]) : null;
}

function courseTitleOf(doc) {
  const heading = doc.querySelector(".page-header-headings h1, #page-header h1");
  if (heading) return text(heading);
  // <title>Topic: Aihe | Esimerkkikurssi XY220201-3008 | Moodle5</title>
  const parts = doc.title.split("|").map(s => s.trim());
  return (parts.length >= 3 ? parts[parts.length - 2] : parts[0]).replace(/^Course:\s*/, "");
}

// Välilehdet (onetopic-muoto): [{ name, url, active, closed, dimmed }]
// closed: opiskelijalta suljettu välilehti (Moodle: li.disabled, esim. "Piilotettu opiskelijoilta"). Sitä ei voi
// avata eikä kerätä, joten se jätetään kokonaan pois. Kun opettaja avaa välilehden, disabled poistuu.
// dimmed: himmennetty välilehti (esim. aukeaa myöhemmin tai opettajalle piilotettu). Se yritetään lukea, mutta
// Moodle ei välttämättä näytä sen sisältöä, joten se ei saa pitää kurssia "tarkistamattomana" (dimTabs).
function tabsOf(doc) {
  return [...doc.querySelectorAll(".format_onetopic-tabs a.nav-link")].map(a => ({
    name: (attr(a, "title") || text(a)).trim(),
    url: new URL(a.getAttribute("href") || "", pageUrl).href.split("#")[0],
    active: a.classList.contains("active"),
    closed: a.classList.contains("disabled") || Boolean(a.closest("li.disabled")),
    dimmed: a.classList.contains("dimmed") || Boolean(a.closest("li.dimmed"))
  })).filter(tab => tab.name);
}

function iconOf(li) {
  const img = li.querySelector("img.activityicon, .activityiconcontainer img");
  const match = img && (img.getAttribute("src") || "").match(/\/f\/([a-z0-9_-]+)/i);
  return match ? match[1].toLowerCase() : "";
}

function durationOf(name) {
  const match = String(name).match(/(\d{1,2}:\d{2}(?::\d{2})?)/);
  return match ? match[1] : "";
}

export function kindOf(modtype, name) {
  switch (modtype) {
    case "url": return "link";
    case "resource": return "file"; // myös MP4, vaikka Moodle näyttää videokuvakkeen
    case "lti": return /\d{1,2}:\d{2}/.test(name || "") ? "video" : "tool";
    case "folder": return "folder";
    case "page": case "book": return "page";
    case "assign": return "assignment";
    case "video": return "video"; // tekstilohkoon upotettu video
    default: return "activity";
  }
}

// ---------- Videot ----------

export const VIDEO_FILE_TYPES = ["mp4", "m4v", "webm", "mov"];
const VIDEO_ICON = /^(video|mpeg)(-\d+)?$/; // Moodlen tiedostokuvake (iconOf), myös kokoversio esim. video-24

// Onko tallennettava tiedosto video? Tallennuspainikkeet kertovat videoista erikseen, koska ne voivat olla isoja.
// Tieto saadaan ennen latausta: upotettu Moodle-video, tiedostoaktiviteetin videokuvake tai kansion tiedoston pääte.
export function isVideoName(name) {
  const ext = (String(name || "").match(/\.([a-z0-9]+)$/i) || [])[1];
  return Boolean(ext) && VIDEO_FILE_TYPES.includes(ext.toLowerCase());
}
export function isVideoItem(item) {
  return (item.kind === "video" && Boolean(item.fileKey)) || (item.kind === "file" && VIDEO_ICON.test(item.icon || ""));
}

// Moodleen ladattu videotiedosto, joka tallennetaan muiden tiedostojen mukana:
// saman Moodlen pluginfile.php-osoite, jonka tiedostopääte on videon. Muut videot (YouTube, Vimeo,
// suoratoistopalvelut) jäävät linkeiksi. Tarkistetaan palvelin ja polku erikseen, koska tiedosto haetaan
// Moodlen kirjautumisella: pelkkä merkkijonon alku hyväksyisi myös esim. moodle.example.fi.toinen.fi.
//   → { path, name, url } tai null. path = osoitteen polku pluginfile.php:n jälkeen (pysyvä tunniste),
//     url = latausosoite ilman parametreja + forcedownload=1 (kuten kansioiden tiedostoissa)
export function moodleVideoFile(url, moodle) {
  let u, m;
  try { u = new URL(url); m = new URL(moodle); } catch (e) { return null; }
  const prefix = `${m.pathname.replace(/\/+$/, "")}/pluginfile.php/`;
  if (u.origin !== m.origin || !u.pathname.startsWith(prefix)) return null;
  let path;
  try { path = decodeURIComponent(u.pathname.slice(prefix.length)); } catch (e) { return null; }
  const name = path.split("/").pop();
  if (!isVideoName(name)) return null;
  return { path, name, url: `${u.origin}${u.pathname}?forcedownload=1` };
}

// Palvelu videon osoitteesta. YouTube-osoitteet yhtenäistetään muotoon youtube.com/watch?v=…
function describeVideo(url) {
  const youtube = url.match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{6,})/);
  if (youtube) return { service: "YouTube", url: `https://www.youtube.com/watch?v=${youtube[1]}` };
  if (/vimeo\.com/.test(url)) return { service: "Vimeo", url };
  const file = moodleVideoFile(url, base);
  if (file) return { service: "Moodle-video", url: file.url.split("?")[0], file }; // linkki avaa soittimen, ei latausta
  if (url.startsWith(base) && /pluginfile\.php/.test(url)) return { service: "Moodle-video", url };
  return { service: "Video", url };
}

// Upotetun videon kohde. Moodleen ladattu videotiedosto saa tiedostoavaimen (lohkon cmid + polku), jolla
// tallennus tunnistetaan: videoiden järjestyksen muuttuminen lohkossa ei sotke tallennustilaa.
function embeddedItem(cmid, i, video, name, label) {
  const item = {
    cmid, key: `${cmid}#v${i}`, modtype: "video", kind: "video", embedded: true,
    name, service: video.service, duration: "", target: video.url, moodleUrl: video.url, label, description: ""
  };
  if (video.file) Object.assign(item, { fileKey: `${cmid}:${video.file.path}`, fileName: video.file.name });
  return item;
}

// Tekstilohkoihin ja kuvauksiin upotetut videot (YouTube-upotus, Moodlen videosoitin)
function embeddedVideos(container) {
  const found = new Map();
  container.querySelectorAll("iframe[src], a.mediafallbacklink[href], video[src], video source[src], [data-setup-lazy], [data-setup]").forEach(el => {
    let url = el.getAttribute("src") || el.getAttribute("href") || "";
    const setup = el.getAttribute("data-setup-lazy") || el.getAttribute("data-setup");
    if (setup) {
      try {
        const parsed = JSON.parse(setup);
        const source = Array.isArray(parsed.sources) ? parsed.sources[0] : parsed.sources;
        if (source && source.src) url = source.src;
      } catch (e) { /* ei JSON-muotoa */ }
    }
    if (!url) return;
    try { url = new URL(url, pageUrl).href; } catch (e) { return; }
    if (el.tagName === "IFRAME" && !/youtu|vimeo|video|player|stream|panopto|kaltura/i.test(url)) return; // muut upotukset ohitetaan
    const video = describeVideo(url);
    if (!found.has(video.url)) found.set(video.url, { ...video, title: attr(el, "title") });
  });
  return [...found.values()];
}

// ---------- Kansiot ----------

// Kansiopuun tiedostot: pluginfile.php/…/mod_folder/content/0/alikansio/tiedosto.png
function folderFiles(container) {
  const files = new Map();
  container.querySelectorAll("a[href*='/mod_folder/content/']").forEach(a => {
    const href = new URL(a.getAttribute("href"), pageUrl);
    const match = href.pathname.match(/\/mod_folder\/content\/\d+\/(.+)$/);
    if (!match) return;
    const parts = match[1].split("/").map(p => decodeURIComponent(p));
    const name = parts.pop();
    const subpath = parts.length ? parts.join("/") + "/" : "";
    href.search = "";
    href.searchParams.set("forcedownload", "1"); // ladataan aina, ei avata selaimeen
    files.set(href.href, { name, subpath, url: href.href });
  });
  return [...files.values()];
}

// ---------- 1. Sivun tulkinta ----------

const SECTION_SELECTOR = "li.section[data-for='section'], li.section.course-section, li.section.main";

// Osion oma otsikko, ei sen sisällä olevan aliosion otsikko
function ownTitle(sectionEl) {
  return [...sectionEl.querySelectorAll(".sectionname, [data-for='section_title'] h3")]
    .find(title => title.closest(SECTION_SELECTOR) === sectionEl) || null;
}

export function meetingService(address, moodle = "") {
  let url;
  try { url = new URL(address); } catch { return ""; }
  if (!["http:", "https:"].includes(url.protocol)) return "";
  const host = url.hostname, path = url.pathname;
  if (/(^|\.)webex\.com$/.test(host) && /\/(meet|join|j\.php|onstage)\b/i.test(path)) return host === "hill.webex.com" ? "HILL / Webex" : "Webex";
  if (/^(teams\.microsoft\.com|teams\.live\.com)$/.test(host) && /\/(meet|meetup-join)\//i.test(path)) return "Teams";
  if (/(^|\.)zoom\.(us|com)$/.test(host) && /^\/(j|my|w|s)\//.test(path)) return "Zoom";
  if (moodle && url.href.startsWith(moodle+"/mod/") && /\/mod\/(bigbluebuttonbn|zoom)\/view\.php$/.test(path)) return "Etäkokous";
  return "";
}

function sectionMeetings(el, sectionUrl) {
  const links = [];
  for (const a of el.querySelectorAll("a[href]")) {
    let url;
    try { url = new URL(a.getAttribute("href"), pageUrl); } catch { continue; }
    const service = meetingService(url.href, base);
    if (!service) continue;
    const module = a.closest("li.activity");
    const context = a.closest("p, li:not(.activity):not(.section), .activity-description") || a;
    links.push({url:url.href, service, text:text(context), source:module?.id ? sectionUrl.split("#")[0]+"#"+module.id : sectionUrl});
  }
  return links;
}

function parsePage(doc) {
  const allTabs = tabsOf(doc);                  // järjestysnumerot lasketaan kaikista, myös suljetuista
  const tabs = allTabs.filter(t => !t.closed);  // luettavat välilehdet
  const activeTab = tabs.find(t => t.active);
  // Aliosiot (Moodle 4.5: osio aktiviteettina toisen osion sisällä) kuuluvat ylemmän osion välilehteen.
  // Niistä ei tehdä omia osioita: muuten samanniminen aliosio kahdella välilehdellä ("Luentovideot")
  // kirjoittaisi toisen välilehden sisällön yli. Aliosion nimi on sen kohteiden väliotsikko.
  const allSectionEls = [...new Set(doc.querySelectorAll(SECTION_SELECTOR))];
  const sectionEls = allSectionEls.filter(el => !el.parentElement || !el.parentElement.closest(SECTION_SELECTOR));
  const sections = [];

  sectionEls.forEach((el, index) => {
    const number = Number(el.getAttribute("data-number") ?? index);
    let name = text(ownTitle(el));
    const onlyTab = sectionEls.length === 1 && activeTab;
    if (!name && onlyTab) name = activeTab.name;
    if (!name) name = number === 0 ? "Yleistä" : `Osio ${number}`;
    const order = onlyTab ? allTabs.indexOf(activeTab) : number;

    const items = [];
    let label = null; // viimeisin väliotsikko
    let subsection = el; // osio, jonka sisällä edellinen kohde oli
    el.querySelectorAll("li.activity").forEach(li => {
      const modtype = (li.className.match(/modtype_(\w+)/) || [])[1] || "";
      if (modtype === "subsection") return; // aliosion kohteet luetaan sen sisältä
      const inSection = li.closest(SECTION_SELECTOR) || el;
      if (inSection !== subsection) {
        subsection = inSection;
        label = inSection === el ? null : (text(ownTitle(inSection)) || null);
      }
      const cmid = Number(li.getAttribute("data-id") || (li.id.match(/module-(\d+)/) || [])[1]);
      const card = li.querySelector("[data-activityname]");
      const name = ((card ? attr(card, "data-activityname") : text(li.querySelector(".instancename"))) || "").trim();
      if (!cmid) return;

      if (modtype === "label") {
        const content = li.querySelector(".activity-altcontent") || li;
        const heading = text(content.querySelector("h1, h2, h3, h4, h5, strong, p")) || text(content) || name;
        label = heading.slice(0, 80);
        embeddedVideos(content).forEach((video, i) => items.push(
          embeddedItem(cmid, i, video, video.title || (i ? `${label} (video ${i + 1})` : label), label)));
        return;
      }

      const isFolder = modtype === "folder";
      if (!isFolder && !li.querySelector("a[href*='/mod/']")) return;
      const icon = iconOf(li);
      const kind = kindOf(modtype, name);
      const description = li.querySelector(".activity-description");
      const item = {
        cmid, key: String(cmid), modtype, icon, kind, name, label,
        description: text(description).slice(0, 400),
        moodleUrl: `${base}/mod/${modtype}/view.php?id=${cmid}`
      };
      if (kind === "video") {
        item.duration = durationOf(name);
        item.service = modtype === "lti" ? "Moodlen videopalvelu" : "Moodle-video";
      }
      if (isFolder) {
        // Kansiopuu näkyy suoraan sivulla, tai kansio aukeaa omalle sivulleen (haetaan tallennettaessa)
        item.files = li.querySelector(".foldertree, .filemanager") ? folderFiles(li) : null;
      }
      items.push(item);
      if (description) {
        embeddedVideos(description).forEach((video, i) => items.push(
          embeddedItem(cmid, i, video, video.title || `${name} (video)`, label)));
      }
    });
    const source = new URL(activeTab?.url || pageUrl, pageUrl);
    if (el.id) source.hash = el.id;
    sections.push({ name, order, items, source:source.href, meetings: sectionMeetings(el, source.href) });
  });

  // Varmistus: kokouslinkki kurssisivun pääalueella, mutta minkään osion ulkopuolella (esim. kurssin kuvaus tai
  // Onetopic-muodon yhteinen alue). Liitetään avoimeen välilehteen, muuten ensimmäiseen osioon.
  const region = sections.length ? doc.querySelector("#region-main") : null;
  if (region) {
    const target = sections.find(s => activeTab && s.name === activeTab.name) || sections[0];
    const outside = sectionMeetings(region, target.source).filter(m => !sections.some(s => s.meetings.some(x => x.url === m.url)));
    target.meetings.push(...outside);
  }

  return {
    moodleId: courseIdOf(doc),
    title: courseTitleOf(doc),
    tabs: tabs.map(t => t.name),
    dimTabs: tabs.filter(t => t.dimmed).map(t => t.name),
    tabUrls: tabs,
    activeSection: activeTab ? activeTab.name : (sections.length === 1 ? sections[0].name : null),
    activeOrder: activeTab ? allTabs.indexOf(activeTab) : (sections.length === 1 ? sections[0].order : null),
    sections
  };
}

// Kurssisivun tulkinta. url = sivun osoite (suhteelliset linkit), moodle = Moodlen perusosoite.
export function parseCoursePage(doc, { url, moodle }) {
  pageUrl = url;
  base = moodle;
  return parsePage(doc);
}

// Kansiopuun tiedostot (kurssisivulla tai kansion omalla sivulla)
export function folderFilesOf(container, { url, moodle }) {
  pageUrl = url;
  base = moodle;
  return folderFiles(container);
}

export function courseIdOfPage(doc) {
  return courseIdOf(doc);
}
