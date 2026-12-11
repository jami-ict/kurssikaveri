// onboarding.js – tallennuspaikan valinta ja Kurssikaverin avaaminen.

import { loadAll, save, withLock } from "./shared/store.js";
import { escapeHtml, ORGANIZE_LABELS } from "./shared/ui.js";
import { icon } from "./shared/icons.js";
import * as folder from "./shared/fsstore.js";
import { BACKUP_PATH, parseBackup, isEmpty, backupSummary, backupDay, backupFingerprint, restoreChanges } from "./shared/backup.js";
import { materialPath, suggestName } from "./shared/rules.js";

const STEPS = ["folder", "organize", "ready"];
const STEP_LABELS = { folder: "Kansio", organize: "Järjestys", ready: "Tarkistus" };
const NO_OBSIDIAN = { enabled: false, vault: "", prefix: "", path: "" };
const EXAMPLE_COURSE = { name: "Perushoito" };
// Järjestysvaihtoehtojen kuvaukset: valintasivulla ja Tarkistus-vaiheessa sama teksti.
const ORGANIZE_HINTS = {
  topic: "Jokaiselle Moodlen välilehdelle oma kansio.",
  type: "Luennot ja harjoitukset omiin kansioihinsa. Tunnistamattomat tiedostot menevät Muut-kansioon.",
};
const EXAMPLE_FILES = [
  { name: "luento Käsihygienia.pdf", section: "Käsihygienia" },
  { name: "harjoitus Käsien pesu.pdf", section: "Käsihygienia" },
  { name: "Käsihygienia.pdf", section: "Käsihygienia" },
  { name: "luento Potilaan liikkuminen.pdf", section: "Potilaan liikkuminen" }
];

let step = "folder";
let data = null;
let settings = null;
let message = null;
let inspectOnRender = true;
let selectedFolder = null;          // opintokansio ja siinä käyttäjälle näytetyt palautustiedot
const canPick = typeof window.showDirectoryPicker === "function";

function availableSteps() {
  return locationLocked(data) ? ["folder", "ready"] : STEPS;
}

async function render() {
  data = await loadAll();
  settings = data.settings;
  if (inspectOnRender) {
    inspectOnRender = false;
    if (settings.storage === "folder" && settings.folderName && !locationLocked(data)) await lookInFolder();
  }
  const steps = availableSteps();
  if (!steps.includes(step) || (!locationLocked(data) && !selectedFolder)) step = "folder";
  const index = steps.indexOf(step);
  document.getElementById("count").textContent = `Vaihe ${index + 1} / ${steps.length}`;
  // Tehty vaihe: ✓, nykyinen: korostettu numero, tuleva: himmeä numero.
  document.getElementById("steps").innerHTML = steps.map((name, i) => {
    if (i < index) return `<li class="done"><span class="wz-num" aria-hidden="true">✓</span>${STEP_LABELS[name]}<span class="sr-only"> (valmis)</span></li>`;
    const current = i === index ? ' aria-current="step"' : "";
    return `<li${current}><span class="wz-num" aria-hidden="true">${i + 1}</span>${STEP_LABELS[name]}</li>`;
  }).join("");
  const box = document.getElementById("step");
  box.innerHTML = VIEWS[step]();
  box.querySelectorAll("[data-go]").forEach(b => b.addEventListener("click", () => go(Number(b.dataset.go))));
  BINDS[step](box);
  box.inert = false;
}

async function go(delta) {
  const box = document.getElementById("step");
  box.inert = true;
  const steps = availableSteps();
  step = steps[Math.max(0, Math.min(steps.length - 1, steps.indexOf(step) + delta))];
  message = null;
  await render();
  box.querySelector("h1").focus();
}

function nextButton(label, { disabled = false, back = false } = {}) {
  return `
    <div class="wz-nav">
      ${back ? '<button class="btn2" type="button" data-go="-1">Takaisin</button>' : "<span></span>"}
      <button class="savebtn" type="button" data-go="1" ${disabled ? "disabled" : ""}>${label}${icon("arrow")}</button>
    </div>`;
}

// Ilmoitus vaiheen otsikon alle. warn = käyttäjän pitää tehdä jotain (esim. lupa jäi antamatta):
// huomiovärinen reunus ja lihavoitu otsikko varoituskuvakkeella, jotta ohje ei huku muuhun tekstiin.
function notice() {
  if (!message) return "";
  const title = message.title
    ? `<strong class="notice-title">${message.kind === "warn" ? icon("warning") : ""}${escapeHtml(message.title)}</strong>` : "";
  return `<div class="notice ${message.kind}" role="${message.kind === "info" ? "status" : "alert"}">${title}${escapeHtml(message.text)}</div>`;
}

function folderBox(name, sub) {
  return `<div class="foldbox">${icon("folder", { className: "fic" })}<div><b>${escapeHtml(name)}</b><small>${escapeHtml(sub)}</small></div></div>`;
}

async function inspectFolder() {
  const { handle, hasEntries, text } = await folder.inspectStudyFolder(BACKUP_PATH);
  const backup = text === null ? null : parseBackup(text);
  if (text !== null && !backup) throw new Error("Kansion Kurssikaveri-varmuuskopiota ei voitu lukea. Tarkista tiedosto tai valitse toinen kansio.");
  return { handle, hasEntries, backup };
}

async function lookInFolder() {
  selectedFolder = null;
  try {
    selectedFolder = await inspectFolder();
  } catch (error) {
    message = error.code === "permission"
      ? { kind: "warn", title: "Kurssikaveri tarvitsee luvan tallentaa kansioon.", text: "Paina Valitse kansio uudelleen ja salli tiedostojen muokkaaminen." }
      : { kind: "error", text: error.message };
  }
}

function folderNote() {
  if (!selectedFolder) return "";
  const { backup, hasEntries } = selectedFolder;
  if (backup) {
    const day = backupDay(backup);
    return `<div class="notice info"><strong>Kansiosta löytyi Kurssikaverin varmuuskopio${day ? ` (${day})` : ""}.</strong>
      <p>${escapeHtml(backupSummary(backup))}. Tiedot palautetaan, kun avaat Kurssikaverin. Kurssimateriaalit säilyvät kansiossa.</p></div>`;
  }
  return hasEntries ? `<div class="notice info">Kansiossa on ennestään tiedostoja tai kansioita. Ne säilyvät paikoillaan.</div>` : "";
}

function organizationPreview(organizeBy) {
  const groups = new Map();
  let courseFolder = EXAMPLE_COURSE.name;
  for (const { name, section } of EXAMPLE_FILES) {
    const where = { ...suggestName(name, name, section), section };
    const [course, group, fileName] = materialPath({ storage: "folder", organizeBy }, EXAMPLE_COURSE, where).split("/");
    courseFolder = course;
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group).push(fileName);
  }
  // Polku kertoo, missä kansiossa esimerkkirakenne on.
  const root = settings.folderName || "Kurssit";
  return `<h2 class="wz-example-title">Näin tiedostot näkyvät koneellasi</h2>
    <p class="wz-example-path">${escapeHtml(root)}<span aria-hidden="true"> › </span>${escapeHtml(courseFolder)}</p>
    <ul class="wz-example-folders">${[...groups].map(([group, files]) => `
      <li><div class="wz-example-entry">${icon("folder", { label: "Kansio" })}<strong>${escapeHtml(group)}</strong></div>
        <ul class="wz-example-files">${files.map(file => `
          <li class="wz-example-entry">${icon("file")}${escapeHtml(file)}</li>`).join("")}</ul>
      </li>`).join("")}</ul>`;
}

function organizationStep() {
  const backup = selectedFolder?.backup;
  const value = (backup?.settings.organizeBy || settings.organizeBy) === "type" ? "type" : "topic";
  return `<h1 tabindex="-1" id="organize-heading">Miten tiedostot jaetaan kansioihin?</h1>
    ${notice()}
    <div class="wz-order-grid">
      ${backup ? `<p>Varmuuskopiosta palautettava järjestys: <strong>${ORGANIZE_LABELS[value]}</strong>.</p>` : `
      <fieldset class="wz-organize" aria-labelledby="organize-heading">
        <label>
          <input type="radio" name="organize" value="topic" id="organize-topic" ${value === "topic" ? "checked" : ""}>
          <span><strong>${ORGANIZE_LABELS.topic}</strong><small>${ORGANIZE_HINTS.topic}</small></span>
        </label>
        <label>
          <input type="radio" name="organize" value="type" id="organize-type" ${value === "type" ? "checked" : ""}>
          <span><strong>${ORGANIZE_LABELS.type}</strong><small>${ORGANIZE_HINTS.type}</small></span>
        </label>
      </fieldset>`}
      <div class="wz-preview" id="organize-preview" aria-live="polite" aria-atomic="true">${organizationPreview(value)}</div>
    </div>
    <p class="muted small">Voit vaihtaa järjestystä myöhemmin kohdassa Asetukset → Tallennus. Muutos koskee vain uusia tallennuksia.</p>
    ${nextButton("Tarkista valinnat", { back: true })}`;
}

function folderStep() {
  const isFolder = settings.storage === "folder" && Boolean(settings.folderName);
  if (locationLocked(data)) {
    return `<h1 tabindex="-1">Tallennuspaikka</h1>
      ${notice()}
      ${folderBox(isFolder ? settings.folderName : `Downloads/${settings.rootFolder}`, "Käytössä oleva tallennuspaikka")}
      <p>Tallennuspaikkaa ei voi vaihtaa käyttöönoton tai tietojen palautuksen jälkeen. Näin tallennettujen tiedostojen linkit säilyvät toimivina.</p>
      ${isFolder ? `<p>Kansion käyttöluvan voit antaa <a href="library.html#settings">asetuksissa</a>.</p>` : ""}
      ${nextButton("Tarkista valinnat")}`;
  }
  let html = `
    <h1 tabindex="-1">Mihin opintosi tallennetaan?</h1>
    <p class="wz-lead">Valitse opintokansio, esimerkiksi <span class="path">Dokumentit → Opinnot</span>. Kurssikaveri luo kurssikansiot sen sisään. Tallennuspaikkaa ei voi vaihtaa käyttöönoton jälkeen.</p>
    ${notice()}`;

  if (isFolder) {
    const { vault } = settings.obsidian;
    const folderType = vault ? "Obsidian-holvi" : "Valittu kansio";
    html += `
      <div class="wz-chosen">
        ${folderBox(settings.folderName, folderType)}
        <button class="btn2" type="button" id="pick">Vaihda kansio</button>
      </div>
      ${vault ? "<p>Valitsit Obsidian-holvin. Kurssikaveri tallentaa kurssimateriaalit tähän kansioon.</p>" : ""}
      ${folderNote()}
      <p class="muted small">Jos Chrome myöhemmin kysyy lupaa uudelleen, valitse <strong>Salli jokaisella käynnillä</strong>, jos haluat luvan säilyvän.</p>`;
  } else {
    html += `
      ${canPick ? "" : `<div class="notice error">Tämä selain ei tue kansion valintaa. Avaa Kurssikaveri esimerkiksi Chromessa.</div>`}
      ${canPick ? `<p>Valitse avautuvasta ikkunasta kansio tai luo uusi. Jos Chrome kysyy, saako Kurssikaveri muokata tiedostoja, salli muokkaaminen, jotta Kurssikaveri voi tallentaa kansioon.</p>` : ""}
      <button class="savebtn wz-pick" type="button" id="pick" ${canPick ? "" : "disabled"}>${icon("folder")}Valitse kansio</button>`;
  }

  return html + (isFolder ? nextButton("Valitse tiedostojen järjestys", { disabled: !selectedFolder }) : "");
}

function readyStep() {
  const backup = locationLocked(data) ? null : selectedFolder?.backup;
  const hasCourses = data.courses.length > 0;
  const hasBackupCourses = Boolean(backup?.courses.length);
  const order = backup?.settings.organizeBy || settings.organizeBy;
  const action = backup ? "Palauta tiedot ja avaa Kurssikaveri"
    : hasCourses ? "Avaa Kurssikaveri" : "Valitse kurssit Moodlesta";
  // Jokainen valinta oman vaiheensa numerolla, samoin kuin yläreunan vaiherivissä.
  const orderKey = order === "type" ? "type" : "topic";
  const choices = {
    folder: settings.storage === "folder" ? settings.folderName : `Downloads/${settings.rootFolder}`,
    organize: ORGANIZE_LABELS[orderKey],
  };
  // Selain ei kerro kansion koko polkua, joten kuvataan, mitä kansioon tulee.
  const hints = {
    folder: settings.storage === "folder"
      ? "Jokainen kurssi saa tähän kansioon oman alikansionsa."
      : "Selaimen Lataukset-kansiossa. Jokainen kurssi saa tähän kansioon oman alikansionsa.",
    organize: ORGANIZE_HINTS[orderKey],
  };
  const rows = availableSteps().filter(name => name in choices).map((name, i) => `
      <li><span class="wz-num" aria-hidden="true">${i + 1}</span>
        <div><small>${STEP_LABELS[name]}</small><b>${escapeHtml(choices[name])}</b>${hints[name] ? `<p class="wz-summary-hint">${hints[name]}</p>` : ""}</div></li>`).join("");
  return `
    <h1 tabindex="-1">Tarkista valinnat</h1>
    ${notice()}
    <ol class="wz-summary">${rows}</ol>
    ${availableSteps().includes("organize") ? "" : `<p class="muted small">Tiedostojen järjestys: <strong>${choices.organize}</strong></p>`}
    <p>${hasCourses || hasBackupCourses
      ? "Seuraavaksi avautuu Kurssikaverin Tänään-sivu."
      : "Seuraavaksi valitset Moodlesta kurssit, jotka haluat näkyviin Kurssikaverissa."}</p>
    <div class="wz-nav">
      <button class="btn2" type="button" data-go="-1">Takaisin</button>
      <button class="savebtn" type="button" id="library">${action}${icon("arrow")}</button>
    </div>`;
}

const VIEWS = { folder: folderStep, organize: organizationStep, ready: readyStep };

async function pickFolder() {
  try {
    return await window.showDirectoryPicker({ id: "studyhub", mode: "readwrite", startIn: "documents" });
  } catch (error) {
    if (error.name === "AbortError" || error.name === "NotAllowedError" || error.name === "SecurityError") {
      message = { kind: "warn", title: "Kansiota ei otettu käyttöön.", text: "Paina Valitse kansio uudelleen ja salli tiedostojen muokkaaminen." };
    } else {
      message = { kind: "error", text: `Kansiota ei voitu valita: ${error.message}` };
    }
    return null;
  }
}

// Käyttäjä valitsi kansion: holvi tunnistetaan itsestään, muuten kansio otetaan käyttöön sellaisenaan
async function handlePicked(handle) {
  await requireUnlockedLocation(); // tarkistetaan uudelleen myös kansionvalintaikkunan sulkeuduttua
  const isVault = await folder.isObsidianVault(handle);
  await changeLocation(async current => {
    await folder.setRoot(handle);
    await save({ settings: { ...current.settings, storage: "folder", folderName: handle.name,
      obsidian: isVault ? { ...NO_OBSIDIAN, enabled: true, vault: handle.name } : { ...NO_OBSIDIAN } } });
  });
  message = null;
  await lookInFolder();
}

// Palauta tiedot ja päätä käyttöönotto samalla tallennuksella ennen taustapäivitystä.
async function finish() {
  const selected = selectedFolder;
  let restored = false;
  try {
    await withLock(async () => {
      const current = await loadAll();
      if (current.settings.onboarded) return;
      let changes = { settings: current.settings };
      if (selected?.backup && !isEmpty(current)) throw new Error("Kurssikaveriin on jo lisätty tietoja toisessa välilehdessä. Käytetään selaimessa olevia tietoja.");
      if (isEmpty(current)) {
        if (current.settings.storage !== "folder" || !selected) {
          throw new Error("Valitse opintokansio ennen käyttöönottoa.");
        }
        const latest = await inspectFolder();
        if (!(await latest.handle.isSameEntry(selected.handle)) ||
            backupFingerprint(latest.backup || {}) !== backupFingerprint(selected.backup || {})) {
          throw new Error("Kansio tai sen varmuuskopio vaihtui. Tarkista valinta uudelleen.");
        }
        if (latest.backup) { changes = restoreChanges(latest.backup, current.settings); restored = true; }
      }
      await save({ ...changes, settings: { ...changes.settings, onboarded: true } });
    });
    // #restored: Tänään-sivu kertoo, mitä palautettiin ja mitä tehdä seuraavaksi
    location.replace(chrome.runtime.getURL(restored ? "library.html#restored" : "library.html#start"));
  } catch (error) {
    step = "folder";
    inspectOnRender = true;
    selectedFolder = null;
    message = { kind: "error", text: error.message };
    await render();
  }
}

function locationLocked(current) {
  return current.settings.onboarded || !isEmpty(current);
}

async function requireUnlockedLocation() {
  const current = await loadAll();
  if (locationLocked(current)) {
    throw new Error("Tallennuspaikkaa ei voi vaihtaa käyttöönoton tai tietojen palautuksen jälkeen.");
  }
  return current;
}

function changeLocation(task) {
  return withLock(async () => task(await requireUnlockedLocation()));
}

// Kansiovaiheen toiminnot tarkistavat tuoreen tilan myös toisessa välilehdessä tehdyn käyttöönoton varalta.
async function act(task) {
  document.getElementById("step").inert = true;
  try { await requireUnlockedLocation(); await task(); } catch (error) { message = { kind: "error", text: error.message }; }
  await render();
}

const BINDS = {
  folder: box => {
    const pick = box.querySelector("#pick");
    if (pick) pick.addEventListener("click", async () => {
      await act(async () => {
        const handle = await pickFolder();
        if (handle) await handlePicked(handle);
      });
      const next = selectedFolder ? box.querySelector('[data-go="1"]') : box.querySelector("#pick");
      next?.focus();
    });
  },
  organize: box => {
    box.querySelectorAll('input[name="organize"]').forEach(input => {
      input.addEventListener("change", async () => {
        box.querySelector("#organize-preview").innerHTML = organizationPreview(input.value);
        await act(() => changeLocation(({ settings }) => save({ settings: { ...settings, organizeBy: input.value } })));
        box.querySelector('input[name="organize"]:checked')?.focus();
      });
    });
  },

  ready: box => {
    box.querySelector("#library").addEventListener("click", () => {
      box.inert = true;
      finish();
    });
  }
};

render();
