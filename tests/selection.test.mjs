// Aja: node --test tests/selection.test.mjs (ei asennettavia riippuvuuksia).
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFile } from 'node:fs/promises';
import { renderSelection, selectionText, webAddress, previewText } from '../views/selectionView.js';
import { parseTags } from '../shared/rules.js';
import { citationParts } from '../shared/citation.js';
import { citationFields, previewParts, TYPE_MISSING } from '../views/citationFields.js';
import { sourceInfo, sourceParts, sourceFrontmatter } from '../shared/source.js';
import { relativeToCourse } from '../shared/contents.js';

function state() {
  return {data:{settings:{storage:'downloads'},courses:[{id:'c1',name:'Backend',status:'active'},{id:'c2',name:'Data',status:'completed'}],bookmarks:[]},selection:{url:'https://example.org/article',title:'Artikkeli',markdown:'**Teksti** ja [linkki](https://example.org)',text:'Teksti ja linkki'},draft:{courseId:'c1',note:'',tags:'',addLink:false},busy:'',error:'',permission:'granted',saved:null};
}

test('selaimen tekstiesikatselu säilyttää koodimerkit; vanha Markdown ei muuta tallennettavaa valintaa',()=>{
  const selection={text:'2 * 3 ja <div> sekä **koodi**',markdown:'**eri sisältö**'};
  assert.equal(selectionText(selection),selection.text);
  const old={markdown:'## Otsikko\n\n**Lihavoitu** ja [linkki](https://example.org)'};
  assert.equal(selectionText(old),'Otsikko\n\nLihavoitu ja linkki');
  assert.ok(old.markdown.includes('**Lihavoitu**'));
});

test('päätoiminto on ennen lisävalintoja; pitkä esikatselu ei kasvata lomaketta rajatta',()=>{
  const s=state(); s.selection.text='Pitkä valinta '.repeat(500);
  const html=renderSelection(s);
  assert.ok(html.indexOf('id="sel-save"')<html.indexOf('name="note"'));
  assert.ok(html.indexOf('id="sel-save"')<html.indexOf('name="tags"'));
  assert.ok(!html.includes(s.selection.text));
  assert.ok(html.includes('Näytä koko valinta'));
  assert.ok(!html.includes('id="sel-addlink" checked'));
  assert.ok(html.includes('Backend → Omat tallennukset'));
});

test('HTML ja lähdeosoite tulostetaan turvallisesti',()=>{
  const s=state(); s.selection.text='<img src=x onerror=alert(1)>'; s.selection.title='<script>bad()</script>'; s.selection.url='javascript:alert(1)'; s.draft.note='</textarea><script>bad()</script>';
  const html=renderSelection(s);
  assert.ok(!html.includes('<script>'));
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('href="javascript:'));
  assert.ok(html.includes('&lt;img'));
  assert.equal(webAddress(s.selection.url),'');
});

test('puuttuva lupa estää tallennuksen, virhe ja luonnos näkyvät yhdessä',()=>{
  const s=state(); s.data.settings.storage='folder'; s.permission='prompt'; s.error='Yritä uudelleen'; s.draft.note='Säilyvä huomautus'; s.draft.noteOpen=true;
  const html=renderSelection(s);
  assert.match(html,/id="sel-save"[^>]*disabled/);
  assert.ok(html.includes('data-action="grant"'));
  assert.ok(html.includes('Säilyvä huomautus'));
  assert.ok(html.includes('role="alert"'));
  s.permission='missing'; assert.ok(renderSelection(s).includes('Avaa tallennusasetukset'));
});

test('kuittaus näyttää linkityksen toteutuneen seurauksen ja normalisoidut tiedot',()=>{
  const s=state(); s.saved={course:'Backend',title:'Tallennettu otsikko',note:'Huomautus',tags:['projekti'],linked:false,alreadyLinked:true};
  const html=renderSelection(s);
  for (const text of ['Valittu teksti tallennettu','Sivu on jo tämän kurssin linkeissä.','Huomautus','#projekti','Näytä tallennus','Kurssin omat tallennukset']) assert.ok(html.includes(text));
  assert.ok(!html.includes('Kumoa')); assert.ok(!html.includes('id="selection-form"'));
  s.saved.alreadyLinked=false; assert.ok(renderSelection(s).includes('Sivua ei lisätty kurssin linkkeihin.'));
  s.saved.linked=true; assert.ok(renderSelection(s).includes('Sivu lisättiin myös kurssin linkkeihin.'));
});

test('puuttuva valinta ja kurssit tarjoavat seuraavan askeleen',()=>{
  const s=state(); s.selection=null; assert.ok(renderSelection(s).includes('Valittu teksti puuttuu'));
  s.selection=state().selection; s.data.courses=[]; assert.ok(renderSelection(s).includes('data-action="import"'));
});

const source=await readFile(new URL('../background.js',import.meta.url),'utf8');
const functions=source.slice(source.indexOf('function selectionDocument('),source.indexOf('// Poistaa tallennetun tekstin'));
function backend(bookmarks=[]) {
  let data={courses:[{id:'c1',name:'Backend'}],bookmarks:structuredClone(bookmarks),savedTexts:[],viewPrefs:{}};
  let fail=false, saveFail=false, writes=[];
  const files=new Set(); // kurssin kansion tiedostot: sama nimi saa päätteen " (2)" kuten Chromessa
  const context=vm.createContext({Date,JSON,String,Array,Boolean,Error,console:{error:()=>{}},citationParts,parseTags,sourceInfo,sourceParts,sourceFrontmatter,pad2:n=>String(n).padStart(2,'0'),CLIP_DIR:'Omat tallennukset',newId:()=>`id${data.savedTexts.length}`,shorten:v=>v,loadAll:async()=>structuredClone(data),
    save:async changes=>{if(saveFail) throw new Error('tallennustila täynnä'); data={...data,...changes};},
    writeCourseText:async(_data,_course,path,body,overwrite)=>{
      if(fail) throw new Error('kirjoitusvirhe');
      let name=path; for(let n=2; !overwrite && files.has(name); n++) name=path.replace(/\.md$/,` (${n}).md`);
      files.add(name); writes.push({path:name,body,overwrite}); return name;
    },
    removeCourseText:async(_data,_course,path)=>{files.delete(path);},
    scheduleCourseContents:()=>{}});
  vm.runInContext(functions,context);
  return {run:fields=>context.saveSelection(fields),get data(){return data;},writes,files,setFail:()=>{fail=true;},setSaveFail:value=>{saveFail=value;}};
}
const fields={url:'https://example.org/article',title:' Artikkeli ',markdown:'## Valittu\n\n**Muotoilu säilyy tiedostossa**',courseId:'c1',note:'  Oma\n huomautus  ',tags:['#projekti','oma idea'],addLink:false};

test('SAMK-muotoilu säilyttää nimikirjaimet, päivämäärän ja päiväämättömän sivun hakupäivän',()=>{
  const source={authors:['Esimerkki, Aino','Toinen, Matti'],type:'news',date:'2025-03-18',title:'Uutinen',url:'https://example.org',accessed:'2026-12-05',publisher:'Lehti'};
  assert.deepEqual(citationParts(source,'8–10'),{entry:'Esimerkki, A. & Toinen, M. (18.3.2025). Uutinen. Lehti. https://example.org',inline:'(Esimerkki & Toinen, 2025, s. 8–10)'});
  assert.equal(citationParts({...source,authors:[],date:''}).entry,'Uutinen. (n.d.). Lehti. Haettu 5.12.2026 osoitteesta https://example.org');
});

test('saman julkaisun kahdesta katkelmasta saa eri tekstiviittaukset ja yhteisen lähdeluettelomerkinnän',async()=>{
  const b=backend();
  const source={authors:['Esimerkkilaitos'],title:'Ohje',type:'report',date:'2025',accessed:'2026-12-05',publisher:'',url:fields.url};
  await b.run({...fields,citation:{source,location:'8'}});
  const first=b.data.savedTexts[0];
  await b.run({...fields,citation:{id:first.publicationId,source,location:'42'}});
  assert.equal(Object.keys(b.data.publications).length,1);
  assert.equal(b.data.recentCitationId,b.data.savedTexts[1].id);
  assert.equal(b.data.savedTexts[1].excerpt,fields.markdown);
  assert.ok(b.writes[0].body.includes('(Esimerkkilaitos, 2025, s. 8)'));
  assert.ok(b.writes[1].body.includes('(Esimerkkilaitos, 2025, s. 42)'));
  for(const w of b.writes) assert.ok(w.body.includes('Esimerkkilaitos. (2025). Ohje. https://example.org/article'));
  const last=b.data.recentCitationId;
  await b.run(fields);
  assert.equal(b.data.recentCitationId,last);
});

test('oikea taustatoiminto tallentaa koko Markdownin, tagit ja huomautuksen ilman sivun linkitystä',async()=>{
  const b=backend(); const saved=await b.run(fields);
  assert.equal(b.data.bookmarks.length,0); assert.equal(b.data.savedTexts.length,1);
  assert.ok(b.writes[0].body.includes(fields.markdown));
  assert.ok(b.writes[0].body.includes('note: "Oma huomautus"'));
  assert.ok(b.writes[0].body.includes('created:')); assert.ok(b.writes[0].body.includes('time:'));
  assert.equal(b.writes[0].overwrite,false);
  assert.equal(saved.note,'Oma huomautus'); assert.equal(saved.tags.join(','),'projekti,oma-idea');
  assert.equal(saved.linked,false); assert.equal(saved.alreadyLinked,false);
});

test('valinnainen linkki lisätään kerran eikä olemassa olevan linkin huomautusta muuteta',async()=>{
  const b=backend(); assert.equal((await b.run({...fields,addLink:true})).linked,true);
  assert.equal((await b.run({...fields,addLink:true})).alreadyLinked,true); assert.equal(b.data.bookmarks.length,1);
  const c=backend([{id:'old',courseId:'c1',url:fields.url,note:'Käyttäjän oma linkkihuomautus'}]);
  const result=await c.run({...fields,addLink:true});
  assert.equal(result.linked,false); assert.equal(result.alreadyLinked,true);
  assert.equal(c.data.bookmarks[0].note,'Käyttäjän oma linkkihuomautus');
});

test('kirjoitusvirhe tai virheellinen syöte ei luo onnistunutta tallennusta tai linkkiä',async()=>{
  const b=backend(); b.setFail(); await assert.rejects(b.run({...fields,addLink:true}),/kirjoitusvirhe/);
  assert.equal(b.data.savedTexts.length,0); assert.equal(b.data.bookmarks.length,0);
  const c=backend(); await assert.rejects(c.run({...fields,url:'javascript:alert(1)'}));
  await assert.rejects(c.run({...fields,markdown:' '}));
  assert.equal(c.writes.length,0);
});

test('kurssin listaan merkinnän epäonnistuessa tiedosto poistetaan, eikä uusi yritys jätä kansioon kopiota',async()=>{
  const b=backend(); b.setSaveFail(true);
  await assert.rejects(b.run({...fields,addLink:true}),/Tekstiä ei voitu lisätä kurssin tallennuksiin \(tallennustila täynnä\)\. Yritä uudelleen\./);
  assert.equal(b.writes.length,1); assert.equal(b.files.size,0);
  b.setSaveFail(false); const saved=await b.run({...fields,addLink:true});
  assert.deepEqual([...b.files],[saved.path]); assert.doesNotMatch(saved.path,/\(2\)/);
  assert.equal(b.data.savedTexts.length,1); assert.equal(b.data.bookmarks.length,1);
});

// removeCourseText: oma kansio ja latauskansio. Latauskansiossa poistetaan vain lisäosan oma, valmis lataus
// samalla polulla, ei esim. käyttäjän itse lataamaa samannimistä tiedostoa.
const removeSource=source.slice(source.indexOf('async function removeCourseText('),source.indexOf('async function saveClip('));
async function removeIn(storage,downloads=[]) {
  const calls=[];
  const context=vm.createContext({relativeToCourse,courseFolder:()=>'Kurssikaveri/Backend',isFolderMode:s=>s.storage==='folder',
    folder:{removeFile:async path=>calls.push(['kansio',path])},
    chrome:{runtime:{id:'oma'},downloads:{search:async()=>downloads,removeFile:async id=>calls.push(['poisto',id]),erase:async query=>calls.push(['lista',query.id])}}});
  vm.runInContext(removeSource,context);
  await context.removeCourseText({settings:{storage}},{id:'c1'},'Omat tallennukset/Teksti.md');
  return calls;
}

test('juuri kirjoitettu teksti poistetaan omasta kansiosta tai latauskansiosta, vieraaseen tiedostoon ei kosketa',async()=>{
  assert.deepEqual(await removeIn('folder'),[['kansio','Kurssikaveri/Backend/Omat tallennukset/Teksti.md']]);
  const file='C:\\Users\\x\\Downloads\\Kurssikaveri\\Backend\\Omat tallennukset\\Teksti.md';
  const calls=await removeIn('downloads',[
    {id:1,byExtensionId:'muu',state:'complete',filename:file},
    {id:2,byExtensionId:'oma',state:'interrupted',filename:file},
    {id:3,byExtensionId:'oma',state:'complete',filename:file.replace('Teksti.md','Muu.md')},
    {id:4,byExtensionId:'oma',state:'complete',filename:file}
  ]);
  assert.deepEqual(calls,[['poisto',4],['lista',4]]);
  assert.deepEqual(await removeIn('downloads',[]),[]);
});

test('esikatselu katkaistaan sanan rajalta, lyhyt valinta näkyy kokonaan', () => {
  const short = 'Lyhyt valinta.';
  assert.equal(previewText(short), short);
  const words = Array.from({ length: 80 }, (_, i) => `sana${i}`).join(' ');
  const cut = previewText(words);
  assert.ok(cut.length <= 301);
  assert.ok(cut.endsWith('…'));
  assert.ok(words.startsWith(cut.slice(0, -1)));
  assert.match(cut, /sana\d+…$/);
  assert.equal(words[cut.length - 1], ' ', 'katkaisukohta on sanavälissä');
  const long = 'x'.repeat(500);
  assert.equal(previewText(long), 'x'.repeat(300) + '…');
  assert.equal(previewText('a'.repeat(250) + ', ' + 'b'.repeat(60)), 'a'.repeat(250) + '…');
});

test('lähde näkyy ylärivillä: otsikko linkkinä alkuperäiselle sivulle, ei erillistä avattavaa kohtaa', () => {
  const s = state();
  s.selection.title = 'Prismoissa hinta laski';
  s.selection.url = 'https://yle.fi/a/74-123';
  const html = renderSelection(s);
  assert.ok(!html.includes('Lähde ja osoite'));
  assert.match(html, /Valinta sivulta yle\.fi<a class="sel-title" href="https:\/\/yle\.fi\/a\/74-123" title="Prismoissa hinta laski\nhttps:\/\/yle\.fi\/a\/74-123" data-action="source">Prismoissa hinta laski<\/a>/);
  s.selection.url = 'javascript:alert(1)';
  assert.ok(!renderSelection(s).includes('href="javascript'));
});

test('tagiohje mainitsee Obsidianin vain, kun Obsidian on käytössä', () => {
  const s = state();
  assert.ok(renderSelection(s).includes('<small id="sel-tags-help">Erota pilkulla.</small>'));
  s.data.settings = { storage: 'folder', obsidian: { enabled: true } };
  assert.ok(renderSelection(s).includes('Erota pilkulla. Tagit tallentuvat Obsidianin tags-ominaisuuteen.'));
  s.data.settings.obsidian.enabled = false;
  assert.ok(!renderSelection(s).includes('Obsidianin'));
});

test('valitun tekstin tiedostoon tulevat sivun kertomat lähdetiedot ja viitattu-päivä', async () => {
  const b = backend();
  await b.run({ ...fields, meta: { authors: ['Mika Halonen', 'https://yle.fi/p/1', 'Yle'], publisher: 'Yle', published: '2026-12-05T10:30:00+02:00' } });
  const body = b.writes[0].body;
  assert.ok(body.includes('author: "Mika Halonen"'));
  assert.ok(body.includes('publisher: "Yle"'));
  assert.ok(body.includes('published: 2026-12-05'));
  assert.match(body, /Lähde: \[[^\]]+\]\(https:\/\/example\.org\/article\) · Mika Halonen · Yle · julkaistu 5\.12\.2026 · viitattu \d+\.\d+\.\d{4} klo \d+\.\d{2} · valittu teksti/);
  const c = backend(); await c.run(fields);
  assert.ok(!c.writes[0].body.includes('author:'));
  assert.ok(!c.writes[0].body.includes('published:'));
});

test('lähdetyypin puuttuessa viitettä ei muodosteta, valittuna tyyppi muuttaa päiväyksen', () => {
  const draft = { withCitation: true, refId: '', refTitle: 'Ohje', refAuthors: 'Testilaitos', refType: '', refDate: '2023-01-25',
    refAccessed: '2026-12-05', refChanging: false, refPublisher: '', refUrl: 'https://example.org', refLocation: '8', refOpen: true };
  assert.deepEqual(previewParts(draft), { inline: TYPE_MISSING, entry: TYPE_MISSING });
  const html = citationFields(draft, {});
  assert.match(html, /<option value="" disabled selected>Valitse lähdetyyppi/); // kehotetta ei voi valita uudelleen
  assert.doesNotMatch(html, /name="refLocation"|ref-preview/); // sivu ja esikatselu vasta tyypin jälkeen
  assert.ok(html.indexOf('name="refType"') < html.indexOf('Muokkaa lähdetietoja')); // tyyppi näkyy myös suljetulla osiolla
  assert.match(citationFields({ ...draft, refType: 'report' }, {}), />Sivu<input[^>]*name="refLocation"/);
  const web = citationFields({ ...draft, refType: 'web' }, {});
  assert.doesNotMatch(web, /name="refLocation"/); // verkkosivulta ei kysytä sivua
  assert.match(web, /ref-preview/);
  assert.equal(previewParts({ ...draft, refType: 'web' }).inline, '(Testilaitos, 2023)'); // aiemmin kirjoitettu sivu ei siirry
  assert.match(web, /Lisää viitteeseen hakupäivä/);
  assert.match(previewParts({ ...draft, refType: 'report' }).entry, /\(2023\)/);
  assert.match(previewParts({ ...draft, refType: 'news' }).entry, /\(25\.1\.2023\)/);
  assert.equal(previewParts({ ...draft, refType: 'report' }).inline, '(Testilaitos, 2023, s. 8)');
});

test('viitattu kohta SAMKin ohjeen 1.2 mukaan: sivu, luku tai väliotsikko kohta-sanalla', () => {
  const source = { authors: ['Testilaitos'], date: '2020', title: 'Ohje', type: 'web', publisher: '', url: 'https://example.org', accessed: '2026-12-05' };
  const at = location => citationParts(source, location).inline;
  assert.equal(at('23'), '(Testilaitos, 2020, s. 23)');
  assert.equal(at('23–25'), '(Testilaitos, 2020, s. 23–25)');
  assert.equal(at('luku 2'), '(Testilaitos, 2020, luku 2)');
  assert.equal(at('taulukko 12'), '(Testilaitos, 2020, taulukko 12)');
  assert.equal(at('Viittaamisprosessi'), '(Testilaitos, 2020, kohta Viittaamisprosessi)');
  assert.equal(at('kohta Viittaamisprosessi'), '(Testilaitos, 2020, kohta Viittaamisprosessi)');
  assert.equal(at('36:12'), '(Testilaitos, 2020, 36:12)');
  assert.equal(at(''), '(Testilaitos, 2020)');
});

// SAMKin ohje 1.4: lähdeluetteloon kaikki enintään 20 tekijää; yli 20 tekijästä 19 ensimmäistä, "..." ja viimeinen.
// Tekstiviittauksessa kolmesta tekijästä alkaen ensimmäinen ja "ym.".
test("lähdeluettelon tekijäraja menee 20 ja 21 tekijän välissä", () => {
  const people = count => Array.from({ length: count }, (_, i) => `Tekijä${i + 1}, Etu`);
  const source = { title: "Raportti", type: "report", date: "2025", accessed: "2026-12-05", changing: false, publisher: "", url: "https://example.org" };

  const twenty = citationParts({ ...source, authors: people(20) });
  assert.ok(twenty.entry.startsWith("Tekijä1, E., Tekijä2, E.,"));
  assert.ok(twenty.entry.includes("Tekijä19, E. & Tekijä20, E. (2025)."));
  assert.ok(!twenty.entry.includes("..."));
  assert.equal(twenty.inline, "(Tekijä1 ym., 2025)");

  const twentyOne = citationParts({ ...source, authors: people(21) });
  assert.ok(twentyOne.entry.includes("Tekijä19, E., ... Tekijä21, E. (2025)."));
  assert.ok(!twentyOne.entry.includes("Tekijä20"));
  assert.equal(twentyOne.inline, "(Tekijä1 ym., 2025)");

  assert.equal(citationParts({ ...source, authors: people(2) }).inline, "(Tekijä1 & Tekijä2, 2025)");
  assert.equal(citationParts({ ...source, authors: people(3) }).inline, "(Tekijä1 ym., 2025)");
});
