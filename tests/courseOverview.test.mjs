import test from "node:test";
import assert from "node:assert/strict";
import { meetingService, parseCoursePage } from "../shared/coursePage.js";
import { deadlineSnapshot, changeText, meetingRooms, courseTasks } from "../shared/courseOverview.js";
import { render as courseList } from "../views/coursesView.js";
import { contentsMarkdown } from "../shared/contents.js";
import { DEFAULT_SETTINGS } from "../shared/store.js";

const base = "https://moodle.example.org";
const room = "https://hill.webex.com/meet/teacher";
const page = base+"/course/view.php?id=12";
const course = {id:"c", moodleId:12, name:"Työyhteisöosaaminen",status:"active"};

test("pitkän General-yhteenvedon HILL-linkki löytyy hausta sekä kurssitiedostosta", () => {
  const sentence = "Aloitusluento ma 5.10. klo 17.00 Hillissä";
  const anchor = {getAttribute:()=>room,closest:s=>s==="li.activity" ? null : {textContent:sentence}};
  const section = {id:"section-0",getAttribute:()=>0,querySelectorAll:s=>s==="a[href]" ? [anchor] : []};
  const doc = {body:{className:"course-12"},title:course.name,querySelector:()=>null,
    querySelectorAll:s=>s.startsWith("li.section") ? [section] : []};
  const parsed = parseCoursePage(doc,{url:page,moodle:base});
  const sectionInfo = parsed.sections[0];
  const content = {sections:{General:sectionInfo,Luennot:{items:[],meetings:[{...sectionInfo.meetings[0],text:"Ohjaustunti"}]}}};
  const rooms = meetingRooms(content);
  assert.equal(rooms.length,1);
  assert.equal(rooms[0].mentions.length,2);
  assert.equal(rooms[0].mentions[0].source,page+"#section-0");
  assert.match(contentsMarkdown(course,content,{},base),/Etäluentolinkit[\s\S]*Aloitusluento/);
  const data = {settings:DEFAULT_SETTINGS, courses:[course], courseContent:{12:content}, contentsMeta:{},
    deadlines:{items:[]},downloads:{},bookmarks:[],savedTexts:[],viewPrefs:{}};
  for (const search of ["HILL","Webex","aloitusluento"]) {
    const html = courseList({data,exists:{},state:{search}});
    assert.ok(html.includes(room) && html.includes(sentence),search);
  }
  assert.equal(meetingService("https://webex.com.example.org/meet/test"),"");
});

test("vain tunnistettu tapahtuma muuttuu ja muutos kestää seuraavan päivityksen",()=>{
  const now=1000, d={id:"a",moodleId:12,cmid:4,eventtype:"due",time:50000};
  const first=deadlineSnapshot([d],[],now);
  assert.equal(first[0].change,undefined);
  const earlier={...d,id:"b",time:38000};
  const moved=deadlineSnapshot([earlier],first,now+1);
  assert.equal(moved[0].change.from,d.time);
  assert.match(changeText(moved[0],now+1),/Aikaistui/);
  assert.deepEqual(deadlineSnapshot([earlier],moved,now+2),moved);
  assert.deepEqual(deadlineSnapshot([],moved,now+2),[]);
  assert.equal(deadlineSnapshot([{...earlier,eventtype:"close"}],first,now)[0].change,undefined);
  assert.equal(deadlineSnapshot([earlier],[...first,{...d,id:"c"}],now)[0].change,undefined);
});

test("määräajaton tehtävä näkyy ja tuntematon tila säilyy erillisenä",()=>{
  const content={sections:{General:{items:[1,2,3].map(cmid=>({cmid,name:"T"+cmid,kind:"assignment",moodleUrl:page}))}}};
  const tasks=courseTasks(content,[{cmid:3,module:"assign",submitted:true}],{1:{status:"draft",checked:100}});
  assert.deepEqual(tasks.map(t=>t.status),["draft",undefined,"submitted"]);
  assert.equal(tasks[0].checked,100);
});

test("osioiden ulkopuolinen kokouslinkki liitetään avoimeen osioon", () => {
  const sentence = "Aloitusluento ma 5.10. klo 17.00 Hillissä";
  const anchor = {getAttribute:()=>room,closest:s=>s==="li.activity" ? null : {textContent:sentence}};
  const section = {id:"section-0",getAttribute:()=>0,querySelectorAll:()=>[]};
  const region = {querySelectorAll:s=>s==="a[href]" ? [anchor] : []};
  const doc = {body:{className:"course-12"},title:course.name,querySelector:s=>s==="#region-main" ? region : null,
    querySelectorAll:s=>s.startsWith("li.section") ? [section] : []};
  const parsed = parseCoursePage(doc,{url:page,moodle:base});
  assert.equal(parsed.sections[0].meetings.length,1);
  assert.equal(parsed.sections[0].meetings[0].text,sentence);
  assert.equal(meetingRooms({sections:{General:parsed.sections[0]}}).length,1);
});

test("kurssisivun Kesken-suodattimessa on tilojen tarkistuspainike", async () => {
  const { render } = await import("../views/courseView.js");
  const content = {sections:{General:{order:0,items:[{cmid:1,name:"T1",kind:"assignment",moodleUrl:page}]}}};
  const data = {settings:DEFAULT_SETTINGS, courses:[course], courseContent:{12:content}, contentsMeta:{}, moodleMap:{12:"c"},
    deadlines:{items:[],observations:{}}, downloads:{}, bookmarks:[], savedTexts:[], viewPrefs:{}, ownEntries:[]};
  const html = render({data, exists:{}, state:{courseId:"c", itemFilter:"unfinished"}, now:Date.now()});
  assert.ok(html.includes('data-action="check-tasks"'));
  assert.ok(html.includes("Tila ei tiedossa (1)"));
  assert.ok(html.includes("Palauttamatta olevat tehtävät kurssisivulta, myös myöhästyneet ja ne, joilla ei ole määräaikaa."));
});

test("Määräajat-listan alateksti kertoo lähteen ja eron Kesken-listaan", async () => {
  const { render } = await import("../views/courseView.js");
  const content = {sections:{General:{order:0,items:[]}}};
  const time = Date.now() + 5 * 24 * 3600 * 1000;
  const data = {settings:DEFAULT_SETTINGS, courses:[course], courseContent:{12:content}, contentsMeta:{}, moodleMap:{12:"c"},
    deadlines:{items:[{id:1,moodleId:12,cmid:1,module:"assign",eventtype:"due",name:"T1",time,url:page}],observations:{}},
    downloads:{}, bookmarks:[], savedTexts:[], viewPrefs:{}, ownEntries:[]};
  const html = render({data, exists:{}, state:{courseId:"c", itemFilter:"all"}, now:Date.now()});
  assert.ok(html.includes("Tulevat määräajat Moodlen kalenterista, myös jo palautetut."));
  assert.ok(!html.includes("Palauttamatta olevat tehtävät kurssisivulta"), "Kesken-teksti vain Kesken-suodattimessa");
});

test("palautuksen tila: tilaluokka, aloittamaton palautus ja ei palautustaulukkoa", async () => {
  const { submissionStatusOf } = await import("../shared/courseOverview.js");
  assert.equal(submissionStatusOf('<table class="generaltable submissionstatustable"><tr><td class="submissionstatussubmitted cell c1">Lähetetty</td></tr></table>'), "submitted");
  assert.equal(submissionStatusOf('<td class="submissionstatusdraft">Luonnos</td>'), "draft");
  // SAMK Moodle 5: "No submissions have been made yet" ilman tilaluokkaa
  assert.equal(submissionStatusOf('<table class="generaltable submissionstatustable"><tr><th>Submission status</th><td>No submissions have been made yet</td></tr></table>'), "new");
  assert.equal(submissionStatusOf('<div class="activity-description">Ei palautusta Moodleen</div>'), null);
});

test("tehtävän määräaika tulee Aikajanalta ja tehtävät järjestyvät sen mukaan", () => {
  const content={sections:{General:{items:[1,2,3].map(cmid=>({cmid,name:"T"+cmid,kind:"assignment",moodleUrl:page}))}}};
  const deadlines=[{cmid:3,module:"assign",eventtype:"due",time:5000},{cmid:2,module:"assign",eventtype:"due",time:9000},{cmid:2,module:"assign",eventtype:"open",time:100}];
  const tasks=courseTasks(content,deadlines,{1:{status:"new",checked:42}});
  assert.deepEqual(tasks.map(t=>[t.cmid,t.due]),[[3,5000],[2,9000],[1,undefined]]);
  assert.equal(tasks[2].checked,42);
});
