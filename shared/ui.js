// ui.js – sivujen yhteiset apufunktiot.

import * as folder from "./fsstore.js";
import { moodleBase } from "./store.js";
import { isImportedCourse } from "./moodle.js";
import { isPresent, existsMap } from "./status.js";
import { courseSaveSummary, saveCourseText, videoProgressText } from "./barState.js";

export { isPresent, existsMap };

export const STATUS_LABELS = { active: "Käynnissä", upcoming: "Tuleva", completed: "Päättynyt" };

// Estää tekstiä rikkomasta HTML:ää. Käytä aina, kun tulostat dataa innerHTML:ään.
export function escapeHtml(text) {
  const map = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
  return String(text ?? "").replace(/[&<>"']/g, ch => map[ch]);
}

// Sivun ilmoitus (state.message). login: true → perään Avaa Moodle ja kirjaudu -painike (data-action="open-login").
export function noticeHtml(message) {
  if (!message) return "";
  const login = message.login ? ` <button class="link" type="button" data-action="open-login">Avaa Moodle ja kirjaudu</button>` : "";
  return `<div class="notice ${message.kind}">${escapeHtml(message.text)}${login}</div>`;
}

// Moodlen kurssit, joita ei ole tuotu. Näkymästä poistetuista kursseista ei muistuteta: opiskelija on itse piilottanut ne.
export function courseImportNotice(data) {
  const discovery = data.courseDiscovery;
  if (discovery?.base !== moodleBase(data.settings)) return "";
  const missing = discovery.courses.filter(c => !c.hidden && !isImportedCourse(c.id, data.courses, data.moodleMap));
  if (!missing.length) return "";
  if (missing.length === 1) return `Moodlesta löytyi tuomaton kurssi: ${missing[0].fullname}.`;
  return `Moodlesta löytyi ${missing.length} tuomatonta kurssia.`;
}

export const ORGANIZE_LABELS = { topic: "Kuten Moodlessa", type: "Materiaalin mukaan" };

export function choice(name, options, value, label) {
  return `<div class="seg3" role="radiogroup" aria-label="${label}">${options.map(([key, text]) => `
    <label><input class="sr-only" type="radio" name="${name}" value="${key}" ${key === value ? "checked" : ""}>${text}</label>`).join("")}</div>`;
}

export function baseName(path) {
  return String(path || "").split(/[\\/]/).pop();
}

export function formatDate(ms) {
  const date = new Date(ms);
  const today = new Date();
  const time = date.toLocaleTimeString("fi-FI", { hour: "2-digit", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return `tänään ${time}`;
  return date.toLocaleDateString("fi-FI");
}

// Tiedostot, jotka vaativat käyttäjän huomiota. Käytetään sekä ponnahdusikkunassa että kirjastossa.
export function attentionItems(data, exists = null) {
  const all = Object.values(data.downloads).filter(d => d.state === "complete" && !d.movingTo && isPresent(d, exists));
  return {
    unsorted: all.filter(d => d.status === "unsorted" && !d.duplicateOf),
    check: all.filter(d => d.status === "filed" && d.confidence === "medium" && !d.duplicateOf),
    duplicates: all.filter(d => d.duplicateOf),
    pending: Object.values(data.downloads).filter(d => d.state === "pending"),
    leftBehind: all.filter(d => d.note && d.note.startsWith("Jäi latauskansioon"))
  };
}

export function attentionCount(data, exists = null) {
  const a = attentionItems(data, exists);
  return a.unsorted.length + a.check.length + a.duplicates.length + a.pending.length;
}

// Avaa tiedoston. Latauskansiossa Chrome avaa sen oletusohjelmassa; omasta kansiosta
// tiedosto luetaan ja näytetään selaimessa (PDF, kuvat, teksti) tai Chrome tarjoaa sen avattavaksi.
// Kutsutaan painikkeesta, joten puuttuva kansiolupa kysytään tässä (esim. selaimen uudelleenkäynnistyksen jälkeen).
export async function openEntry(entry) {
  if (entry.stored === "downloads" && entry.downloadId !== null && entry.downloadId !== undefined) {
    chrome.downloads.open(entry.downloadId);
    return;
  }
  if (await folder.permissionState() === "prompt") await folder.requestPermission().catch(() => {});
  let file;
  try { file = await folder.readFile(entry.path); }
  catch (error) { throw new Error(openErrorMessage(error)); }
  const url = URL.createObjectURL(file);
  chrome.tabs.create({ url });
}

// Avaamisen virhe käyttäjälle (Chromen tiedostovirheet ovat englanniksi)
function openErrorMessage(error) {
  if (error?.code === "permission") return "Kurssikaveri tarvitsee luvan opintokansioon. Paina Avaa uudelleen ja salli kansion käyttö.";
  if (["NotFoundError", "TypeMismatchError"].includes(error?.name)) return "Tiedostoa ei löytynyt kurssikansiosta. Se on ehkä siirretty tai poistettu.";
  return error?.message || "Tiedoston avaaminen epäonnistui.";
}

export function canShowInFolder(entry) {
  return entry.stored === "downloads" && entry.downloadId !== null && entry.downloadId !== undefined;
}

export function showInFolder(entry) {
  if (canShowInFolder(entry)) chrome.downloads.show(entry.downloadId);
}

// Pyytää luvan opintokansioon (vain painikkeen painalluksesta) ja tekee odottaneet tallennukset
export async function grantFolderPermission() {
  const state = await folder.requestPermission();
  if (state !== "granted") throw new Error("Lupaa ei annettu.");
  return ask("processPending");
}

// Ilmoitus luvan antamisen jälkeen: montako odottanutta tiedostoa tallennettiin ja montako epäonnistui
export function grantNote(result) {
  let text = "Lupa annettu.";
  if (result.done) text += ` Tallennettiin ${result.done} ${result.done === 1 ? "odottanut tiedosto" : "odottanutta tiedostoa"}.`;
  if (result.failed) text += ` ${result.failed} tiedoston tallennus epäonnistui. Yritä tallennusta uudelleen Moodlesta.`;
  return { kind: result.failed ? "error" : "ok", text };
}

// Opintokansion varmuuskopion tila (background.js: writeBackup → contentsMeta._backup). waiting = "permission"
// (lupa puuttuu), "error" (kirjoitus epäonnistui) tai "" (ajan tasalla); time = viimeisin onnistunut kopio.
export function backupStatus(data) {
  const meta = data.contentsMeta?._backup || {};
  return { waiting: meta.waiting || "", error: meta.error || "", time: meta.time || 0 };
}

// Opintokansioon ei ole lupaa, joten tallennettujen tiedostojen olemassaoloa ei voitu tarkistaa
// (shared/status.js: existsMap → unverified). Kurssit-sivulla ja kurssisivulla; painike: grantAndCheck.
export function unverifiedNotice(folderName) {
  return `<div class="notice warn">Kurssikaveri ei pääse opintokansioon "${escapeHtml(folderName)}", joten se ei voi tarkistaa, ovatko tallennetut tiedostot yhä koneellasi. Tiedostojen tilanne perustuu aiempaan tietoon.
    <button class="link" type="button" data-action="grant-folder">Anna lupa</button></div>`;
}

// Anna lupa -painike (unverifiedNotice): lupa, odottaneet tallennukset ja tiedostojen uusi tarkistus ennen ilmoitusta
export async function grantAndCheck(ctx) {
  const note = grantNote(await grantFolderPermission());
  await ctx.refresh();
  ctx.showMessage(note.kind, note.text);
}

// Moodlen tietojen päivitys taustalla (määräajat, kurssien päivämäärät). Virheet eivät estä sivua.
export function refreshMoodle(options = {}) {
  return chrome.runtime.sendMessage({ action: "refreshMoodle", ...options }).catch(() => null);
}

// "Tallenna kurssin kaikki tiedostot": taustaskripti tallentaa kurssin kaikki tallentamattomat tiedostot.
// Kesken olevat tallennukset muistetaan, jotta painike näkyy "Tallennetaan…"-tilassa.
export const savingCourses = new Set();

export function courseSaveNotice(result) {
  const summary = courseSaveSummary(result);
  if (!result.failed.length) return summary;
  const failures = result.failed.map(f => `${f.name} (${f.where}): ${f.reason}`).join("; ");
  return { ...summary, text: `${summary.text} ${failures}` };
}

export async function saveCourseFiles(moodleId, onChange = () => {}) {
  savingCourses.add(Number(moodleId));
  onChange();
  const stop = watchVideoProgress(moodleId, () => document.querySelector(`[data-action="save-course"][data-moodle="${Number(moodleId)}"]`));
  try {
    const result = await ask("saveCourseFiles", { moodleId });
    return { ...result, ...courseSaveNotice(result) };
  } finally {
    stop();
    savingCourses.delete(Number(moodleId));
  }
}

// Pitkän videolatauksen eteneminen tallennuspainikkeen tekstiin sekunnin välein (background.js: videoProgress).
// Painike haetaan joka kerta uudelleen, koska sivu voi piirtyä välillä. moodleId = null: mikä tahansa lataus.
// Palauttaa funktion, joka lopettaa seurannan.
export function watchVideoProgress(moodleId, findButton) {
  const timer = setInterval(async () => {
    let loads = [];
    try { loads = await ask("videoProgress", { moodleId }); } catch (error) { return; }
    const button = findButton();
    if (button && loads.length) button.textContent = videoProgressText(loads[0]);
  }, 1000);
  return () => clearInterval(timer);
}

// Painikkeen teksti: "Tallenna kurssin puuttuvat tiedostot (3)" (sama kuin Moodle-palkissa, shared/barState.js)
export function saveCourseLabel(summary, moodleId) {
  if (savingCourses.has(Number(moodleId))) return "Tallennetaan kurssin tiedostoja…";
  return saveCourseText(summary);
}

export function openPage(hash = "") {
  chrome.tabs.create({ url: chrome.runtime.getURL(`library.html${hash ? "#" + hash : ""}`) });
}

// Obsidian-linkki: obsidian://open?vault=Holvi&file=Opinnot/Kurssi/Sisalto
export function obsidianUrl(settings, relativePath) {
  const o = settings.obsidian || {};
  if (!o.enabled || !o.vault || settings.storage !== "folder") return null;
  const file = [o.prefix, relativePath].filter(Boolean).join("/").replace(/\.md$/, "");
  return `obsidian://open?vault=${encodeURIComponent(o.vault)}&file=${encodeURIComponent(file)}`;
}

// Lähettää pyynnön taustaskriptille ja heittää virheen, jos se epäonnistui
export async function ask(action, payload = {}) {
  const response = await chrome.runtime.sendMessage({ action, ...payload });
  if (!response || !response.ok) throw new Error((response && response.error) || "Tuntematon virhe");
  return response.result;
}
