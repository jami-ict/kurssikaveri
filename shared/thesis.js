// thesis.js – Opinnäytetyö-kurssi.
//
// Asetusten Ulkoasu-osion vipu lisää kursseihin oman Opinnäytetyö-kurssin (ei Moodle-kurssi) ja poistaa sen.
// Vivun tila päätellään kursseista (course.thesis), joten se on oikein myös, jos kurssi poistetaan kurssisivulta.
// Kurssi saa kansion opintokansioon kuten muutkin kurssit. Opinnäytetyön omat alikansiot (esim. suunnitelma,
// lähteet, aineisto, raportti) ovat jatkokehitystä.

import { assignCourseFolder } from "./rules.js";

export const THESIS_NAME = "Opinnäytetyö";

export function thesisCourse(courses) {
  return courses.find(course => course.thesis) || null;
}

const sameName = course => !course.moodleId && course.name.trim().toLowerCase() === THESIS_NAME.toLowerCase();

// Kurssit, joihin on lisätty Opinnäytetyö. null = on jo kursseissa.
// Käyttäjän aiemmin itse lisäämää samannimistä kurssia ei kopioida: se merkitään opinnäytetyöksi.
//   id = uuden kurssin tunnus, semester = lukuvuosi ("2026-2027")
export function addThesis(courses, id, semester) {
  if (thesisCourse(courses)) return null;
  const existing = courses.find(sameName);
  if (existing) return courses.map(course => (course === existing ? { ...course, thesis: true } : course));
  const course = { id, name: THESIS_NAME, code: "", semester, status: "active", moodleId: null, thesis: true };
  course.folder = assignCourseFolder(course, courses);
  return [...courses, course];
}

// Mitä Kurssikaverista poistuu kurssin mukana: omat linkit, tekstitallennukset ja tallennettujen tiedostojen luettelo.
// Kansio ja tiedostot jäävät koneelle.
export function thesisContent(data, course) {
  const of = list => list.filter(item => item.courseId === course.id).length;
  return {
    bookmarks: of(data.bookmarks || []),
    savedTexts: of(data.savedTexts || []),
    files: of(Object.values(data.downloads || {}))
  };
}

// Vahvistuskysymys ennen poistoa, jos kurssilla on omaa sisältöä. Tyhjä merkkijono = ei kysytä.
export function removeQuestion(content) {
  const parts = [];
  if (content.bookmarks) parts.push(`${content.bookmarks} ${content.bookmarks === 1 ? "oma linkki" : "omaa linkkiä"}`);
  if (content.savedTexts) parts.push(`${content.savedTexts} ${content.savedTexts === 1 ? "tekstitallennus" : "tekstitallennusta"}`);
  if (content.files) parts.push(`${content.files} ${content.files === 1 ? "tallennettu tiedosto" : "tallennettua tiedostoa"}`);
  if (!parts.length) return "";
  return `Poistetaanko Opinnäytetyö Kurssikaverin kursseista? Kurssilla on ${parts.join(", ")}. Linkit ja tallennusten luettelo poistuvat Kurssikaverista. Kansio ja tiedostot jäävät koneellesi.`;
}

// Poisto samoin kuin kurssisivun Poista kurssi (views/courseView.js): kurssi, omat linkit ja tekstitallennukset
export function removeThesis({ courses, moodleMap, bookmarks, savedTexts }, course) {
  return {
    courses: courses.filter(c => c.id !== course.id),
    moodleMap: Object.fromEntries(Object.entries(moodleMap).filter(([, id]) => id !== course.id)),
    bookmarks: bookmarks.filter(b => b.courseId !== course.id),
    savedTexts: savedTexts.filter(t => t.courseId !== course.id)
  };
}
