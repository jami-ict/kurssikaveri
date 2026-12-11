// Aja: node --test tests/saveClose.test.mjs (ei asennettavia riippuvuuksia).
import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFile } from "node:fs/promises";
import { createSaveClose, SAVE_CLOSE_DELAY } from "../shared/saveClose.js";
import { recentCitation, citationParts } from "../shared/citation.js";
import { draftSource, draftLocation } from "../views/citationFields.js";
import { parseTags } from "../shared/rules.js";
import { courseSaveNotice } from "../shared/ui.js";

function clock() {
  let now=0, next=0, closed=0;
  const timers=new Map();
  return { setTimeout(fn,delay) { const id=++next; timers.set(id,{fn,time:now+delay}); return id; },
    clearTimeout(id) { timers.delete(id); }, close() { closed++; },
    tick(ms) { now+=ms; for(const [id,timer] of [...timers]) if(timer.time<=now) { timers.delete(id); timer.fn(); } },
    get closed() { return closed; }, get pending() { return timers.size; } };
}

test("kuittaus näkyy 1,5 sekuntia ja sulkemisen voi perua",()=>{
  const time=clock(), close=createSaveClose(time);
  close.start(); time.tick(SAVE_CLOSE_DELAY-1); assert.equal(time.closed,0);
  time.tick(1); assert.equal(time.closed,1);
  close.start(); close.cancel(); time.tick(SAVE_CLOSE_DELAY); assert.equal(time.closed,1);
  close.start(); close.start(); assert.equal(time.pending,1);
});

const sources = {
  popup: await readFile(new URL("../popup.js", import.meta.url), "utf8"),
  selection: await readFile(new URL("../selection.js", import.meta.url), "utf8")
};

// Sivun skripti ajetaan testissä ilman import-rivejä (niiden tilalle tulee sandbox) ja ilman tiedoston lopussa
// olevaa käynnistyskoodia "(async () => { … })()". Jos käynnistyskohtaa ei löydy, testi pysähtyy heti:
// muuten käynnistyskoodi ajettaisiin huomaamatta mukana.
function pageScript(kind) {
  const source = sources[kind];
  const starts = [...source.matchAll(/^\(async\s*\(\)\s*=>\s*\{/gm)];
  if (!starts.length) throw new Error(`${kind}.js: käynnistyskohtaa "(async () => {" ei löytynyt rivin alusta.`);
  return source.slice(0, starts.at(-1).index).replace(/^import\s[^;]*;[ \t]*\r?\n/gm, "");
}

function controller(kind,options={}) {
  const time=clock(), events={}, docEvents={};
  const data={settings:{storage:'folder',onboarded:true},courses:[{id:'c1',moodleId:12,name:'Backend'}],bookmarks:[],savedTexts:[],viewPrefs:{},downloads:{}};
  Object.assign(data,options.data);
  const content={innerHTML:'',scrollTop:0,contains:()=>false,querySelectorAll:()=>[],querySelector:()=>null,addEventListener:(name,fn)=>{events[name]=fn;}};
  const dialog={open:false,showModal(){this.open=true;}};
  const elements={'content':content,'sel-preview':dialog,'sel-preview-title':{},'sel-preview-meta':{},'sel-preview-body':{focus:()=>{}}};
  const context=options.context || {kind:'bookmark'};
  const sandbox=vm.createContext({recentCitation,citationParts,draftSource,draftLocation,createSaveClose,SAVE_CLOSE_DELAY,courseSaveNotice,watchVideoProgress:()=>()=>{},window:time,setTimeout:time.setTimeout,clearTimeout:time.clearTimeout,Date,parseTags,MAX_TAGS:10,usedTags:()=>[],
    document:{activeElement:null,getElementById:id=>elements[id] || null,querySelectorAll:()=>[],addEventListener:(name,fn)=>{docEvents[name]=fn;}},
    navigator:{clipboard:{writeText:async text=>{if(options.clipboardError) throw Error(); options.copied=text;}}},
    updateData:async (_,change)=>Object.assign(data,change(data)),
    save:async partial=>{if(options.saveWait) await options.saveWait; Object.assign(data,partial);},
    loadAll:async()=>data,existsMap:async()=>({}),popupContext:()=>context,renderPopup:()=>'<p>Tallennettu</p>',renderSelection:()=>'<p>Tallennettu</p>',
    escapeHtml:v=>v,cleanPageTitle:v=>v,selectionText:v=>v.text,webAddress:v=>v,openPage:async()=>{},
    folder:{permissionState:async()=>'granted'},ask:async action=>{
      if(options.fail) throw new Error('Tallennusvirhe');
      if(options.wait) await options.wait;
      return options.result || {course:'Backend',title:'Artikkeli',undoToken:'u1',path:'Omat tallennukset/Artikkeli.md'};
    },
    chrome:{scripting:{executeScript:async request=>request.files ? [{result:{title:'Sivu',markdown:'Koko sivu'}}] : []},
      storage:{onChanged:{addListener:()=>{}},session:{get:async()=>({}),remove:async()=>{}}}}
  });
  vm.runInContext(pageScript(kind), sandbox);
  if(kind==='popup') vm.runInContext(`data=fixture; tab={id:1,url:'https://example.org',title:'Artikkeli'}; context=fixtureContext; draft={url:tab.url,tabId:1,title:tab.title,courseId:'c1',note:'',clip:${Boolean(options.clip)}};`,Object.assign(sandbox,{fixture:data,fixtureContext:context}));
  else vm.runInContext("data=fixture; selection={url:'https://example.org',title:'Artikkeli',markdown:'Teksti',text:'Teksti',time:1}; draft.courseId='c1';",Object.assign(sandbox,{fixture:data}));
  return {time,dialog,api:sandbox,events,docEvents,
    run:()=>kind==='popup' ? sandbox.saveBookmark() : sandbox.save(),
    click:action=>events.click({preventDefault:()=>{},target:{closest:()=>({dataset:{action,id:data.recentCitationId},hasAttribute:()=>false})}}) };
}

test("valinnan tallennus kopioi liitettävän tekstin, ja kopioinnin voi uusia tallentamatta toiste",async()=>{
  for (const inline of ["","(Testilaitos, 2025, s. 8)"]) {
    const options={result:{course:"Testi",inline},clipboardError:true};
    const c=controller("selection",options);
    await c.run(); c.time.tick(2000);
    assert.equal(c.time.closed,0);
    assert.equal(vm.runInContext("saved.copyError",c.api),true);
    options.clipboardError=false;
    options.fail=true; // uusi tallennus epäonnistuisi
    await c.click("retry-copy");
    assert.equal(options.copied,inline ? "Teksti "+inline : "Teksti");
    c.time.tick(1500); assert.equal(c.time.closed,1);
  }
});

test("valinnan kopiointi alkaa jo Tallenna-painalluksesta, ennen kuin tallennus valmistuu",async()=>{
  // Selain hylkää leikepöydälle kirjoituksen, jos käyttäjä on tallennuksen aikana siirtynyt toiseen ikkunaan.
  let finish; const options={wait:new Promise(resolve=>{finish=resolve;})};
  const c=controller("selection",options);
  const saving=c.run();
  assert.equal(options.copied,"Teksti");
  finish(); await saving;
  assert.equal(vm.runInContext("saved.copyError",c.api),false);
});

// Ensimmäinen kopio muodostaa viitteen lomakkeen tiedoista (draftSource, draftLocation), uusintakopio taas
// taustaskriptin palauttamasta viitteestä. Siksi ensimmäisen kopion viite tarkistetaan erikseen.
// Lähdelomake täytetään sivun metatiedoista. Aiemmin tallennetun lähteen tiedot ovat etusijalla.
test("lähdelomake täytetään sivun tiedoista, ja tallennettu lähde on etusijalla", () => {
  const c = controller("selection", { data: { publications: {
    p1: { title: "Tallennettu", authors: ["Laitos"], type: "web", date: "", url: "https://example.org/t", publisher: "", changing: true }
  } } });
  c.api.meta = {
    referenceType: "NewsArticle", published: "2025-03-01T10:00:00+02:00", modified: "2025-04-01",
    citationAuthors: ["Meikäläinen, Matti", "https://example.org/profiili", "Meikäläinen, Matti"],
    doi: "https://doi.org/10.1234/abc", publisher: "", site: "Sivusto"
  };
  const form = () => JSON.parse(vm.runInContext("selection.meta = meta; JSON.stringify(draft)", c.api));

  vm.runInContext("selection.meta = meta; selectPublication()", c.api);
  const fromPage = form();
  assert.equal(fromPage.refType, "news");
  assert.equal(fromPage.refAuthors, "Meikäläinen, Matti");
  assert.equal(fromPage.refDate, "2025-03-01");
  assert.equal(fromPage.refUrl, "https://doi.org/10.1234/abc");
  assert.equal(fromPage.refPublisher, "");
  assert.equal(fromPage.refChanging, false);
  assert.match(fromPage.refAccessed, /^\d{4}-\d\d-\d\d$/);

  vm.runInContext("selectPublication('p1')", c.api);
  const stored = form();
  assert.deepEqual([stored.refId, stored.refTitle, stored.refType, stored.refAuthors, stored.refDate, stored.refUrl, stored.refChanging],
    ["p1", "Tallennettu", "web", "Laitos", "", "https://example.org/t", true]);

  // Verkkosivulle päivityspäivä; ilman DOI-tunnistetta viitteen osoite on sivun oma osoite.
  c.api.meta = { referenceType: "WebPage", published: "2020-01-01", modified: "2025-04-01", authors: ["Kirjoittaja"], site: "Sivusto" };
  vm.runInContext("selection.meta = meta; selectPublication()", c.api);
  const web = form();
  assert.deepEqual([web.refType, web.refDate, web.refUrl, web.refAuthors, web.refPublisher],
    ["web", "2025-04-01", "https://example.org", "Kirjoittaja", "Sivusto"]);
});

test("viitteellinen kopio sisältää tekstiviittauksen jo ennen kuin tallennus valmistuu", async () => {
  let finish;
  const options = { wait: new Promise(resolve => { finish = resolve; }) };
  const c = controller("selection", options);
  // Lomake: raportti, yksi yhteisötekijä ja viitattu sivu 8. draft on sivun skriptin let-muuttuja, joten se
  // täytetään sandboxin sisällä.
  c.api.fields = {
    withCitation: true, refId: "", refType: "report", refTitle: "Ohje", refAuthors: "Testilaitos",
    refDate: "2025", refPublisher: "", refUrl: "https://example.org/ohje.pdf",
    refAccessed: "2026-12-05", refChanging: false, refLocation: "8"
  };
  vm.runInContext("Object.assign(draft, fields)", c.api);
  const saving = c.run();
  assert.equal(options.copied, "Teksti (Testilaitos, 2025, s. 8)");
  finish();
  await saving;
});

test("viitteen kopiointi kuittaa vain onnistumisen ja vapauttaa määräaikakortin myös seuraavalla avauksella",async()=>{
  for (const clipboardError of [false,true]) {
    const source={authors:["Esimerkkilaitos"],date:"2025",title:"Ohje",type:"report",publisher:"",url:"https://example.org",accessed:"2026-12-05"};
    const options={clipboardError,data:{recentCitationId:"t1",publications:{p1:source},savedTexts:[{id:"t1",publicationId:"p1",saved:Date.now()}]}};
    const c=controller("popup",options);
    await c.click("copy-reference");
    assert.equal(c.api.fixture.citationCopiedId,clipboardError ? undefined : "t1");
    assert.equal(recentCitation(c.api.fixture,Date.now()),clipboardError ? c.api.fixture.savedTexts[0] : null);
    assert.equal(options.copied,clipboardError ? undefined : "Esimerkkilaitos. (2025). Ohje. https://example.org");
    assert.equal(vm.runInContext("Boolean(copiedItem)",c.api),!clipboardError);
    assert.equal(vm.runInContext("Boolean(citationError)",c.api),clipboardError);
    c.time.tick(1499);
    assert.equal(c.time.closed,0);
    c.time.tick(1);
    assert.equal(c.time.closed,clipboardError ? 0 : 1); // onnistunut kopiointi sulkee popupin kuittauksen jälkeen
    assert.equal(vm.runInContext("Boolean(copiedItem)",c.api),false);
  }
});

test("viitteen kopiointi kuitataan heti, vaikka tallennus olisi vielä kesken",async()=>{
  // Taustan tiedostokirjoitukset voivat varata tallennuksen sekunneiksi; kuittaus ei saa jäädä niiden taakse.
  const source={authors:["Esimerkkilaitos"],date:"2025",title:"Ohje",type:"report",publisher:"",url:"https://example.org",accessed:"2026-12-05"};
  let finish; const options={saveWait:new Promise(resolve=>{finish=resolve;}),data:{recentCitationId:"t1",publications:{p1:source},savedTexts:[{id:"t1",publicationId:"p1",saved:Date.now()}]}};
  const c=controller("popup",options);
  const copying=c.click("copy-reference");
  for (let i=0;i<5;i++) await Promise.resolve();
  assert.equal(vm.runInContext("Boolean(copiedItem)",c.api),true);
  assert.equal(options.copied,"Esimerkkilaitos. (2025). Ohje. https://example.org");
  finish(); await copying;
  assert.equal(recentCitation(c.api.fixture,Date.now()),null);
  c.api.fixture.recentCitationId="t2"; c.api.fixture.savedTexts.push({id:"t2",publicationId:"p1",saved:Date.now()});
  assert.equal(recentCitation(c.api.fixture,Date.now())?.id,"t2");
});

test("linkin, koko sivun ja tekstivalinnan tallennus sulkee vasta kuittauksen jälkeen",async()=>{
  for(const [kind,options] of [['popup',{}],['popup',{clip:true,result:{course:'Backend',clip:{path:'Sivu.md'}}}],['selection',{}]]) {
    const c=controller(kind,options); await c.run();
    assert.equal(c.time.closed,0); c.time.tick(1499); assert.equal(c.time.closed,0);
    c.time.tick(1); assert.equal(c.time.closed,1);
  }
});

test("sulkemista ei aloiteta kesken tallennuksen",async()=>{
  for(const kind of ['popup','selection']) {
    let finish; const wait=new Promise(resolve=>{finish=resolve;});
    const c=controller(kind,{wait}); const saving=c.run();
    await Promise.resolve(); c.time.tick(10000); assert.equal(c.time.closed,0);
    finish(); await saving; c.time.tick(1500); assert.equal(c.time.closed,1);
  }
});

test("epäonnistunut tekstitallennus kertoo, että teksti on jo leikepöydällä", async () => {
  for (const clipboardError of [false, true]) {
    const c = controller("selection", { fail: true, clipboardError });
    await c.run();
    const error = vm.runInContext("error", c.api);
    assert.match(error, /^Tallennusvirhe/);
    assert.equal(error.endsWith(" Teksti kopioitiin leikepöydälle."), !clipboardError);
  }
});

test("virhe tai osittainen sivutallennus jää näkyviin",async()=>{
  for(const [kind,options] of [['popup',{fail:true}],['selection',{fail:true}],['popup',{result:{course:'Backend',clip:{error:'Teksti jäi tallentamatta'}}}]]) {
    const c=controller(kind,options); await c.run(); c.time.tick(10000); assert.equal(c.time.closed,0);
  }
});

test("PDF ja kurssitallennus sulkeutuvat, mutta lupaodotus ja osittainen virhe eivät",async()=>{
  const cases=[
    [{kind:'pdf'},{path:'Ohje.pdf'},true],
    [{kind:'pdf'},{pending:true},false],
    [{kind:'course',course:{moodleId:12}},{done:2,total:2,waiting:0,failed:[]},true],
    [{kind:'course',course:{moodleId:12}},{done:1,total:2,waiting:0,failed:[{name:'Ohje.pdf',where:'Luennot',reason:'Yhteys katkesi'}]},false],
    [{kind:'course',course:{moodleId:12}},{done:0,total:0,waiting:1,failed:[]},false]
  ];
  for(const [context,result,shouldClose] of cases) {
    const c=controller('popup',{context,result}); await c.api.saveFiles(); c.time.tick(1500);
    assert.equal(c.time.closed,shouldClose ? 1 : 0);
  }
});

test("taustapäivitys ei aloita kuittausaikaa uudelleen",async()=>{
  const c=controller('popup'); await c.run(); c.time.tick(1000);
  await c.api.render(); c.time.tick(500); assert.equal(c.time.closed,1);
});

test("näppäin tai hiiren painallus keskeyttää automaattisen sulkemisen",async()=>{
  for(const kind of ['popup','selection']) for(const action of ['pointerdown','keydown']) {
    const c=controller(kind); await c.run(); c.docEvents[action](); c.time.tick(10000); assert.equal(c.time.closed,0);
  }
});

test("huomautuksen muokkaus ja tallennuksen esikatselu pitävät ikkunan auki",async()=>{
  const p=controller('popup'); await p.run(); await p.click('edit'); p.time.tick(10000); assert.equal(p.time.closed,0);
  const s=controller('selection'); await s.run(); await s.click('saved-preview'); s.time.tick(10000);
  assert.equal(s.time.closed,0); assert.equal(s.dialog.open,true);
});
