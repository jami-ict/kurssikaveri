// Aja: node --test tests/popup.test.mjs (ei riippuvuuksia).
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { DEFAULT_SETTINGS, loadAll, saveSettings } from "../shared/store.js";
import { backupObject, parseBackup, restoreChanges, restoreMessage } from "../shared/backup.js";
import { popupContext, renderPopup, moreDeadlinesText } from "../views/popupView.js";
import { recentCitation } from "../shared/citation.js";
import { eventTimeText } from "../shared/agenda.js";

const now=new Date(2026,10,21,12).getTime();
function fixture() {
  const data={settings:{...DEFAULT_SETTINGS,onboarded:true},courses:[{id:"c1",moodleId:12,name:"UI-kurssi",status:"active",color:1}],downloads:{},courseContent:{},moodleMap:{},pageCourses:{},savedTexts:[],bookmarks:[],viewPrefs:{},deadlines:{items:[{id:1,moodleId:12,name:"Moodlen palautus",time:now+86400000,url:"https://moodle5.samk.fi/mod/assign/view.php?id=2"}],fetched:now-3600000},ownEntries:[{id:"own1",title:"Oma raportti",date:"2026-11-23",time:"14:00",courseId:"c1",type:"deadline"}],calendarPrefs:{}};
  const tab={id:1,url:"https://example.org/article",title:"Artikkeli"};
  return {data,tab,context:popupContext(data,tab),exists:{},permission:"granted",now,draft:{url:tab.url,title:tab.title,courseId:"c1",note:"",clip:false},busy:"",refreshing:false};
}

test("viitekortti korvaa määräajan molemmissa järjestyksissä ja säilyttää pysyvän tallennuksen",()=>{
  const state=fixture();
  const data=state.data;
  data.publications={p:{title:"Ohje",authors:["Esimerkkilaitos"],date:"2025",publisher:"",url:"https://example.org",accessed:"2026-12-05"}};
  data.savedTexts=[{id:"t",courseId:"c1",publicationId:"p",saved:now,path:"ohje.md"}];
  data.recentCitationId="t";
  for (const first of ["deadline","save"]) {
    data.settings.popupFirst=first;
    state.citationItem=recentCitation(data,now+299999);
    const html=renderPopup(state);
    assert.ok(html.includes("Kopioi lähdeluettelomerkintä") && !html.includes("Seuraava määräaika"));
    assert.equal(html.indexOf('id="pp-save"') < html.indexOf('id="pp-next"'),first==="save");
    assert.match(html,/course-saved=c1&amp;text=t/);
    state.citationItem=recentCitation(data,now+300000);
    assert.match(renderPopup(state),/Seuraava määräaika/);
  }
  const recovered=restoreChanges(parseBackup(JSON.stringify(backupObject(data,"test"))),data.settings);
  assert.deepEqual(recovered.publications,data.publications);
  assert.deepEqual(recovered.savedTexts,data.savedTexts);
  assert.equal(recentCitation(recovered,now),null);
});

test("vanha asennus saa määräaika ensin -oletuksen; asetus säilyy tallennuksessa ja varmuuskopiossa",async()=>{
  let stored={settings:{onboarded:true,theme:"dark"}};
  globalThis.chrome={storage:{local:{get:async keys=>typeof keys==="string" ? {[keys]:stored[keys]} : structuredClone(stored),set:async changes=>{stored={...stored,...changes};}}}};
  Object.defineProperty(globalThis,"navigator",{value:{locks:{request:async(name,task)=>task()}},configurable:true});
  assert.equal((await loadAll()).settings.popupFirst,"deadline");
  await saveSettings({popupFirst:"save"});
  const data=await loadAll();
  assert.equal(data.settings.popupFirst,"save");
  assert.equal(data.settings.theme,"dark");
  const backup=parseBackup(JSON.stringify(backupObject(data,"test-owner")));
  assert.equal(restoreChanges(backup,DEFAULT_SETTINGS).settings.popupFirst,"save");
});

test("järjestys vaihtuu muuttamatta määräaika- ja tallennussisältöä",()=>{
  const state=fixture();
  const first=renderPopup(state);
  assert.ok(first.indexOf('id="pp-next"')<first.indexOf('id="pp-save"'));
  state.data.settings.popupFirst="save";
  const second=renderPopup(state);
  assert.ok(second.indexOf('id="pp-save"')<second.indexOf('id="pp-next"'));
  for(const text of ["Moodlen palautus","+1 muu määräaika 7 päivän sisällä","Tallenna sivu"]) {
    assert.ok(first.includes(text)); assert.ok(second.includes(text));
  }
  assert.ok(!first.includes("Tallenna sivun linkki")); // otsikko kattaa myös koko sivun tekstin
  state.data.settings.popupFirst="unknown";
  assert.equal(renderPopup(state),first);
});

test("omat määräajat, kellonajaton määräaika, palautetut ja avautumisajat",()=>{
  const state=fixture();
  state.data.ownEntries[0].time="";
  state.data.ownEntries[0].date="2026-11-21";
  state.data.deadlines.items.push({id:2,moodleId:12,name:"Palautettu",time:now+1000,submitted:true},{id:3,name:"Avautuva tentti",time:now+2000,eventtype:"open"});
  const html=renderPopup(state);
  assert.ok(html.includes("päivän loppuun"));
  assert.ok(!html.includes("koko päivä"));
  assert.ok(html.includes("calendar=2026-11-21"));
  assert.ok(html.includes('class="pp-event-title"'));
  assert.ok(!html.includes("Palautettu"));
  assert.ok(!html.includes("Avautuva tentti"));
});

test("vanhat määräajat ja oma merkintä säilyvät näkyvissä hakuvirheessä",()=>{
  const state=fixture(); state.data.deadlines.error="login";
  const html=renderPopup(state);
  assert.ok(html.includes("Kirjaudu Moodleen"));
  assert.ok(html.includes("Viimeisin haku"));
  assert.ok(html.includes("Moodlen palautus"));
  assert.ok(html.includes("+1 muu määräaika 7 päivän sisällä")); // oma merkintä mukana yhteenvedossa
});

test("Moodle-kurssi, PDF, samanniminen vieras palvelin ja selaimen oma sivu",()=>{
  const {data}=fixture();
  assert.equal(popupContext(data,{url:"https://moodle5.samk.fi/course/view.php?id=12"}).course.id,"c1");
  assert.equal(popupContext(data,{url:"https://moodle5.samk.fi/course/view.php?id=13"}).kind,"none");
  assert.equal(popupContext(data,{url:"https://moodle5.samk.fi/pluginfile.php/2/test.pdf"}).kind,"pdf");
  assert.equal(popupContext(data,{url:"https://moodle5.samk.fi/pluginfile.php/2/kuva.png"}).pdf,false);
  assert.equal(popupContext(data,{url:"https://moodle5.samk.fi.example.org/course/view.php?id=12"}).kind,"bookmark");
  assert.equal(popupContext(data,{url:"chrome://settings"}).kind,"none");
});

test("puuttuva kansiolupa ei piilota hakuvirhettä; PDF-tallennus estyy",()=>{
  const state=fixture();
  state.data.settings.storage="folder"; state.permission="prompt";
  state.data.deadlines.error="offline";
  state.context={kind:"pdf",name:"Ohje.pdf"};
  const html=renderPopup(state);
  assert.ok(html.includes("Anna tallennuslupa"));
  assert.ok(html.includes("Tarkistus jäi kesken"));
  assert.match(html,/data-action="save-tab" disabled/);
});

test("Moodle-tiedoston kohdekurssi näkyy ennen tallennusta; epävarman kurssin voi vaihtaa",()=>{
  const state=fixture();
  state.data.moodleMap={12:"c1",14:"c2"};
  state.data.courses.push({id:"c2",moodleId:14,name:"Teollinen internet",status:"active",color:2},{id:"c3",name:"Ilman Moodlea",status:"active",color:3});
  state.context={kind:"pdf",name:"Ohje.pdf",pdf:true};
  // Kohdetta haetaan vielä: tallennus odottaa
  let html=renderPopup(state);
  assert.ok(html.includes("Tunnistetaan kurssia"));
  assert.match(html,/data-action="save-tab" disabled/);
  // Kurssin sisällöstä löytynyt tiedosto: kurssi tekstinä, ei valintaa
  state.fileTarget={basis:"activity",courseId:"c2"};
  html=renderPopup(state);
  assert.ok(html.includes("Tallennetaan kurssille: <strong>Teollinen internet</strong>"));
  assert.ok(!html.includes('id="pdf-course"'));
  assert.doesNotMatch(html,/data-action="save-tab" disabled/);
  // Viimeksi avatusta kurssista päätelty: valinta ja ohje; vain Moodle-kurssit kelpaavat
  state.fileTarget={basis:"recent",courseId:"c1"};
  html=renderPopup(state);
  assert.ok(html.includes('id="pdf-course"'));
  assert.ok(html.includes("päätelty viimeksi avaamastasi"));
  assert.match(html,/<option value="c1" selected>UI-kurssi/);
  assert.ok(!html.includes("Ilman Moodlea"));
  assert.doesNotMatch(html,/data-action="save-tab" disabled/);
  // Tunnistamaton: tallennus vasta, kun kurssi on valittu
  state.fileTarget={basis:null,courseId:null};
  html=renderPopup(state);
  assert.ok(html.includes("Kurssia ei tunnistettu"));
  assert.match(html,/data-action="save-tab" disabled/);
});

test("kurssin tallennuspainike kertoo videoista kuten Moodle-palkki",()=>{
  const state=fixture();
  state.data.moodleMap={12:"c1"};
  state.data.courseContent[12]={tabs:["Alku"],sections:{Alku:{order:0,items:[
    {cmid:20,kind:"file",icon:"video",name:"Tallenne"},{cmid:21,kind:"file",icon:"pdf",name:"Kalvot"},
    {cmid:22,kind:"folder",name:"Videot",files:[{name:"Osa 1.mp4",subpath:""},{name:"Ohje.pdf",subpath:""}]}
  ]}}};
  state.context={kind:"course",course:state.data.courses[0]};
  assert.ok(renderPopup(state).includes("Tallenna kurssin tiedostot koneelle (4, joista 2 videota)"));
});

test("HTML-merkinnät ja vaarallinen tehtäväosoite eivät päädy suoritettaviksi",()=>{
  const state=fixture();
  state.draft.title='<img src=x onerror="alert(1)">';
  state.data.deadlines.items[0].url="javascript:alert(1)";
  const html=renderPopup(state);
  assert.ok(!html.includes("<img src=x"));
  assert.ok(html.includes("&lt;img"));
  assert.ok(!html.includes('href="javascript:'));
});

test("tyhjä tila ja käyttöönotto antavat toimivan seuraavan askeleen",()=>{
  const state=fixture(); state.data.deadlines.items=[]; state.data.ownEntries=[];
  assert.ok(renderPopup(state).includes("Ei tiedossa olevia määräaikoja"));
  state.data.courses=[]; assert.ok(renderPopup(state).includes('data-go="import"'));
  state.data.settings.onboarded=false; assert.ok(renderPopup(state).includes('data-action="onboarding"'));
});

// Ajetaan taustaskriptin oikeat linkki- ja kumoamisfunktiot eristetyssä muistissa.
// Verkkokutsut ja tiedostot eivät kuulu tähän testiin.
async function bookmarkBackend() {
  const source=await readFile(new URL("../background.js",import.meta.url),"utf8");
  const code=source.slice(source.indexOf("async function addBookmark("),source.indexOf("// ---------- Valitun tekstin tallennus"));
  let data=fixture().data,session={},counter=0;
  const sandbox={structuredClone,Date,JSON,Error,loadAll:async()=>structuredClone(data),save:async change=>{data={...data,...structuredClone(change)};},newId:prefix=>prefix+(++counter),scheduleCourseContents:()=>{},saveClip:async(data,course,bookmark)=>{bookmark.clipPath="Omat tallennukset/sivu.md";return {path:bookmark.clipPath};},chrome:{storage:{session:{get:async()=>structuredClone(session),set:async change=>{session={...session,...structuredClone(change)};}}}}};
  vm.createContext(sandbox); vm.runInContext(code,sandbox);
  return {add:fields=>sandbox.addBookmark({url:"https://example.org/article",title:"Otsikko",courseId:"c1",note:"",...fields}),undo:token=>sandbox.undoBookmark({token}),data:()=>data,session:()=>session};
}

test("kumoaminen poistaa uuden linkin ja palauttaa muokatun huomautuksen",async()=>{
  const backend=await bookmarkBackend();
  const first=await backend.add({note:"Alkuperäinen"});
  const second=await backend.add({note:"Uusi"});
  await backend.undo(second.undoToken);
  assert.equal(backend.data().bookmarks[0].note,"Alkuperäinen");
  await backend.undo(first.undoToken);
  assert.equal(backend.data().bookmarks.length,0);
});

test("rinnakkainen linkin muutos ja vanhentunut tunniste estävät kumoamisen",async()=>{
  const backend=await bookmarkBackend();
  const saved=await backend.add({});
  backend.data().bookmarks[0].note="Toisessa näkymässä muokattu";
  await assert.rejects(backend.undo(saved.undoToken),/muuttui toisessa/);
  const latest=await backend.add({});
  backend.session().popupBookmarkUndo.find(item=>item.token===latest.undoToken).expires=0;
  await assert.rejects(backend.undo(latest.undoToken),/Kumoamisaika/);
});

test("linkin muokkauksen kumoaminen säilyttää tallennetun tekstin metatiedot",async()=>{
  const backend=await bookmarkBackend();
  await backend.add({note:"Ennen"});
  const saved=await backend.add({note:"Jälkeen",clip:{markdown:"Sivun teksti"}});
  await backend.undo(saved.undoToken);
  assert.equal(backend.data().bookmarks[0].note,"Ennen");
  assert.equal(backend.data().bookmarks[0].clipPath,"Omat tallennukset/sivu.md");
});

test("määräaikakortissa tehtävän nimi ensin ja kellonaika vain kerran",()=>{
  const state=fixture();
  const html=renderPopup(state);
  const card=html.slice(html.indexOf('class="pp-nearest"'));
  const nearest=card.slice(0,card.indexOf("</div>"));
  assert.ok(nearest.indexOf("pp-event-title") < nearest.indexOf("pp-date"));
  assert.equal((nearest.match(/klo \d/g) || []).length,1);
  assert.match(nearest,/pp-relative[^>]*>[A-ZÄÖ]/);
});

test("yhteinen kellonaikateksti: klo, päivän loppuun, koko päivä",()=>{
  const t=new Date(2026,11,8,9,5).getTime();
  assert.equal(eventTimeText({allDay:false,time:t,type:"deadline"}),"klo 9.05");
  assert.equal(eventTimeText({allDay:true,time:t,type:"deadline"}),"päivän loppuun");
  assert.equal(eventTimeText({allDay:true,time:t,type:"other"}),"koko päivä");
});

test("kurssiton oma määräaika näkyy nimellä Ei liity kurssiin",()=>{
  const state=fixture();
  state.data.deadlines.items=[];
  state.data.ownEntries[0].courseId="";
  const html=renderPopup(state);
  assert.ok(html.includes("Ei liity kurssiin"));
  assert.ok(!html.includes("Oma merkintä"));
});

test("muut määräajat yhtenä rivinä: sama päivä nimeltä, muuten viikon määrä",()=>{
  const day=new Date(2026,11,13,23,59).getTime();
  const e=(title,time)=>({title,time});
  assert.equal(moreDeadlinesText([]),"");
  assert.equal(moreDeadlinesText([e("A",day)]),"");
  assert.equal(moreDeadlinesText([e("PelaajaAPIn palautus",day),e("AnturiAPIn palautus",day),e("C",day+3*86400000)]),"Samana päivänä myös: AnturiAPIn palautus");
  assert.equal(moreDeadlinesText([e("A",day),e("B",day-3600000),e("C",day)]),"Samana päivänä myös: B ja 1 muu");
  assert.equal(moreDeadlinesText([e("A",day),e("B",day),e("C",day),e("D",day)]),"Samana päivänä myös: B ja 2 muuta");
  assert.equal(moreDeadlinesText([e("A",day),e("B",day+86400000),e("C",day+6*86400000),e("D",day+8*86400000)]),"+2 muuta määräaikaa 7 päivän sisällä");
  assert.equal(moreDeadlinesText([e("A",day),e("B",day+86400000)]),"+1 muu määräaika 7 päivän sisällä");
  assert.equal(moreDeadlinesText([e("A",day),e("B",day+10*86400000)]),"");
});

test("popupissa ei ole erillistä Muut määräajat -korttia",()=>{
  const html=renderPopup(fixture());
  assert.ok(!html.includes("Muut määräajat"));
  assert.ok(html.includes("pp-more"));
  assert.ok(html.includes("calendar"));
});

test("ilman opintokansion lupaa popup ei sano kurssin tiedostoja varmasti tallessa oleviksi",()=>{
  const state=fixture();
  state.data.settings.storage="folder"; state.permission="prompt";
  state.data.courseContent[12]={tabs:["Alku"],sections:{Alku:{order:0,items:[{cmid:10,kind:"file",name:"Luento"}]}}};
  state.data.downloads={d1:{id:"d1",courseId:"c1",moodleId:12,fileKey:"10",status:"filed",state:"complete",stored:"folder",path:"UI-kurssi/Alku/Luento.pdf"}};
  state.context=popupContext(state.data,{url:"https://moodle5.samk.fi/course/view.php?id=12"});
  state.exists={folderFiles:null,unverified:true};
  let html=renderPopup(state);
  assert.ok(html.includes("Anna tallennuslupa"));
  assert.ok(html.includes("Kurssin tiedostot on tallennettu aiemmin"));
  assert.ok(!html.includes("Kaikki tunnetut tiedostot ovat tallessa."));
  state.permission="granted"; state.exists={folderFiles:{"UI-kurssi/Alku/Luento.pdf":true},unverified:false};
  html=renderPopup(state);
  assert.ok(html.includes("Kaikki tunnetut tiedostot ovat tallessa."));
});

test("Vaatii huomiota kertoo Moodlessa näkymästä poistetusta kurssista, kunnes ehdotukseen on vastattu",()=>{
  const state=fixture();
  state.data.courses[0].moodleHidden=true;
  assert.match(renderPopup(state),/UI-kurssi: poistettu näkymästä Moodlessa\./);
  state.data.courses[0].hiddenHandled=true;
  assert.doesNotMatch(renderPopup(state),/näkymästä Moodlessa/);
});

test("palautuksen ilmoitus kertoo palautetut tiedot ja seuraavan askeleen",()=>{
  assert.equal(restoreMessage(5,1),"Tiedot palautettiin varmuuskopiosta: 5 kurssia ja 1 oma merkintä. Paina Etsi tiedostot Moodlesta, niin Kurssikaveri hakee kurssien tiedostoluettelot ja tarkistaa, mitkä tiedostot ovat jo kansiossasi.");
  assert.match(restoreMessage(1,0),/^Tiedot palautettiin varmuuskopiosta: 1 kurssi\. Paina/);
});
