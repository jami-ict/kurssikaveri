// courseOverview.js – kurssin yhteenvetotiedot Moodlesta kerätystä sisällöstä ja määräajoista:
//  - etäluentolinkit (meetingRooms)
//  - tehtävät ja niiden palautustila (courseTasks, submissionStatusOf)
//  - määräajan muutokset edelliseen hakuun verrattuna (deadlineSnapshot, changeText)
// Näitä käyttävät Moodle-palkki, kurssisivu, Tänään-sivu, popup, kalenteri ja Kurssin tiedot.md.

import { meetingService } from "./coursePage.js";

const WEEK = 7 * 86400000;
export const submissionLabels = { draft: "Luonnos – ei lähetetty arvioitavaksi", new: "Palauttamatta", reopened: "Avattu uudelleen", submitted: "Palautettu" };

// Palautuksen tila tehtäväsivun HTML:stä. Moodle merkitsee tilasolun luokalla submissionstatus<tila>
// (submitted, draft, reopened, new). Jos palautusta ei ole koskaan aloitettu ("No submissions have been made yet"),
// solulla ei ole tilaluokkaa (havaittu SAMKin Moodle 5:ssä): palautustaulukko ilman tilaa = palauttamatta.
// Ei palautustaulukkoa (tehtävässä ei palauteta Moodleen tai sivu ei avautunut) = null.
export function submissionStatusOf(html) {
  html = String(html);
  const cells = /<(?:td|div|span)\b[^>]*?\sclass\s*=\s*["']([^"']*)["']/gi;
  for (const cell of html.matchAll(cells)) {
    const match = cell[1].match(/(?:^|\s)submissionstatus(submitted|draft|new|reopened)(?:\s|$)/);
    if (match) return match[1];
  }
  return /class\s*=\s*["'][^"']*\bsubmissionstatustable\b/i.test(html) ? "new" : null;
}

export function meetingRooms(content) {
  const rooms = new Map();
  for (const [section, info] of Object.entries(content?.sections || {})) {
    const links = [...(info.meetings || [])];
    for (const item of info.items || []) {
      const service = item.kind === "link" && meetingService(item.target);
      if (service) links.push({service,url:item.target,text:[item.name,item.description].filter(Boolean).join(" · "),source:item.moodleUrl});
    }
    for (const m of links) {
      if (!/^https?:\/\//i.test(m.url) || !/^https?:\/\//i.test(m.source)) continue;
      if (!rooms.has(m.url)) rooms.set(m.url, { url: m.url, service: m.service, mentions: [] });
      const mentions = rooms.get(m.url).mentions;
      if (!mentions.some(x => x.source === m.source && x.text === m.text)) mentions.push({ section, source: m.source, text: m.text });
    }
  }
  return [...rooms.values()];
}

export function courseTasks(content, deadlines, observations = {}) {
  const tasks = new Map();
  for (const {items} of Object.values(content?.sections || {})) {
    for (const i of items) if (i.kind === "assignment" || i.modtype === "assign") {
      tasks.set(i.cmid, {cmid:i.cmid, name:i.name, url:i.moodleUrl});
    }
  }
  for (const d of deadlines) {
    if (d.module !== "assign" || !d.cmid) continue;
    if (!tasks.has(d.cmid)) tasks.set(d.cmid, {cmid:d.cmid, name:d.name, url:d.url});
    const task = tasks.get(d.cmid);
    if (d.submitted) task.status = "submitted";
    if (d.eventtype !== "open" && (!task.due || d.eventtype === "due")) task.due = d.time; // palautuksen määräaika
  }
  // Järjestys: tunnettu määräaika ensin aikajärjestyksessä, sitten määräajattomat kurssisivun järjestyksessä
  return [...tasks.values()].map(task => ({...task, ...observations[task.cmid]}))
    .sort((a, b) => (a.due || Infinity) - (b.due || Infinity));
}

export function deadlineSnapshot(items, previous = [], now = Date.now()) {
  const key = d => d.cmid && d.eventtype ? [d.moodleId,d.cmid,d.eventtype].join("/") : "";
  return items.map(({id,moodleId,cmid,eventtype,time}) => {
    const row = {id,moodleId,cmid,eventtype,time};
    if (!eventtype || eventtype === "open") return row;
    let old = previous.find(d => d.id === id && d.moodleId === moodleId && d.eventtype === eventtype);
    if (!old && key(row) && items.filter(d=>key(d)===key(row)).length===1) {
      const candidates = previous.filter(d=>key(d)===key(row));
      if (candidates.length===1) old = candidates[0];
    }
    if (old && old.time !== time) row.change = {from:old.time, at:now};
    else if (old?.change && now-old.change.at < WEEK) row.change = old.change;
    return row;
  });
}

export function changeText(d, now = Date.now(), compact = false) {
  if (!d.change || now-d.change.at >= WEEK || d.time < now) return "";
  const direction = d.change.from > d.time ? "Aikaistui" : "Siirtyi myöhemmäksi";
  if (compact) {
    const day = ms => { const t = new Date(ms); return Date.UTC(t.getFullYear(),t.getMonth(),t.getDate()); };
    const days = Math.abs(day(d.time)-day(d.change.from))/86400000;
    return days ? direction + " " + days + " päivällä" : direction + " saman päivän aikana";
  }
  const date = t => new Date(t).toLocaleString("fi-FI",{weekday:"short",day:"numeric",month:"numeric",hour:"2-digit",minute:"2-digit"});
  return direction + " · " + date(d.change.from) + " → " + date(d.time);
}
