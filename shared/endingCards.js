// endingCards.js – kurssin päättymisilmoitukset Tänään- ja Kurssit-sivulla.
//
// Kurssi päättyi tai Moodle näyttää sen menneissä kursseissa → ehdotus siirtää päättyneisiin
// (Siirrä päättyneisiin / Ei vielä / Tallenna kurssin puuttuvat tiedostot).
// Kurssi päättyy pian ja tiedostoja on tallentamatta → varoitus ja tallennuspainike.
// Käyttö: endingCards(summaries) palauttaa HTML:n, handleEnding(el, ctx) hoitaa painallukset.

import { escapeHtml, ask, saveCourseFiles, saveCourseLabel, savingCourses } from "./ui.js";
import { formatDay } from "./status.js";
import { moodleBase } from "./store.js";

// Kurssi päättyi (ehdotus päättyneisiin) tai päättyy pian ja tiedostoja on tallentamatta.
// summaries = [{ course, s: courseSummary(...) }]. Palauttaa HTML:n (tyhjä, jos ei ilmoitettavaa).
export function endingCards(summaries) {
  let html = "";
  for (const { course, s } of summaries) {
    if (s.ended) {
      html += `
        <div class="card">
          <strong>${s.endedInMoodle ? `Moodle näyttää kurssin ${escapeHtml(course.name)} menneissä kursseissa.` : `${escapeHtml(course.name)} päättyi ${formatDay(course.end * 1000, true)}.`}</strong>
          Siirretäänkö se päättyneisiin?
          ${s.unsaved > 0 ? `<div class="muted">Kurssilla on vielä ${s.unsaved} tallentamatonta tiedostoa.</div>` : ""}
          <div class="actions">
            <button class="btn primary" data-action="complete" data-course="${course.id}">Siirrä päättyneisiin</button>
            <button class="btn" data-action="not-yet" data-course="${course.id}">Ei vielä</button>
            ${s.unsaved > 0 && s.content ? `<button class="btn" data-action="save-course" data-moodle="${course.moodleId}" ${savingCourses.has(course.moodleId) ? "disabled" : ""}>${saveCourseLabel(s, course.moodleId)}</button>` : ""}
          </div>
        </div>`;
    } else if (s.endingSoon && (s.unsaved > 0 || s.unknownFolders > 0)) {
      html += `
        <div class="card warn">
          <strong>${escapeHtml(course.name)} päättyy ${s.daysLeft === 1 ? "huomenna" : `${s.daysLeft} päivän kuluttua`} (${formatDay(course.end * 1000, true)}).</strong>
          <div>${s.unsaved ? `${s.unsaved} ${s.unsaved === 1 ? "tiedosto" : "tiedostoa"} on vielä tallentamatta. ` : ""}${s.unknownFolders ? "Osan Moodle-kansioiden sisältö selviää vasta tallennettaessa. " : ""}Kurssin materiaalit voivat poistua näkyvistä kurssin päätyttyä.</div>
          <div class="actions">
            ${s.content ? `<button class="btn primary" data-action="save-course" data-moodle="${course.moodleId}" ${savingCourses.has(course.moodleId) ? "disabled" : ""}>${saveCourseLabel(s, course.moodleId)}</button>`
              : `<button class="btn primary" data-action="open-course-moodle" data-moodle="${course.moodleId}">Avaa Moodlessa</button>`}
            <button class="btn" data-action="open-course" data-course="${course.id}">Näytä kurssi</button>
          </div>
        </div>`;
    }
  }
  return html;
}

// Palauttaa true, jos painallus kuului päättymisilmoitukselle
export async function handleEnding(el, ctx) {
  switch (el.dataset.action) {
    case "complete": await ask("setCourseStatus", { courseId: el.dataset.course, status: "completed", endHandled: true }); return true;
    case "not-yet": await ask("setCourseStatus", { courseId: el.dataset.course, endHandled: true }); return true;
    case "open-course-moodle":
      chrome.tabs.create({ url: `${moodleBase(ctx.data.settings)}/course/view.php?id=${el.dataset.moodle}` }); return true;
    case "save-course": {
      const result = await saveCourseFiles(el.dataset.moodle, ctx.render);
      ctx.showMessage(result.kind, result.text);
      return true;
    }
  }
  return false;
}
