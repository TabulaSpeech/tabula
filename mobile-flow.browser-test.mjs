// Speech focus through the real built app, with local synthetic rounds and no provider calls.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createRequire } from 'node:module';
import { build } from './build-app.mjs';
import { serve } from './events/tools/serve.mjs';
import { answerAccount, debateRecord } from './test-caps.mjs';
const { chromium } = createRequire(import.meta.url)('playwright');
let temp, server, browser;
before(async () => { temp = mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'mobile-flow-test-')); server = await serve(build(join(temp,'app'))); browser = await chromium.launch(); });
after(async () => { await browser?.close(); await server?.close(); if (temp) rmSync(temp,{recursive:true,force:true}); });
async function pageFor(fn, size = { width:390,height:844 }, more = {}) {
  const context = await browser.newContext({ viewport:size, isMobile:true, hasTouch:true, ...more });
  // CHANGED: the AI tools switch starts off and hides Transcribe and the transcript; these checks use them, so it is on.
  // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
  // dialog covers the page under test (was: no aiToolsNote).
  await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown',aiTools:true})); });
  await answerAccount(context, debateRecord()); // CHANGED: AI is off unless the server allows it, so it does here (was: no server)
  const page = await context.newPage(), errors=[];
  page.on('pageerror',e => { errors.push(e.message); console.error(e.stack); });
  page.setDefaultTimeout(10000);
  try { await page.goto(server.url); await page.evaluate(() => acctBoot); await page.locator('#start-flow').click(); await page.evaluate(() => { document.querySelector('#rec-on').checked=false; }); await fn(page,context); assert.deepEqual(errors,[]); }
  finally { await context.close(); }
}
async function sample(page, format='policy-hs', firstSide='aff') {
  return page.evaluate(({format,firstSide}) => {
    R=freshRound(undefined,L.getFormat(format)); R.firstSide=firstSide; R.started=true;
    const A=L.atomicFlow,f=A.migrate(R),g=f.sheets[0].groups[0],speeches=FMT().flowSpeeches;
    const source=A.addItem(f,g,speeches[0],{title:'Transit access lowers household costs',author:'Rivera',date:'2025',notes:'Original evidence notes'},{source:'document'}); A.setStatus(source,'read'); source.spoken=12;
    const second=A.addItem(f,g,speeches[0],{title:'Access matters more than ridership'}); A.setStatus(second,'read'); second.spoken=25;
    const reply=A.addItem(f,g,speeches[1],{title:'The plan misses outer suburbs',notes:'A coverage response'}); A.setLinks(f,reply,[source.id,second.id],FMT());
    const imported=A.addItem(f,g,speeches[1],{title:'Weekend service reaches shift workers',author:'Chen',date:'2024'},{source:'document'});
    save();renderFlow();renderSpeeches();renderClock();renderPrep();
    return {source:source.id,second:second.id,reply:reply.id,imported:imported.id,speeches,group:g.id};
  },{format,firstSide});
}
async function openReuse(page, id) {
  const card=page.locator(`[data-entry="${id}"]`);
  if(!await card.locator('.item-meta [data-item-action="reuse"]').isVisible()) await card.locator('[data-item-action="menu"]').click();
  await card.locator('[data-item-action="reuse"]:visible').click();
}
// Why: dense rounds must remain scannable while individual details stay readable and leave alignment unchanged.
test('compact cards open independent detail in light and dark at phone and desktop widths',async()=>{
  for (const width of [390,1440]) for (const colorScheme of ['light','dark']) await pageFor(async page=>{
    await page.emulateMedia({colorScheme});
    const fixture=await sample(page);
    await page.evaluate(()=>{
      const A=L.atomicFlow,f=R.itemFlow,g=f.sheets[0].groups[0];
      for(let i=0;i<8;i++) A.addItem(f,g,'1AC',{title:'Evidence '+(i+1),author:'Rivera',date:'2025',notes:'A long source explanation. '.repeat(30)},{source:'document',detail:{brief:'Short claim',detailed:'Full explanation'}});
      renderFlow();save();
    });
    const card=page.locator(`[data-entry="${fixture.source}"] .item-text`);
    const before=await page.evaluate(()=>JSON.stringify(R.itemFlow));
    const globalLevel=await page.evaluate(()=>R.flowLevel);
    const height=await card.boundingBox();
    await card.click();
    const panel=page.locator('.flow-entry-detail');
    assert.equal(await panel.isVisible(),true);
    assert.ok((await panel.boundingBox()).width<=width);
    await page.getByLabel('Level of detail',{exact:true}).selectOption('brief');
    assert.equal(await page.evaluate(id=>R.flowDetailLevels[id],fixture.source),'brief');
    assert.equal(await page.evaluate(()=>R.flowLevel),globalLevel);
    await page.getByLabel('Level of detail',{exact:true}).selectOption('detailed');
    await page.getByRole('button',{name:'Close entry details',exact:true}).press('Escape');
    assert.equal(await page.locator('.flow-entry-detail').count(),0);
    assert.equal(await card.evaluate(el=>el===document.activeElement),true);
    assert.equal((await card.boundingBox()).height,height.height);
    assert.equal(await page.evaluate(()=>JSON.stringify(R.itemFlow)),before);
    assert.equal(await page.locator('[data-item-action="up"], [data-item-action="down"]').count(),0);
  },{width,height:1000});
});
// Why: dragging and keyboard movement must operate on the actual card without changing an opponent's evidence.
test('desktop cards support drag reorder, keyboard reorder, and a linked opposing response',()=>pageFor(async page=>{
  const fixture=await sample(page);
  const first=page.locator(`[data-entry="${fixture.source}"].flow-item`);
  const second=page.locator(`[data-entry="${fixture.second}"].flow-item`);
  const targetBox=await second.boundingBox();
  await first.dragTo(second,{targetPosition:{x:10,y:targetBox.height-3}});
  assert.deepEqual(await page.evaluate(()=>{const A=L.atomicFlow;return A.rows(R.itemFlow,R.itemFlow.sheets[0].groups[0]).flatMap(r=>r.items.filter(e=>e.speech==='1AC')).map(e=>e.title);}),['Access matters more than ridership','Transit access lowers household costs']);
  await first.locator('.item-text').focus();await first.locator('.item-text').press('Alt+ArrowUp');
  assert.equal(await page.locator('.item-cell[data-column="0"] .flow-item').first().getAttribute('data-entry'),fixture.source);
  await first.dragTo(page.locator('.item-add[data-column="1"]').first());
  await page.locator('.item-editor').waitFor();
  assert.match(await page.locator('.item-response-target').innerText(),/Transit access/);
  await page.locator('.item-editor [name="title"]').fill('Answer to monitoring');
  await page.locator('.item-editor button[type="submit"]').click();
  const state=await page.evaluate(id=>({source:R.itemFlow.items.find(e=>e.id===id),response:R.itemFlow.items.find(e=>e.title==='Answer to monitoring')}),fixture.source);
  assert.equal(state.source.speech,'1AC');assert.equal(state.source.spoken,12);
  assert.equal(state.response.speech,'1NC');assert.deepEqual(state.response.links,[fixture.source]);assert.equal(state.response.status,'unconfirmed');
},{width:1440,height:1000}));
// Why: touch users need direct card placement without opening a chain of move dialogs.
test('touch dragging the options handle reorders a card without opening its menu',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.locator('.item-text').first().focus();
  const handle=await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).boundingBox();
  const target=await page.locator(`[data-entry="${fixture.second}"].flow-item`).boundingBox();
  const session=await page.context().newCDPSession(page);
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:handle.x+handle.width/2,y:handle.y+handle.height/2}]});
  await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:target.x+20,y:target.y+target.height-4}]});
  assert.equal(await page.locator('[data-drop-edge="after"]').count(),1);
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  assert.deepEqual(await page.evaluate(()=>{const A=L.atomicFlow;return A.rows(R.itemFlow,R.itemFlow.sheets[0].groups[0]).flatMap(r=>r.items.filter(e=>e.speech==='1AC')).map(e=>e.title);}),['Access matters more than ridership','Transit access lowers household costs']);
  assert.equal(await page.locator('[data-drop-edge]').count(),0);
  assert.equal(await page.locator('[data-item-action="menu"][aria-expanded="true"]').count(),0);
  await session.detach();
}));
// Why: display settings must change density and shorthand without rewriting the saved source.
test('density and shorthand affect only the display and item detail survives reload',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.evaluate(id=>{const e=R.itemFlow.items.find(e=>e.id===id);e.source='transcript';e.detail={brief:'Transit saves money'};renderFlow();save();},fixture.source);
  const item=page.locator(`[data-entry="${fixture.source}"] .item-text`);
  await item.focus();
  const initial=await item.boundingBox();
  const before=await page.evaluate(()=>JSON.stringify(R.itemFlow));
  await page.locator('#mobile-tools').click();await page.locator('.flow-options summary').click();
  await page.getByLabel('Card size',{exact:true}).selectOption('standard');
  assert.ok((await item.boundingBox()).height>initial.height);
  await page.getByLabel('Titles',{exact:true}).selectOption('short');
  assert.equal(await item.locator('.item-title').innerText(),'Transit saves money');
  await page.locator('[data-item-shorthand]').press('Escape');
  await item.click();await page.getByLabel('Level of detail',{exact:true}).selectOption('brief');
  await page.getByRole('button',{name:'Close entry details',exact:true}).click();
  assert.equal(await page.evaluate(()=>JSON.stringify(R.itemFlow)),before);
  await page.reload();await item.waitFor();await item.click();
  assert.equal(await page.getByLabel('Level of detail',{exact:true}).inputValue(),'brief');
  assert.equal(await page.locator('#flow-detail-title').innerText(),'Transit access lowers household costs');
}));
// Why: selecting Standard must not expose Detailed source text, while personal notes must remain available at every level.
test('each detail level shows only its selected source variant and preserves personal notes',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.evaluate(id=>{
    const e=R.itemFlow.items.find(e=>e.id===id);e.source='transcript';e.notes='Full evidence and reasoning';
    e.detail={brief:'Short claim',standard:'Normal warrant',detailed:'Full evidence and reasoning'};renderFlow();
  },fixture.source);
  await page.locator(`[data-entry="${fixture.source}"] .item-text`).click();
  for(const [level,expected] of [['brief','Short claim'],['standard','Normal warrant'],['detailed','Full evidence and reasoning']]){
    await page.getByLabel('Level of detail',{exact:true}).selectOption(level);
    const panel=page.locator('.flow-entry-detail');
    assert.equal(await panel.locator('.detail-summary').innerText(),expected);
    for(const other of ['Short claim','Normal warrant','Full evidence and reasoning'].filter(s=>s!==expected))assert.equal((await panel.innerText()).includes(other),false);
    assert.equal((await panel.innerText()).split(expected).length-1,1);
  }
  await page.getByRole('button',{name:'Edit entry',exact:true}).click();
  await page.locator('.item-editor [name="notes"]').fill('My comparison of the timeframes');
  await page.locator('.item-editor button[type="submit"]').click();
  await page.locator(`[data-entry="${fixture.source}"] .item-text`).click();
  for(const level of ['brief','standard','detailed']){
    await page.getByLabel('Level of detail',{exact:true}).selectOption(level);
    assert.equal(await page.locator('.flow-entry-detail .personal-note p').innerText(),'My comparison of the timeframes');
  }
}));
// Why: a cross-application must show on the destination without becoming new evidence or losing its link after edits and reload.
test('reuse panel adds a live reference, opens its source, and supports independent removal and Undo',async()=>{
  for(const width of [390,1440])await pageFor(async page=>{
    const fixture=await sample(page);
    const destination=await page.evaluate(()=>R.itemFlow.sheets[1].groups[0].id);
    const count=await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).length);
    await openReuse(page,fixture.source);
    await page.getByLabel('Use this argument',{exact:true}).selectOption('reference');
    await page.getByLabel('Destination',{exact:true}).selectOption(destination);
    await page.getByRole('button',{name:'Cross-apply to T',exact:true}).click();
    const reference=page.locator('.flow-reference');await reference.waitFor();
    assert.match(await reference.innerText(),/Cross-applied · Case · 1AC/);
    assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).length),count);
    await reference.locator('[data-item-action="open-reference"]').click();
    assert.equal(await page.locator('#flow-detail-title').innerText(),'Transit access lowers household costs');
    await page.getByRole('button',{name:'Edit entry',exact:true}).click();
    await page.locator('.item-editor [name="title"]').fill('Updated source title');
    await page.locator('.item-editor button[type="submit"]').click();
    await page.locator('#flow-tabs [data-i="1"]').click();
    assert.match(await reference.innerText(),/Updated source title/);
    await page.reload();await reference.waitFor();
    assert.match(await reference.innerText(),/Updated source title/);
    await reference.locator('[data-item-action="remove-reference"]').click();
    assert.equal(await reference.count(),0);
    await page.getByRole('button',{name:'Undo: remove linked reference',exact:true}).click();await reference.waitFor();
    assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).length),count);
    assert.equal(await page.evaluate(()=>L.atomicFlow.supported(R.itemFlow)),true);
    await page.locator('#flow-tabs [data-sheet-options="1"]').click();
    await page.getByRole('menuitem',{name:'Delete sheet',exact:true}).click();
    assert.equal(await page.evaluate(()=>L.atomicFlow.supported(R.itemFlow)),true);
    await page.getByRole('button',{name:'Undo: delete sheet T',exact:true}).click();await reference.waitFor();
    assert.equal(await page.evaluate(()=>L.atomicFlow.supported(R.itemFlow)),true);
  },{width,height:1000});
});
// Why: the primary reuse action must preserve the original and create a distinct later occurrence with its own notes.
test('reuse panel extends into a later speech while keeping the original',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await openReuse(page,fixture.source);
  await page.locator('#flow-use-speech').selectOption('2AC');
  await page.getByRole('button',{name:'Extend to 2AC',exact:true}).click();
  const state=await page.evaluate(id=>({original:R.itemFlow.items.find(e=>e.id===id),extension:R.itemFlow.items.find(e=>e.from===id)}),fixture.source);
  assert.equal(state.original.speech,'1AC');assert.equal(state.extension.speech,'2AC');assert.equal(state.extension.card,state.original.card);assert.equal(state.extension.status,'unconfirmed');
  assert.equal(state.extension.notesEdited,false);
}));
// Why: scanning entries with the keyboard must not move arguments or change the record of what was spoken.
test('card navigation stays in its speech and does not change saved arguments',()=>pageFor(async page=>{
  const fixture=await sample(page);
  const before=await page.evaluate(()=>JSON.stringify(R.itemFlow));
  const first=page.locator(`[data-entry="${fixture.source}"] .item-text`);
  const second=page.locator(`[data-entry="${fixture.second}"] .item-text`);
  await first.focus(); await first.press('ArrowDown');
  assert.equal(await second.evaluate(el=>el===document.activeElement),true);
  await second.press('ArrowDown');
  assert.equal(await second.evaluate(el=>el===document.activeElement),true);
  await second.press('Home');
  assert.equal(await first.evaluate(el=>el===document.activeElement),true);
  await first.press('End'); await second.press('ArrowUp');
  assert.equal(await first.evaluate(el=>el===document.activeElement),true);
  assert.equal(await page.evaluate(()=>JSON.stringify(R.itemFlow)),before);
}));
// Why: readers must be able to compare legible fonts without rewriting their notes or losing their preference.
test('flow font preference changes rendering and survives reload',()=>pageFor(async page=>{
  await sample(page);
  await page.locator('.item-text').first().focus();
  const before=await page.evaluate(()=>JSON.stringify(R.itemFlow));
  await page.locator('#mobile-tools').click();
  await page.locator('.flow-options summary').click();
  await page.getByLabel('Flow font',{exact:true}).selectOption('mono');
  assert.match(await page.locator('.item-text').first().evaluate(el=>getComputedStyle(el).fontFamily),/mono|Menlo|Consolas/i);
  await page.getByLabel('Flow font',{exact:true}).selectOption('sans');
  assert.match(await page.locator('.item-text').first().evaluate(el=>getComputedStyle(el).fontFamily),/sans|system-ui/i);
  assert.equal(await page.evaluate(()=>JSON.stringify(R.itemFlow)),before);
  await page.reload();
  await page.waitForFunction(()=>document.querySelector('#flow').dataset.flowTypeface==='sans');
  assert.equal(await page.evaluate(()=>S.flowTypeface),'sans');
}));
// Why: the approved default must make rapid notes available offline and retain unfinished work across reloads.
test('phone opens Speech focus; analytics and per-speech drafts survive offline reload',()=>pageFor(async(page,context)=>{
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  await page.locator('#mobile-compose-toggle').click();
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),true);
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // const note=page.getByRole('textbox',{name:'New analytic',exact:true});
  const note=page.getByRole('textbox',{name:'Title',exact:true});
  await note.fill('No uniqueness'); await note.press('Shift+Enter'); await note.press('a'); await note.press('Enter');
  assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='No uniqueness\na').length),1);
  await note.fill('まだ'); await note.dispatchEvent('keydown',{key:'Enter',isComposing:true}); assert.equal(await note.inputValue(),'まだ');
  await page.locator('#mobile-next').click(); await page.locator('#mobile-previous').click(); assert.equal(await note.inputValue(),'まだ');
  await page.evaluate(async()=>{const r=await navigator.serviceWorker.ready;if(r.active.state!=='activated')await new Promise(done=>r.active.addEventListener('statechange',done,{once:true}));});
  await page.goto(server.url+'/?resume=1'); await page.locator('#mobile-analytic').waitFor(); await context.setOffline(true); await page.reload(); await page.locator('#mobile-analytic').waitFor();
  assert.equal(await note.inputValue(),'まだ'); await note.press('Enter'); assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='まだ').length),1);
  assert.equal(await page.evaluate(()=>Boolean(navigator.serviceWorker.controller)&&!navigator.onLine),true);
}));
// Why: browsing an earlier argument must never select a different paused or running clock.
test('view selection is independent from paused, running and prep clocks',()=>pageFor(async page=>{
  const fixture=await sample(page); await page.getByRole('combobox',{name:'Viewed speech',exact:true}).selectOption(fixture.speeches[1]);
  assert.equal(await page.evaluate(()=>sp().id),fixture.speeches[0]);
  await page.locator('#t-start').click(); await page.waitForFunction(()=>Boolean(R.run));
  assert.equal(await page.evaluate(()=>R.run.id),fixture.speeches[0]);
  await page.locator('#t-start').click(); assert.equal(await page.locator('#mobile-speech').inputValue(),fixture.speeches[1]);
  await page.locator('#mobile-clock').click(); await page.locator('#cv-prep-aff').waitFor(); await page.locator('#clock-view [data-prep="aff"]').click();
  assert.equal(await page.evaluate(()=>Boolean(R.prepRun)&&!R.run),true);
  await page.getByRole('button',{name:'Show flow',exact:true}).click(); assert.equal(await page.locator('#mobile-speech').inputValue(),fixture.speeches[1]);
}));
// Why: a temporary document must remain usable for this page without leaving its text in the saved flow.
test('a failed document write leaves no saved flow entries for that file', () => pageFor(async page => {
  await page.evaluate(() => { docStore.put = async () => { throw new Error('Storage unavailable'); }; });
  await page.locator('#flow-doc-file').setInputFiles({
    name: 'Page only.txt', mimeType: 'text/plain',
    buffer: Buffer.from('## Temporary source\nThis evidence belongs to this page only.'),
  });
  await page.getByText(/Page only.txt is kept for this page only/).waitFor();
  assert.deepEqual(await page.evaluate(() => ({
    docs: DOCS.map(doc => doc.name),
    source: hasFlowSource(DOCS[0].speech),
    imported: L.atomicFlow.live(R.itemFlow).map(entry => entry.title),
    persisted: localStorage.getItem(L.STORE_KEYS.round).includes('This evidence belongs to this page only.'),
  })), { docs: ['Page only.txt'], source: false, imported: [], persisted: false });
}));
// Why: opening or editing the transcript on a phone must follow the viewed speech without changing the timed speech.
test('the phone drawer reads and edits only the viewed speech transcript', () => pageFor(async page => {
  await sample(page);
  await page.evaluate(() => { R.transcripts = { '1AC': 'First speech stays intact', '1NC': 'Second speech draft' }; });
  await page.locator('#t-start').click();
  await page.locator('#mobile-speech').selectOption('1NC');
  await page.locator('#family-account > summary').click();
  await page.locator('#help-btn').click();
  await page.locator('#help-palette').click();
  await page.locator('#pal-input').fill('Show transcript');
  await page.getByRole('option', { name: /Show transcript/ }).click();
  const transcript = page.locator('#transcript-big');
  assert.equal(await transcript.inputValue(), 'Second speech draft');
  assert.match(await page.locator('#tr-drawer-label').innerText(), /1NC/);
  await transcript.fill('Second speech corrected');
  assert.deepEqual(await page.evaluate(() => [R.run.id, R.transcripts]), ['1AC', {
    '1AC': 'First speech stays intact', '1NC': 'Second speech corrected',
  }]);
}));
// Why: mobile edits must keep occurrence identities, source notes and linked copies intact.
test('citation edit, read-card extension, removal and Undo use the existing item model',()=>pageFor(async page=>{
  const fixture=await sample(page); await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${fixture.source}"] [data-item-action="edit"]`).click();
  await page.getByRole('textbox',{name:'Author optional',exact:true}).fill('Rivera edited'); await page.locator('.item-editor button[type=submit]').click();
  assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).author,fixture.source),'Rivera edited');
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click(); await page.locator('[data-item-action="move"]').click();
  // CHANGED: a question holds the spot of the press that opened it for 0.6 s. Next and Go stand close together, so this
  // test reads each question first, as a person does.
  await page.waitForTimeout(650);await page.locator('#ask').getByRole('button',{name:'Next',exact:true}).click();
  await page.waitForTimeout(650);await page.locator(`#ask input[value="${fixture.speeches[1]}"]`).check(); await page.locator('#ask').getByRole('button',{name:'Go',exact:true}).click();
  if(await page.getByRole('heading',{name:'Destination row',exact:true}).isVisible()){await page.waitForTimeout(650);await page.locator('#ask').getByRole('button',{name:'Go',exact:true}).click();}
  const extension=await page.evaluate(id=>L.atomicFlow.live(R.itemFlow).find(e=>e.from===id),fixture.source);
  assert.ok(extension); assert.equal(extension.card,fixture.source); assert.equal(extension.notes,'Original evidence notes');
  await page.locator(`[data-entry="${extension.id}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${extension.id}"] [data-item-action="edit"]`).click(); await page.getByRole('textbox',{name:'Notes optional',exact:true}).fill('Extension-only note'); await page.locator('.item-editor button[type=submit]').click();
  assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).notes,fixture.source),'Original evidence notes');
  await page.locator(`[data-entry="${extension.id}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${extension.id}"] [data-item-action="remove"]`).click(); assert.equal(await page.evaluate(id=>L.atomicFlow.live(R.itemFlow).some(e=>e.id===id),extension.id),false);
  await page.getByRole('button',{name:'Undo: remove Transit access lowers household costs',exact:true}).click(); assert.equal(await page.evaluate(id=>L.atomicFlow.live(R.itemFlow).find(e=>e.id===id).notes,extension.id),'Extension-only note');
}));
// Why: a comparison must preserve saved alignment and every response target without changing spoken order.
test('related arguments, response creation and aligned comparison preserve many-to-many links',()=>pageFor(async page=>{
  const fixture=await sample(page); const before=await page.evaluate(()=>R.itemFlow.items.map(e=>[e.id,e.spoken]));
  await page.locator('#mobile-speech').selectOption(fixture.speeches[1]); await page.locator('#mobile-compare').click();
  const row=page.locator('.mobile-compare-row').filter({has:page.locator(`[data-entry="${fixture.reply}"]`)});
  assert.equal(await row.locator(`[data-entry="${fixture.source}"]`).count(),1);
  assert.deepEqual(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).links,fixture.reply),[fixture.source,fixture.second]);
  assert.deepEqual(await page.evaluate(()=>R.itemFlow.items.map(e=>[e.id,e.spoken])),before);
  await page.getByRole('button',{name:'Back to speech',exact:true}).click();
  await page.locator('#mobile-speech').selectOption(fixture.speeches[0]); await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${fixture.source}"] [data-item-action="related"]`).click();
  await page.getByRole('button',{name:'Respond in a later speech',exact:true}).click(); await page.locator('#ask').getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('New reply'); await page.locator('.item-editor button[type=submit]').click();
  assert.deepEqual(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).find(e=>e.title==='New reply').links),[fixture.source]);
}));
// Why: older shared-column notes must remain accessible without guessing which speech owns them.
test('legacy shared-column entries and unsupported models retain recovery paths',()=>pageFor(async page=>{
  await page.evaluate(()=>{R=freshRound();R.flows[0].cells[3]='Unassigned block note';R.started=true;save();renderFlow();});
  await page.locator('#mobile-speech').selectOption('unspecified'); await page.getByRole('button',{name:'Options for Unassigned block note',exact:true}).click(); assert.equal(await page.getByRole('button',{name:'Edit Unassigned block note',exact:true}).isVisible(),true);
  assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).find(e=>e.title==='Unassigned block note').speech),null);
  await page.evaluate(()=>{R.itemFlow.version=999;save();renderFlow();});
  assert.equal(await page.evaluate(()=>R.itemFlow.version),999);assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  assert.equal(await page.getByText('Flow on a tablet or laptop. Clock and ballot work here.',{exact:true}).isVisible(),true);
}));
// Why: each supported format must label and render its own speeches without Policy-only assumptions.
test('LD and both PF speaking orders use the format registry',()=>pageFor(async page=>{
  for(const [format,side] of [['ld','aff'],['pf','aff'],['pf','neg']]){
    const fixture=await sample(page,format,side);const options=await page.locator('#mobile-speech option').evaluateAll(os=>os.map(o=>o.value));assert.deepEqual(options,fixture.speeches);
    await page.locator('#mobile-speech').selectOption(fixture.speeches[1]);assert.equal(await page.locator(`[data-entry="${fixture.reply}"]`).count(),1);
    assert.equal(await page.evaluate(()=>R.firstSide),side);
  }
}));
// Why: narrow screens, typing and rotation must keep text and actions visible in both themes.
test('phone and tablet render without page overflow and retain drafts through resize',()=>pageFor(async page=>{
  const fixture=await sample(page);await page.evaluate(()=>{const A=L.atomicFlow,g=R.itemFlow.sheets[0].groups[0];for(let i=0;i<60;i++)A.addItem(R.itemFlow,g,FMT().flowSpeeches[0],{title:'Long round '+i,notes:i===0?'citation'.repeat(80):'Sample notes'});renderFlow();});
  await page.locator('#mobile-analytic').blur();
  const capture=process.env.MOBILE_FLOW_CAPTURE_DIR;if(capture)mkdirSync(capture,{recursive:true});
  for(const theme of ['light','dark']){await page.evaluate(t=>window.TabulaTheme.set(t),theme);for(const size of [{width:360,height:800},{width:390,height:844},{width:768,height:1024},{width:820,height:1180},{width:844,height:390}]){
    await page.setViewportSize(size);await page.waitForFunction(w=>document.documentElement.clientWidth===w && document.body.classList.contains('mobile-flow-enabled')===(w<820),size.width);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),size.width);
    if(size.width<820){assert.equal(await page.locator('.item-flow-grid').count(),0);assert.equal(await page.locator('#mobile-speech').isVisible(),true);}
    else assert.equal(await page.locator('.item-flow-grid').count(),1);
    if(capture)await page.screenshot({path:join(capture,`${theme}-${size.width}.png`)});
  }}
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // await page.setViewportSize({width:390,height:500});await page.locator('#mobile-compose-toggle').click();await page.getByRole('textbox',{name:'New analytic',exact:true}).fill('Keyboard draft');
  await page.setViewportSize({width:390,height:500});await page.locator('#mobile-compose-toggle').click();await page.getByRole('textbox',{name:'Title',exact:true}).fill('Keyboard draft');
  const add=await page.locator('#flow-mobile-compose button[type=submit]').boundingBox();const clock=await page.locator('#t-start').boundingBox();assert.ok(add.y+add.height<=500);assert.ok(clock.y+clock.height<=500);
  if(capture)await page.screenshot({path:join(capture,'keyboard.png')});
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // await page.setViewportSize({width:1024,height:768});await page.setViewportSize({width:390,height:844});assert.equal(await page.getByRole('textbox',{name:'New analytic',exact:true}).inputValue(),'Keyboard draft');
  await page.setViewportSize({width:1024,height:768});await page.setViewportSize({width:390,height:844});assert.equal(await page.getByRole('textbox',{name:'Title',exact:true}).inputValue(),'Keyboard draft');
  assert.ok(await page.evaluate(id=>L.atomicFlow.live(R.itemFlow).some(e=>e.id===id),fixture.source));
}));
// Why: importing for a viewed speech must not put its unconfirmed evidence into the clock's speech.
test('local document import uses the viewed speech and keeps the source unconfirmed',()=>pageFor(async page=>{
  const fixture=await sample(page);await page.locator('#mobile-speech').selectOption(fixture.speeches[1]);await page.locator('#mobile-tools').click();await page.getByRole('button',{name:'Documents',exact:true}).click();
  assert.equal(await page.locator('#flow-doc-speech').inputValue(),fixture.speeches[1]);
  await page.locator('#flow-doc-file').setInputFiles({name:'Local transit.txt',mimeType:'text/plain',buffer:Buffer.from('Sample transit claim\nService reaches shift workers.')});
  await page.waitForFunction(()=>DOCS.some(d=>d.name==='Local transit.txt')&&L.atomicFlow.live(R.itemFlow).some(e=>e.document));
  const imported=await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.document));assert.ok(imported.length>0);for(const e of imported){assert.equal(e.status,'unconfirmed');assert.equal(e.speech,fixture.speeches[1]);}
  assert.equal(await page.evaluate(()=>sp().id),fixture.speeches[0]);
}));
// Why: an imported card must not become a copy or a confirmed read just because it moves to a later speech.
test('unconfirmed movement asks Move or Extend and preserves identity on Move',()=>pageFor(async page=>{
  const fixture=await sample(page);await page.locator('#mobile-speech').selectOption(fixture.speeches[1]);
  await page.locator(`[data-entry="${fixture.imported}"] [data-item-action="menu"]`).click();await page.locator('[data-item-action="move"]').click();
  await page.waitForTimeout(650); // CHANGED: as in the citation test, each question is read first
  await page.locator('#ask').getByRole('button',{name:'Next',exact:true}).click();
  await page.waitForTimeout(650);
  await page.locator(`#ask input[value="${fixture.speeches[2]}"]`).check();await page.locator('#ask').getByRole('button',{name:'Go',exact:true}).click();
  await page.waitForTimeout(650);
  await page.locator('#ask').getByRole('button',{name:'Go',exact:true}).click();
  assert.equal(await page.locator('[data-item-action="confirm-move"]').isVisible(),true);assert.equal(await page.locator('[data-item-action="confirm-extend"]').isVisible(),true);
  await page.locator('[data-item-action="confirm-move"]').click();
  const items=await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='Weekend service reaches shift workers'));assert.equal(items.length,1);assert.equal(items[0].id,fixture.imported);assert.equal(items[0].speech,fixture.speeches[2]);assert.equal(items[0].status,'unconfirmed');
  assert.equal(await page.locator('#mobile-speech').inputValue(),fixture.speeches[2]);
}));
// Why: rotating a phone during a slow load must not call controls before their settings exist.
test('viewport changes during deferred startup wait for the workspace',async()=>{
  const context=await browser.newContext({viewport:{width:390,height:844},serviceWorkers:'block'});const page=await context.newPage();const errors=[];page.on('pageerror',e=>errors.push(e.message));
  let release;const hold=new Promise(done=>{release=done;});await page.route('**/js/clock.js',async route=>{await hold;await route.continue();});
  try { const navigation=page.goto(server.url);await page.waitForFunction(()=>typeof resizeWorkspace==='function');await page.setViewportSize({width:820,height:1180});await page.setViewportSize({width:390,height:844});release();await navigation;await page.waitForFunction(()=>typeof booted!=='undefined'&&booted);assert.deepEqual(errors,[]); }
  finally {release();await context.close();}
});
// Why: interrupted replies must keep their original source, or the next card can receive the wrong argument.
test('response drafts remain separate by target through navigation and reload',()=>pageFor(async page=>{
  const fixture=await sample(page);
  const replyTo=async id=>{
    await page.locator('#mobile-speech').selectOption(fixture.speeches[0]);await page.locator(`[data-entry="${id}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${id}"] [data-item-action="related"]`).click();await page.getByRole('button',{name:'Respond in a later speech',exact:true}).click();await page.locator('#ask').getByRole('button',{name:'Continue',exact:true}).click();
  };
  await replyTo(fixture.source);await page.getByRole('textbox',{name:'Title',exact:true}).fill('Reply meant for Rivera');
  await replyTo(fixture.second);assert.equal(await page.getByRole('textbox',{name:'Title',exact:true}).inputValue(),'');assert.match(await page.locator('.item-response-target').textContent(),/Access matters more than ridership/);
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('Reply meant for access');await page.locator('.item-editor button[type=submit]').click();
  await page.reload();await page.locator('#mobile-speech').waitFor();await replyTo(fixture.source);assert.equal(await page.getByRole('textbox',{name:'Title',exact:true}).inputValue(),'Reply meant for Rivera');assert.match(await page.locator('.item-response-target').textContent(),/Transit access lowers household costs/);await page.locator('.item-editor button[type=submit]').click();
  assert.deepEqual(await page.evaluate(()=>['Reply meant for Rivera','Reply meant for access'].map(title=>L.atomicFlow.live(R.itemFlow).find(e=>e.title===title).links)),[[fixture.source],[fixture.second]]);
}));

// Why: review mode must reclaim space while unfinished typing remains recoverable without touching the clock.
test('Add and Done retain a draft and return to review mode on reload',()=>pageFor(async page=>{
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  const clock=await page.evaluate(()=>({cur:R.cur,run:R.run}));
  await page.locator('#mobile-compose-toggle').click();
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // await page.getByRole('textbox',{name:'New analytic',exact:true}).fill('N/L: Plan not tested');
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('N/L: Plan not tested');
  await page.locator('#mobile-compose-close').click();
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  await page.reload(); await page.locator('#mobile-speech').waitFor();
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  await page.locator('#mobile-compose-toggle').click();
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // assert.equal(await page.getByRole('textbox',{name:'New analytic',exact:true}).inputValue(),'N/L: Plan not tested');
  assert.equal(await page.getByRole('textbox',{name:'Title',exact:true}).inputValue(),'N/L: Plan not tested');
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // await page.getByRole('textbox',{name:'New analytic',exact:true}).press('Escape');
  await page.getByRole('textbox',{name:'Title',exact:true}).press('Escape');
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false);
  assert.equal(await page.locator('#mobile-compose-toggle').evaluate(el=>el===document.activeElement),true);
  assert.deepEqual(await page.evaluate(()=>({cur:R.cur,run:R.run})),clock);
}));
// Why: a mistaken inferred label must be correctable and remain corrected after edits, reload and extension.
test('argument labels infer explicit shorthand and preserve a manual correction',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.evaluate(id=>{R.itemFlow.items.find(e=>e.id===id).title='NL: No evidence on plan';renderFlow();},fixture.source);
  const card=page.locator(`[data-entry="${fixture.source}"]`);
  assert.equal(await card.locator('.item-notation').innerText(),'N/L');
  await card.getByRole('button',{name:'Argument label: No link',exact:true}).click();
  await page.getByRole('dialog',{name:'Argument label',exact:true}).getByRole('button',{name:'Not unique',exact:true}).click();
  assert.equal(await card.locator('.item-notation').innerText(),'N/U');
  await page.reload();await page.locator('#mobile-speech').waitFor();
  assert.equal(await card.locator('.item-notation').innerText(),'N/U');
  await card.getByRole('button',{name:'Argument label: Not unique',exact:true}).click();
  await page.getByRole('dialog',{name:'Argument label',exact:true}).getByRole('button',{name:'No label',exact:true}).click();
  assert.equal(await card.locator('.item-notation').count(),0);
  await card.locator('[data-item-action="menu"]').click();
  await card.getByRole('button',{name:'Choose argument label',exact:true}).click();
  await page.getByRole('dialog',{name:'Argument label',exact:true}).getByRole('button',{name:'Automatic',exact:true}).click();
  assert.equal(await card.locator('.item-notation').first().innerText(),'N/L');
  await card.locator('.item-text').click();
  assert.equal(await page.locator('.detail-status').count(),0);
  assert.equal(await page.locator('.flow-entry-detail .flow-source-cue').count(),1);
}));

// Why: the speech picker needs room for its caret without taking away native keyboard selection.
test('speech caret has an inset and card actions remain available inside options',()=>pageFor(async page=>{
  const fixture=await sample(page);
  const picker=page.locator('#mobile-speech');
  const style=await picker.evaluate(el=>({position:getComputedStyle(el).backgroundPosition,padding:parseFloat(getComputedStyle(el).paddingRight)}));
  assert.match(style.position,/12px/); assert.ok(style.padding>=32);
  const card=page.locator(`[data-entry="${fixture.source}"]`);
  assert.equal(await card.locator('[data-item-action="edit"]').count(),0);
  assert.equal(await card.locator('[data-item-action="remove"]').count(),0);
  assert.equal(await card.locator('.item-detail-mark').count(),0);
  await card.locator('[data-item-action="menu"]').press('Enter');
  assert.equal(await card.locator('[data-item-action="edit"]').isVisible(),true);
  assert.equal(await card.locator('[data-item-action="remove"]').isVisible(),true);
  await picker.focus(); await picker.press('ArrowDown');
  assert.equal(await picker.inputValue(),fixture.speeches[1]);
}));

// Why: opening an argument must keep its location clear, and manual status controls must not invent transcript evidence.
test('detail anchors to its card and status icons set explicit overrides',async()=>{
  for(const width of [390,1440])await pageFor(async page=>{
    const fixture=await sample(page);
    const card=page.locator(`[data-entry="${fixture.source}"]`);
    const before=await card.boundingBox();
    await card.locator('.item-text').click();
    const panel=page.locator('.flow-entry-detail'); const box=await panel.boundingBox();
    assert.ok(box.x>=0 && box.x+box.width<=width);
    assert.ok(box.y>=12 && box.y+box.height<=1000-12);
    assert.ok(Math.abs(box.y-Math.max(12,Math.min(before.y,1000-box.height-12)))<2);
    assert.ok(Math.abs(box.x-Math.max(12,Math.min(before.x,width-box.width-12)))<2);
    const note=await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).notes,fixture.source);
    for(const [label,status] of [['Not read','unread'],['Read not confirmed','unconfirmed'],['Confirmed read','read']]){
      await panel.getByRole('button',{name:label,exact:true}).click();
      assert.equal(await panel.getByRole('button',{name:label,exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).status,fixture.source),status);
      assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).statusOverride,fixture.source),true);
    }
    assert.equal(await panel.locator('.personal-note').count(),0);
    assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).notes,fixture.source),note);
    await page.getByRole('button',{name:'Close entry details',exact:true}).press('Escape');
    assert.equal(await card.locator('.item-text').evaluate(el=>el===document.activeElement),true);
    await card.locator('[data-item-action="menu"]').click();
    assert.equal(await card.locator('select').count(),0);
    assert.equal(await card.locator('.item-key-help').count(),0);
    await card.getByRole('button',{name:'Not read',exact:true}).click();
    await page.reload();await page.locator('.flow-item').first().waitFor();
    assert.equal(await page.evaluate(id=>R.itemFlow.items.find(e=>e.id===id).status,fixture.source),'unread');
  },{width,height:1000});
});

// Why: compact controls must keep the content readable and remain reachable on the narrowest phone layout.
test('detail controls share one footer row and the level picker stays out of the text',async()=>{
  for(const width of [320,390,1440])await pageFor(async page=>{
    const fixture=await sample(page);await page.locator(`[data-entry="${fixture.source}"] .item-text`).click();
    const panel=page.locator('.flow-entry-detail'), picker=page.getByLabel('Level of detail',{exact:true});
    assert.ok((await picker.boundingBox()).width<(await panel.boundingBox()).width/2);
    assert.equal(await panel.locator('label[for="entry-detail-level"]').count(),0);
    const boxes=await panel.locator('.flow-detail-footer button').evaluateAll(ns=>ns.map(n=>{const r=n.getBoundingClientRect();return {x:r.x,y:r.y,width:r.width,height:r.height,right:r.right};}));
    assert.equal(boxes.length,6);
    for(const b of boxes){assert.ok(Math.abs(b.y-boxes[0].y)<1);assert.equal(b.height,44);assert.ok(b.width>=44);assert.ok(b.right<=width);}
    assert.ok(boxes[3].x>=boxes[2].right);
    const colors=await panel.locator('[data-read-status]').evaluateAll(ns=>ns.map(n=>getComputedStyle(n).color));assert.equal(new Set(colors).size,3);
    assert.equal(await panel.locator('[data-read-status] span').first().evaluate(n=>getComputedStyle(n).fontSize),'14px');
  },{width,height:1000});
});

// Why: crowded headers must not wrap or clip actions, and hidden actions must remain usable in options.
test('card headers stay on one row and narrow cards retain Extend in options',async()=>{
  for(const width of [320,390,820,1440])await pageFor(async page=>{
    const fixture=await sample(page);
    await page.evaluate(id=>{const e=R.itemFlow.items.find(e=>e.id===id);e.notation='A999';e.from='prior';e.links=[R.itemFlow.items[1].id];L.atomicFlow.setStatus(e,'unread');renderFlow();},fixture.source);
    if(width<820)await page.locator('#mobile-compare').click();
    const card=page.locator(`[data-entry="${fixture.source}"]`).first();
    const facts=await card.evaluate(el=>{
      const header=el.querySelector('.item-meta'),r=header.getBoundingClientRect();
      const nodes=[...header.querySelectorAll('button')].filter(n=>n.getClientRects().length);
      return {width:el.clientWidth,headerWidth:header.clientWidth,scroll:header.scrollWidth,buttons:nodes.map(n=>{const b=n.getBoundingClientRect();return{x:b.x-r.x,y:b.y-r.y,right:b.right-r.x,height:b.height};})};
    });
    assert.ok(facts.scroll<=facts.headerWidth+1,JSON.stringify({width,...facts}));
    if(width===1440){
      for(const cardWidth of [136,200,260,264,320]){
        await card.evaluate((el,w)=>el.style.width=w+'px',cardWidth);
        const layout=await card.evaluate(el=>{const h=el.querySelector('.item-meta');return{scroll:h.scrollWidth,width:h.clientWidth};});
        assert.ok(layout.scroll<=layout.width+1,JSON.stringify({cardWidth,...layout}));
      }
      await card.evaluate(el=>el.style.removeProperty('width'));
    }
    for(const b of facts.buttons){assert.ok(b.x>=-1 && b.right<=facts.headerWidth+1);assert.ok(Math.abs((b.y+b.height/2)-(facts.buttons[0].y+facts.buttons[0].height/2))<1);}
    if(facts.width<=260){
      assert.equal(await card.locator('.item-meta [data-item-action="reuse"]').isVisible(),false);
      // Comparison keeps actions behind details; inspect its speech in focus to use options.
      if(width<820)await page.getByRole('button',{name:'Back to speech',exact:true}).click();
      await openReuse(page,fixture.source);
      assert.equal(await page.getByRole('dialog',{name:'Extend or cross-apply',exact:true}).isVisible(),true);
    }
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
  },{width,height:1000});
});

// Why: moving focus from a note to Save must not shift the button before a pointer release, or the reply is lost.
test('a pressed Save remains stable and stores the linked response',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click();
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="related"]`).click();
  await page.getByRole('button',{name:'Respond in a later speech',exact:true}).click();
  await page.locator('#ask').getByRole('button',{name:'Continue',exact:true}).click();
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('Reply saved on release');
  const save=page.locator('.item-editor button[type=submit]');
  await save.scrollIntoViewIfNeeded();const before=await save.boundingBox();
  await page.mouse.move(before.x+before.width/2,before.y+before.height/2);await page.mouse.down();
  // Allow the existing focusout timer and browser layout to run during a real held press.
  await page.waitForTimeout(100);
  const held=await save.boundingBox();assert.ok(Math.abs(before.y-held.y)<1);
  await page.mouse.up();
  assert.deepEqual(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).find(e=>e.title==='Reply saved on release')?.links),[fixture.source]);
  assert.equal(await page.locator('.item-editor').count(),0);
  assert.equal(await page.locator('body').evaluate(el=>el.classList.contains('mobile-typing')),false);
}));

// Why: Linux CI fonts are wider than macOS fonts, so a phone row that only just fits on a Mac pushed a 320px page sideways
// (347px) and hid content off screen. Wider letter spacing stands in for those fonts on every OS.
test('the speech action row and round bar keep a 320px page from scrolling sideways with wider fonts',async()=>{
  await pageFor(async page=>{
    await page.addStyleTag({content:'*{letter-spacing:0.12em !important}'});
    const fixture=await sample(page);
    await page.locator('#mobile-compare').click();
    await page.getByRole('button',{name:'Back to speech',exact:true}).click();
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
    for(const id of ['mobile-compose-toggle','mobile-compare','mobile-check','mobile-tools','t-start','mobile-clock']){
      const box=await page.locator('#'+id).boundingBox();
      assert.ok(box && box.x>=0 && box.x+box.width<=320+1,id+' '+JSON.stringify(box));
      assert.ok(box.height>=44,id+' keeps a 44px touch target');
    }
    // A word must never split across lines (a label reading "Compar / e" is broken, not wrapped).
    const lineCounts=await page.evaluate(()=>Object.fromEntries(['mobile-compose-toggle','mobile-compare'].map(id=>{const r=document.createRange();r.selectNodeContents(document.getElementById(id));return [id,new Set([...r.getClientRects()].map(x=>Math.round(x.top))).size];})));
    assert.deepEqual(lineCounts,{'mobile-compose-toggle':1,'mobile-compare':1});
    await openReuse(page,fixture.source);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),320);
  },{width:320,height:1000});
});
// Why: a Home link (?program=) note sat above every tab, even when signed out; it must show only under "Judging for", where the choice is made.
test('the Home link note shows only under Judging for, and only when there is a choice',async()=>{
  for (const signedIn of [true,false]) {
    const context=await browser.newContext({viewport:{width:375,height:812},isMobile:true,hasTouch:true,colorScheme:'dark'});
    // CHANGED: aiToolsNote added, as at the top of this file (was: no aiToolsNote).
    await context.addInitScript(() => { if (!localStorage.getItem('policyJudge.settings.v1')) localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown',theme:'dark'})); });
    await context.route('**/api/v1/**',route=>{
      const path=new URL(route.request().url()).pathname;
      let status=200,data={};
      if(!signedIn&&path.startsWith('/api/v1/me')) { status=401; data={error:'signed_out'}; }
      else if(path==='/api/v1/me') data={id:'coach_123456'};
      else if(path==='/api/v1/me/profile') data={displayName:'Coach',paradigm:'',programs:[{id:'school_123456',name:'Lakeside Speech and Debate',role:'coach'}]};
      else { status=403; data={error:'not_available'}; }
      return route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
    });
    const page=await context.newPage(),errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    try {
      await page.goto(server.url); await page.locator('#start-flow').click(); // a saved round, as on a second visit
      await page.goto(server.url+'?program=school_123456');
      await page.waitForFunction(()=>document.readyState==='complete');
      // Wait for the account check to finish: a profile when signed in, the signed-out flag (js/account.js) when not.
      if (signedIn) await page.waitForFunction(()=>Boolean(acctProfile));
      else await page.waitForFunction(()=>acctOut===true);
      await page.evaluate(()=>showTab('flow'));
      assert.equal(await page.locator('#launch-context-note').count(),0);
      assert.equal(await page.locator('[data-judging-launch]:visible').count(),0,'no note on the Flow tab');
      await page.evaluate(()=>showTab('setup'));
      const note=page.locator('#judging-launch');
      if (signedIn) {
        assert.equal(await note.isVisible(),true);
        assert.equal(await note.textContent(),'You chose Lakeside Speech and Debate on Home. To use it for this round, select it in "Judging for". A new round uses it too.');
        const sel=await page.locator('#judging-for').boundingBox(),box=await note.boundingBox();
        assert.ok(box.y>=sel.y+sel.height,'the note sits under the select');
        await page.locator('#judging-for').selectOption('school_123456');
        assert.equal(await note.isVisible(),false,'the note goes away when this round uses the linked choice');
      } else {
        assert.equal(await note.isVisible(),false,'signed out: nothing to choose, no note');
      }
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
      assert.deepEqual(errors,[]);
    } finally { await context.close(); }
  }
});
// Why: on a phone each Analysis card must show its title and Run on one row with the tools below; on a desktop the tools stay in the header before Run, as before; every Run must look the same.
test('Analysis cards stack the tools under the title on a phone and keep them in the header on a desktop',async()=>{
  for(const width of [375,1280])await pageFor(async page=>{
    await page.emulateMedia({colorScheme:'dark'});
    // CHANGED: each Run shows only while its tool is ticked under the AI tools switch, so this layout check ticks all three.
    await page.evaluate(()=>{S.aiTicks={...S.aiTicks,lens:true,impact:true,map:true};saveSettings();aiChanged();});
    await page.evaluate(()=>showTab('analysis'));
    const facts=await page.evaluate(()=>['#lens-go','#impact-go','#map-go'].map(sel=>{
      const run=document.querySelector(sel),card=run.closest('.card'),head=card.querySelector('.card-head'),h2=head.querySelector('h2');
      const r=run.getBoundingClientRect(),t=h2.getBoundingClientRect(),c=card.getBoundingClientRect();
      const tools=[...card.querySelectorAll('#lens-pick,[data-mapview],#map-add,#map-copy')].map(n=>{const b=n.getBoundingClientRect();return {id:n.id||n.dataset.mapview,inHead:head.contains(n),top:b.top,mid:(b.top+b.bottom)/2,right:b.right};});
      const headControls=[...head.querySelectorAll('button,select')];
      return {sel,cls:run.className,lastControl:headControls[headControls.length-1].id,runLeft:r.left,runMid:(r.top+r.bottom)/2,runTop:r.top,runBottom:r.bottom,titleTop:t.top,titleBottom:t.bottom,runRight:c.right-r.right,tools};
    }));
    for(const f of facts){
      const info=JSON.stringify({width,...f});
      assert.equal(f.lastControl,f.sel.slice(1),'Run is the last control in the header '+info);
      assert.ok(f.runMid>=f.titleTop-8&&f.runMid<=f.titleBottom+8,'Run sits on the title row '+info);
      assert.ok(f.runRight<40,'Run sits at the right '+info);
      for(const t of f.tools){
        assert.equal(t.inHead,true,t.id);
        if(width===375) assert.ok(t.top>=f.runBottom-1&&t.top>=f.titleBottom-1,'phone: tools on a row under the title and Run '+t.id+' '+info);
        else assert.ok(t.mid>=f.runTop&&t.mid<=f.runBottom&&t.right<=f.runLeft,'desktop: tools on the Run row, before Run '+t.id+' '+info);
      }
      assert.equal(f.cls,facts[0].cls,'all Runs share one style');
      assert.equal(f.cls.split(/\s+/).includes('primary'),false,'Run is outlined, not filled');
    }
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth)<=width);
  },{width,height:1000});
});
// Why: at 375px the default Policy sheet chips and + Sheet overflowed and scrolled, and the chips were only 28px tall.
test('the default sheet chips and + Sheet fit on one row at 375px with 44px touch targets',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  await sample(page);
  await page.evaluate(()=>{ R.itemFlow.sheets=R.itemFlow.sheets.slice(0,5); renderFlow(); });
  assert.deepEqual(await page.locator('#flow-tabs button').allTextContents(),['Case','⋯','T','DA 1','CP','K','+ Sheet']);
  const facts=await page.evaluate(()=>{ const t=document.querySelector('#flow-tabs'); return { over:t.scrollWidth-t.clientWidth, tops:[...new Set([...t.querySelectorAll('button')].map(b=>Math.round(b.getBoundingClientRect().top)))], heights:[...t.querySelectorAll('button')].map(b=>b.getBoundingClientRect().height), page:document.documentElement.scrollWidth }; });
  assert.ok(facts.over<=1,JSON.stringify(facts));
  assert.equal(facts.tops.length,1,JSON.stringify(facts));
  assert.ok(facts.heights.every(h=>h>=44),JSON.stringify(facts));
  assert.equal(facts.page,375);
},{width:375,height:812}));
// Why: Add, Compare, Check and Flow tools must act as one tab set; before, all three panels could be open at once and Add vanished.
test('the phone tool buttons open one panel at a time and stay visible',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  await sample(page);
  const ids=['mobile-compose-toggle','mobile-compare','mobile-check','mobile-tools'];
  const state=()=>page.evaluate(ids=>({
    visible:ids.filter(id=>{const r=document.getElementById(id).getBoundingClientRect();return r.width>0&&r.height>0;}),
    add:document.getElementById('mobile-compose-toggle').getAttribute('aria-expanded'),
    compare:document.getElementById('mobile-compare').getAttribute('aria-pressed'),
    check:document.getElementById('mobile-check').getAttribute('aria-pressed'),
    tools:document.getElementById('mobile-tools').getAttribute('aria-expanded'),
    panels:{add:!document.getElementById('flow-mobile-compose').hidden,compare:Boolean(document.querySelector('.mobile-comparison')),check:Boolean(document.querySelector('.item-review')),tools:getComputedStyle(document.getElementById('flow-tools')).display!=='none'},
  }),ids);
  const expect=async(open)=>{
    const s=await state();
    assert.deepEqual(s.visible,ids,'all four buttons stay visible '+JSON.stringify(s));
    assert.deepEqual(s.panels,{add:open==='add',compare:open==='compare',check:open==='check',tools:open==='tools'},JSON.stringify(s));
    assert.deepEqual([s.add,s.compare,s.check,s.tools],[open==='add',open==='compare',open==='check',open==='tools'].map(String));
  };
  await page.locator('#mobile-compare').click(); await expect('compare');
  await page.locator('#mobile-check').click(); await expect('check');
  await page.locator('#mobile-tools').click(); await expect('tools');
  await page.locator('#mobile-tools').click(); await expect(null);
  await page.locator('#mobile-compose-toggle').click(); await expect('add');
  assert.equal(await page.locator('body').evaluate(el=>el.classList.contains('mobile-typing')),true);
  assert.equal(await page.locator('#mobile-compose-toggle').textContent(),'Add');
  await page.locator('#mobile-check').click(); await expect('check');
  assert.equal(await page.getByRole('heading',{name:'Check the flow',exact:true}).isVisible(),true);
  assert.equal(await page.getByText('Checks spoken order, unconfirmed entries and suggested matches after a speech.',{exact:true}).isVisible(),true);
  await page.locator('#mobile-check').click(); await expect(null);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
},{width:375,height:812}));
// Why: the palette opened the check panel without the tool buttons, so Compare stayed open beside it, and Related left Flow tools open; one open panel is the rule for every way in.
test('the palette and Related follow the one-panel rule of the phone tool buttons',()=>pageFor(async page=>{
  const fixture=await sample(page);
  const open=()=>page.evaluate(()=>({
    panel:FlowMobile.panelOpen(),toolsClass:document.body.classList.contains('mobile-tools-open'),
    compare:Boolean(document.querySelector('.mobile-comparison')),check:Boolean(document.querySelector('.item-review')),related:Boolean(document.querySelector('.mobile-related')),
    pressed:['mobile-compose-toggle','mobile-compare','mobile-check','mobile-tools'].filter(id=>{const b=document.getElementById(id);return (b.getAttribute('aria-pressed')||b.getAttribute('aria-expanded'))==='true';}),
  }));
  await page.locator('#mobile-compare').click();
  await page.evaluate(()=>PALETTE_RUN['flow.view']());
  assert.deepEqual(await open(),{panel:'check',toolsClass:false,compare:false,check:true,related:false,pressed:['mobile-check']});
  await page.evaluate(()=>PALETTE_RUN['flow.view']());
  assert.deepEqual(await open(),{panel:null,toolsClass:false,compare:false,check:false,related:false,pressed:[]});
  await page.locator('#mobile-tools').click();
  await page.locator('#mobile-speech').selectOption(fixture.speeches[0]);
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click();
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="related"]`).click();
  assert.deepEqual(await open(),{panel:'related',toolsClass:false,compare:false,check:false,related:true,pressed:[]});
  assert.equal(await page.evaluate(()=>document.activeElement.dataset.mobile),'close-related');
  await page.locator('#mobile-check').click();
  assert.deepEqual(await open(),{panel:'check',toolsClass:false,compare:false,check:true,related:false,pressed:['mobile-check']});
},{width:375,height:812}));
// Why: at 375px "Documents", "+ Argument group" and "+ ☷ Flow options" took two rows; the short phone labels fit one row and keep full names.
test('Flow tools fit Documents, + Group and + Options on one row at 375px, and the no-AI line is one short line',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  await sample(page);
  await page.locator('#mobile-tools').click();
  const group=page.getByRole('button',{name:/^Add an argument group in /});
  const options=page.locator('.flow-options > summary');
  assert.equal((await group.textContent()).trim(),'+ Group');
  // CHANGED 2026-12-08 + Options now shows the same text "+" as + Group, not a drawn plus. Old line:
  // assert.equal((await options.textContent()).trim(),'Options');
  assert.equal((await options.textContent()).trim(),'+ Options');
  assert.equal(await options.getAttribute('aria-label'),'Flow options');
  const boxes=await Promise.all([page.locator('[data-flow-documents]').boundingBox(),group.boundingBox(),options.boundingBox()]);
  assert.equal(new Set(boxes.map(b=>Math.round(b.y))).size,1,'one row '+JSON.stringify(boxes));
  assert.ok(boxes.every(b=>b.height>=44&&b.x+b.width<=375),JSON.stringify(boxes));
  const status=page.locator('#ai-flow-status');
  if (await status.count()) {
    assert.equal((await status.textContent()).replace(/\s+/g,' ').trim(),'No AI connected. Open Settings');
    const line=await status.boundingBox(),link=await status.getByRole('button',{name:'Open Settings',exact:true}).boundingBox();
    assert.ok(line.height<44&&link.height>=24,'one short line with a 24px link '+JSON.stringify({line,link}));
  }
  assert.equal((await page.locator('#mobile-check').textContent()).trim(),'Check');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
},{width:375,height:812}));
// Why: the Compare head read "Compare with [1NC] 1AC [Back to speech]" on one crammed line; it must read as a heading, then the choice.
test('the Compare head names the viewed speech on one line and the speech to compare on the next',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  const fixture=await sample(page);
  await page.locator('#mobile-speech').selectOption(fixture.speeches[0]);
  await page.locator('#mobile-compare').click();
  const heading=page.getByRole('heading',{name:'Compare '+fixture.speeches[0],exact:true});
  const pick=page.getByRole('combobox',{name:'Compare '+fixture.speeches[0]+' with',exact:true});
  const back=page.getByRole('button',{name:'Back to speech',exact:true});
  const [h,p,b]=await Promise.all([heading.boundingBox(),pick.boundingBox(),back.boundingBox()]);
  assert.ok(p.y>=h.y+h.height-1,'the select sits below the heading');
  assert.ok(Math.abs((b.y+b.height/2)-(h.y+h.height/2))<12,'Back to speech sits on the heading row');
  assert.ok(b.x+b.width<=375&&b.height>=44&&p.height>=44);
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
},{width:375,height:812}));
// Why: while an entry is open for edit, Add was disabled but still said expanded and looked selected; its state must be honest.
test('Add is not expanded or selected while an entry is open for edit, and comes back after',()=>pageFor(async page=>{
  const fixture=await sample(page);
  await page.locator('#mobile-speech').selectOption(fixture.speeches[0]);
  const add=page.locator('#mobile-compose-toggle');
  const facts=()=>add.evaluate(b=>({disabled:b.disabled,expanded:b.getAttribute('aria-expanded'),selected:b.matches(':is([aria-pressed="true"],[aria-expanded="true"])'),bg:getComputedStyle(b).backgroundColor,form:!document.getElementById('flow-mobile-compose').hidden}));
  await add.click();
  const opened=await facts();
  assert.deepEqual({disabled:opened.disabled,expanded:opened.expanded,selected:opened.selected,form:opened.form},{disabled:false,expanded:'true',selected:true,form:true});
  await page.locator('#mobile-analytic').evaluate(el=>el.blur()); // the phone keyboard closes before the entry menu
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="menu"]`).click();
  await page.locator(`[data-entry="${fixture.source}"] [data-item-action="edit"]`).click();
  const editing=await facts();
  assert.deepEqual({disabled:editing.disabled,expanded:editing.expanded,selected:editing.selected,form:editing.form},{disabled:true,expanded:'false',selected:false,form:false},JSON.stringify(editing));
  assert.notEqual(editing.bg,opened.bg,'no selected background '+JSON.stringify({opened,editing}));
  await page.locator('.item-editor button[type=submit]').click();
  assert.deepEqual(await facts().then(f=>({disabled:f.disabled,expanded:f.expanded,selected:f.selected,form:f.form})),{disabled:false,expanded:'true',selected:true,form:true});
},{width:375,height:812}));
// Why: the phone note form showed two buttons named "Add" (the tab button and the submit); the submit is "Save", so each name is one control.
test('the phone note form saves with Save, and only the tab button is named Add',()=>pageFor(async page=>{
  await page.locator('#mobile-compose-toggle').click();
  const form=page.locator('#flow-mobile-compose');
  assert.equal(await form.getByRole('button',{name:'Save',exact:true}).getAttribute('type'),'submit');
  assert.equal(await page.getByRole('button',{name:'Add',exact:true}).count(),1);
  // CHANGED 2026-12-08 the phone Add form now has the desktop entry fields; its first field is named Title, not New analytic. Old line:
  // await page.getByRole('textbox',{name:'New analytic',exact:true}).fill('Saved with Save');
  await page.getByRole('textbox',{name:'Title',exact:true}).fill('Saved with Save');
  await form.getByRole('button',{name:'Save',exact:true}).click();
  assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='Saved with Save').length),1);
},{width:375,height:812}));
// Why: the phone Add form was one "Add an analytic" box; it must offer the desktop entry fields, save the same data, and stay fast for the next entry.
test('the phone Add form has Title, Author, Date and Notes, Enter saves all four, and the form stays open and clears',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  await sample(page);
  await page.locator('#mobile-compose-toggle').click();
  const form=page.getByRole('form',{name:'Add an entry',exact:true});
  const title=form.getByRole('textbox',{name:'Title',exact:true}),author=form.getByRole('textbox',{name:'Author optional',exact:true});
  const date=form.getByRole('textbox',{name:'Year optional',exact:true}),notes=form.getByRole('textbox',{name:'Notes optional',exact:true});
  assert.equal(await title.evaluate(el=>el===document.activeElement),true,'Title gets focus');
  assert.equal(await title.getAttribute('placeholder'),'Title or analytic');
  assert.equal(await page.locator('#mobile-add-label').textContent(),'Add an entry to '+await page.locator('#mobile-speech').inputValue());
  const order=await form.locator('textarea, input').evaluateAll(els=>els.map(el=>el.name));
  assert.deepEqual(order,['title','author','date','notes'],'Title comes first');
  // Tab goes through the fields first, then Save and Done, as in the desktop entry editor.
  const tabs=[];
  for(let i=0;i<5;i++){await page.keyboard.press('Tab');tabs.push(await page.evaluate(()=>{const el=document.activeElement;return el.name||el.textContent.trim();}));}
  assert.deepEqual(tabs,['author','date','notes','Save','Done'],'Tab order');
  await title.focus();
  const [a,d]=await Promise.all([author.boundingBox(),date.boundingBox()]);
  assert.ok(Math.abs(a.y-d.y)<1,'Author and Date share one row '+JSON.stringify({a,d}));
  for(const box of await Promise.all([title,author,date,notes,form.getByRole('button',{name:'Save',exact:true}),form.getByRole('button',{name:'Done',exact:true})].map(l=>l.boundingBox())))
    assert.ok(box.height>=44&&box.x>=0&&box.x+box.width<=375,'44px and on screen '+JSON.stringify(box));
  await title.fill('Ridership falls without service'); await author.fill('Chen'); await date.fill('2024'); await notes.fill('Read in the 1AC');
  await title.press('Enter');
  const saved=await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='Ridership falls without service').map(e=>({author:e.author,date:e.date,notes:e.notes,source:e.source,speech:e.speech})));
  assert.deepEqual(saved,[{author:'Chen',date:'2024',notes:'Read in the 1AC',source:'manual',speech:await page.locator('#mobile-speech').inputValue()}]);
  assert.equal(await form.isVisible(),true,'the form stays open');
  assert.deepEqual(await Promise.all([title,author,date,notes].map(l=>l.inputValue())),['','','',''],'all fields clear');
  assert.equal(await title.evaluate(el=>el===document.activeElement),true,'Title has focus again');
  // Title only, then Enter in Author: the form submits from any field.
  await title.fill('Second entry'); await author.fill('Rivera');
  // Ctrl+Enter in Author does not save, the same as in Title and Notes.
  await author.press('Control+Enter');
  assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='Second entry').length),0,'Ctrl+Enter does not save');
  await author.press('Enter');
  assert.equal(await page.evaluate(()=>L.atomicFlow.live(R.itemFlow).filter(e=>e.title==='Second entry'&&e.author==='Rivera').length),1);
  await form.getByRole('button',{name:'Done',exact:true}).click();
  assert.equal(await page.locator('#flow-mobile-compose').isVisible(),false,'Done closes the form');
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
},{width:375,height:812}));
// Why: with the phone keyboard open the Add form grew to four fields; the clock bar and the screen edge must not cover any of them.
test('the phone Add form fits above the clock bar in a keyboard-sized 375 x 420 view, and a draft keeps every field',()=>pageFor(async page=>{
  await sample(page);
  await page.locator('#mobile-compose-toggle').click();
  const form=page.locator('#flow-mobile-compose');
  await form.locator('[name="title"]').fill('Draft title'); await form.locator('[name="author"]').fill('Chen'); await form.locator('[name="notes"]').fill('Draft notes');
  const bar=await page.locator('.roundbar').boundingBox();
  for(const name of ['title','author','date','notes']){
    const box=await form.locator(`[name="${name}"]`).boundingBox();
    assert.ok(box.y>=0&&box.y+box.height<=bar.y+1,name+' is above the clock bar '+JSON.stringify({box,bar}));
  }
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),375);
  // A saved entry scrolls into view above the form, not behind it.
  await form.locator('[name="notes"]').fill(''); await form.locator('[name="author"]').fill('');
  for(let i=1;i<=6;i++){await form.locator('[name="title"]').fill('Short view entry '+i);await form.locator('[name="title"]').press('Enter');}
  const last=await page.evaluate(()=>{const e=L.atomicFlow.live(R.itemFlow).find(x=>x.title==='Short view entry 6');const r=document.querySelector(`[data-entry="${CSS.escape(e.id)}"]`).getBoundingClientRect();return {top:r.top,bottom:r.bottom,form:document.querySelector('#flow-mobile-compose').getBoundingClientRect().top};});
  assert.ok(last.top<last.form,'the new entry shows above the form '+JSON.stringify(last));
  await form.locator('[name="title"]').fill('Draft title'); await form.locator('[name="author"]').fill('Chen'); await form.locator('[name="notes"]').fill('Draft notes');
  await form.getByRole('button',{name:'Done',exact:true}).click();
  await page.reload(); await page.locator('#mobile-speech').waitFor();
  await page.locator('#mobile-compose-toggle').click();
  assert.deepEqual(await Promise.all(['title','author','date','notes'].map(n=>form.locator(`[name="${n}"]`).inputValue())),['Draft title','Chen','','Draft notes']);
},{width:375,height:420}));
// Why: + Options showed a drawn plus beside the text "+" of + Group and + Sheet; all three must show the same text plus.
test('+ Options uses the same text plus as + Group and keeps its name and open state',()=>pageFor(async page=>{
  await page.emulateMedia({colorScheme:'dark'});
  await sample(page);
  await page.locator('#mobile-tools').click();
  const options=page.locator('.flow-options > summary');
  const group=page.getByRole('button',{name:/^Add an argument group in /});
  const facts=await options.evaluate(s=>({before:getComputedStyle(s,'::before').content,font:getComputedStyle(s).fontFamily,text:s.textContent.trim()}));
  assert.equal(facts.text,'+ Options');
  assert.ok(['none','normal'].includes(facts.before),'no drawn marker '+JSON.stringify(facts));
  assert.equal((await group.textContent()).trim().slice(0,2),facts.text.slice(0,2),'the same "+ " text');
  assert.equal(facts.font,await group.evaluate(b=>getComputedStyle(b).fontFamily));
  assert.equal(await options.getAttribute('aria-label'),'Flow options');
  assert.equal(await page.locator('.flow-options').evaluate(d=>d.open),false);
  await options.click();
  assert.equal(await page.locator('.flow-options').evaluate(d=>d.open),true);
  assert.equal(await options.evaluate(s=>getComputedStyle(s,'::before').content).then(c=>['none','normal'].includes(c)),true,'no drawn minus when open');
  await options.click();
  assert.equal(await page.locator('.flow-options').evaluate(d=>d.open),false);
},{width:375,height:812}));
// Why: the owner asked to confirm Flow tools is a toggle: closed at first, one press shows Documents, + Group and + Options, the next press hides them.
test('Flow tools is closed at first, opens the Documents row, and closes again on the next press',()=>pageFor(async page=>{
  await sample(page);
  const tools=page.locator('#mobile-tools'),row=['[data-flow-documents]','[data-item-action="new-group"]','.flow-options > summary'];
  const shown=()=>Promise.all(row.map(s=>page.locator('#flow-tools '+s).isVisible()));
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await shown(),[false,false,false]);
  await tools.click();
  assert.equal(await tools.getAttribute('aria-expanded'),'true');
  assert.deepEqual(await shown(),[true,true,true]);
  await tools.click();
  assert.equal(await tools.getAttribute('aria-expanded'),'false');
  assert.deepEqual(await shown(),[false,false,false]);
},{width:375,height:812}));

// Why: a judge must find earlier evidence without moving the live clock or mistaking a draft for an entry.
test('phone Flow keeps Add still and counts saved entries on the chosen sheet',()=>pageFor(async page=>{
  const add = page.locator('#mobile-compose-toggle');
  const top = (await add.boundingBox()).y;
  await page.locator('#t-start').tap();
  await page.waitForFunction(()=>Boolean(R.run));
  assert.equal((await add.boundingBox()).y, top);
  await add.tap();
  await page.fill('#mobile-analytic','Transit access');
  assert.equal(await page.locator('.mobile-save').innerText(), 'Draft saved here');
  await page.locator('#mobile-analytic').press('Enter');
  assert.equal(await page.locator('.mobile-save').innerText(), 'Saved here');
  await page.locator('#mobile-compose-close').tap();
  const sheets = page.locator('#flow-tabs');
  await sheets.getByText('DA 1', { exact:true }).tap();
  await add.tap();
  await page.fill('#mobile-analytic','Funding tradeoff');
  await page.locator('#mobile-analytic').press('Enter');
  await page.locator('#mobile-compose-close').tap();
  assert.match(await page.locator('.mobile-entry').innerText(), /Funding tradeoff/);
  await sheets.getByText('Case', { exact:true }).tap();
  assert.match(await page.locator('.mobile-entry').innerText(), /Transit access/);
  await page.locator('#mobile-next').tap();
  assert.equal(await page.locator('#mobile-speech option').first().textContent(), '1AC · 1 entry');
  assert.match(await page.locator('#mobile-view-label').innerText(), /1AC running/);
  await page.locator('#mobile-return').tap();
  assert.equal(await page.evaluate(()=>R.run.id), '1AC');
  assert.equal(await page.locator('.mobile-entry').count(), 1);
}));

async function blockRoundWrites(page) {
  await page.evaluate(()=>{
    const write = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key,value) {
      if (key === L.STORE_KEYS.round) throw new DOMException('Full','QuotaExceededError');
      return write.call(this,key,value);
    };
    window.restoreWrite = () => { Storage.prototype.setItem = write; };
  });
}

// Why: a failed browser write must not encourage a judge to reload and lose the only copy of a draft.
test('phone Flow distinguishes a failed save from recovery on the next edit',()=>pageFor(async page=>{
  await page.locator('#mobile-compose-toggle').tap();
  await blockRoundWrites(page);
  await page.fill('#mobile-analytic','Transit');
  assert.equal(await page.locator('.mobile-save').innerText(),'Not saved');
  await page.evaluate(()=>window.restoreWrite());
  await page.fill('#mobile-analytic','Transit costs');
  assert.equal(await page.locator('.mobile-save').innerText(),'Draft saved here');
  await page.reload();
  await page.locator('#mobile-analytic').waitFor();
  assert.equal(await page.inputValue('#mobile-analytic'),'Transit costs');
}));

// Why: judges need to know whether they can safely reload a draft after checking another speech.
test('phone Flow keeps the save warning across speeches and clears it when reopening Add saves the draft',()=>pageFor(async page=>{
  const add = page.locator('#mobile-compose-toggle'), status = page.locator('.mobile-save');
  await add.tap();
  await blockRoundWrites(page);
  await page.fill('#mobile-analytic','Transit');
  await page.locator('#mobile-next').tap();
  assert.equal(await page.inputValue('#mobile-analytic'),'');
  assert.equal(await status.innerText(),'Not saved');
  await page.locator('#mobile-previous').tap();
  assert.equal(await page.inputValue('#mobile-analytic'),'Transit');
  assert.equal(await status.innerText(),'Not saved');
  await page.locator('#mobile-compose-close').tap();
  await page.evaluate(()=>window.restoreWrite());
  await add.tap();
  assert.equal(await status.innerText(),'Draft saved here');
  await page.reload();
  await page.locator('#mobile-analytic').waitFor();
  assert.equal(await page.inputValue('#mobile-analytic'),'Transit');
}));

// Why: the Add form said "Add an entry to 1AC" while the clock had moved on, and Save put the argument in 1NC. An argument
// in the wrong speech is a wrong flow, and the judge has no sign of it.
test('Add saves to the speech it names when the clock moves on, and the list and the picker name the same speech',async()=>{
  await pageFor(async page=>{
    const fixture=await sample(page);
    const seen=()=>page.evaluate(()=>[document.querySelector('#mobile-speech').value,document.querySelector('#mobile-add-label').textContent,FlowMobile.speech()]);
    const speechOf=(title)=>page.evaluate((t)=>R.itemFlow.items.find(i=>i.title===t)?.speech,title);
    await page.evaluate(()=>{selectSpeech(speechIdx('1AC'));renderFlow();});
    // Without Add open the flow follows the speech the judge picks.
    await page.evaluate(()=>selectSpeech(speechIdx('1NC'))); assert.deepEqual(await seen(),['1NC','Add an entry to 1NC','1NC']);
    assert.equal(await page.locator(`[data-entry="${fixture.reply}"]`).count(),1);
    await page.evaluate(()=>{selectSpeech(speechIdx('1AC'));startSpeech();selectSpeech(speechIdx('1NC'));pauseSpeech();}); assert.deepEqual(await seen(),['1AC','Add an entry to 1AC','1AC'],'a pause goes back to the speech of the clock');
    // Add is open with half a word: the clock goes on, the form and its words stay, and Save goes to 1AC.
    await page.locator('#mobile-compose-toggle').click(); await page.locator('#mobile-analytic').fill('Late argu');
    await page.evaluate(()=>selectSpeech(speechIdx('1NC')));
    assert.deepEqual(await seen(),['1AC','Add an entry to 1AC','1AC']); assert.equal(await page.locator('#mobile-analytic').inputValue(),'Late argu');
    await page.locator('#mobile-analytic').press('End'); await page.keyboard.type('ment'); await page.keyboard.press('Enter');
    assert.equal(await speechOf('Late argument'),'1AC'); assert.equal(await page.locator('[data-entry]',{hasText:'Late argument'}).count(),1,'the new entry shows');
    // The next entry in the open form goes to the same speech.
    await page.keyboard.type('Second one'); await page.keyboard.press('Enter'); assert.equal(await speechOf('Second one'),'1AC');
    // A reload with words in the form keeps both.
    await page.keyboard.type('Third'); await page.reload(); await page.evaluate(()=>acctBoot); await page.locator('#flow-mobile-compose').waitFor();
    assert.deepEqual(await seen(),['1AC','Add an entry to 1AC','1AC']); assert.equal(await page.locator('#mobile-analytic').inputValue(),'Third');
    await page.locator('#mobile-analytic').press('Enter'); assert.equal(await speechOf('Third'),'1AC');
    // Closed: the flow shows the speech of the clock again.
    await page.locator('#mobile-compose-close').click(); assert.deepEqual(await seen(),['1NC','Add an entry to 1NC','1NC']);
    // Add is open and EMPTY, as after every Save: it goes on with the clock, and the next entry is saved in that speech.
    await page.evaluate(()=>{R.transcripts['1NC']='Words of 1NC';selectSpeech(speechIdx('1AC'));}); await page.locator('#mobile-compose-toggle').click();
    await page.locator('#mobile-analytic').fill('First one'); await page.keyboard.press('Enter'); assert.equal(await speechOf('First one'),'1AC');
    await page.evaluate(()=>selectSpeech(speechIdx('1NC'))); assert.deepEqual(await seen(),['1NC','Add an entry to 1NC','1NC']);
    assert.deepEqual(await page.evaluate(()=>[document.querySelector('#tr-drawer-label').textContent===FMT().speeches[speechIdx('1NC')].label,document.querySelector('#transcript-big').value]),[true,'Words of 1NC'],'the transcript is of that speech too');
    await page.reload(); await page.evaluate(()=>acctBoot); await page.locator('#flow-mobile-compose').waitFor(); assert.deepEqual(await seen(),['1NC','Add an entry to 1NC','1NC']);
    await page.locator('#mobile-analytic').fill('An answer'); await page.keyboard.press('Enter'); assert.equal(await speechOf('An answer'),'1NC');
    // A clock step that shows the same speech (cross-ex) and then the first word: the form keeps the word and its speech when the clock goes on.
    await page.evaluate(()=>selectSpeech(speechIdx('1AC'))); assert.deepEqual(await seen(),['1AC','Add an entry to 1AC','1AC']); await page.evaluate(()=>{selectSpeech(speechIdx('1AC')+1);startSpeech();pauseSpeech();});
    await page.locator('#mobile-analytic').focus(); await page.keyboard.type('Late words'); await page.evaluate(()=>selectSpeech(speechIdx('1NC'))); assert.deepEqual([await seen(),await page.locator('#mobile-analytic').inputValue()],[['1AC','Add an entry to 1AC','1AC'],'Late words']);
    await page.keyboard.press('Enter'); assert.equal(await speechOf('Late words'),'1AC');
    // A pause in the same speech closes nothing that is open.
    await page.locator('#mobile-tools').click(); await page.evaluate(()=>{startSpeech();FlowMobile.showRelated(R.itemFlow.items.find(i=>i.title==='An answer').id);}); assert.equal(await page.evaluate(()=>FlowMobile.panelOpen()),'related');
    await page.evaluate(()=>pauseSpeech()); assert.equal(await page.evaluate(()=>FlowMobile.panelOpen()),'related'); await page.evaluate(()=>FlowMobile.panel(null));
    // An edit that is open stays with its entry when the speech changes.
    await page.locator(`[data-entry="${fixture.reply}"] [data-item-action="menu"]`).click(); await page.locator(`[data-entry="${fixture.reply}"] [data-item-action="edit"]`).click();
    await page.locator('.item-editor [name="title"]').fill('Edited reply'); await page.evaluate(()=>selectSpeech(speechIdx('2AC')));
    assert.equal(await page.locator('.item-editor [name="title"]').inputValue(),'Edited reply'); await page.locator('.item-editor [name="title"]').press('Enter');
    assert.deepEqual(await page.evaluate((id)=>{const e=R.itemFlow.items.find(i=>i.id===id);return [e.title,e.speech];},fixture.reply),['Edited reply','1NC']);
  });
});

// Why: each repair of the open Add form found a next order of steps that put words into another speech. This walks at random, with a
// fixed seed: the form always names the speech where Save puts the entry, a clock step never takes a form with words away, and no typed
// word goes. ADD_WALK=seed,steps runs another or a longer walk.
test('a random walk with Add, the clock and the views keeps every typed word in the speech that the form named', async()=>{
  const [seed,steps]=(process.env.ADD_WALK||'7,160').split(',').map(Number); let n=seed; // mulberry32
  const rnd=()=>{n=(n+0x6D2B79F5)|0;let x=Math.imul(n^(n>>>15),1|n);x=(x+Math.imul(x^(x>>>7),61|x))^x;return((x^(x>>>14))>>>0)/4294967296;}, one=(list)=>list[Math.floor(rnd()*list.length)];
  await pageFor(async page=>{
    const fixture=await sample(page); await page.evaluate(()=>{const A=L.atomicFlow;A.addGroup(R.itemFlow.sheets[0],'Second');save();renderFlow();});
    const look=()=>page.evaluate(()=>{const form=document.querySelector('#flow-mobile-compose'),val=(o)=>Object.values(o||{}).join(' ');
      return {open:!form.hidden,heading:document.querySelector('#mobile-add-label').textContent.replace('Add an entry to ',''),target:form.dataset.target,speech:FlowMobile.speech(),group:document.querySelector('#mobile-group').value,
        words:[...form.elements].filter(e=>e.name&&e.matches('input,textarea')).map(e=>e.value).join(' '),title:form.elements.title.value,
        drafts:Object.entries(R.mobileFlow?.drafts||{}).map(([k,d])=>[k,typeof d==='string'?d:val(d)]),items:R.itemFlow.items.map(i=>[i.speech+':'+i.group,[i.title,i.author,i.date,i.notes].join(' ')])};});
    const typed=new Map(), trail=[]; let word=0;
    const act={
      add:()=>page.evaluate(()=>{const b=document.querySelector('#mobile-compose-toggle');if(!b.disabled&&b.getAttribute('aria-expanded')!=='true')b.click();}),
      close:()=>page.evaluate(()=>{const b=document.querySelector('#mobile-compose-close');if(b.offsetParent)b.click();}),
      type:async()=>{const at=await look();if(!at.open)return;const f=page.locator('#flow-mobile-compose [name="'+one(['title','title','title','notes','author'])+'"]');await f.focus();await page.keyboard.press('End');const w='w'+(++word)+'x';typed.set(w,at.heading+':'+at.group);await page.keyboard.type(w+' ');},
      save:async()=>{const at=await look();if(!at.open)return;await page.locator('#mobile-analytic').focus();await page.keyboard.press('Enter');},
      step:()=>page.evaluate(d=>selectSpeech(Math.max(0,Math.min(FMT().speeches.length-1,R.cur+d))),one([1,1,1,-1])),
      jump:()=>page.evaluate(x=>selectSpeech(Math.floor(x*FMT().speeches.length)),rnd()),
      clock:()=>page.evaluate(()=>toggleClock()),
      view:()=>page.evaluate(id=>{const b=document.querySelector(id);if(!b.disabled)b.click();},one(['#mobile-previous','#mobile-next'])),
      group:()=>page.evaluate(()=>{const g=document.querySelector('#mobile-group');if(!g.offsetParent||g.options.length<2)return;g.selectedIndex=(g.selectedIndex+1)%g.options.length;g.dispatchEvent(new Event('change',{bubbles:true}));}),
      links:()=>page.evaluate(id=>{if(R.itemFlow.items.some(i=>i.id===id))FlowMobile.showRelated(id);},fixture.reply),
      tools:()=>page.evaluate(()=>document.querySelector('#mobile-tools').click()),
      reload:async()=>{await page.reload();await page.evaluate(()=>acctBoot);},
    };
    const bag=['add','add','add','type','type','type','type','type','save','save','step','step','step','jump','clock','clock','group','links','tools','close','reload'];
    for(let i=0;i<steps;i++){
      const name=one(i<steps*0.7?bag:[...bag,'view','view']),was=await look(); // a view picked by hand stays, so the clock leads first
      trail.push(name+(was.open?'@'+was.heading+(was.words.trim()?'+':''):'')); await act[name](); const now=await look(), where='seed '+seed+', step '+i+': '+trail.slice(-9).join(' > ');
      if(now.open){assert.equal(now.heading,now.speech.replace('unspecified','Speech unspecified'),where);assert.equal(now.target,now.speech+':'+now.group,where);}
      if(['step','jump','clock'].includes(name)&&was.open&&was.words.trim())assert.deepEqual([now.open,now.heading,now.words],[true,was.heading,was.words],'the clock took a form with words away. '+where);
      if(name==='save'&&was.open&&was.title.trim())assert.ok(now.items.some(([at,w])=>at===was.heading+':'+was.group&&w.includes(was.title.trim())),'saved in the speech that the form named. '+where);
      for(const [w,at] of typed){const places=[...now.drafts,...now.items].filter(([,text])=>text.split(/\s+/).includes(w)).map(([k])=>k);assert.deepEqual(places,[at],w+' is in its own speech, one time. '+where);}
    }
    assert.ok(typed.size>steps/12);
  }, undefined, { serviceWorkers:'block' }); // many quick loads: the offline worker sometimes drops a script then, which is not what this looks at
});
