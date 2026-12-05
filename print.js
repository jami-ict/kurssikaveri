// print.js – siisti tulostusversio nettisivusta (ponnahdusikkunan "Siisti tulostusversio").
// Teksti tulee clip.js:ltä istunnon muistin kautta (chrome.storage.session, häviää selaimen sulkeutuessa).
// HTML on clip.js:n siivoamaa: vain sallitut elementit ja attribuutit. Lisäksi lisäosan sivujen
// tietoturvakäytäntö estää kaikki sivun mukana tulleet skriptit.

import { sourceInfo, sourceParts } from "./shared/source.js";

const SOFT_HYPHEN = new RegExp(String.fromCharCode(173), "g"); // tavutusvihje, ei näy tekstissä
const page = document.getElementById("page");
const { printClip: clip } = await chrome.storage.session.get("printClip");

if (!clip || !clip.html) {
  page.className = "empty";
  page.textContent = "Tulostettavaa sivua ei löytynyt. Avaa sivu uudelleen ja paina Kurssikaverin ponnahdusikkunassa Siisti tulostusversio.";
} else {
  let host = "";
  try { host = new URL(clip.url).hostname.replace(/^www\./, ""); } catch (e) { /* ei osoite */ }
  const day = new Date(clip.time);
  // Lähdetiedot (shared/source.js): siistitty otsikko on myös PDF:n otsikko ja tiedostonimen ehdotus.
  const info = sourceInfo({ ...(clip.meta || {}), title: clip.title || clip.meta?.title }, clip.url);
  const title = info.title || host || "Tulostusversio";
  document.title = title;

  const h1 = document.createElement("h1");
  h1.textContent = title;
  // Lähde: tekijä · julkaisija · julkaistu, sitten osoite linkkinä ja lukupäivä (viitattu)
  const src = document.createElement("p");
  src.className = "src";
  const parts = sourceParts(info);
  if (parts.length) src.append(parts.join(" · "), document.createElement("br"));
  src.append("Lähde: ");
  if (/^https?:\/\//i.test(clip.url || "")) {
    const link = document.createElement("a");
    link.href = clip.url;
    link.textContent = clip.url;
    src.append(link);
  } else src.append(clip.url || "");
  src.append(` · viitattu ${day.getDate()}.${day.getMonth() + 1}.${day.getFullYear()}${clip.selection ? " · valittu osa sivusta" : ""}`);
  const article = document.createElement("article");
  article.innerHTML = clip.html;
  // Sama otsikko kahteen kertaan (sivun oma h1 + yläotsikko) → sivun oma pois
  const first = article.querySelector("h1");
  const plain = value => value.replace(SOFT_HYPHEN, "").replace(/\s+/g, " ").trim().toLowerCase();
  if (first && plain(first.textContent) === plain(title)) first.remove();
  // Taulukon ylä- ja alarivi toistuvat jokaisella tulostussivulla: ne antavat sivuille ylä- ja alareunuksen,
  // kun Chromen omat ylä- ja alatunnisteet (päivä, otsikko, lisäosan osoite) on piilotettu (@page margin: 0).
  page.innerHTML = '<table class="sheet"><thead><tr><td class="gap"></td></tr></thead><tfoot><tr><td class="gap"></td></tr></tfoot><tbody><tr><td class="body"></td></tr></tbody></table>';
  page.querySelector(".body").append(h1, src, article);

  // Tulostusikkuna aukeaa, kun kuvat ovat latautuneet (enintään 3 s odotus)
  const images = Array.from(article.querySelectorAll("img")).filter(img => !img.complete);
  await Promise.race([
    Promise.all(images.map(img => new Promise(done => { img.onload = img.onerror = done; }))),
    new Promise(done => setTimeout(done, 3000))
  ]);
  window.print();
}

document.getElementById("print").addEventListener("click", () => window.print());
