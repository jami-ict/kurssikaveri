// source.js – nettisivun lähdetiedot (otsikko, tekijä, julkaisija, julkaisupäivä) tallennuksiin ja tulostusversioon.
// clip.js lukee sivulta raakatiedot (meta) ja tämä tiedosto siistii ne. Puuttuvaa tietoa ei arvata:
// jos sivu ei kerro tekijää tai julkaisupäivää, kenttä jää pois.
// Kenttien nimet tiedoston alussa (author, published) ovat samat kuin Obsidian Web Clipperissä.

const SOFT_HYPHEN = new RegExp(String.fromCharCode(173), "g"); // tavutusvihje, ei näy tekstissä
const clean = value => String(value || "").replace(SOFT_HYPHEN, "").replace(/\s+/g, " ").trim();
const same = (a, b) => clean(a).toLowerCase() === clean(b).toLowerCase();

// Otsikko ilman sivuston ja osaston nimeä: "Juttu | Urheilua lyhyesti | Yle" → "Juttu".
// 1) Jos sivun pääotsikko (h1) on otsikon ensimmäinen osa, käytetään sitä.
// 2) Muuten lopusta poistetaan osat, jotka ovat sivuston nimi tai osoite (yle.fi → Yle).
// Erottimina vain | ja · (ajatusviiva voi olla osa otsikkoa).
export function cleanTitle(title, { h1 = "", site = "", url = "" } = {}) {
  const parts = clean(title).split(/\s+[|·]\s+/).filter(Boolean);
  if (parts.length < 2) return clean(title);
  if (h1 && same(parts[0], h1)) return parts[0];
  let host = "";
  try { host = new URL(url).hostname.replace(/^www\./, ""); } catch (e) { /* ei osoite */ }
  const names = [site, host, host.split(".").slice(-2, -1)[0]].filter(Boolean);
  while (parts.length > 1 && names.some(name => same(parts.at(-1), name))) parts.pop();
  return parts.join(" | ");
}

// Julkaisupäivä muotoon VVVV-KK-PP. Hyväksytään vain alusta luettava ISO-päivä (2026-12-05 tai 2026-12-05T10:30:00+02:00).
// Aikavyöhykkeellinen aika muutetaan paikalliseksi päiväksi.
export function isoDay(value) {
  const text = clean(value);
  const match = text.match(/^(\d{4})-(\d{2})-(\d{2})(T[\d:.]+(Z|[+-]\d{2}:?\d{2})?)?/);
  if (!match) return "";
  if (match[4] && match[5]) {
    const time = new Date(text.slice(0, match[0].length));
    if (!Number.isNaN(time.getTime())) return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;
  }
  const [, y, m, d] = match;
  return Number(m) >= 1 && Number(m) <= 12 && Number(d) >= 1 && Number(d) <= 31 ? `${y}-${m}-${d}` : "";
}

// clip.js:n raakatiedot → { title, author, publisher, published }.
// Tekijöistä ohitetaan osoitteet ja sivuston nimi (osa sivuista merkitsee tekijäksi julkaisijan).
export function sourceInfo(meta = {}, url = "") {
  const publisher = clean(meta.publisher || meta.site).slice(0, 100);
  const authors = [];
  for (const raw of Array.isArray(meta.authors) ? meta.authors : [meta.authors]) {
    const name = clean(raw).slice(0, 100);
    if (!name || /^https?:\/\//i.test(name) || /[@<>]/.test(name) || same(name, publisher)) continue;
    if (!authors.some(a => same(a, name))) authors.push(name);
    if (authors.length === 5) break;
  }
  return {
    title: cleanTitle(meta.title, { h1: meta.h1, site: meta.site || meta.publisher, url }).slice(0, 300),
    author: authors.join(", "),
    publisher,
    published: isoDay(meta.published)
  };
}

const fiDay = iso => { const [y, m, d] = iso.split("-"); return `${Number(d)}.${Number(m)}.${y}`; };

// Näkyvä lähderivin alku: "Mika Halonen · Yle · julkaistu 5.12.2026" (vain sivun kertomat tiedot)
export function sourceParts(info = {}) {
  return [info.author, info.publisher, info.published ? `julkaistu ${fiDay(info.published)}` : ""].filter(Boolean);
}

// Tiedoston alun ominaisuudet Obsidianiin
export function sourceFrontmatter(info = {}) {
  const lines = [];
  if (info.author) lines.push(`author: ${JSON.stringify(info.author)}`);
  if (info.publisher) lines.push(`publisher: ${JSON.stringify(info.publisher)}`);
  if (info.published) lines.push(`published: ${info.published}`);
  return lines;
}
