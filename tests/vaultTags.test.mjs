// Aja: node --test tests/vaultTags.test.mjs (ei asennettavia riippuvuuksia).
import test from 'node:test';
import assert from 'node:assert/strict';
import { noteTags, scanVaultTags } from '../shared/vaultTags.js';
import { usedTags } from '../shared/rules.js';

test('frontmatterin tagit: lista, hakasulkeet ja rivi, # ja lainausmerkit pois', () => {
  assert.deepEqual(noteTags('---\ntitle: X\ntags:\n  - projekti\n  - "#lähde"\n---\nTeksti'), ['projekti', 'lähde']);
  assert.deepEqual(noteTags('---\ntags: [tentti, kurssi/backend]\n---\n'), ['tentti', 'kurssi/backend']);
  assert.deepEqual(noteTags('---\ntags: idea luento\n---\n'), ['idea', 'luento']);
});

test('tekstin #tagit: otsikot, ankkurit, koodi, kommentit ja pelkät numerot ohitetaan', () => {
  const text = [
    '# Otsikko ei ole tagi',
    'Tässä #projekti ja #Projekti sekä #kurssi/backend.',
    'Linkki https://example.org/sivu#kohta ja [[Muistio#Osa]] ja &#123;',
    '#1 ei ole tagi, #2026 ei myöskään',
    '`#koodissa` ei',
    '```',
    '#lohkossa ei',
    '```',
    '%% #kommentissa ei %%',
    '#viimeinen',
  ].join('\n');
  assert.deepEqual(noteTags(text), ['projekti', 'kurssi/backend', 'viimeinen']);
});

test('frontmatter ja teksti yhdessä, sama tagi kerran', () => {
  assert.deepEqual(noteTags('---\ntags: [lähde]\n---\nLisää #lähde ja #idea'), ['lähde', 'idea']);
});

// Kevyt File System Access -kansion jäljitelmä
function dir(entries) {
  return { kind: 'directory', async *entries() { for (const [name, value] of Object.entries(entries)) yield [name, typeof value === 'string' ? file(value) : dir(value)]; } };
}
function file(text) {
  return { kind: 'file', getFile: async () => ({ size: text.length, text: async () => text }) };
}

test('holvin luku: vain .md, piilokansiot ohi, käyttökerrat muistiinpanoittain', async () => {
  const root = dir({
    'a.md': '#projekti #lähde',
    'b.md': '---\ntags: [projekti]\n---\n#projekti uudelleen',
    'kuva.png': '#eiTagi',
    '.obsidian': { 'x.md': '#piilossa' },
    Kurssi: { 'c.md': '#Projekti' },
  });
  assert.deepEqual(await scanVaultTags(root), [{ tag: 'projekti', count: 3 }, { tag: 'lähde', count: 1 }]);
  assert.equal((await scanVaultTags(root, { maxFiles: 1 }))[0].count, 1);
});

test('ehdotukset: omat tallennukset ja holvi yhdessä, ei kahdesti laskettuna', () => {
  const saved = [{ tags: ['Lähde'], saved: 2 }, { tags: ['Lähde', 'oma'], saved: 1 }];
  const vault = [{ tag: 'projekti', count: 5 }, { tag: 'lähde', count: 2 }, { tag: 'idea', count: 1 }];
  assert.deepEqual(usedTags(saved, vault), ['projekti', 'Lähde', 'oma', 'idea']);
  assert.deepEqual(usedTags(saved), ['Lähde', 'oma']);
});
