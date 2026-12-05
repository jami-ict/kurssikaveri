// Hiiren oikean painikkeen tekstivalinta: sama kansioilme kuin popupissa.
import { loadAll } from './shared/store.js';
import { escapeHtml, ask, openPage } from './shared/ui.js';
import { parseTags, usedTags, MAX_TAGS } from './shared/rules.js';
import * as folder from './shared/fsstore.js';
import { renderSelection, selectionText, webAddress } from './views/selectionView.js';
import { createSaveClose } from './shared/saveClose.js';
import { scanVaultTags, VAULT_TAGS_KEY, VAULT_TAGS_MAX_AGE } from './shared/vaultTags.js';

import { draftSource, draftLocation, previewParts } from './views/citationFields.js';
import { citationParts } from './shared/citation.js';

function selectPublication(id = '') {
  const meta = selection.meta || {};
  const today = new Date().toLocaleDateString('sv-SE');
  const source = data.publications?.[id];
  const authors = meta.citationAuthors?.length ? meta.citationAuthors : meta.authors || [];
  const doi = String(meta.doi || '').replace(/^https?:\/\/doi\.org\//i,'');
  const referenceUrl = /^10\.\d{4,9}\/\S+$/.test(doi) ? 'https://doi.org/'+doi : selection.url;
  Object.assign(draft, {
    refId:id, refTitle:source?.title ?? selection.title, refType:source?.type || ({NewsArticle:'news',BlogPosting:'news',Report:'report',WebPage:'web'}[meta.referenceType] || ''),
    refAuthors:source?.authors.join('\n') ?? [...new Set(authors.filter(a=>a && !/^https?:/i.test(a)))].join('\n'),
    refDate:source?.date ?? String((meta.referenceType === 'WebPage' ? meta.modified : meta.published) || '').match(/^\d{4}(?:-\d\d-\d\d)?/)?.[0] ?? '',
    refUrl:source?.url || referenceUrl, refPublisher:source?.publisher ?? meta.publisher ?? meta.site ?? '',
    refAccessed:today, refChanging:Boolean(source?.changing), refOpen:false // Muokkaa lähdetietoja kiinni; puuttuva pakollinen tieto avaa sen tallennettaessa
  });
}

const content = document.getElementById('content');
const dialog = document.getElementById('sel-preview');
const saveClose = createSaveClose(window);
document.addEventListener('pointerdown',saveClose.cancel,true);
document.addEventListener('keydown',saveClose.cancel,true);
let data, selection;
let draft = {courseId:'',note:'',tags:'',addLink:false,noteOpen:false,extrasOpen:false};
let permission='granted';
let busy='';
let error='';
let saved=null;
let vaultTags=[]; // Obsidian-holvin tagit ehdotuksiin (välimuistista, päivitetään taustalla)

function render() {
  const active=document.activeElement;
  const focusId=content.contains(active) ? active.id : '';
  const scroll=content.scrollTop;
  content.innerHTML=renderSelection({data,selection,draft,permission,busy,error,saved});
  content.scrollTop=scroll;
  updateTagHints();
  if (focusId) document.getElementById(focusId)?.focus({preventScroll:true});
}

function updateTagHints() {
  const hints=document.getElementById('sel-tag-hints');
  if (!hints) return;
  const parts=draft.tags.split(',');
  const typing=parts.at(-1).trim().replace(/^#/,'').toLowerCase();
  const chosen=new Set(parseTags(parts.slice(0,-1).join(',')).map(t=>t.toLowerCase()));
  const options=parseTags(draft.tags).length >= MAX_TAGS ? [] : usedTags(data.savedTexts,vaultTags).filter(tag=>!chosen.has(tag.toLowerCase()) && tag.toLowerCase() !== typing && tag.toLowerCase().startsWith(typing)).slice(0,12);
  hints.innerHTML=options.length ? `<span>${typing ? 'Ehdotukset:' : 'Aiemmin käytetyt:'}</span>${options.map(tag=>`<button type="button" data-action="tag" data-tag="${escapeHtml(tag)}" ${busy ? 'disabled' : ''}>#${escapeHtml(tag)}</button>`).join('')}` : '';
}

// Holvin tagit vain, kun Obsidian on käytössä ja kansioon on lupa. Välimuisti näytetään heti;
// yli tunnin vanha luetaan uudelleen taustalla. Virhe ei estä tallennusta: ehdotukset tulevat silloin omista tallennuksista.
async function loadVaultTags() {
  if (data.settings.storage !== 'folder' || !data.settings.obsidian?.enabled || permission !== 'granted') return;
  const cached=(await chrome.storage.local.get(VAULT_TAGS_KEY))[VAULT_TAGS_KEY];
  if (Array.isArray(cached?.tags)) { vaultTags=cached.tags; updateTagHints(); }
  if (cached?.scanned && Date.now()-cached.scanned < VAULT_TAGS_MAX_AGE) return;
  const tags=await scanVaultTags(await folder.getStudyRoot());
  await chrome.storage.local.set({[VAULT_TAGS_KEY]:{tags,scanned:Date.now()}});
  vaultTags=tags; updateTagHints();
}

function preview(isSaved=false) {
  saveClose.cancel();
  document.getElementById('sel-preview-title').textContent=isSaved ? 'Tallennuksen esikatselu' : 'Valitun tekstin esikatselu';
  document.getElementById('sel-preview-meta').textContent=isSaved ? `${saved.course} → Omat tallennukset · ${saved.path}` : selection.title || selection.url;
  // Tekstisisältöä, ei lähdesivun HTML:ää tai suoritettavia linkkejä.
  document.getElementById('sel-preview-body').textContent=selectionText(selection);
  dialog.showModal();
  document.getElementById('sel-preview-body').focus();
}

async function clearPendingSelection() {
  // Toiseen ikkunaan sillä välin valittu uusi teksti säilytetään.
  try {
    const {pendingSelection}=await chrome.storage.session.get('pendingSelection');
    if (pendingSelection?.time === selection.time && pendingSelection?.url === selection.url && pendingSelection?.markdown === selection.markdown) await chrome.storage.session.remove('pendingSelection');
  } catch { /* Tallennus onnistui: siivousvirhe ei saa tarjota samaa tallennusta uudelleen. */ }
}

// Leikepöydälle kirjoitetaan vain, kun ikkuna on aktiivinen. Siksi kopiointi aloitetaan jo Tallenna-painalluksesta
// eikä vasta tallennuksen jälkeen: jos käyttäjä siirtyy tallennuksen aikana Wordiin, selain hylkäisi myöhäisen kopioinnin.
function startCopy(inline) {
  const text = selectionText(selection);
  return navigator.clipboard.writeText(inline ? text + ' ' + inline : text).then(() => true, () => false);
}

async function copySavedSelection() {
  saved.copyError = !(await startCopy(saved.inline));
}

async function save() {
  if (busy || saved) return;
  saveClose.cancel();
  const citation = draft.withCitation ? {id:draft.refId,source:draftSource(draft),location:draftLocation(draft)} : null;
  const copying = startCopy(citation ? citationParts(citation.source, citation.location).inline : '');
  busy='save'; error=''; render();
  try {
    const result=await ask('saveSelection',{url:selection.url,title:selection.title,markdown:selection.markdown,courseId:draft.courseId,note:draft.note,tags:parseTags(draft.tags),addLink:draft.addLink,meta:selection.meta || null,citation});
    saved={...result,courseId:draft.courseId,copyError:!(await copying)};
    await clearPendingSelection();
    content.scrollTop=0;
  } catch (cause) {
    error=cause.message || 'Tekstin tallennus epäonnistui. Yritä uudelleen.';
    if (data.settings.storage === 'folder') permission=await folder.permissionState().catch(()=>'denied');
  } finally { busy=''; render(); }
  if (saved && !saved.copyError) saveClose.start();
  else document.getElementById('sel-error')?.focus();
}

content.addEventListener('input',event=>{
  saveClose.cancel();
  if (busy || !event.target.name) return;
  const input=event.target;
  draft[input.name]=input.type === 'checkbox' ? input.checked : input.value;
  if (input.name === 'withCitation') { render(); return; }
  if (input.name === 'refId') { selectPublication(input.value); render(); return; }
  if (input.name === 'refType') { render(); return; } // sivu/kohta ja esikatselu riippuvat tyypistä
  if (draft.withCitation && input.name.startsWith('ref')) {
    const parts = previewParts(draft);
    const preview = document.getElementById('ref-preview'), entry = document.getElementById('ref-entry');
    if (preview) preview.textContent = parts.inline;
    if (entry) entry.textContent = parts.entry;
  }
  if (input.name === 'tags') updateTagHints();
});
content.addEventListener('change',event=>{
  saveClose.cancel();
  if (busy || event.target.name !== 'courseId') return;
  draft.courseId=event.target.value;
  render();
});
content.addEventListener('toggle',event=>{ if (event.target.dataset?.detail) draft[event.target.dataset.detail]=event.target.open; },true);
content.addEventListener('invalid',event=>{const details=event.target.closest('details'); if(details) details.open=true;},true);
content.addEventListener('submit',event=>{ if (event.target.id === 'selection-form') {event.preventDefault(); save().catch(showError);} });
content.addEventListener('click',async event=>{
  const button=event.target.closest('[data-action]');
  if (!button) return;
  event.preventDefault();
  if (button.disabled) return;
  saveClose.cancel();
  try {
    switch (button.dataset.action) {
      case 'close': window.close(); break;
      case 'preview': preview(); break;
      case 'retry-copy':
        button.disabled=true;
        await copySavedSelection();
        render();
        if (!saved.copyError) saveClose.start();
        break;
      case 'saved-preview': preview(true); break;
      case 'source': if (webAddress(selection.url)) await chrome.tabs.create({url:selection.url}); break;
      case 'course': await openPage(`course-saved=${encodeURIComponent(saved.courseId)}`); break;
      case 'import': await openPage('import'); break;
      case 'settings': await openPage('settings'); break;
      case 'grant':
        if (busy) break;
        busy='permission'; render();
        try { permission=await folder.requestPermission(); error=permission === 'granted' ? '' : 'Lupaa ei annettu. Voit yrittää uudelleen; lomakkeen tiedot säilyvät.'; }
        catch (cause) { error=cause.message; }
        finally { busy=''; render(); }
        if (permission === 'granted') loadVaultTags().catch(()=>{});
        break;
      case 'tag': {
        if (busy) break;
        const kept=draft.tags.split(',').slice(0,-1).map(t=>t.trim()).filter(Boolean);
        draft.tags=[...kept,button.dataset.tag].join(', ')+', ';
        const input=document.getElementById('sel-tags'); input.value=draft.tags; input.focus(); updateTagHints(); break;
      }
    }
  } catch (cause) { error=cause.message; render(); }
});

function showError(cause) {
  saveClose.cancel();
  content.innerHTML=`<p class="pp-notice error" role="alert">${escapeHtml(cause.message || 'Tietoja ei voitu lukea.')}</p><button class="btn" data-action="close">Sulje</button>`;
}

(async()=>{
  [{pendingSelection:selection},data]=await Promise.all([chrome.storage.session.get('pendingSelection'),loadAll()]);
  if (selection) {
    draft.refLocation='';
    selectPublication();
    const match = Object.keys(data.publications || {}).find(id=>data.publications[id].url===draft.refUrl);
    if (match) selectPublication(match);
  }
  draft.courseId=(data.courses.find(c=>c.id === data.viewPrefs.bookmarkCourse) || data.courses.find(c=>c.status !== 'completed') || data.courses[0])?.id || '';
  if (data.settings.storage === 'folder') permission=await folder.permissionState().catch(()=>'denied');
  render();
  loadVaultTags().catch(()=>{});
})().catch(showError);
