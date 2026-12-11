// content.js – Kurssikaverin osa Moodlen sivuilla (sisältöskripti).
//
// Kaikilla Moodlen sivuilla pyydetään taustaskriptiä päivittämään määräajat. Palautustehtävän sivulla kerrotaan
// lisäksi tehtävän palautustila.
//
// Kurssisivulla:
//  1. Sivu tulkitaan (välilehdet, väliotsikot, aktiviteetit, kansiot, upotetut videot; shared/coursePage.js), ja
//     sisältö kerrotaan taustaskriptille: Kurssikaverin kurssisivu ja kurssin Sisalto.md.
//  2. Sivulle lisätään Kurssikaveri-palkki, Tallenna-painikkeet tiedostojen, kansioiden ja videoiden viereen sekä
//     merkit uusista kohteista ja määräajoista.
//  3. Kurssin muut välilehdet luetaan taustalla enintään neljän tunnin välein, jotta tiedot kattavat koko kurssin.
//
// Rakenne on tehty SAMKin Moodlen (välilehtimuotoinen "onetopic"-kurssisivu) mukaan. Sisältöskripti ei voi käyttää
// import-lausetta, joten yhteiset moduulit ladataan käynnistyksessä import()-kutsulla.
//
// Osiot (löytyvät haulla otsikon nimellä):
//   Tila · Yhteys taustaskriptiin · Apufunktiot · Moodlen osoitteet ja kansiot · Sisällön raportointi ·
//   Koko kurssin lukeminen · Palkki · Kurssin katsaus · Uusi- ja määräaikamerkit · Tallenna-painikkeet ·
//   Tallennus · Palkin painikkeet · Värit · Diagnostiikka · Käynnistys

(() => {
  // ---------- Tila ----------

  const DEFAULT_MOODLE = "https://moodle5.samk.fi";
  const READ_INTERVAL_MS = 4 * 60 * 60 * 1000;   // kurssin muut välilehdet luetaan enintään 4 tunnin välein
  const FOLDER_REFRESH_MS = 6 * 60 * 60 * 1000;  // omalle sivulleen aukeavat kansiot enintään 6 tunnin välein
  const MAX_FOLDER_FETCHES = 8;                  // kansiosivuja haetaan enintään 8 välilehteä kohden
  const MAX_FAILURES = 5;                        // palkissa näytettävät tallentamatta jääneet tiedostot
  const logoUrl = chrome.runtime.getURL("icons/kurssikaveri-merkki-valkoinen.svg");
  const reloadNote = "Kurssikaverin yhteys katkesi. Lataa Moodle-sivu uudelleen.";

  let disconnected = false;  // lisäosa on päivitetty tai poistettu sivun ollessa auki
  let base = DEFAULT_MOODLE; // Moodlen osoite asetuksista
  let settings = {};
  let coursePage = null;     // shared/coursePage.js: kurssisivun tulkinta (sama koodi kuin Kurssikaverin sivuilla)
  let texts = null;          // shared/barState.js: palkin tilaviestit
  let palette = null;        // shared/skins.js: värimaailma
  let current = null;        // tämän sivun tulkinta
  let status = null;         // taustaskriptin vastaus (background.js: pageStatus): onko kurssi Kurssikaverissa,
                             // mitkä tiedostot on tallennettu, uudet kohteet, määräajat ja kurssin katsaus
  const busy = new Map();    // tallennus kesken: painikkeen avain → tilateksti
  let courseBusy = false;    // koko kurssin tallennus kesken
  let reading = false;       // kurssin muita välilehtiä luetaan
  // Viimeisimmän tarkistusyrityksen virhe (tyhjä, jos onnistui). Onnistumisaika (lastRead) säilyy virheen yli,
  // eikä epäonnistunut tarkistus poista aiemmin kerättyä sisältöä: välilehti raportoidaan vasta onnistuneen haun jälkeen.
  let checkError = "";
  let failures = [];         // viimeisimmän tallennuksen tallentamatta jääneet tiedostot
  // Videolatausten eteneminen (background.js: videoProgress). Kysytään sekunnin välein vain tallennuksen aikana.
  let videoLoads = [];
  let loadTimer = null;

  // ---------- Yhteys taustaskriptiin ----------

  // Laajennuksen päivitys voi jättää vanhan sisältöskriptin auki olevalle kurssisivulle. Silloin palkki kertoo,
  // että sivu pitää ladata uudelleen, ja Tallenna-painikkeet poistetaan.
  function connected() {
    if (disconnected) return false;
    if (chrome.runtime?.id) return true;
    disconnected = true;
    const bar = document.getElementById("studyhub-bar");
    if (bar) {
      bar.className = "studyhub-bar studyhub-neutral";
      bar.innerHTML = barShell(reloadNote);
    }
    for (const el of document.querySelectorAll(".studyhub-control, .studyhub-marks")) el.remove();
    return false;
  }

  // Viesti taustaskriptille. Palauttaa aina { ok, result } tai { ok: false, error }, ei heitä virhettä.
  function send(message) {
    return new Promise(resolve => {
      if (!connected()) { resolve({ ok: false, error: reloadNote }); return; }
      try {
        chrome.runtime.sendMessage(message, response => {
          if (!connected()) { resolve({ ok: false, error: reloadNote }); return; }
          if (chrome.runtime.lastError) resolve({ ok: false, error: chrome.runtime.lastError.message });
          else resolve(response || { ok: false, error: "Ei vastausta" });
        });
      } catch (error) {
        resolve({ ok: false, error: "Lisäosa on päivitetty – lataa sivu uudelleen." });
      }
    });
  }

  // ---------- Apufunktiot ----------

  function escapeHtml(value) {
    const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
    return String(value ?? "").replace(/[&<>"']/g, ch => map[ch]);
  }

  // Linkki vain verkko-osoitteeseen; muuten pelkkä nimi. external: avataan uuteen välilehteen.
  function safeLink(url, name, external = false) {
    if (!/^https?:\/\//i.test(url)) return escapeHtml(name);
    return `<a href="${escapeHtml(url)}"${external ? ' target="_blank" rel="noopener"' : ""}>${escapeHtml(name)}</a>`;
  }

  // Sama avain kuin shared/contents.js:n fileKey
  const fileKey = (cmid, subpath = "", name = "") => (name ? `${cmid}:${subpath}${name}` : String(cmid));
  // Tiedostoaktiviteetin tai Moodleen ladatun upotetun videon avain (sama kuin shared/contents.js: itemFileKey)
  const itemKey = item => (item.kind === "file" ? fileKey(item.cmid) : item.kind === "video" && item.fileKey ? item.fileKey : null);

  const parsePage = doc => coursePage.parseCoursePage(doc, { url: location.href, moodle: base });
  const folderFiles = container => coursePage.folderFilesOf(container, { url: location.href, moodle: base });

  // Kansiot, jotka aukeavat omalle sivulleen: niiden tiedostot eivät näy kurssisivulla.
  const separateFolders = sections => sections.flatMap(s => s.items).filter(i => i.kind === "folder" && !i.files).slice(0, MAX_FOLDER_FETCHES);

  // Kohteen rivi kurssisivulla (Moodle 4–5: .activity-item, vanhemmissa itse listan rivi)
  function moduleHost(cmid) {
    const li = document.getElementById(`module-${cmid}`);
    return li ? li.querySelector(".activity-item") || li : null;
  }

  // Samat piirrokset kuin shared/icons.js (sisältöskripti ei voi käyttää import-lausetta)
  const icon = body => `<svg class="studyhub-icon" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`;
  const ICON_CLOCK = icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
  const ICON_CHECK = icon('<path d="M5 12.5l4.5 4.5L19 7"/>');
  const ICON_DOWNLOAD = icon('<path d="M12 4v11"/><path d="M7.5 10.5L12 15l4.5-4.5"/><path d="M5 19h14"/>');
  const ICON_REFRESH = icon('<path d="M20 11a8 8 0 0 0-14.5-4.5L4 8"/><path d="M4 4v4h4"/><path d="M4 13a8 8 0 0 0 14.5 4.5L20 16"/><path d="M20 20v-4h-4"/>');
  const ICON_LOCK = icon('<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>');
  const ICON_PLUS = icon('<path d="M12 5v14M5 12h14"/>');
  const ICON_NEW = icon('<path d="M12 3l2 5.5L19.5 10.5 14 12.5 12 18l-2-5.5L4.5 10.5 10 8.5z"/>');

  // Päiväys ja kellonaika: "ti 8.12." ja "14.05"
  const WEEKDAYS = ["su", "ma", "ti", "ke", "to", "pe", "la"];
  function clock(ms) { const d = new Date(ms); return `${d.getHours()}.${String(d.getMinutes()).padStart(2, "0")}`; }
  function dayText(ms) { const d = new Date(ms); return `${WEEKDAYS[d.getDay()]} ${d.getDate()}.${d.getMonth() + 1}.`; }

  // ---------- Moodlen osoitteet ja kansiot ----------

  // Tiedoston todellinen osoite: Moodle ohjaa view.php?id=…&redirect=1 → pluginfile.php/…
  // forcedownload=1 pakottaa latauksen, vaikka selain osaisi näyttää tiedoston (PDF).
  async function resolveFileUrl(cmid) {
    const viewUrl = `${base}/mod/resource/view.php?id=${cmid}&redirect=1`;
    let url = null;
    try {
      const head = await fetch(viewUrl, { method: "HEAD", credentials: "include" });
      if (/pluginfile\.php/.test(head.url)) url = head.url;
    } catch (e) { /* kokeillaan alla */ }
    if (!url) {
      // Tiedostosivu, joka ei ohjaa suoraan tiedostoon: osoite löytyy sivun linkistä
      const page = await fetch(`${base}/mod/resource/view.php?id=${cmid}`, { credentials: "include" });
      if (/pluginfile\.php/.test(page.url)) url = page.url;
      else {
        const match = (await page.text()).match(/https?:[^"'\s<>]*pluginfile\.php[^"'\s<>]+/);
        if (match) url = match[0].replace(/&amp;/g, "&");
      }
    }
    if (!url) throw new Error("Tiedoston osoitetta ei löytynyt.");
    const parsed = new URL(url);
    parsed.searchParams.set("forcedownload", "1");
    return parsed.href;
  }

  // Linkin kohde: Moodlen linkkisivulla (ilman redirect-parametria) on linkki kohteeseen
  async function resolveLinkTarget(cmid) {
    const response = await fetch(`${base}/mod/url/view.php?id=${cmid}`, { credentials: "include" });
    if (!response.url.startsWith(base)) return response.url;
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    const link = doc.querySelector(".urlworkaround a[href], #region-main .resourcecontent iframe[src], #region-main object[data]");
    if (!link) return null;
    const target = link.getAttribute("href") || link.getAttribute("src") || link.getAttribute("data");
    return target && /^https?:/.test(target) && !target.startsWith(base) ? target : null;
  }

  // Linkit, joiden kohdetta taustaskripti ei vielä tiedä (report: missingTargets)
  async function resolveMissingTargets(moodleId, cmids) {
    const targets = {};
    for (const cmid of cmids.slice(0, 25)) { // enintään 25 kerralla, ettei Moodlea kuormiteta
      try {
        const target = await resolveLinkTarget(cmid);
        if (target) targets[cmid] = target;
      } catch (e) { /* jätetään Moodle-osoitteen varaan */ }
    }
    if (Object.keys(targets).length > 0) await send({ action: "linkTargets", moodleId, targets });
  }

  // Kansio, joka aukeaa omalle sivulleen: haetaan sivu ja luetaan kansiopuu
  async function loadFolderFiles(item) {
    if (item.files) return item.files;
    const response = await fetch(`${base}/mod/folder/view.php?id=${item.cmid}`, { credentials: "include" });
    if (/\/login\//.test(response.url) || new URL(response.url).origin !== new URL(base).origin) {
      throw new Error("Moodle pyysi kirjautumista. Kirjaudu Moodleen ja yritä uudelleen.");
    }
    if (!response.ok) throw new Error(`Kansion haku epäonnistui (HTTP ${response.status}).`);
    const doc = new DOMParser().parseFromString(await response.text(), "text/html");
    if (doc.querySelector('[name="logintoken"], #page-login-index')) {
      throw new Error("Moodle pyysi kirjautumista. Kirjaudu Moodleen ja yritä uudelleen.");
    }
    if (!doc.querySelector(".foldertree")) {
      throw new Error("Kansion tiedostolistaa ei löytynyt. Avaa kansio Moodlessa ja tarkista käyttöoikeus.");
    }
    item.files = folderFiles(doc);
    return item.files;
  }

  // Omalle sivulleen aukeavien kansioiden sisältö haetaan uudelleen enintään 6 tunnin välein,
  // jotta kansioon lisätyt tiedostot huomataan. Hakuaika muistetaan Moodle-sivuston omaan tallennustilaan.
  async function refreshSeparateFolders() {
    let changed = false;
    for (const item of separateFolders(current.sections)) {
      const key = `studyhub-folder-${item.cmid}`;
      let last = 0;
      try { last = Number(localStorage.getItem(key) || 0); } catch (e) { /* ei tallennustilaa */ }
      if (Date.now() - last < FOLDER_REFRESH_MS) continue;
      try {
        await loadFolderFiles(item);
        try { localStorage.setItem(key, String(Date.now())); } catch (e) { /* ei tallennustilaa */ }
        changed = true;
      } catch (e) { /* kansiota ei saatu, yritetään seuraavalla kerralla */ }
    }
    if (changed) await report(current, location.href, true);
  }

  // ---------- Sisällön raportointi ----------

  // Välilehden sisältö taustaskriptille. isCurrent = käyttäjän avoin välilehti (ei taustalla haettu).
  async function report(parsed, url, isCurrent) {
    const response = await send({
      action: "pageContent",
      moodleId: parsed.moodleId,
      title: parsed.title,
      url,
      isCurrent,
      section: parsed.activeSection,
      sectionOrder: parsed.activeOrder,
      tabs: parsed.tabs,
      dimTabs: parsed.dimTabs,
      sections: parsed.sections
    });
    const result = response.ok ? response.result : null;
    if (result && result.missingTargets && result.missingTargets.length) await resolveMissingTargets(parsed.moodleId, result.missingTargets);
    return result;
  }

  async function refreshStatus() {
    const response = await send({ action: "pageStatus", moodleId: current.moodleId });
    status = response.ok ? response.result : null;
    render();
  }

  // ---------- Koko kurssin lukeminen ----------
  // Kun kurssin sivu avataan, Kurssikaveri lukee kurssin muut välilehdet taustalla (enintään 4 tunnin välein),
  // jotta kurssin sisältö, uudet materiaalit ja "Tallenna kurssin kaikki tiedostot" kattavat koko kurssin.

  function readKey() { return `studyhub-read-${current.moodleId}`; }
  function lastRead() { try { return Number(localStorage.getItem(readKey()) || 0); } catch (e) { return 0; } }

  async function readCourse(force) {
    if (reading || !status || !status.mapped || current.tabUrls.length < 2) return;
    if (!force && Date.now() - lastRead() < READ_INTERVAL_MS) return;
    reading = true;
    setMessage(""); // edellisen toiminnon kuittaus (esim. "Tallennettiin 2 tiedostoa.") pois, piirtää palkin
    try {
      await collectAllTabs();
      if (!connected()) return;
      checkError = "";
      try { localStorage.setItem(readKey(), String(Date.now())); } catch (e) { /* ei tallennustilaa */ }
    } catch (error) {
      checkError = error.message;
    } finally {
      reading = false;
      renderBar();
    }
  }

  // Hakee muut välilehdet taustalla ja tulkitsee ne (sama sivusto, ei erillistä kirjautumista)
  async function collectAllTabs() {
    const others = current.tabUrls.filter(t => !t.active);
    let count = 0;
    for (const tab of others) {
      if (!connected()) break;
      let response;
      try { response = await fetch(tab.url, { credentials: "include" }); } catch (error) { throw new Error(texts.problemText(null)); }
      const doc = new DOMParser().parseFromString(await response.text(), "text/html");
      // Kirjautumissivu tai virhevastaus keskeyttää tarkistuksen: muuten tyhjä sivu näyttäisi onnistuneelta tarkistukselta
      const problem = texts.pageProblem(response, doc);
      if (problem) throw new Error(texts.problemText(problem));
      const parsed = parsePage(doc);
      for (const item of separateFolders(parsed.sections)) {
        try { await loadFolderFiles(item); } catch (e) { /* haetaan, kun välilehti avataan */ }
      }
      await report(parsed, tab.url, false);
      count += parsed.sections.reduce((sum, s) => sum + s.items.length, 0);
    }
    return { tabs: others.length, items: count };
  }

  // ---------- Palkki ----------
  // Palkissa: kurssin nimi, kurssin katsaus, tallennuksen tila, uudet kohteet, Tallenna-painikkeet,
  // tarkistuksen tila ja edellisen toiminnon ilmoitus.

  function render() {
    if (!connected() || !status || !texts || settings.moodleButtons === false) return;
    renderBar();
    renderButtons();
    renderMarks();
  }

  // Palkin kehys: kieleke ja kansiopinta (sama ulkoasu kuin Kurssikaverin sivuilla)
  function barShell(content) {
    return `
      <span class="studyhub-back" aria-hidden="true"></span>
      <span class="studyhub-tab"><img class="studyhub-logo" src="${logoUrl}" alt="">Kurssikaveri</span>
      <div class="studyhub-front">${content}</div>`;
  }

  // Palkki lisätään kerran kurssin sisällön yläpuolelle; myöhemmin vain sen sisältö vaihtuu.
  function barElement() {
    let bar = document.getElementById("studyhub-bar");
    if (bar) return bar;
    bar = document.createElement("div");
    bar.id = "studyhub-bar";
    bar.setAttribute("role", "region");
    bar.setAttribute("aria-label", "Kurssikaveri");
    const anchor = document.querySelector(".course-content") || document.querySelector("#region-main") || document.body.firstElementChild;
    anchor.parentNode.insertBefore(bar, anchor);
    bar.addEventListener("click", onBarClick);
    return bar;
  }

  function renderBar() {
    if (!connected() || !status) return;
    const bar = barElement();
    const message = bar.dataset.message || "";
    if (!status.mapped) {
      bar.className = "studyhub-bar studyhub-neutral";
      bar.innerHTML = barShell(`
        <div class="studyhub-heading-row"><span class="studyhub-course">Tämä kurssi ei ole vielä Kurssikaverissa.</span>
          <button type="button" class="studyhub-btn studyhub-primary" data-sh="add-course">${ICON_PLUS}Lisää kurssi Kurssikaveriin</button></div>
        ${message ? `<span class="studyhub-msg">${escapeHtml(message)}</span>` : ""}`);
      return;
    }

    const page = pageCounts();
    const course = status.course || { unsaved: 0, unknownFolders: 0, total: 0, saved: 0 };
    const pendingCount = Object.keys(status.pending || {}).length;
    const busyCourse = course.saving || courseBusy;
    // Kurssin painike vain, jos kurssilla on tallennettavaa muuallakin kuin tällä välilehdellä
    const showCourse = current.tabUrls.length > 1 && course.unsaved + course.unknownFolders > page.unsaved;
    const progress = progressText(page, course, pendingCount, busyCourse);
    const check = checkRow();
    const hasActions = Boolean(pendingCount || page.unsaved > 0 || showCourse || status.unverified);
    const actions = hasActions
      ? `<div class="studyhub-action-row"><div class="studyhub-save-actions">${actionButtons(page, course, pendingCount, busyCourse, showCourse)}</div>${check}</div>`
      : "";

    bar.className = `studyhub-bar studyhub-k${status.color || 1}`;
    bar.innerHTML = barShell(
      `<div class="studyhub-heading-row"><div class="studyhub-course">`
      + `<span class="studyhub-title"><span class="studyhub-dot"></span>${escapeHtml(status.courseName)}</span>`
      + `<button type="button" class="studyhub-open" data-sh="open-course">Avaa Kurssikaverissa ↗</button></div></div>`
      + courseOverview(status.overview, bar)
      + `<div class="studyhub-state-row"><div class="studyhub-state-group">${progress}${stateTags(course)}</div>${hasActions ? "" : check}</div>`
      + actions
      + (message ? `<span class="studyhub-msg" role="status">${escapeHtml(message)}</span>` : "")
      + failureList());
  }

  // Tämän välilehden tallennettavat tiedostot (videoiden tunnistus: shared/coursePage.js).
  // Kansio, jonka sisältöä ei tiedetä, lasketaan yhdeksi tallentamattomaksi (unknownFolders).
  function pageCounts() {
    let total = 0, saved = 0, unknownFolders = 0, unsavedVideos = 0;
    for (const { item } of savables()) {
      if (item.kind !== "folder") {
        total++;
        if (status.saved[itemKey(item)]) saved++;
        else if (coursePage.isVideoItem(item)) unsavedVideos++;
      } else if (item.files) {
        const p = folderProgress(item);
        total += p.total; saved += p.saved;
        unsavedVideos += item.files.filter(f => !status.saved[fileKey(item.cmid, f.subpath, f.name)] && coursePage.isVideoName(f.name)).length;
      } else unknownFolders++;
    }
    return { total, saved, unknownFolders, unsavedVideos, unsaved: total - saved + unknownFolders };
  }

  // Tiedostojen tilanne koko kurssilta (shared/barState.js). Jos kurssin lukuja ei vielä ole, käytetään tätä välilehteä.
  function progressText(page, course, pendingCount, busyCourse) {
    if (pendingCount) {
      return `<span class="studyhub-wait">${ICON_LOCK}Tallennus odottaa opintokansion käyttölupaa (${pendingCount} ${pendingCount === 1 ? "tiedosto" : "tiedostoa"})</span>`;
    }
    if (busyCourse) return `<span class="studyhub-prog">Tallennetaan kurssin tiedostoja…${loadText() ? ` ${escapeHtml(loadText())}` : ""}</span>`;
    const state = texts.progressState({
      total: course.total || page.total,
      saved: course.total ? course.saved : page.saved,
      downloading: course.downloading || 0,
      unknownFolders: Math.max(page.unknownFolders, course.unknownFolders || 0),
      unchecked: Boolean(course.unchecked),
      unverified: Boolean(status.unverified)
    });
    if (state.kind === "done") return `<span class="studyhub-saved">${ICON_CHECK}${state.text}</span>`;
    if (state.kind === "unverified") return `<span class="studyhub-wait">${ICON_LOCK}${escapeHtml(state.text)}</span>`;
    if (state.pct !== undefined) {
      return `<span class="studyhub-prog"><span class="studyhub-pbar"><i style="width:${state.pct}%"></i></span>${escapeHtml(state.text)}</span>`;
    }
    return `<span class="studyhub-prog">${escapeHtml(state.text)}</span>`;
  }

  // Kurssin päättyminen, uudet kohteet ja Moodlessa päivitetyt tiedostot. Uutta toisella välilehdellä:
  // linkki sille välilehdelle. Muuten uusien kohteiden määrä koko kurssilla.
  function stateTags(course) {
    const elsewhere = status.overview?.newSections.filter(s => !current.sections.some(here => here.name === s.section) && /^https?:\/\//i.test(s.url)) || [];
    const freshCount = Object.keys(status.fresh || {}).length;
    const updated = course.updated ? `${course.updated} ${course.updated === 1 ? "tiedosto" : "tiedostoa"} päivitetty Moodlessa` : "";
    return (course.unsaved && status.overview?.ending ? `<span>Kurssi päättyy ${dayText(status.overview.ending)}</span>` : "")
      + elsewhere.map(s => `<a class="studyhub-tag studyhub-tag-new" href="${escapeHtml(s.url)}">${escapeHtml(s.section)} · ${s.count} uutta</a>`).join("")
      + (freshCount && !elsewhere.length ? `<span class="studyhub-tag studyhub-tag-new">${ICON_NEW}${freshCount} uutta kurssilla</span>` : "")
      + (updated ? `<span class="studyhub-tag studyhub-tag-updated">${ICON_REFRESH}${updated}</span>` : "");
  }

  // Tallennuspainikkeet. Jos tallennus odottaa opintokansion lupaa, tarjotaan vain luvan antamista.
  function actionButtons(page, course, pendingCount, busyCourse, showCourse) {
    if (pendingCount) return `<button type="button" class="studyhub-btn studyhub-primary" data-sh="open-library">Avaa Kurssikaveri ja anna lupa</button>`;
    const label = page.unsaved > 0 ? texts.savePageLabel({ ...page, tabs: current.tabUrls.length > 1 }) : "";
    // Opintokansioon ei ole lupaa, joten tallennettuja ei voitu tarkistaa. Lupa annetaan Kurssikaverin sivulla.
    const grant = status.unverified
      ? `<button type="button" class="studyhub-btn${page.unsaved > 0 || showCourse ? "" : " studyhub-primary"}" data-sh="open-library">Avaa Kurssikaveri ja anna lupa</button>`
      : "";
    return (page.unsaved > 0 ? `<button type="button" class="studyhub-btn studyhub-primary" data-sh="save-all">${ICON_DOWNLOAD}${label}</button>` : "")
      + (showCourse ? `<button type="button" class="studyhub-btn${page.unsaved > 0 ? "" : " studyhub-primary"}" data-sh="save-course" ${busyCourse ? "disabled" : ""}>`
        + `${ICON_DOWNLOAD}${busyCourse ? "Tallennetaan…" : texts.saveCourseText(course)}</button>` : "")
      + grant;
  }

  // Kurssin tarkistuksen tila ("Kurssi päivitetty 5 min sitten.") ja Päivitä kurssi -painike
  function checkRow() {
    const note = texts.checkNote({ reading, lastOk: lastRead(), error: checkError });
    const canRefresh = current.tabUrls.length > 1 && !reading;
    if (!note && !canRefresh) return "";
    return `<div class="studyhub-upd${checkError && !reading ? " studyhub-upd-error" : ""}">`
      + (note ? `<span role="status">${escapeHtml(note)}</span>` : "")
      + (canRefresh ? `<button type="button" class="studyhub-btn studyhub-small" data-sh="refresh-course">${ICON_REFRESH}Päivitä kurssi</button>` : "")
      + `</div>`;
  }

  // Edellisen toiminnon ilmoitus palkissa. fails = tallentamatta jääneet tiedostot (failureList).
  function setMessage(message, fails = []) {
    failures = fails;
    const bar = document.getElementById("studyhub-bar");
    if (bar) { bar.dataset.message = message; renderBar(); }
  }

  // Tallentamatta jääneet tiedostot palkissa: nimi, paikka kurssilla, syy ja linkki materiaaliin Moodlessa
  function failureList() {
    if (failures.length === 0) return "";
    const rows = failures.slice(0, MAX_FAILURES).map(f => {
      const link = /^https?:\/\//.test(f.url || "") ? ` <a class="studyhub-link" href="${escapeHtml(f.url)}">Avaa Moodlessa</a>` : "";
      return `<li><b>${escapeHtml(f.name)}</b>${f.where ? ` · ${escapeHtml(f.where)}` : ""} – ${escapeHtml(f.reason)}.${link}</li>`;
    }).join("");
    const more = failures.length > MAX_FAILURES ? `<li>… ja ${failures.length - MAX_FAILURES} muuta</li>` : "";
    return `<div class="studyhub-fails" role="alert">
      <b>${failures.length} ${failures.length === 1 ? "tiedosto jäi" : "tiedostoa jäi"} tallentamatta:</b>
      <ul>${rows}${more}</ul></div>`;
  }

  // ---------- Kurssin katsaus ----------
  // Etäluentolinkit, keskeneräiset tehtävät, seuraava määräaika ja huomiota vaativat tehtävät (background.js: pageStatus).
  // Sama tumma kieleke ja avoin kansiopinta kuin Asetuksissa ja kurssisivulla.

  function courseOverview(overview, bar) {
    if (!overview) return "";
    const { rooms, tasks, next, alerts } = overview;
    // Avattu osio pysyy auki, kun palkki piirretään uudelleen.
    const details = (id, title, body) => `<details data-overview="${id}" ${bar.querySelector(`details[data-overview="${id}"][open]`) ? "open" : ""}>`
      + `<summary>${escapeHtml(title)}</summary>${body}</details>`;
    // Palkissa vain keskeneräiset: palauttamatta, luonnos, avattu uudelleen ja tila ei tiedossa. Palautetut vain määränä.
    const open = tasks.filter(t => t.status !== "submitted");
    const counts = taskCounts(tasks);
    const unfinished = (counts ? `<p>${escapeHtml(counts)}</p>` : "")
      + (open.length ? `<ul>${open.map(taskItem).join("")}</ul>` : "")
      + `<button class="studyhub-open" data-sh="open-unfinished">Näytä keskeneräiset Kurssikaverissa</button>`;
    const notices = taskNotices(tasks, next, alerts);
    const noticesHtml = [...notices].map(([url, n]) => `<p>${safeLink(url, n.name)} · ${escapeHtml(n.text)}</p>`).join("");

    return `<div class="studyhub-overview">`
      + (rooms.length ? details("rooms", `Etäluentolinkit (${rooms.length})`, roomList(rooms)) : "")
      + (tasks.length ? details("tasks", open.length ? `Kesken (${open.length})` : "Tehtävät: kaikki palautettu", unfinished) : "")
      + `</div><div class="studyhub-next">`
      + (next ? nextDeadline(next, tasks) : "")
      + (notices.size > 1 ? details("attention", `Huomiota vaativat tehtävät (${notices.size})`, noticesHtml) : noticesHtml)
      + `</div>`;
  }

  // Etäluennon linkki ja kohdat, joissa se mainitaan kurssilla
  function roomList(rooms) {
    return rooms.map(r => `<p>${safeLink(r.url, r.service, true)}</p>`
      + r.mentions.map(m => `<p>${escapeHtml(m.text)} · ${safeLink(m.source, m.section)}</p>`).join("")).join("");
  }

  // "1 palauttamatta · 1 luonnos · 3 tila ei tiedossa": kertoo myös, kuinka kattava lista on
  function taskCounts(tasks) {
    const label = (state, n) => ({ new: "palauttamatta", draft: n === 1 ? "luonnos" : "luonnosta", reopened: "avattu uudelleen", submitted: "palautettu" })[state]
      || "tila ei tiedossa";
    return ["new", "draft", "reopened", undefined, "submitted"]
      .map(state => [state, tasks.filter(t => t.status === state).length])
      .filter(([, n]) => n)
      .map(([state, n]) => `${n} ${label(state, n)}`)
      .join(" · ");
  }

  // Tehtävä · tila · määräaika · milloin tila tarkistettiin
  function taskItem(task) {
    const due = task.due ? ` · ${task.due < Date.now() ? "määräaika oli" : "määräaika"} ${dayText(task.due)} klo ${clock(task.due)}` : "";
    const checked = task.checked ? ` <small>(tila tarkistettu ${dayText(task.checked)})</small>` : "";
    return `<li>${safeLink(task.url, task.name)} · ${escapeHtml(task.label)}${due}${checked}</li>`;
  }

  function nextDeadline(next, tasks) {
    const task = tasks.find(t => t.cmid === next.cmid);
    return `<p>Seuraava määräaika · ${safeLink(next.url, next.name)} · ${dayText(next.time)} klo ${clock(next.time)}`
      + (task?.status ? " · " + escapeHtml(task.label) : "")
      + (next.changeLabel ? " · " + escapeHtml(next.changeLabel) : "")
      + `</p>`;
  }

  // Huomiota vaativat tehtävät: aikaistuneet määräajat sekä luonnokset ja uudelleen avatut. Seuraava määräaika
  // näkyy jo omalla rivillään. Sama tehtävä (osoite) näkyy kerran.
  function taskNotices(tasks, next, alerts) {
    const notices = new Map();
    for (const d of alerts) notices.set(d.url, { name: d.name, text: "Aikaistui · " + dayText(d.time) + " klo " + clock(d.time) });
    for (const t of tasks) {
      if (t.cmid === next?.cmid || !["draft", "reopened"].includes(t.status)) continue;
      const change = notices.get(t.url)?.text;
      notices.set(t.url, { name: t.name, text: [t.label, change].filter(Boolean).join(" · ") });
    }
    return notices;
  }

  // ---------- Uusi- ja määräaikamerkit ----------

  // Määräaikamerkki: tavallinen, tänään (huomioväri) tai myöhässä (punainen reunus)
  function deadlineMark(deadline) {
    if (deadline.submitted) return `<span class="studyhub-deadline studyhub-done">${ICON_CHECK} Palautettu</span>`;
    const now = Date.now();
    const today = new Date(deadline.time).toDateString() === new Date(now).toDateString();
    if (deadline.overdue || deadline.time < now) {
      return `<span class="studyhub-deadline studyhub-late">${ICON_CLOCK} Myöhässä · oli ${dayText(deadline.time)}</span>`;
    }
    const when = today ? `tänään klo ${clock(deadline.time)}` : `${dayText(deadline.time)} klo ${clock(deadline.time)}`;
    return `<span class="studyhub-deadline${today ? " studyhub-soon" : ""}">${ICON_CLOCK} ${escapeHtml(deadline.label)} ${when}</span>`;
  }

  // "Uusi"-merkit, määräajat ja tehtävän tila kohteiden viereen. Samalla aktiviteetilla (cmid) voi olla useita
  // kohteita (esim. tekstilohkon videot), joten merkit kootaan ensin aktiviteeteittain.
  function renderMarks() {
    if (!status.mapped) return;
    const fresh = status.fresh || {};
    const deadlines = status.deadlines || {};
    const marks = {};
    for (const item of current.sections.flatMap(s => s.items)) {
      const m = marks[item.cmid] || (marks[item.cmid] = { isNew: false, files: 0, deadline: null });
      const f = fresh[item.key || item.cmid];
      if (f === "item") m.isNew = true;
      else if (f) m.files += f;
      if (deadlines[item.cmid] && !item.embedded) m.deadline = deadlines[item.cmid];
    }
    for (const [cmid, m] of Object.entries(marks)) {
      const host = moduleHost(cmid);
      if (!host) continue;
      let span = host.querySelector(":scope > .studyhub-marks");
      const task = status.overview?.tasks.find(t => String(t.cmid) === cmid && t.status && !m.deadline?.submitted);
      const html = [
        m.isNew ? `<span class="studyhub-new">Uusi</span>` : "",
        !m.isNew && m.files ? `<span class="studyhub-new">${m.files} uutta tiedostoa</span>` : "",
        m.deadline ? deadlineMark(m.deadline) : "",
        escapeHtml(m.deadline?.change || ""),
        escapeHtml(task?.label || "")
      ].join("");
      if (!html) { if (span) span.remove(); continue; }
      if (!span) {
        span = document.createElement("span");
        span.className = "studyhub-marks";
        host.insertBefore(span, host.firstChild);
      }
      if (span.innerHTML !== html) span.innerHTML = html;
    }
  }

  // ---------- Tallenna-painikkeet ----------

  // Tallennettavat kohteet: tiedostoaktiviteetit, kansiot ja Moodleen ladatut videot välilehden järjestyksessä
  function savables() {
    return current.sections.flatMap(s => s.items
      .filter(i => i.kind === "folder" || itemKey(i))
      .map(i => ({ item: i, section: s.name, sectionOrder: s.order })));
  }

  function folderProgress(item) {
    const files = item.files || [];
    const saved = files.filter(f => status.saved[fileKey(item.cmid, f.subpath, f.name)]).length;
    return { total: files.length, saved, known: Boolean(item.files) };
  }

  // Painikkeen paikka kohteen rivillä. Paikka luodaan kerran, ja sen sisältö vaihtuu tilan mukaan.
  // Videoilla on oma paikkansa, koska tiedostoaktiviteetin kuvauksessakin voi olla video (sama cmid kuin tiedostolla).
  function controlOf(host, video, onClick) {
    let control = host.querySelector(video ? ":scope > .studyhub-video-control" : ":scope > .studyhub-control:not(.studyhub-video-control)");
    if (control) return control;
    control = document.createElement("span");
    control.className = video ? "studyhub-control studyhub-video-control" : "studyhub-control";
    host.appendChild(control);
    control.addEventListener("click", event => {
      event.preventDefault();
      event.stopPropagation();
      if (connected()) onClick(event.target);
    });
    return control;
  }

  const waitText = text => `<span class="studyhub-wait">${escapeHtml(text)}</span>`;
  const WAITING_PERMISSION = `<span class="studyhub-wait">${ICON_LOCK}Odottaa kansiolupaa</span>`;
  const saveButton = label => `<button type="button" class="studyhub-btn studyhub-small" data-sh="save">${ICON_DOWNLOAD}${label}</button>`;

  // Moodlessa vaihdettu tiedosto: uusi versio tallennetaan, vanha jää talteen (background.js: saveUpdate)
  function updateButton(ids, title, label) {
    return `<button type="button" class="studyhub-btn studyhub-small studyhub-primary" data-sh="save-update" data-ids="${escapeHtml(ids)}" title="${title}">`
      + `${ICON_DOWNLOAD}${label}</button>`;
  }

  function renderButtons() {
    if (!connected() || !status?.mapped) return;
    renderVideoButtons();
    for (const { item, section, sectionOrder } of savables()) {
      if (item.kind === "video") continue; // renderVideoButtons
      const host = moduleHost(item.cmid);
      if (!host) continue;
      const control = controlOf(host, false, target => {
        const button = target.closest("[data-sh]");
        if (!button) return;
        if (button.dataset.sh === "save-update") saveUpdates(item, (button.dataset.ids || "").split(",").filter(Boolean));
        else if (button.dataset.sh === "save" && item.kind === "folder") saveFolder(item, section, sectionOrder);
        else if (button.dataset.sh === "save") saveResource(item, section, sectionOrder);
      });
      const key = String(item.cmid);
      if (busy.has(key)) {
        // MP4-tiedostoaktiviteetti tai kansion video latautuu: kansion tiedostojen avaimet alkavat cmid:llä
        const load = videoLoads.find(p => p.fileKey === key || p.fileKey.startsWith(`${key}:`));
        control.innerHTML = waitText(load ? texts.videoProgressText(load) : busy.get(key));
      } else {
        control.innerHTML = item.kind === "file" ? fileControl(item) : folderControl(item);
      }
    }
  }

  function fileControl(item) {
    const key = fileKey(item.cmid);
    if (status.pending && status.pending[key]) return WAITING_PERMISSION;
    if (status.updated && status.updated[key]) {
      return updateButton(status.updated[key], "Opettaja on vaihtanut tiedoston. Vanha versio jää talteen.", "Päivitetty – tallenna uusi versio");
    }
    if (status.saved[key]) return `<span class="studyhub-saved" title="${escapeHtml(status.saved[key])}">${ICON_CHECK}Tallennettu</span>`;
    return saveButton("Tallenna");
  }

  function folderControl(item) {
    const p = folderProgress(item);
    const updatedIds = Object.entries(status.updated || {}).filter(([k]) => k.startsWith(`${item.cmid}:`)).map(([, id]) => id);
    if (updatedIds.length) {
      return updateButton(updatedIds.join(","), "Opettaja on vaihtanut kansion tiedostoja. Vanhat versiot jäävät talteen.",
        `${updatedIds.length} päivitetty – tallenna uudet versiot`);
    }
    if (p.known && p.total > 0 && p.saved === p.total) return `<span class="studyhub-saved">${ICON_CHECK}Kansio tallennettu (${p.total})</span>`;
    if (p.saved > 0) return saveButton(`Tallenna puuttuvat (${p.total - p.saved})`);
    return saveButton(`Tallenna kansio${p.known ? ` (${p.total})` : ""}`);
  }

  // Tekstilohkon videot yhtenä ryhmänä: lohkossa voi olla useita videoita, mutta painike on yksi
  function videoGroups() {
    const groups = new Map();
    for (const entry of savables()) {
      if (entry.item.kind !== "video") continue;
      if (!groups.has(entry.item.cmid)) groups.set(entry.item.cmid, []);
      groups.get(entry.item.cmid).push(entry);
    }
    return groups;
  }

  function renderVideoButtons() {
    for (const [cmid, videos] of videoGroups()) {
      const host = moduleHost(cmid);
      if (!host) continue;
      const control = controlOf(host, true, target => { if (target.closest("[data-sh='save']")) saveVideos(cmid); });
      const key = `v${cmid}`;
      const keys = videos.map(v => itemKey(v.item));
      const missing = keys.filter(k => !status.saved[k]).length;
      const many = videos.length > 1;
      if (busy.has(key)) control.innerHTML = waitText(loadText(keys) || busy.get(key));
      else if (keys.some(k => status.pending && status.pending[k])) control.innerHTML = WAITING_PERMISSION;
      else if (!missing) control.innerHTML = `<span class="studyhub-saved">${ICON_CHECK}${many ? `Videot tallennettu (${videos.length})` : "Video tallennettu"}</span>`;
      else control.innerHTML = saveButton(many ? `Tallenna videot (${missing})` : "Tallenna video");
    }
  }

  // ---------- Tallennus ----------
  // Tiedostot tallentaa taustaskripti (background.js: saveFile). Tallennuksen ajan painikkeen tilalla näkyy
  // tilateksti (busy), ja lopuksi tila haetaan uudelleen (refreshStatus).

  async function saveResource(item, section, sectionOrder) {
    const key = String(item.cmid);
    if (busy.has(key)) return;
    busy.set(key, "Tallennetaan…");
    watchLoads();
    renderButtons();
    try {
      const url = await resolveFileUrl(item.cmid);
      const response = await send({
        action: "saveFile", moodleId: current.moodleId, cmid: item.cmid, fileKey: fileKey(item.cmid),
        name: item.name, section, sectionOrder, url
      });
      if (!response.ok) throw new Error(response.error);
      setMessage("");
    } catch (error) {
      setMessage(`${item.name}: ${error.message}`);
    } finally {
      busy.delete(key);
      await refreshStatus();
    }
  }

  // Päivitettyjen tiedostojen uudet versiot (background.js: saveUpdate)
  async function saveUpdates(item, ids) {
    const key = String(item.cmid);
    if (busy.has(key) || ids.length === 0) return;
    let done = 0;
    try {
      for (const id of ids) {
        busy.set(key, ids.length > 1 ? `Tallennetaan ${done + 1}/${ids.length}…` : "Tallennetaan…");
        renderButtons();
        const response = await send({ action: "saveUpdate", id });
        if (!response.ok) throw new Error(response.error);
        done++;
      }
      setMessage(done === 1
        ? `${item.name}: uusi versio tallennettu, vanha jäi talteen.`
        : `${item.name}: ${done} uutta versiota tallennettu, vanhat jäivät talteen.`);
    } catch (error) {
      setMessage(`${item.name}: ${error.message}`);
    } finally {
      busy.delete(key);
      await refreshStatus();
    }
  }

  // Kansion tallentamattomat tiedostot. Omalle sivulleen aukeavan kansion sisältö haetaan ensin.
  async function saveFolder(item, section, sectionOrder) {
    const key = String(item.cmid);
    if (busy.has(key)) return;
    busy.set(key, "Haetaan kansion sisältöä…");
    watchLoads();
    renderButtons();
    try {
      const files = await loadFolderFiles(item);
      const todo = files.filter(f => !status.saved[fileKey(item.cmid, f.subpath, f.name)]);
      let done = 0;
      for (const file of todo) {
        busy.set(key, `Tallennetaan ${++done}/${todo.length}…`);
        renderButtons();
        const response = await send({
          action: "saveFile", moodleId: current.moodleId, cmid: item.cmid,
          fileKey: fileKey(item.cmid, file.subpath, file.name),
          name: file.name, keepName: true, folder: item.name, subpath: file.subpath,
          section, sectionOrder, url: file.url
        });
        if (!response.ok) throw new Error(`${file.name}: ${response.error}`);
      }
      // Kerrotaan taustalle kansion tiedostot (Sisalto.md)
      await report(current, location.href, true);
      setMessage("");
    } catch (error) {
      setMessage(`${item.name}: ${error.message}`);
    } finally {
      busy.delete(key);
      await refreshStatus();
    }
  }

  // Tekstilohkon tallentamattomat videot. Iso video kirjoitetaan kansioon sitä mukaa kuin se latautuu (background.js).
  async function saveVideos(cmid) {
    const key = `v${cmid}`;
    const todo = (videoGroups().get(cmid) || []).filter(v => !status.saved[itemKey(v.item)]);
    if (busy.has(key) || todo.length === 0) return;
    let done = 0;
    watchLoads();
    try {
      for (const { item, section, sectionOrder } of todo) {
        busy.set(key, todo.length > 1 ? `Tallennetaan video ${++done}/${todo.length}…` : "Tallennetaan videota…");
        renderButtons();
        const response = await send({
          action: "saveFile", moodleId: current.moodleId, cmid: item.cmid, fileKey: item.fileKey,
          name: item.fileName, keepName: true, section, sectionOrder, url: `${item.target}?forcedownload=1`
        });
        if (!response.ok) throw new Error(`${item.fileName}: ${response.error}`);
      }
      setMessage("");
    } catch (error) {
      setMessage(error.message);
    } finally {
      busy.delete(key);
      await refreshStatus();
    }
  }

  // Videolatausten etenemistä kysytään sekunnin välein, kunnes mikään tallennus ei ole kesken.
  function watchLoads() {
    if (loadTimer) return;
    loadTimer = setInterval(async () => {
      if (!connected() || (!busy.size && !courseBusy && !status?.course?.saving)) {
        clearInterval(loadTimer); loadTimer = null; videoLoads = []; return;
      }
      const response = await send({ action: "videoProgress", moodleId: current.moodleId });
      videoLoads = response.ok ? response.result : [];
      if (videoLoads.length) render();
    }, 1000);
  }

  // Etenemisteksti, jos jokin annetuista tiedostoavaimista latautuu (keys = null: mikä tahansa)
  function loadText(keys = null) {
    const load = videoLoads.find(p => !keys || keys.includes(p.fileKey));
    return load ? texts.videoProgressText(load) : "";
  }

  // ---------- Palkin painikkeet ----------

  async function onBarClick(event) {
    if (!connected()) return;
    const target = event.target.closest("[data-sh]");
    const action = target && target.dataset.sh;
    if (target && target.disabled) return;
    if (!action) return;
    event.preventDefault();
    switch (action) {
      case "add-course": await addCourse(); break;
      case "save-all": await saveAll(); break;
      case "save-course": await saveCourse(); break;
      case "refresh-course": await readCourse(true); break;
      case "open-library": await send({ action: "openLibrary" }); break;
      case "open-unfinished": await send({ action: "openLibrary", courseId: status.courseId, unfinished: true }); break;
      case "open-course": await send({ action: "openLibrary", courseId: status.courseId }); break;
    }
  }

  async function addCourse() {
    const response = await send({ action: "addCourseFromPage", moodleId: current.moodleId, title: current.title });
    if (!response.ok) setMessage(response.error);
    await refreshStatus();
  }

  // Tämän välilehden tallentamattomat tiedostot, videot ja kansiot yksi kerrallaan
  async function saveAll() {
    for (const { item, section, sectionOrder } of savables()) {
      if (!connected() || !status) break;
      if (item.kind === "file" && !status.saved[fileKey(item.cmid)]) await saveResource(item, section, sectionOrder);
      if (item.kind === "video" && !status.saved[itemKey(item)]) await saveVideos(item.cmid);
      if (item.kind === "folder") {
        const p = folderProgress(item);
        if (!p.known || p.saved < p.total) await saveFolder(item, section, sectionOrder);
      }
    }
  }

  // Koko kurssin tiedostot tallentaa taustaskripti (background.js: saveCourseFiles).
  async function saveCourse() {
    courseBusy = true;
    watchLoads();
    renderBar();
    const response = await send({ action: "saveCourseFiles", moodleId: current.moodleId });
    courseBusy = false;
    if (!response.ok) setMessage(response.error);
    else setMessage(texts.courseSaveSummary(response.result).text, response.result.failed);
    await refreshStatus();
  }

  // ---------- Värit ----------
  // Palkin värit tulevat valitusta värimaailmasta (shared/skins.js). CSS:n perusvärit toimivat, jos moduulia ei saada.

  const SKIN_VARS = ["--kk-accent", "--kk-on-accent", "--kk-text", "--kk-muted", "--kk-faint", "--kk-bg", "--kk-line",
    "--kk-surface", "--kk-accent-soft", "--kk-accent-ink", "--kk-topbar", "--kk-topbar-ink", "--kk-fold-border",
    "--kk-new-bg", "--kk-new-ink", "--kk-warn", "--kk-warn-soft", "--kk-on-warn"];
  for (let n = 1; n <= 7; n++) SKIN_VARS.push(`--kk-k${n}-bg`, `--kk-k${n}-dot`, `--kk-k${n}-ink`);

  function loadSkin() {
    import(chrome.runtime.getURL("shared/skins.js")).then(module => {
      palette = module;
      applySkin();
    }).catch(() => { /* CSS:n perusvärit toimivat myös päivityksen aikana. */ });
  }

  function applySkin() {
    if (!palette) return;
    const vars = palette.moodleVars(palette.getSkin(settings)) || {};
    const style = document.documentElement.style;
    for (const name of SKIN_VARS) {
      const value = vars[name];
      if (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value)) style.setProperty(name, value);
      else style.removeProperty(name);
    }
  }

  // ---------- Käynnistys ----------

  // Palautustehtävän sivulla tehtävän tila kerrotaan taustaskriptille, jotta palautettu tehtävä poistuu
  // Kurssikaverin listoilta heti palautuksen jälkeen.
  async function reportSubmission() {
    const cell = document.querySelector(".submissionstatustable .submissionstatusdraft, .submissionstatustable .submissionstatussubmitted, "
      + ".submissionstatustable .submissionstatusreopened, .submissionstatustable .submissionstatusnew");
    const state = [...(cell?.classList || [])].find(c => /^submissionstatus(draft|submitted|reopened|new)$/.test(c));
    // Aloittamaton palautus: taulukko on, mutta tilasolulla ei luokkaa (shared/courseOverview.js: submissionStatusOf)
    const submission = state ? state.slice("submissionstatus".length) : document.querySelector(".submissionstatustable") ? "new" : "";
    if (submission) await send({ action: "observeSubmission", status: submission });
  }

  async function start() {
    const stored = await chrome.storage.local.get("settings");
    if (!connected()) return;
    settings = stored.settings || {};
    base = DEFAULT_MOODLE;
    if (!location.href.startsWith(base)) return;

    // Määräajat päivitetään taustalla, jos edellisestä hausta on yli puoli tuntia. Palautustehtävän sivulla heti
    // (enintään minuutin välein), jotta palautettu tehtävä poistuu Kurssikaverin listoilta palautuksen jälkeen.
    if (location.pathname.endsWith("/mod/assign/view.php")) await reportSubmission();
    send(/\/mod\/assign\//.test(location.pathname) ? { action: "refreshMoodle", maxAge: 60 * 1000 } : { action: "refreshMoodle" });

    // Jos moduulin lataus epäonnistuu, lisäosa päivittyi kesken, eikä palkkia lisätä.
    try { coursePage = await import(chrome.runtime.getURL("shared/coursePage.js")); } catch (e) { return; }
    if (!coursePage.courseIdOfPage(document)) return; // ei kurssisivu
    loadSkin();
    current = parsePage(document);
    await report(current, location.href, true);
    try { texts = await import(chrome.runtime.getURL("shared/barState.js")); } catch (e) { return; }

    if (current.sections.length > 0) await refreshStatus(); // painikkeet vain kurssisivuilla
    // Tehtävien tuntemattomat tilat tarkistetaan kerran sivun latauksessa; tulos päivittää palkin (storage.onChanged)
    if (status?.overview?.tasks?.some(t => t.status !== "submitted")) send({ action: "checkCourseTasks", moodleId: current.moodleId }).catch(() => {});
    if (!connected()) return;

    // Kun tallennus valmistuu, kurssi lisätään tai määräajat päivittyvät, päivitetään palkki ja merkit
    chrome.storage.onChanged.addListener(changes => {
      if (changes.settings) { settings = changes.settings.newValue || {}; applySkin(); }
      if ((changes.downloads || changes.moodleMap || changes.courses || changes.deadlines || changes.courseContent) && current.sections.length > 0) refreshStatus();
    });
    // Opintokansion lupa annetaan Kurssikaverin välilehdellä, eikä se aina muuta tallennettuja tietoja. Kun palaat
    // tähän välilehteen, palkki tarkistaa tallennetut tiedostot uudelleen (status.unverified, background.js: pageStatus).
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && status?.unverified && connected()) refreshStatus();
    });
    refreshSeparateFolders().catch(() => {});
    readCourse(Boolean(status?.contentStale)).catch(() => {}); // vanhalla versiolla luettu sisältö heti uudelleen
  }

  start().catch(error => { if (connected()) throw error; });
})();
