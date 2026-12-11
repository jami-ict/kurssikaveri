// Aja: node --test tests/course.test.mjs (ei asennettavia riippuvuuksia).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { COURSE_PAGE_PROPERTY, LEGACY_COURSE_PAGE_MARKER, isCoursePage, COURSE_FILE, courseFolder, coursePagePath, materialPath, suggestName, swapPrefix, shorten, shortenFile, splitExtension } from "../shared/rules.js";
import { contentsMarkdown, relativeToCourse, fileKey } from "../shared/contents.js";
import { kindOf, moodleVideoFile, VIDEO_FILE_TYPES, isVideoItem, isVideoName } from "../shared/coursePage.js";
import { saveCourseText, savePageLabel, videoProgressText } from "../shared/barState.js";
import { fileCounts, isPresent, savedEntries, existsMap, courseSummary } from "../shared/status.js";
import { loadAll, newId } from "../shared/store.js";
import { overviewMarkdown } from "../shared/overview.js";
import { writeCoursePage } from "../shared/coursefile.js";

const base = "https://moodle5.samk.fi";
const now = new Date(2026, 10, 21, 12).getTime();
const course = { id: "c1", moodleId: 12, name: 'Data: "perusteet"', folder: "Data", code: "DA1234", group: "ABC24SP", semester: "2026-2027", status: "active", start: 1792454400, end: 1797638400 };
const empty = { tabs: [], sections: {} };
const page = (content = empty, saved = {}, bookmarks = [], options = {}) => contentsMarkdown(course, content, saved, base, now, bookmarks, options);

function data(storage = "folder") {
  return { settings: { storage, rootFolder: "StudyHub", obsidian: {} }, courses: [structuredClone(course)], courseContent: {}, contentsMeta: {}, downloads: {}, bookmarks: [], savedTexts: [], deadlines: { items: [{ moodleId: 12, name: "Ei Markdowniin", time: now + 86400000, url: `${base}/mod/assign/view.php?id=9` }] }, ownEntries: [] };
}

test("tiedostonimen ääkköset säilyvät, ja materiaalin laji tunnistetaan myös ASCII-nimestä", () => {
  const cases = [
    ["Käsihygienia.pdf", "", "", "other", "Käsihygienia.pdf"],
    ["Tehta\u0308va\u0308 2 Syksy.pdf", "", "", "assignment", "Tehtävä-02_Syksy.pdf"],
    ["tehtava3_Åbo.pdf", "", "", "assignment", "Tehtävä-03_Åbo.pdf"],
    ["Luentokalvot.pdf", "Öljyn käyttö.pdf", "", "lecture", "Luento_Öljyn-käyttö.pdf"],
    ["Luentokalvot.pdf", "", "Sähköturvallisuus", "lecture", "Luento_Sähköturvallisuus.pdf"],
    ["Luentokalvot.pdf", "lecture7_final(2).pdf", "", "lecture", "Luento-07.pdf"]
  ];
  for (const [original, source, section, type, fileName] of cases) {
    const suggested = suggestName(original, source, section);
    assert.equal(suggested.type, type);
    assert.equal(suggested.fileName, fileName);
  }
  assert.equal(swapPrefix("Tehtava-01.pdf", "assignment", "exercise"), "Harjoitus-01.pdf");
  assert.equal(swapPrefix("Tehtävä-01.pdf", "assignment", "exercise"), "Harjoitus-01.pdf");
});

test("Muut-kansion tiedoston ääkköset näkyvät tiedostossa ja koodatussa Markdown-linkissä", () => {
  const suggested = suggestName("Käsihygienia.pdf");
  const path = materialPath({ storage: "folder", organizeBy: "type" }, course, { ...suggested, section: "Hygienia" });
  assert.equal(path, "Data/Muut/Käsihygienia.pdf");
  const text = page({ sections: { Hygienia: { items: [{ cmid: 20, kind: "file", name: "Käsihygienia" }] } } },
    { 20: relativeToCourse(path, "Data") });
  assert.match(text, /\[Käsihygienia\]\(Muut\/K%C3%A4sihygienia\.pdf\)/);
});

test("yksi kurssisivu sisältää perustiedot ylhäällä, ilman linkkiä erilliseen sisällysluetteloon", () => {
  const text = page();
  const properties = text.split("---")[1];
  for (const key of ["course", "code", "semester", "status", "group", "start", "end", "moodle", "updated"]) assert.match(properties, new RegExp(`^${key}:`, "m"));
  assert.match(properties, /course: "Data: \\"perusteet\\""/);
  assert.ok(properties.includes(`${base}/course/view.php?id=12`));
  assert.equal((text.match(/^# /gm) || []).length, 1);
  assert.ok(properties.includes(COURSE_PAGE_PROPERTY));
  assert.ok(!text.includes("<!--")); // tunniste ei näy tekstissä (Obsidianin muokkausnäkymä)
  assert.ok(!text.includes("Sisalto.md"));
  assert.ok(!text.includes("Määräajat"));
  assert.ok(text.includes("## Kurssimateriaalit"));
});

test("Moodlen osiot ovat oikeassa järjestyksessä ja tallennettujen tiedostojen linkit paikallisia", () => {
  const content = { tabs: ["Alku", "Datan siivoaminen", "Lopetus"], sections: {
    "Datan siivoaminen": { order: 2, items: [{ cmid: 20, kind: "file", name: "Harjoitus", label: "Harjoitukset", firstSeen: now, moodleUrl: `${base}/mod/resource/view.php?id=20` }] },
    "Alku": { order: 1, items: [{ cmid: 10, kind: "file", name: "Ohje", moodleUrl: `${base}/mod/resource/view.php?id=10` }, { cmid: 11, kind: "assignment", name: "Palautustehtävä", moodleUrl: `${base}/mod/assign/view.php?id=11` }] }
  } };
  const text = page(content, { 20: { path: "Datan siivoaminen/Harjoitus 1.pdf", updated: true } });
  assert.ok(text.indexOf("### Alku") < text.indexOf("### Datan siivoaminen"));
  assert.ok(text.includes("#### Harjoitukset"));
  assert.ok(text.includes("(Datan%20siivoaminen/Harjoitus%201.pdf)"));
  assert.ok(text.includes("päivitetty Moodlessa"));
  assert.ok(text.includes("### Uutta (14 päivää)"));
  assert.ok(text.includes(`(${base}/mod/resource/view.php?id=10) – tiedosto, ei tallennettu`));
  assert.ok(text.includes(`(${base}/mod/assign/view.php?id=11) – palautustehtävä`));
  assert.ok(text.includes("Osa kurssista puuttuu vielä (Lopetus)"));
});

test("omat linkit säilyvät ja tekstitiedostojen linkkilista kattaa sekä sivut että valinnat", () => {
  const bookmarks = [{ title: "Artikkeli", url: "https://example.org/a", created: now, note: "Oma huomautus", clipPath: "Omat tallennukset/Artikkeli.md" }];
  const savedTexts = [{ title: "Katkelma", url: "https://example.org/b", saved: now + 1, path: "Omat tallennukset/Katkelma.md" }];
  const text = page(empty, {}, bookmarks, { savedTexts });
  assert.ok(text.includes("## Omat linkit"));
  assert.ok(text.includes("[Artikkeli](https://example.org/a)"));
  assert.ok(text.includes("Oma huomautus"));
  assert.ok(text.includes("## Linkit tallennettuihin teksteihin"));
  assert.ok(!text.includes("## Omat tallennukset"));
  for (const name of ["Artikkeli", "Katkelma"]) assert.equal(text.split(`(Omat%20tallennukset/${name}.md)`).length - 1, 1);
  assert.ok(text.indexOf("## Omat linkit") < text.indexOf("## Linkit tallennettuihin teksteihin"));
  assert.ok(text.indexOf("## Linkit tallennettuihin teksteihin") < text.indexOf("## Kurssimateriaalit"));
});

test("Opinnot.md sisältää yhden linkin kurssiin eikä määräaikoja tai erillistä sisältölinkkiä", () => {
  const text = overviewMarkdown(data(), {}, now);
  assert.equal(text.split("(Data/Kurssin%20tiedot.md)").length - 1, 1);
  assert.ok(!text.includes("sisältö]"));
  assert.ok(!text.includes("määräaikoja"));
  assert.ok(!text.includes("Määräajat"));
  assert.ok(!text.includes("Ei Markdowniin"));
});

test("latauskansion nimiristiriidan lopullinen nimi kulkee Opinnot.md:n linkkiin", () => {
  const d = data("downloads");
  d.contentsMeta[12] = { courseFile: COURSE_FILE, path: "StudyHub/Data/Kurssi (2).md" };
  assert.equal(coursePagePath(d, course), "StudyHub/Data/Kurssi (2).md");
  assert.ok(overviewMarkdown(d, {}, now).includes("(Data/Kurssi%20(2).md)"));
});

function disk(initial = {}, fail = () => false) {
  const files = new Map(Object.entries(initial));
  const writes = [], removed = [];
  const folder = {
    readFile: async path => {
      if (!files.has(path)) throw Object.assign(new Error(path), { name: "NotFoundError" });
      return { text: async () => files.get(path) };
    },
    writeFile: async (path, text) => {
      if (fail(path)) throw new Error("kirjoitusvirhe");
      writes.push(path); files.set(path, text);
    },
    removeFile: async path => { removed.push(path); files.delete(path); },
    uniquePath: async path => {
      for (let n = 2; ; n++) { const next = path.replace(/\.md$/, ` (${n}).md`); if (!files.has(next)) return next; }
    }
  };
  return { folder, files, writes, removed };
}

test("uusi kurssi luo yhden Markdown-tiedoston ilman tyhjiä oletuskansioita", async () => {
  const d = disk();
  await writeCoursePage(d.folder, "Data", page());
  assert.deepEqual([...d.files.keys()], ["Data/Kurssin tiedot.md"]);
});

test("tyhjää tai pelkkiä välilyöntejä sisältävää kurssisivua ei arkistoida", async () => {
  for (const text of ["", " \r\n\t "]) {
    const d = disk({ "Data/Kurssin tiedot.md": text, "Data/Sisalto.md": text });
    await writeCoursePage(d.folder, "Data", page());
    assert.deepEqual([...d.files.keys()], ["Data/Kurssin tiedot.md"]);
    assert.equal(d.files.get("Data/Kurssin tiedot.md"), page());
  }
});

test("kaksi samanaikaista kirjoitusta samaan kurssiin eivät kilpaile tai arkistoi väliaikaista tyhjää tiedostoa", { timeout: 3000 }, async () => {
  const d = disk();
  const originalWrite = d.folder.writeFile;
  let entered, release;
  const firstEntered = new Promise(resolve => { entered = resolve; });
  const finishFirst = new Promise(resolve => { release = resolve; });
  let revision = 0;
  d.folder.writeFile = async (path, text) => {
    if (path !== "Data/Kurssin tiedot.md") return originalWrite(path, text);
    const currentRevision = ++revision;
    if (!d.files.has(path)) d.files.set(path, ""); // getFileHandle({ create: true })
    if (currentRevision === 1) { entered(); await finishFirst; }
    if (revision !== currentRevision) throw Object.assign(new Error("Tiedosto muuttui kirjoituksen aikana"), { name: "InvalidStateError" });
    await originalWrite(path, text);
  };
  const first = writeCoursePage(d.folder, "Data", page());
  await firstEntered;
  const latest = page(empty, {}, [{ title: "Uusi linkki", url: "https://example.org/uusi", created: now }]);
  const both = Promise.all([first, writeCoursePage(d.folder, "Data", latest)]);
  // Toisella kirjoittajalla on tilaisuus yrittää lukea vielä tyhjää tiedostoa.
  await new Promise(resolve => setImmediate(resolve));
  release();
  await both;
  assert.equal(revision, 2);
  assert.equal(d.files.get("Data/Kurssin tiedot.md"), latest);
  assert.deepEqual([...d.files.keys()], ["Data/Kurssin tiedot.md"]);
});

test("vanhojen tiedostojen koko sisältö säilyy arkistossa ennen yhdistämistä", async () => {
  const oldCourse = "---\ncourse: Data\n---\n# Data\nOma lisäys!";
  const oldContents = "# Vanha sisällysluettelo\nLisäys tähänkin";
  const d = disk({ "Data/Kurssin tiedot.md": oldCourse, "Data/Sisalto.md": oldContents });
  await writeCoursePage(d.folder, "Data", page());
  assert.equal(d.files.get(".kurssikaveri/aiemmat-kurssisivut/Data/Kurssin tiedot.md"), oldCourse);
  assert.equal(d.files.get(".kurssikaveri/aiemmat-kurssisivut/Data/Sisalto.md"), oldContents);
  assert.equal(d.files.get("Data/Kurssin tiedot.md"), page());
  assert.ok(!d.files.has("Data/Sisalto.md"));
  assert.deepEqual(d.removed, ["Data/Sisalto.md"]);
  const count = d.files.size;
  await writeCoursePage(d.folder, "Data", page(empty, {}, [{ title: "Uusi", url: "https://example.org", created: now }]));
  assert.equal(d.files.size, count);
  assert.ok(d.files.get("Data/Kurssin tiedot.md").includes("Uusi"));
});

test("arkiston nimiristiriita säilyttää molemmat alkuperäiset versiot", async () => {
  const archive = ".kurssikaveri/aiemmat-kurssisivut/Data/Kurssin tiedot.md";
  const d = disk({ [archive]: "Aiemmin talteen", "Data/Kurssin tiedot.md": "Uudempi oma sisältö" });
  await writeCoursePage(d.folder, "Data", page());
  assert.equal(d.files.get(archive), "Aiemmin talteen");
  assert.equal(d.files.get(archive.replace(".md", " (2).md")), "Uudempi oma sisältö");
});

test("arkiston tai uuden tiedoston kirjoitusvirhe ei poista vanhaa sisällysluetteloa", async () => {
  for (const target of [".kurssikaveri/", "Data/Kurssin tiedot.md"]) {
    const d = disk({ "Data/Kurssin tiedot.md": "Vanha kurssi", "Data/Sisalto.md": "Vanha sisältö" }, path => path.startsWith(target));
    await assert.rejects(writeCoursePage(d.folder, "Data", page()), /kirjoitusvirhe/);
    assert.equal(d.files.get("Data/Kurssin tiedot.md"), "Vanha kurssi");
    assert.equal(d.files.get("Data/Sisalto.md"), "Vanha sisältö");
    assert.equal(d.removed.length, 0);
  }
});

test("source: oma -merkintä kummassa tahansa tiedostossa estää muutoksen", async () => {
  for (const file of [COURSE_FILE, "Sisalto.md"]) {
    const d = disk({ [`Data/${file}`]: '---\r\nsource: "oma"\r\n---\r\nOma teksti' });
    await assert.rejects(writeCoursePage(d.folder, "Data", page()), /source: oma/);
    assert.equal(d.writes.length, 0);
    assert.equal(d.removed.length, 0);
  }
});

test("tiedoston lukuvirhe estää ylikirjoituksen", async () => {
  const d = disk();
  d.folder.readFile = async () => { throw new Error("Luku estetty"); };
  await assert.rejects(writeCoursePage(d.folder, "Data", page()), /Luku estetty/);
  assert.equal(d.writes.length, 0);
});

const source = await readFile(new URL("../background.js", import.meta.url), "utf8");
let backendNumber = 0;
function backend(storage = "folder", options = {}) {
  let stored = data(storage);
  if (options.courses) stored.courses = options.courses;
  const writes = [], requests = [], timers = [];
  const lockName = `test-course-storage-${++backendNumber}`;
  let lockDepth = 0, lockRequests = 0, listener;
  let filename = `C:/Downloads/StudyHub/Data/${COURSE_FILE}`, failure = false;
  const ctx = vm.createContext({ Date, COURSE_FILE, courseFolder, contentsMarkdown, relativeToCourse,
    loadAll: async () => structuredClone(stored), save: async changes => { stored = { ...stored, ...changes }; },
    withLock: task => {
      lockRequests++;
      return navigator.locks.request(lockName, { signal: AbortSignal.timeout(1000) }, async () => {
        lockDepth++;
        try { return await task(); } finally { lockDepth--; }
      });
    },
    setTimeout: callback => { timers.push(callback); return timers.length; }, clearTimeout: () => {},
    isFolderMode: settings => settings.storage === "folder", moodleBase: () => base,
    contentsKey: course => course.moodleId || `course-${course.id}`, simpleHash: text => text,
    mappedCourse: (data, id) => data.courses.find(c => c.moodleId === Number(id)),
    existsMap: async () => ({}), savedEntries: () => ({}), folder: options.folder || {},
    writeCoursePage: async (folder, dir, text) => {
      if (options.requireLock) assert.equal(lockDepth, 1, "Kurssikirjoitus tarvitsee yhteisen lukon");
      if (failure) throw new Error("Ei lupaa");
      writes.push({ dir, text });
      if (options.folder) await writeCoursePage(folder, dir, text);
    },
    downloadOwn: async (url, path, conflict) => { requests.push({ url, path, conflict }); return requests.length; },
    completedDownload: async () => ({ filename }), chrome: { downloads: { erase: async () => {} }, runtime: { onMessage: { addListener: fn => { listener = fn; } } } }
  });
  vm.runInContext(source.slice(source.indexOf("async function writeCourseFiles("), source.indexOf("// ---------- Omat linkit ----------")), ctx);
  vm.runInContext(source.slice(source.indexOf("chrome.runtime.onMessage.addListener("), source.indexOf("// Järjestää tiedoston kurssille.")), ctx);
  // Pyyntöjen aikaraja oikeilla ajastimilla (ctx:n setTimeout kerää ajastetut kirjoitukset testin taulukkoon)
  const guards = vm.createContext({ AbortController, setTimeout, clearTimeout, Blob });
  vm.runInContext(source.slice(source.indexOf("const STALL_MS"), source.indexOf("// \"ennen keskeytystä")), guards);
  Object.assign(ctx, { stallGuard: guards.stallGuard, readBody: guards.readBody, stallText: guards.stallText });
  return { run: force => ctx.writeCourseContents(structuredClone(stored), course, force), writes, requests, timers, api: ctx,
    dispatch: message => new Promise(resolve => { assert.equal(listener(message, {}, resolve), true); }),
    get lockRequests() { return lockRequests; },
    get stored() { return stored; }, filename: value => { filename = value; }, fail: () => { failure = true; } };
}

// Tallennus testin fetchFile- ja storeInFolder-korvikkeilla (background.js: fetchAndStore ilman videoiden virtaa)
function blobStore(api) {
  api.fetchAndStore = async (entry, url, d, exists) => api.storeInFolder(entry, await api.fetchFile(url), d, exists);
}

test("kurssituonnin viesti ottaa lukon vain kerran kurssia kohti eikä jää odottamaan itseään", { timeout: 3000 }, async () => {
  const courses = [course, { ...course, id: "c2", moodleId: 13, folder: "Toinen" }];
  const b = backend("folder", { courses, requireLock: true });
  const response = await b.dispatch({ action: "createCourseFiles", courseIds: ["c1", "c2"] });
  assert.equal(response.ok, true, response.error);
  assert.equal(b.lockRequests, 2);
  assert.equal(b.writes.length, 2);
  assert.equal(Object.keys(b.stored.contentsMeta).length, 2);
});

test("Moodlen MP4-tiedosto tallentuu myös vanhasta luettelosta ja YouTube-video säilyy linkkinä", async () => {
  assert.equal(kindOf("resource", "Luentotallenne"), "file");
  const b = backend();
  const videoUrl = `${base}/pluginfile.php/80/mod_resource/content/1/Tallenne.mp4`;
  const youtubeUrl = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
  b.stored.courseContent[12] = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [
    { cmid: 20, modtype: "resource", icon: "video", kind: "video", name: "Tallenne", moodleUrl: `${base}/mod/resource/view.php?id=20` },
    { cmid: 21, modtype: "url", kind: "video", name: "YouTube-video", target: youtubeUrl, service: "YouTube" }
  ] } } };
  const previousChrome = globalThis.chrome;
  globalThis.chrome = { storage: { local: { get: async () => structuredClone(b.stored) } } };
  try {
    let downloaded;
    const body = new Blob([new Uint8Array([0, 0, 0, 20, 102, 116, 121, 112])], { type: "video/mp4" });
    Object.assign(b.api, { loadAll, URL, fileKey, newId, materialPath, splitExtension, suggestName,
      fetch: async url => {
        assert.equal(url, `${base}/mod/resource/view.php?id=20&redirect=1`);
        return { url: videoUrl };
      },
      fetchFile: async url => { downloaded = url; return body; },
      storeInFolder: async (entry, file) => {
        assert.equal(file, body);
        entry.path = entry.targetPath;
        entry.state = "complete";
      }
    });
    vm.runInContext(source.slice(source.indexOf("async function saveFile("), source.indexOf("// Omalle sivulleen aukeavan kansion tiedostot")), b.api);
    blobStore(b.api);
    const content = (await loadAll()).courseContent[12];
    assert.equal(fileCounts(content, {}).total, 1);
    const response = await b.dispatch({ action: "saveCourseFiles", moodleId: 12 });
    assert.equal(response.ok, true, response.error);
    assert.equal(response.result.done, 1);
    assert.equal(response.result.total, 1);
    assert.equal(downloaded, `${videoUrl}?forcedownload=1`);
    assert.equal(Object.values(b.stored.downloads)[0].path, "Data/Alku/Tallenne.mp4");
    assert.ok(page(content, { 20: "Alku/Tallenne.mp4" }).includes(`[YouTube-video](${youtubeUrl})`));
  } finally {
    if (previousChrome === undefined) delete globalThis.chrome;
    else globalThis.chrome = previousChrome;
  }
});

test("lupaa odottava tiedosto jää tallennettujen laskurin ulkopuolelle myös uusinnassa", async () => {
  const b = backend();
  b.stored.pending = [];
  b.stored.courseContent[12] = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [
    { cmid: 20, kind: "file", name: "Luento", moodleUrl: `${base}/mod/resource/view.php?id=20` }
  ] } } };
  let fetches = 0;
  Object.assign(b.api, { URL, fileKey, newId, materialPath, splitExtension, suggestName, isPresent, savedEntries,
    fetch: async () => ({ url: `${base}/pluginfile.php/80/mod_resource/content/1/Luento.pdf` }),
    fetchFile: async () => { fetches++; return new Blob(["Luento"]); },
    storeInFolder: async () => { throw Object.assign(new Error("Lupa puuttuu"), { code: "permission" }); }
  });
  vm.runInContext(source.slice(source.indexOf("async function saveFile("), source.indexOf("// Omalle sivulleen aukeavan kansion tiedostot")), b.api);
  blobStore(b.api);

  const message = { action: "saveCourseFiles", moodleId: 12 };
  const first = await b.dispatch(message);
  assert.equal(first.ok, true, first.error);
  assert.deepEqual(structuredClone(first.result), { done: 0, total: 1, waiting: 1, failed: [] });
  assert.equal(Object.values(b.stored.downloads)[0].state, "pending");

  const retry = await b.dispatch(message);
  assert.equal(retry.ok, true, retry.error);
  assert.deepEqual(structuredClone(retry.result), { done: 0, total: 0, waiting: 1, failed: [] });
  assert.equal(b.stored.pending.length, 1);
  assert.equal(fetches, 1);
});

test("vain saman Moodlen pluginfile-videotiedosto tunnistetaan tallennettavaksi", () => {
  const iot = moodleVideoFile(`${base}/pluginfile.php/175421/mod_label/intro/IOT.mp4`, base);
  assert.deepEqual(iot, { path: "175421/mod_label/intro/IOT.mp4", name: "IOT.mp4",
    url: `${base}/pluginfile.php/175421/mod_label/intro/IOT.mp4?forcedownload=1` });
  assert.equal(moodleVideoFile(`${base}/pluginfile.php/1/mod_label/intro/Luento%20%C3%A4.MOV?time=5`, base).name, "Luento ä.MOV");
  assert.equal(moodleVideoFile(`${base}/pluginfile.php/1/mod_label/intro/Kalvot.pdf`, base), null);
  assert.equal(moodleVideoFile(`${base}.toinen.fi/pluginfile.php/1/mod_label/intro/IOT.mp4`, base), null);
  assert.equal(moodleVideoFile(`https://toinen.fi/pluginfile.php/1/a/IOT.mp4`, base), null);
  assert.equal(moodleVideoFile(`${base}/mod/page/view.php?f=pluginfile.php/IOT.mp4`, base), null);
  assert.equal(moodleVideoFile("https://www.youtube.com/watch?v=dQw4w9WgXcQ", base), null);
  // Moodle alipolussa
  assert.equal(moodleVideoFile("https://x.fi/moodle/pluginfile.php/2/a/V.webm", "https://x.fi/moodle/").path, "2/a/V.webm");
  assert.equal(moodleVideoFile("https://x.fi/pluginfile.php/2/a/V.webm", "https://x.fi/moodle"), null);
});

const iotItem = { cmid: 30, key: "30#v0", modtype: "video", kind: "video", embedded: true, name: "Luentovideot", label: "Luentovideot",
  service: "Moodle-video", target: `${base}/pluginfile.php/175421/mod_label/intro/IOT.mp4`,
  moodleUrl: `${base}/pluginfile.php/175421/mod_label/intro/IOT.mp4`, fileKey: "30:175421/mod_label/intro/IOT.mp4", fileName: "IOT.mp4" };

test("Moodleen ladattu upotettu video lasketaan tiedostoksi, YouTube-upotus ei", () => {
  const content = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [
    { cmid: 10, kind: "file", name: "IOT" }, iotItem,
    { cmid: 31, key: "31#v0", kind: "video", embedded: true, service: "YouTube", target: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" }
  ] } } };
  assert.deepEqual(fileCounts(content, { 10: {} }), { total: 2, saved: 1, unsaved: 1, unknownFolders: 0, unsavedVideos: 1 });
  assert.deepEqual(fileCounts(content, { 10: {}, [iotItem.fileKey]: {} }), { total: 2, saved: 2, unsaved: 0, unknownFolders: 0, unsavedVideos: 0 });
  assert.equal(saveCourseText({ unsaved: 6, unsavedVideos: 2 }), "Tallenna kurssin tiedostot koneelle (6, joista 2 videota)");
  assert.equal(saveCourseText({ unsaved: 1, unsavedVideos: 1 }), "Tallenna kurssin tiedostot koneelle (1 video)");
  assert.equal(saveCourseText({ unsaved: 3, unknownFolders: 1, unsavedVideos: 1 }), "Tallenna kurssin tiedostot koneelle (mukana 1 video)");
  // Kurssin tiedot.md: tallennettu video linkittyy omaan tiedostoon
  assert.ok(page(content, { [iotItem.fileKey]: "Alku/IOT.mp4" }).includes("[Luentovideot](Alku/IOT.mp4) – video, Moodle-video"));
});

test("videot tunnistetaan ennen latausta myös tiedostoaktiviteetin kuvakkeesta ja kansion tiedoston päätteestä", () => {
  assert.ok(isVideoItem({ kind: "file", icon: "video" }));
  assert.ok(isVideoItem({ kind: "file", icon: "mpeg-24" }));
  assert.ok(!isVideoItem({ kind: "file", icon: "pdf" }));
  assert.ok(!isVideoItem({ kind: "video", service: "YouTube" }));
  assert.ok(isVideoItem(iotItem));
  assert.ok(isVideoName("Osa 1.MP4") && isVideoName("a.webm") && !isVideoName("mp4") && !isVideoName("Ohje.pdf"));
  const content = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [
    { cmid: 20, kind: "file", icon: "video", name: "Tallenne" },
    { cmid: 22, kind: "folder", name: "Videot", files: [{ name: "Osa 1.mp4", subpath: "" }, { name: "Ohje.pdf", subpath: "" }] }
  ] } } };
  assert.equal(fileCounts(content, {}).unsavedVideos, 2);
  assert.equal(fileCounts(content, { 20: {}, [fileKey(22, "", "Osa 1.mp4")]: {} }).unsavedVideos, 0);
  assert.equal(savePageLabel({ unsaved: 3, unsavedVideos: 2 }), "Tallenna tämän välilehden tiedostot (3, joista 2 videota)");
});

test("ponnahdusikkunan PDF: valittu kurssi ohittaa epävarman päättelyn, mutta ei sisällöstä löytynyttä tiedostoa", async () => {
  const courses = [{ id: "c1", moodleId: 12, name: "A" }, { id: "c2", moodleId: 14, name: "B" }, { id: "c3", name: "Ei Moodlea" }];
  const state = { courses, moodleMap: { 12: "c1", 14: "c2" }, pageCourses: {}, lastMoodle: { moodleId: 12, section: "Alku", sectionOrder: 0, time: Date.now() } };
  const saved = [];
  let activity = null;
  const ctx = vm.createContext({ URL, Date, Number, fileKey, RECENT_MOODLE_MS: 15 * 60 * 1000,
    loadAll: async () => structuredClone(state),
    chrome: { tabs: { get: async id => ({ id, url: `${base}/pluginfile.php/5/mod_resource/content/1/Ohje.pdf` }) } },
    findFolderFile: () => null, activityForFile: async () => (activity ? 30 : null), findActivity: () => activity,
    mappedCourse: (data, id) => data.courses.find(c => id && data.moodleMap[id] === c.id) || null,
    saveFile: async request => { saved.push(request); return { path: "x" }; } });
  vm.runInContext(source.slice(source.indexOf("async function tabFileTarget("), source.indexOf("// ---------- Kurssin kaikki tiedostot kerralla")), ctx);

  assert.deepEqual({ ...(await ctx.tabTarget({ tabId: 1 })) }, { basis: "recent", courseId: "c1" });
  await ctx.saveFromTab({ tabId: 1 });
  assert.equal(saved.at(-1).moodleId, 12);
  assert.equal(saved.at(-1).section, "Alku");
  await ctx.saveFromTab({ tabId: 1, courseId: "c2" });
  assert.equal(saved.at(-1).moodleId, 14);
  assert.equal(saved.at(-1).section, null); // toisen kurssin välilehteä ei arvata
  await ctx.saveFromTab({ tabId: 1, courseId: "c3" }); // ei Moodle-kurssia: päätelty kurssi säilyy
  assert.equal(saved.at(-1).moodleId, 12);

  activity = { moodleId: 12, cmid: 30, name: "Ohje", section: "Alku", sectionOrder: 0 };
  assert.equal((await ctx.tabTarget({ tabId: 1 })).basis, "activity");
  await ctx.saveFromTab({ tabId: 1, courseId: "c2" });
  assert.equal(saved.at(-1).moodleId, 12);

  activity = null; state.lastMoodle = null;
  assert.deepEqual({ ...(await ctx.tabTarget({ tabId: 1 })) }, { basis: null, courseId: null });
  await assert.rejects(ctx.saveFromTab({ tabId: 1 }), /Valitse kurssi/);
  await ctx.saveFromTab({ tabId: 1, courseId: "c2" });
  assert.equal(saved.at(-1).moodleId, 14);
});

test("kurssin tallennus hakee tekstilohkon videon, mutta ei toisen palvelimen osoitetta", async () => {
  const b = backend();
  const spoofed = { ...iotItem, cmid: 32, key: "32#v0", target: `${base}.toinen.fi/pluginfile.php/1/mod_label/intro/X.mp4`, fileKey: "32:1/mod_label/intro/X.mp4", fileName: "X.mp4" };
  b.stored.courseContent[12] = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [iotItem, spoofed] } } };
  const fetched = [];
  Object.assign(b.api, { URL, fileKey, newId, materialPath, splitExtension, suggestName, isPresent, savedEntries, moodleVideoFile, shortenFile, failReason: error => error.message,
    fetch: async () => { throw new Error("Videolle ei haeta materiaalisivua"); },
    fetchAndStore: async (entry, url) => { fetched.push(url); entry.path = entry.targetPath; entry.state = "complete"; }
  });
  vm.runInContext(source.slice(source.indexOf("async function saveFile("), source.indexOf("// Omalle sivulleen aukeavan kansion tiedostot")), b.api);
  const response = await b.dispatch({ action: "saveCourseFiles", moodleId: 12 });
  assert.equal(response.ok, true, response.error);
  assert.deepEqual(structuredClone(response.result), { done: 1, total: 1, waiting: 0, failed: [] });
  assert.deepEqual(fetched, [`${iotItem.target}?forcedownload=1`]);
  const entry = Object.values(b.stored.downloads)[0];
  assert.equal(entry.fileKey, iotItem.fileKey);
  assert.match(entry.path, /\/IOT\.mp4$/);
});

test("video kirjoitetaan virtana ilman tiivistettä, eteneminen näkyy ja keskeytys peruu latauksen", async () => {
  const ctx = vm.createContext({ VIDEO_FILE_TYPES, splitExtension, Blob, TransformStream, Map, Number, AbortController, setTimeout, clearTimeout });
  vm.runInContext(source.slice(source.indexOf("const VIDEO_EXTENSIONS"), source.indexOf("// Hakee tiedoston Moodlesta.")), ctx);
  let cancelled = false;
  const makeBody = () => new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(4)); controller.enqueue(new Uint8Array(5)); controller.close(); },
    cancel() { cancelled = true; }
  });
  const remote = { etag: "abc", modified: "", size: 9 };
  const written = [];
  let during = null;
  Object.assign(ctx, {
    storeInFolder: async () => { throw new Error("Video ei saa mennä muistiin"); },
    fetchFile: async (url, options) => { assert.equal(options.stream, true); return { response: { body: makeBody(), headers: { get: () => null } }, remote, guard: ctx.stallGuard() }; },
    folder: { uniquePath: async path => path, writeStream: async (path, body) => {
      let bytes = 0;
      for await (const chunk of body) bytes += chunk.byteLength;
      during = ctx.progressOf({ moodleId: 7 });
      written.push({ path, bytes });
    } }
  });
  const entry = { id: "e1", moodleId: 7, fileKey: "30:175421/mod_label/intro/IOT.mp4", fileName: "IOT.mp4", targetPath: "Data/Alku/IOT.mp4" };
  await ctx.fetchAndStore(entry, "u", {});
  assert.equal(written.length, 1);
  assert.equal(written[0].path, "Data/Alku/IOT.mp4");
  assert.equal(written[0].bytes, 9);
  assert.equal(during.length, 1);
  assert.equal(during[0].name, "IOT.mp4");
  assert.equal(during[0].loaded, 9);
  assert.equal(during[0].total, 9);
  assert.equal(during[0].fileKey, "30:175421/mod_label/intro/IOT.mp4");
  assert.equal(ctx.progressOf({ moodleId: 7 }).length, 0, "valmis lataus poistuu edistymisestä");
  assert.equal(entry.state, "complete");
  assert.equal(entry.stored, "folder");
  assert.equal(entry.hash, undefined);
  assert.equal(entry.remote, remote);

  ctx.folder.writeStream = async () => { throw Object.assign(new Error("Lupa puuttuu"), { code: "permission" }); };
  const waiting = { id: "e2", moodleId: 7, targetPath: "Data/Alku/IOT.mp4" };
  await assert.rejects(ctx.fetchAndStore(waiting, "u", {}), /Lupa puuttuu/);
  assert.equal(cancelled, true);
  assert.equal(waiting.state, undefined);
  assert.equal(ctx.progressOf({}).length, 0);

  // Muut tiedostot kulkevat entiseen tapaan tiivisteen kautta
  let stored = false;
  ctx.storeInFolder = async () => { stored = true; };
  ctx.fetchFile = async (url, options) => { assert.equal(options, undefined); return new Blob(["pdf"]); };
  await ctx.fetchAndStore({ targetPath: "Data/Alku/IOT.pdf" }, "u", {});
  assert.equal(stored, true);
});

test("yhdeksän kurssin tuonti ja ajastettu kirjoitus voivat käynnistyä yhdessä ilman virhettä tai tyhjää arkistoa", { timeout: 3000 }, async () => {
  const courses = Array.from({ length: 9 }, (_, i) => ({ ...course, id: `c${i}`, moodleId: 12 + i, folder: `Kurssi-${i}` }));
  const d = disk();
  const original = d.folder.writeFile;
  const writing = new Set();
  d.folder.writeFile = async (path, text) => {
    assert.ok(!writing.has(path), `Rinnakkainen kirjoitus: ${path}`);
    writing.add(path);
    try {
      if (!d.files.has(path)) d.files.set(path, "");
      await new Promise(resolve => setImmediate(resolve));
      await original(path, text);
    } finally { writing.delete(path); }
  };
  const b = backend("folder", { courses, folder: d.folder, requireLock: true });
  const importing = b.api.createCourseFiles({ courseIds: courses.map(c => c.id) });
  b.api.scheduleContents(12);
  await Promise.all([importing, b.timers[0]()]);
  assert.equal(Object.keys(b.stored.contentsMeta).length, 9);
  assert.equal(d.files.size, 9);
  assert.ok([...d.files.values()].every(isCoursePage));
  assert.ok([...d.files.keys()].every(path => !path.startsWith(".kurssikaveri/")));
});

test("taustatoiminto kirjoittaa myös tyhjän kurssin perustiedot ja päivittää vasta onnistumisen jälkeen", async () => {
  const b = backend();
  await b.run(false);
  assert.equal(b.writes.length, 1);
  assert.ok(b.writes[0].text.includes("course:"));
  assert.equal(b.stored.contentsMeta[12].courseFile, COURSE_FILE);
  await b.run(false); assert.equal(b.writes.length, 1);
  const failed = backend(); failed.fail();
  await assert.rejects(failed.run(true), /Ei lupaa/);
  assert.equal(Object.keys(failed.stored.contentsMeta).length, 0);
});

test("latauskansiotallennus säilyttää aiemman tiedoston ja päivittää jatkossa Chromen antamaa nimeä", async () => {
  const b = backend("downloads");
  b.filename("C:/Downloads/StudyHub/Data/Kurssi (2).md");
  await b.run(true);
  assert.equal(b.requests[0].path, "StudyHub/Data/Kurssin tiedot.md");
  assert.equal(b.requests[0].conflict, "uniquify");
  assert.equal(b.stored.contentsMeta[12].path, "StudyHub/Data/Kurssi (2).md");
  await b.run(true);
  assert.equal(b.requests[1].path, "StudyHub/Data/Kurssi (2).md");
  assert.equal(b.requests[1].conflict, "overwrite");
});

test("updated-päivä on paikallinen päivä myös heti puolenyön jälkeen", () => {
  const justAfterMidnight = new Date(2026, 10, 22, 0, 19).getTime(); // paikallista aikaa
  assert.match(contentsMarkdown(course, empty, {}, base, justAfterMidnight), /^updated: 2026-11-22$/m);
  assert.match(overviewMarkdown(data(), {}, justAfterMidnight), /^updated: 2026-11-22$/m);
});

// Himmennetty välilehti (esim. aukeaa myöhemmin) ei pidä kurssia tarkistamattomana, mutta lukematon tavallinen pitää
test("himmennetyt välilehdet eivät ole puuttuvia", async () => {
  const { unreadTabsOf } = await import("../shared/status.js");
  const content = { tabs: ["Yleinen", "Caset", "Teknologia", "Turvallisuus"], dimTabs: ["Teknologia", "Turvallisuus"],
    sections: { Yleinen: { order: 0, items: [] } } };
  assert.deepEqual(unreadTabsOf(content), ["Caset"]);
  content.sections.Caset = { order: 1, items: [] };
  assert.deepEqual(unreadTabsOf(content), []);
  assert.doesNotMatch(page(content), /Osa kurssista puuttuu/);
  assert.match(page({ ...content, dimTabs: [] }), /Osa kurssista puuttuu vielä \(Teknologia, Turvallisuus\)/);
});

test("kurssisivun tunniste: uusi ominaisuus ja vanha HTML-kommentti tunnistetaan, käyttäjän tiedosto ei", () => {
  assert.ok(isCoursePage(page()));
  assert.ok(isCoursePage(`---\ncourse: "X"\n---\n\n${LEGACY_COURSE_PAGE_MARKER}\n\n# X\n`));
  assert.ok(isCoursePage(`\uFEFF---\r\nkurssikaveri: "kurssisivu"\r\n---\r\n# X`));
  assert.ok(!isCoursePage("# Omat muistiinpanot\n\nkurssikaveri: kurssisivu"));
  assert.ok(!isCoursePage("---\nsource: oma\n---\n# Oma"));
});

// Kurssi.md → Kurssin tiedot.md (2026-11-22)
test("vanha Kurssikaverin Kurssi.md siirtyy uuteen nimeen ja jää arkistoon", async () => {
  const old = `---\ncourse: "Data"\n---\n\n${LEGACY_COURSE_PAGE_MARKER}\n\n# Data\n`;
  const d = disk({ "Data/Kurssi.md": old });
  await writeCoursePage(d.folder, "Data", page());
  assert.equal(d.files.get("Data/Kurssin tiedot.md"), page());
  assert.equal(d.files.has("Data/Kurssi.md"), false);
  assert.equal(d.files.get(".kurssikaveri/aiemmat-kurssisivut/Data/Kurssi.md"), old);
  assert.deepEqual(d.removed, ["Data/Kurssi.md"]);
});

test("käyttäjän oma Kurssi.md jää ennalleen", async () => {
  for (const own of ["# Omat muistiinpanot", '---\nsource: oma\n---\n<!-- Kurssikaveri: kurssisivu -->']) {
    const d = disk({ "Data/Kurssi.md": own });
    await writeCoursePage(d.folder, "Data", page());
    assert.equal(d.files.get("Data/Kurssi.md"), own);
    assert.equal(d.removed.length, 0);
    assert.ok(d.files.has("Data/Kurssin tiedot.md"));
  }
});

test("kurssin nimi on aliaksena ja tiedostonimi kertoo sisällön", () => {
  assert.equal(COURSE_FILE, "Kurssin tiedot.md");
  const properties = page().split("---")[1];
  assert.match(properties, /^aliases:\n  - "Data: \\"perusteet\\""$/m);
});

test("tallennetun tekstin nimestä poistetaan näkymättömät merkit", () => {
  const title = "Anneli Jäätteenmäki oli ensimmäistä kertaa mielen\u00adosoituksessa\u200b eduskunnan edessä";
  const name = shorten(title, 80);
  assert.doesNotMatch(name, /[\u00ad\u200b]/);
  assert.match(name, /mielenosoituksessa/);
});

test("videolatauksen etenemisteksti näyttää megatavut ja prosentin", () => {
  assert.equal(videoProgressText({ name: "IOT.mp4", loaded: 84 * 1048576 }), "IOT.mp4 · 84 Mt ladattu");
  assert.equal(videoProgressText({ name: "IOT.mp4", loaded: 1.5 * 1048576 }), "IOT.mp4 · 1,5 Mt ladattu");
  assert.equal(videoProgressText({ name: "IOT.mp4", loaded: 84 * 1048576, total: 512 * 1048576 }), "IOT.mp4 · 84 / 512 Mt ladattu (16 %)");
  assert.equal(videoProgressText({ name: "a.mp4", loaded: 10, total: 10 }), "a.mp4 · 0,0 / 0,0 Mt ladattu (99 %)");
});

test("opintokansiota ei voitu tarkistaa: tallennetut säilyvät aiemman tiedon mukaan, mutta merkitään tarkistamattomiksi", async t => {
  globalThis.chrome = { downloads: { search: async () => [] } };
  t.after(() => { delete globalThis.chrome; });
  const saved = { id: "d1", moodleId: 12, fileKey: fileKey(10), status: "filed", state: "complete", stored: "folder", path: "Data/Alku/Luento.pdf" };
  const map = await existsMap({ d1: saved });
  assert.equal(map.folderFiles, null);
  assert.equal(map.unverified, true);
  assert.equal(isPresent(saved, map), true, "aiempi tallennustieto säilyy, joten tiedostoja ei ladata uudelleen");
  assert.equal((await existsMap({})).unverified, false, "ilman tallennettuja tiedostoja tarkistettavaa ei ole");

  const d = data();
  d.courseContent[12] = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [{ cmid: 10, kind: "file", name: "Luento" }] } } };
  d.downloads = { d1: saved };
  assert.equal(courseSummary(d, d.courses[0], map, now).unverified, true);
  assert.equal(courseSummary(d, d.courses[0], { folderFiles: { [saved.path]: true }, unverified: false }, now).unverified, false);
  d.downloads = {};
  assert.equal(courseSummary(d, d.courses[0], map, now).unverified, false, "kurssilla ei ole tallennettuja tiedostoja");
});
