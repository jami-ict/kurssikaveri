// Aja: node --test tests/stall.test.mjs (ei asennettavia riippuvuuksia).
// Pysähtyneen latauksen aikaraja (background.js: stallGuard). Testissä aikaraja on 60 ms, ei 30 s.
// Moodle on korvattu testipalvelimella, opintokansio muistissa olevalla levyllä.
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { materialPath, suggestName, shortenFile, splitExtension } from "../shared/rules.js";
import { fileKey } from "../shared/contents.js";
import { moodleVideoFile, VIDEO_FILE_TYPES } from "../shared/coursePage.js";
import { isPresent, savedEntries } from "../shared/status.js";
import { newId } from "../shared/store.js";

const base = "https://moodle5.samk.fi";
const STALL_MS = 60;
const MiB = 1048576;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const source = await readFile(new URL("../background.js", import.meta.url), "utf8");

function slice(from, to) {
  const start = source.indexOf(from), end = source.indexOf(to);
  assert.ok(start >= 0 && end > start, `background.js: ${from} … ${to}`);
  return source.slice(start, end);
}
const fetchCode = slice("async function storeInFolder(", "async function removeDownload(");
assert.ok(fetchCode.includes("const STALL_MS = 30000;"));
const saveCode = slice("async function saveFile(", "// Kurssin perustiedosto: Kurssin tiedot.md");

// ---------- Testipalvelin ----------
// Reitti: { type, chunks, interval, stallAfter, never }
//   never = vastauksen alkua ei tule, stallAfter = näin monen palan jälkeen ei tule enää mitään,
//   interval = palojen väli (hidas mutta etenevä lataus). Keskeytys (signal) katkaisee pyynnön kuten selaimessa.
//   deaf = vastauksen sisältö ei katkea keskeytyksestä: Kurssikaverin pitää silti lopettaa odottaminen.
function server(routes) {
  const aborted = [];
  const fetch = (url, { signal } = {}) => new Promise((resolve, reject) => {
    const route = routes[url];
    if (!route) return reject(new TypeError(`Failed to fetch ${url}`));
    signal?.addEventListener("abort", () => { aborted.push(url); reject(signal.reason); }, { once: true });
    if (route.never) return;
    const { chunks = [], interval = 0, stallAfter = Infinity } = route;
    const body = new ReadableStream({
      start(controller) {
        if (!route.deaf) signal?.addEventListener("abort", () => { try { controller.error(signal.reason); } catch (e) { /* valmis */ } }, { once: true });
        (async () => {
          for (let i = 0; i < chunks.length; i++) {
            if (i >= stallAfter) return; // yhteys jää auki, dataa ei tule
            if (interval) await sleep(interval);
            if (signal?.aborted && !route.deaf) return;
            controller.enqueue(typeof chunks[i] === "string" ? new TextEncoder().encode(chunks[i]) : chunks[i]);
          }
          controller.close();
        })();
      }
    });
    resolve({ status: 200, ok: true, url: route.redirect || url, body,
      headers: new Headers({ "content-type": route.type || "application/pdf" }) });
  });
  return { fetch, aborted, routes };
}

// ---------- Opintokansio muistissa ----------
// Kuten Chromessa: videon tiedosto luodaan tyhjänä ja sisältö näkyy vasta, kun kirjoitus suljetaan.
// Keskeytynyt kirjoitus poistaa vain itse luomansa tiedoston (shared/fsstore.js: writeStream).
function disk(initial = {}) {
  const files = new Map(Object.entries(initial));
  return {
    files,
    uniquePath: async path => {
      if (!files.has(path)) return path;
      const dot = path.lastIndexOf(".");
      for (let n = 2; ; n++) {
        const candidate = `${path.slice(0, dot)} (${n})${path.slice(dot)}`;
        if (!files.has(candidate)) return candidate;
      }
    },
    sha256: async blob => `${blob.size}:${await blob.text()}`,
    writeFile: async (path, blob) => { files.set(path, await blob.text()); },
    writeStream: async (path, stream) => {
      files.set(path, "");
      let bytes = 0;
      try {
        await stream.pipeTo(new WritableStream({ write(chunk) { bytes += chunk.byteLength; } }));
      } catch (error) {
        files.delete(path);
        throw error;
      }
      files.set(path, `${bytes} tavua`);
    }
  };
}

const courseA = { id: "a", moodleId: 12, name: "Pilvipalvelut-projekti", folder: "Pilvi" };
const courseB = { id: "b", moodleId: 13, name: "Teollinen internet", folder: "Teollinen" };
const pdf = (cmid, name) => ({ cmid, kind: "file", name, moodleUrl: `${base}/mod/resource/view.php?id=${cmid}` });
const resourceUrl = name => `${base}/pluginfile.php/1/mod_resource/content/1/${name}`;
const videoTarget = `${base}/pluginfile.php/175421/mod_label/intro/Videoprojekti.mp4`;
const video = { cmid: 40, key: "40#v0", kind: "video", embedded: true, name: "Videoprojekti", service: "Moodle-video",
  target: videoTarget, moodleUrl: videoTarget, fileKey: "40:175421/mod_label/intro/Videoprojekti.mp4", fileName: "Videoprojekti.mp4" };

// Tiedostoaktiviteetti: osoitteen selvitys (HEAD, redirect=1) ja itse tiedosto
const resource = (cmid, name, download) => ({
  [`${base}/mod/resource/view.php?id=${cmid}&redirect=1`]: { redirect: resourceUrl(name) },
  [`${resourceUrl(name)}?forcedownload=1`]: download
});

function backend({ contentA, contentB = { tabs: ["Alku"], sections: { Alku: { order: 0, items: [pdf(30, "Ohje")] } } }, routes, files }) {
  let stored = {
    settings: { storage: "folder", rootFolder: "Opinnot", obsidian: {} },
    courses: [courseA, courseB], downloads: {}, pending: [],
    courseContent: { 12: contentA, 13: contentB }
  };
  const moodle = server({ ...resource(30, "Ohje.pdf", { chunks: ["Ohje"] }), ...routes });
  const folder = disk(files);
  const lockName = `stall-test-${Math.random()}`;
  const ctx = vm.createContext({
    URL, Blob, Headers, AbortController, TransformStream, ReadableStream, setTimeout, clearTimeout, console,
    VIDEO_FILE_TYPES, splitExtension, suggestName, shortenFile, materialPath, fileKey, newId, moodleVideoFile,
    savedEntries, isPresent, folder, fetch: moodle.fetch,
    loadAll: async () => structuredClone(stored),
    save: async changes => { stored = { ...stored, ...structuredClone(changes) }; },
    withLock: task => navigator.locks.request(lockName, task),
    mappedCourse: (data, id) => data.courses.find(c => c.moodleId === Number(id)),
    moodleBase: () => base, existsMap: async () => null, isFolderMode: () => true,
    scheduleContents: () => {}, moodleReachable: async () => false
  });
  vm.runInContext(fetchCode.replace("const STALL_MS = 30000;", `const STALL_MS = ${STALL_MS};`), ctx);
  vm.runInContext(saveCode, ctx);
  return {
    moodle, folder,
    save: async moodleId => structuredClone(await ctx.saveCourseFiles({ moodleId })),
    get stored() { return stored; }
  };
}

const content = items => ({ tabs: ["Projekti 1"], sections: { "Projekti 1": { order: 0, items } } });
const paths = b => [...b.folder.files.keys()];
const has = (b, pattern) => paths(b).filter(path => pattern.test(path));

test("lataus, joka ei ala, keskeytetään: kurssin seuraava tiedosto ja seuraava kurssi tallentuvat", { timeout: 5000 }, async () => {
  const b = backend({
    contentA: content([pdf(20, "Luento"), pdf(21, "Tehtävä")]),
    routes: { ...resource(20, "Luento.pdf", { never: true }), ...resource(21, "Tehtava.pdf", { chunks: ["T"] }) }
  });
  const first = await b.save(12);
  assert.equal(first.done, 1);
  assert.equal(first.failed.length, 1);
  assert.equal(first.failed[0].name, "Luento");
  assert.equal(first.failed[0].reason, `lataus ei edennyt ${STALL_MS / 1000} sekuntiin`);
  assert.ok(b.moodle.aborted.includes(`${resourceUrl("Luento.pdf")}?forcedownload=1`), "verkkopyyntö keskeytettiin");
  assert.equal(has(b, /Luento/).length, 0);
  assert.equal(has(b, /Tehtävä|Tehtava/).length, 1);

  const second = await b.save(13); // jono jatkuu: lukko vapautui
  assert.equal(second.done, 1);
  assert.deepEqual(second.failed, []);
  assert.equal(has(b, /^Teollinen\//).length, 1);
  // Keskeytetty tiedosto jää puuttuvaksi: seuraava Tallenna koneelle yrittää sitä uudelleen
  assert.ok(!Object.values(b.stored.downloads).some(d => d.fileKey === fileKey(20)));
});

test("kesken pysähtynyt video keskeytetään ja poistetaan: kurssin seuraava tiedosto ja seuraava kurssi tallentuvat", { timeout: 5000 }, async () => {
  const b = backend({
    contentA: content([video, pdf(21, "Pilvi-projekti-1")]),
    routes: {
      [`${videoTarget}?forcedownload=1`]: { type: "video/mp4", chunks: [new Uint8Array(MiB), new Uint8Array(MiB), new Uint8Array(MiB)], stallAfter: 2 },
      ...resource(21, "Pilvi-projekti-1.pptx", { chunks: ["kalvot"] })
    },
    files: { "Pilvi/Projekti 1/Muistiinpanot.txt": "oma" }
  });
  const first = await b.save(12);
  assert.equal(first.done, 1);
  assert.equal(first.failed.length, 1);
  assert.equal(first.failed[0].name, "Videoprojekti.mp4");
  assert.equal(first.failed[0].reason, `lataus ei edennyt ${STALL_MS / 1000} sekuntiin; ennen keskeytystä vastaanotettiin 2,0 Mt`);
  assert.ok(b.moodle.aborted.includes(`${videoTarget}?forcedownload=1`), "verkkopyyntö keskeytettiin");
  assert.deepEqual(has(b, /Videoprojekti/), [], "keskeneräinen tyhjä video poistettiin");
  assert.equal(has(b, /Pilvi-projekti-1/).length, 1);
  assert.equal(b.folder.files.get("Pilvi/Projekti 1/Muistiinpanot.txt"), "oma");

  const second = await b.save(13);
  assert.equal(second.done, 1);
  assert.equal(has(b, /^Teollinen\//).length, 1);
});

test("hidas mutta etenevä video saa kestää yli aikarajan", { timeout: 5000 }, async () => {
  const chunks = Array.from({ length: 8 }, () => new Uint8Array(1000));
  const b = backend({
    contentA: content([video]),
    routes: { [`${videoTarget}?forcedownload=1`]: { type: "video/mp4", chunks, interval: STALL_MS / 2 } }
  });
  const started = Date.now();
  const result = await b.save(12);
  assert.ok(Date.now() - started > STALL_MS * 3, "lataus kesti useamman aikarajan verran");
  assert.deepEqual(result.failed, []);
  assert.equal(result.done, 1);
  const [path] = has(b, /Videoprojekti/);
  assert.equal(b.folder.files.get(path), "8000 tavua");
  assert.equal(Object.values(b.stored.downloads)[0].size, 8000, "koko kirjattu etenemistä varten");
});

test("hidas mutta etenevä tavallinen tiedosto saa kestää yli aikarajan", { timeout: 5000 }, async () => {
  const chunks = Array.from({ length: 8 }, (_, i) => `osa${i};`);
  const b = backend({
    contentA: content([pdf(20, "Iso luento")]),
    routes: resource(20, "Iso-luento.pdf", { chunks, interval: STALL_MS / 2 })
  });
  const started = Date.now();
  const result = await b.save(12);
  assert.ok(Date.now() - started > STALL_MS * 3, "lataus kesti useamman aikarajan verran");
  assert.deepEqual(result.failed, []);
  const [path] = has(b, /Iso/);
  assert.equal(b.folder.files.get(path), chunks.join(""), "koko sisältö tallentui");
  assert.equal(Object.values(b.stored.downloads)[0].size, chunks.join("").length, "koko kirjattu etenemistä varten");
});

test("keskeytetty video tallentuu uusintayrityksellä yhtenä ehjänä tiedostona, ja kansion muut tiedostot säilyvät", { timeout: 5000 }, async () => {
  const url = `${videoTarget}?forcedownload=1`;
  const b = backend({
    contentA: content([video, pdf(21, "Pilvi-projekti-1")]),
    routes: {
      [url]: { type: "video/mp4", chunks: [new Uint8Array(500), new Uint8Array(500)], stallAfter: 1 },
      ...resource(21, "Pilvi-projekti-1.pptx", { chunks: ["kalvot"] })
    },
    files: { "Pilvi/Projekti 1/Muistiinpanot.txt": "oma", "Pilvi/Projekti 1/Vanha video.mp4": "100 tavua" }
  });
  const first = await b.save(12);
  assert.equal(first.failed.length, 1);
  assert.equal((await b.save(13)).done, 1, "seuraava kurssi tallentui jo ensimmäisellä kierroksella");
  assert.deepEqual(has(b, /Videoprojekti/), []);

  b.moodle.routes[url] = { type: "video/mp4", chunks: [new Uint8Array(500), new Uint8Array(500)] };
  const retry = await b.save(12);
  assert.equal(retry.done, 1);
  assert.equal(retry.total, 1, "uusinta yritti vain puuttuvaa videota");
  assert.deepEqual(retry.failed, []);
  const videos = has(b, /Videoprojekti/);
  assert.equal(videos.length, 1);
  assert.match(videos[0], /\/Videoprojekti\.mp4$/, "video sai alkuperäisen nimensä");
  assert.equal(b.folder.files.get(videos[0]), "1000 tavua");
  assert.equal(b.folder.files.get("Pilvi/Projekti 1/Muistiinpanot.txt"), "oma");
  assert.equal(b.folder.files.get("Pilvi/Projekti 1/Vanha video.mp4"), "100 tavua");
  assert.equal(has(b, /Pilvi-projekti-1/).length, 1, "jo tallennettua tiedostoa ei tallennettu toiseen kertaan");
});

test("pysähtynyt osoitteen selvitys ja kansion tiedostolista kerrotaan omana syynään", { timeout: 5000 }, async () => {
  const folderItem = { cmid: 50, kind: "folder", name: "Lisämateriaali", moodleUrl: `${base}/mod/folder/view.php?id=50` };
  const b = backend({
    contentA: content([pdf(20, "Luento"), folderItem, pdf(21, "Tehtävä")]),
    routes: {
      [`${base}/mod/resource/view.php?id=20&redirect=1`]: { never: true },
      [`${base}/mod/folder/view.php?id=50`]: { type: "text/html", chunks: ["<html>", "</html>"], stallAfter: 1 },
      ...resource(21, "Tehtava.pdf", { chunks: ["T"] })
    }
  });
  const result = await b.save(12);
  assert.equal(result.done, 1);
  const reasons = Object.fromEntries(result.failed.map(f => [f.name, f.reason]));
  assert.equal(reasons["Lisämateriaali"], `kansion tiedostolistaa ei saatu: Lisämateriaali: pyyntö ei edennyt ${STALL_MS / 1000} sekuntiin`);
  assert.equal(reasons["Luento"], `tiedoston osoitetta ei saatu selville, koska pyyntö ei edennyt ${STALL_MS / 1000} sekuntiin`);
});

test("keskeytys ei jää odottamaan, vaikka vastauksen sisältö ei katkeaisi itsestään", { timeout: 5000 }, async () => {
  const b = backend({
    contentA: content([pdf(20, "Luento"), video, pdf(21, "Tehtävä")]),
    routes: {
      ...resource(20, "Luento.pdf", { chunks: ["a", "b"], stallAfter: 1, deaf: true }),
      [`${videoTarget}?forcedownload=1`]: { type: "video/mp4", chunks: [new Uint8Array(10), new Uint8Array(10)], stallAfter: 1, deaf: true },
      ...resource(21, "Tehtava.pdf", { chunks: ["T"] })
    }
  });
  const result = await b.save(12);
  assert.equal(result.done, 1);
  assert.deepEqual(result.failed.map(f => f.name), ["Luento", "Videoprojekti.mp4"]);
  assert.deepEqual(has(b, /Luento|Videoprojekti/), []);
  assert.equal((await b.save(13)).done, 1);
});
