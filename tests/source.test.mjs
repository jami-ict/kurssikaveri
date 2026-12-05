// Aja: node --test tests/source.test.mjs (ei asennettavia riippuvuuksia).
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTitle, isoDay, sourceInfo, sourceParts, sourceFrontmatter } from '../shared/source.js';

const SOFT = String.fromCharCode(173);

test('otsikosta pois sivuston ja osaston nimi', () => {
  const title = 'Oona Seveniukselta, 22, hersyvä tarina | Urheilua lyhyesti | Yle';
  assert.equal(cleanTitle(title, { h1: `Oona Seveniukselta, 22, hersyvä ta${SOFT}rina`, url: 'https://yle.fi/a/1' }), 'Oona Seveniukselta, 22, hersyvä tarina');
  assert.equal(cleanTitle(title, { url: 'https://yle.fi/a/1' }), 'Oona Seveniukselta, 22, hersyvä tarina | Urheilua lyhyesti');
  assert.equal(cleanTitle('Artikkeli · Example', { site: 'Example' }), 'Artikkeli');
  assert.equal(cleanTitle('Python – opas aloittelijalle', { site: 'Example' }), 'Python – opas aloittelijalle');
  assert.equal(cleanTitle('A | B', { site: 'A' }), 'A | B', 'otsikon ainoaa osaa ei poisteta');
});

test('julkaisupäivä vain luettavasta ISO-päivästä', () => {
  assert.equal(isoDay('2026-12-05'), '2026-12-05');
  assert.equal(isoDay('2026-12-05T08:30:00Z').slice(0, 7), '2026-12');
  assert.equal(isoDay('5.12.2026'), '');
  assert.equal(isoDay('2026-13-40'), '');
  assert.equal(isoDay(''), '');
});

test('tekijät: osoitteet, julkaisija ja kaksoiskappaleet pois; puuttuvaa ei arvata', () => {
  const info = sourceInfo({ title: 'Juttu | Yle', site: 'Yle', authors: ['Mika Halonen', 'mika halonen', 'https://yle.fi/p/1', 'Yle', 'Jussi Vainikka'], published: '2026-12-05' }, 'https://yle.fi/a/1');
  assert.deepEqual(info, { title: 'Juttu', author: 'Mika Halonen, Jussi Vainikka', publisher: 'Yle', published: '2026-12-05' });
  assert.deepEqual(sourceParts(info), ['Mika Halonen, Jussi Vainikka', 'Yle', 'julkaistu 5.12.2026']);
  assert.deepEqual(sourceFrontmatter(info), ['author: "Mika Halonen, Jussi Vainikka"', 'publisher: "Yle"', 'published: 2026-12-05']);
  const empty = sourceInfo({}, 'https://example.org');
  assert.deepEqual(sourceParts(empty), []);
  assert.deepEqual(sourceFrontmatter(empty), []);
  assert.equal(sourceInfo({ authors: 'Yksi Tekijä' }).author, 'Yksi Tekijä');
});

test('koko sivun tekstitallennus: lähdetiedot ominaisuuksiin ja Lähde-riville', async () => {
  const { readFile } = await import('node:fs/promises');
  const vm = await import('node:vm');
  const source = await readFile(new URL('../background.js', import.meta.url), 'utf8');
  const code = source.slice(source.indexOf('function clipDocument('), source.indexOf('// Odottaa Chromen lopullista'));
  const context = vm.createContext({ Date, JSON, String, URL, sourceInfo, sourceParts, sourceFrontmatter });
  vm.runInContext(code, context);
  const body = context.clipDocument({ url: 'https://yle.fi/a/1', title: 'Juttu' }, { name: 'Backend' },
    { markdown: 'Teksti', meta: { authors: ['Mika Halonen'], site: 'Yle', published: '2026-12-05' } });
  assert.match(body, /\nauthor: "Mika Halonen"\npublisher: "Yle"\npublished: 2026-12-05\ncreated: /);
  assert.match(body, /Lähde: \[yle\.fi\]\(https:\/\/yle\.fi\/a\/1\) · Mika Halonen · Yle · julkaistu 5\.12\.2026 · viitattu \d+\.\d+\.\d{4}\n/);
  assert.ok(!context.clipDocument({ url: 'https://yle.fi/a/1', title: 'Juttu' }, { name: 'Backend' }, { markdown: 'Teksti' }).includes('author:'));
});
