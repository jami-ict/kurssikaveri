// Obsidian-holvin tagit tallennusikkunan tagiehdotuksiin.
// Opintokansio on holvin juuri, joten holvin muistiinpanot luetaan samalla kansioluvalla.
// Luetaan vain .md-tiedostot; piilokansiot (.obsidian, .trash) ohitetaan.
// Tulos tallennetaan välimuistiin (chrome.storage.local, avain vaultTags), jotta ikkuna aukeaa heti.
import { parseTags } from "./rules.js";

export const VAULT_TAGS_KEY = "vaultTags";
export const VAULT_TAGS_MAX_AGE = 60 * 60 * 1000; // luetaan uudelleen, kun välimuisti on yli tunnin vanha
const MAX_FILES = 3000;
const MAX_BYTES = 512 * 1024;

// Yhden tagin muoto samaksi kuin tallennuksessa; kelvoton → "".
const clean = raw => parseTags(String(raw).replace(/^["']|["']$/g, ""))[0] || "";

// Muistiinpanon tagit: frontmatterin tags/tag-kenttä ja tekstin #tagit.
// Obsidianin säännöt: #-merkkiä edeltää rivin alku tai välilyönti, tagissa on muutakin kuin numeroita.
// Ohitetaan koodilohkot, koodi, kommentit (%% %%), otsikot (# välilyönti), linkkien ankkurit ja HTML-entiteetit.
export function noteTags(text) {
  text = String(text || "").replace(/\r\n?/g, "\n");
  const tags = [];
  const front = text.match(/^---\n([\s\S]*?)\n---(?:\n|$)/);
  if (front) {
    text = text.slice(front[0].length);
    const lines = front[1].split("\n");
    for (let i = 0; i < lines.length; i++) {
      const field = lines[i].match(/^(?:tags|tag)\s*:\s*(.*)$/i);
      if (!field) continue;
      const value = field[1].trim();
      if (value) tags.push(...value.replace(/^\[|\]$/g, "").split(/[,\s]+/));
      else for (let j = i + 1; j < lines.length && /^\s+-|^-\s/.test(lines[j]); j++) tags.push(lines[j].replace(/^\s*-\s*/, ""));
    }
  }
  const body = text
    .replace(/^(```|~~~)[^\n]*\n[\s\S]*?(?:^\1[^\n]*$|(?![\s\S]))/gm, "")
    .replace(/`[^`\n]*`/g, "")
    .replace(/%%[\s\S]*?%%/g, "");
  for (const m of body.matchAll(/(?:^|\s)#([\p{L}\p{N}_\-/]+)/gmu)) tags.push(m[1]);
  const seen = new Set();
  return tags.map(clean).filter(tag => tag && !seen.has(tag.toLowerCase()) && seen.add(tag.toLowerCase()));
}

// Käy holvin .md-tiedostot läpi. Palauttaa [{ tag, count }] (count = monessako muistiinpanossa).
export async function scanVaultTags(root, { maxFiles = MAX_FILES } = {}) {
  const stats = new Map();
  let files = 0;
  async function walk(dir) {
    for await (const [name, entry] of dir.entries()) {
      if (files >= maxFiles) return;
      if (name.startsWith(".")) continue;
      if (entry.kind === "directory") { await walk(entry); continue; }
      if (!/\.md$/i.test(name)) continue;
      files++;
      let text;
      try {
        const file = await entry.getFile();
        if (file.size > MAX_BYTES) continue;
        text = await file.text();
      } catch { continue; } // yksittäinen lukuvirhe ei estä muita
      for (const tag of noteTags(text)) {
        const key = tag.toLowerCase();
        const s = stats.get(key) || { tag, count: 0 };
        s.count++;
        stats.set(key, s);
      }
    }
  }
  await walk(root);
  return [...stats.values()].sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "fi"));
}
