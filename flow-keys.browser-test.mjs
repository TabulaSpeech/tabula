import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from './build-app.mjs';
import {serve} from './events/tools/serve.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');

// Why: a judge in a fast round flows from the keyboard alone; if any step of this loop drops focus, saves the wrong
// row or fires a second action, they must reach for the mouse mid-speech and miss arguments (docs/design/KEYBOARD.md).
test('Flow keyboard workflow: enter the grid, answer line by line, edit, extend, remove, switch sheets, prep and jump to the ballot', {timeout:180000}, async()=>{
  const tmp=mkdtempSync(join(existsSync('/Volumes/cre-scratch')?'/Volumes/cre-scratch':tmpdir(),'flow-keys-'));let server,browser;
  try{
    server=await serve(build(tmp+'/app'));browser=await chromium.launch();
    for(const theme of ['light','dark']){
      const context=await browser.newContext({viewport:{width:1440,height:1000},colorScheme:theme});
      // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
      // dialog covers the page under test (was: no aiToolsNote).
      await context.addInitScript(()=>localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown',recOn:false})));
      const page=await context.newPage();await page.goto(server.url);
      await page.evaluate(()=>{
        R=freshRound();R.started=true;const A=L.atomicFlow,f=A.migrate(R),g=f.sheets[0].groups[0];
        A.addItem(f,g,'1AC',{title:'Adv 1 warming'});A.addItem(f,g,'1AC',{title:'Adv 2 econ'});
        save();renderFlow();renderClock();document.activeElement?.blur();
      });
      const label=()=>page.evaluate(()=>document.activeElement?.getAttribute('aria-label')||document.activeElement?.name||'');
      const items=()=>page.evaluate(()=>{const f=FlowItems.flow();return f.items.filter(i=>!i.removed).map(i=>({title:i.title,speech:i.speech,links:i.links.map(k=>f.items.find(x=>x.id===k)?.title),from:Boolean(i.from)}));});

      // Enter with nothing focused puts the cursor on the + Entry of the speech being shown.
      await page.keyboard.press('Enter');
      assert.equal(await label(),'Add entry in 1AC, Case',theme);
      // Down to the first card, Right to the empty 1NC cell beside it.
      await page.keyboard.press('ArrowDown');assert.equal(await label(),'Details for Adv 1 warming');
      await page.keyboard.press('ArrowRight');assert.match(await label(),/^Empty, 1NC/);
      // Enter writes in that cell as an answer; Enter saves and opens the answer to the next argument.
      await page.keyboard.press('Enter');
      assert.match(await page.locator('.item-response-target').textContent(),/Adv 1 warming/);
      await page.keyboard.type('No warming');await page.keyboard.press('Enter');
      assert.match(await page.locator('.item-response-target').textContent(),/Adv 2 econ/,'the next row opens at once');
      await page.keyboard.type('Econ resilient');await page.keyboard.press('Enter');
      const answered=await items();
      assert.deepEqual(answered.filter(i=>i.speech==='1NC').map(i=>[i.title,i.links[0]]),[['No warming','Adv 1 warming'],['Econ resilient','Adv 2 econ']]);
      assert.equal(await page.locator('.item-editor').count(),0,'no box is left open after the last row');

      // F2 edits with the caret at the end; Esc keeps the draft and puts the cursor back on the card.
      await page.locator('[data-entry] .item-text').first().focus();
      await page.keyboard.press('F2');
      assert.equal(await page.evaluate(()=>document.activeElement.selectionStart===document.activeElement.value.length),true);
      await page.keyboard.type(' big');await page.keyboard.press('Escape');
      assert.equal(await label(),'Details for Adv 1 warming');
      assert.equal((await items())[0].title,'Adv 1 warming','Esc does not save');
      await page.keyboard.press('F2');
      assert.equal(await page.evaluate(()=>document.activeElement.value),'Adv 1 warming big','the kept draft comes back');
      await page.locator('[data-item-action="cancel-editor"]').click();

      // Space on a card runs the clock and does not open the card's details. (Recording is off, so no notice opens.)
      await page.locator('[data-entry] .item-text').first().focus();
      await page.keyboard.press(' ');
      assert.equal(await page.evaluate(()=>Boolean(R.run)),true);
      assert.equal(await page.locator('dialog[open]').count(),0);
      // ⌘ / Ctrl + Shift + ↓ shows the next speech and the running clock keeps running.
      await page.keyboard.press('Control+Shift+ArrowDown');
      assert.deepEqual(await page.evaluate(()=>[R.cur,Boolean(R.run),R.run?.id]),[1,true,'1AC']);
      await page.keyboard.press('Control+Shift+ArrowUp');
      assert.equal(await page.evaluate(()=>R.cur),0);
      await page.keyboard.press(' ');
      assert.equal(await page.evaluate(()=>Boolean(R.run)),false);

      // Shift + F10 opens the card's options; Esc closes them and puts the cursor back on the card. The first Esc may
      // close the label tip that keyboard focus shows on "Edit" (one Esc per layer, spec S0.4), so allow a second one.
      await page.keyboard.press('Shift+F10');
      assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'Edit');
      for(let i=0;i<2&&await page.locator('[data-entry] > .item-tools').count();i++)await page.keyboard.press('Escape');
      assert.equal(await page.locator('[data-entry] > .item-tools').count(),0);
      assert.equal(await label(),'Details for Adv 1 warming');

      // Shift + → extends the 1NC answer into the 2NC; Delete removes the copy with an Undo.
      await page.getByRole('button',{name:'Details for No warming',exact:true}).focus();
      await page.keyboard.press('Shift+ArrowRight');
      assert.deepEqual((await items()).filter(i=>i.from).map(i=>[i.title,i.speech]),[['No warming','2NC']]);
      assert.equal(await label(),'Details for No warming','the cursor follows the copy');
      assert.equal(await page.evaluate(()=>FlowItems.flow().items.find(i=>i.id===document.activeElement.closest('[data-entry]').dataset.entry).speech),'2NC');
      await page.keyboard.press('Delete');
      assert.equal((await items()).filter(i=>i.from).length,0);
      assert.equal(await page.getByRole('button',{name:/^Undo/}).count(),1);

      // ⌘ / Ctrl + Shift + → goes to the next sheet with the cursor still in the grid.
      await page.locator('[data-entry] .item-text').first().focus();
      await page.keyboard.press('Control+Shift+ArrowRight');
      assert.equal(await page.evaluate(()=>R.flowIdx),1);
      assert.equal(await page.evaluate(()=>Boolean(document.activeElement.closest('#flow'))),true);
      await page.keyboard.press('Control+Shift+ArrowLeft');
      assert.equal(await page.evaluate(()=>R.flowIdx),0);
      assert.equal(await label(),'Details for Adv 1 warming','the cursor comes back to where it was on that sheet');

      // ⌘ / Ctrl + Shift + , and . run the prep clocks, also while typing, and the box keeps its text.
      await page.keyboard.press('F2');await page.keyboard.type(' x');
      await page.keyboard.press('Control+Shift+Comma');
      assert.equal(await page.evaluate(()=>R.prepRun?.side),'aff');
      await page.keyboard.press('Control+Shift+Period');
      assert.equal(await page.evaluate(()=>R.prepRun?.side),'neg');
      await page.keyboard.press('Control+Shift+Period');
      assert.equal(await page.evaluate(()=>R.prepRun),null);
      assert.equal(await page.evaluate(()=>document.activeElement.value),'Adv 1 warming x');

      // ⌘ / Ctrl + Shift + Enter in the box jumps without saving; back on Flow the box has the cursor again.
      await page.keyboard.press('Control+Shift+Enter');
      assert.equal(await page.evaluate(()=>R.tab),'ballot');
      assert.equal((await items())[0].title,'Adv 1 warming','the jump does not save the box');
      await page.keyboard.press('Control+Shift+Enter');
      assert.equal(await page.evaluate(()=>[R.tab,document.activeElement.value]).then(([t,v])=>t+':'+v),'flow:Adv 1 warming x');
      await page.locator('[data-item-action="cancel-editor"]').click();
      await page.locator('[data-entry] .item-text').first().focus();

      // ⌘ / Ctrl + Shift + Enter goes to the ballot and back to the same flow cursor.
      await page.keyboard.press('Control+Shift+Enter');
      assert.equal(await page.evaluate(()=>R.tab),'ballot');
      // CHANGED: the winner's box has the focus, because an arrow key on a winner picks a side. Old line:
      // assert.equal(await page.evaluate(()=>document.activeElement.name),'winner');
      assert.equal(await page.evaluate(()=>document.activeElement.className),'b-winner');
      await page.keyboard.press('Control+Shift+Enter');
      assert.equal(await page.evaluate(()=>R.tab),'flow');
      assert.equal(await label(),'Details for Adv 1 warming');
      await context.close();
    }
  }finally{await browser?.close();await server?.close();rmSync(tmp,{recursive:true,force:true});}
});

// Why: a judge who flows with Enter typed into a box that stood behind the clock bar and could not see the words.
const seen=(page)=>page.evaluate(()=>{const r=document.activeElement.closest('.item-editor').getBoundingClientRect(),up=document.querySelector('header').getBoundingClientRect().bottom;
  const low=Math.min(innerHeight,...[...document.querySelectorAll('.roundbar,#flow-mobile-compose')].map(e=>e.getBoundingClientRect()).filter(b=>b.height).map(b=>b.top));
  return r.top>=up-1&&r.bottom<=low+1?'in view':JSON.stringify({top:r.top,bottom:r.bottom,header:up,bar:low});});
const flowPage=async(browser,url,viewport,entries)=>{
  const page=await browser.newPage({viewport});
  await page.addInitScript(()=>localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown',recOn:false})));
  await page.goto(url);
  await page.evaluate((n)=>{R=freshRound();R.started=true;const A=L.atomicFlow,f=A.migrate(R);for(let i=1;i<=n;i++)A.addItem(f,f.sheets[0].groups[0],'1AC',{title:'Reason '+i});save();renderFlow();renderClock();document.activeElement?.blur();},entries);
  return page;
};
test('the entry box stands between the header and the clock bar, with Save: 12 entries in a row on a laptop, and each edit on a phone width',{timeout:120000},async()=>{
  const tmp=mkdtempSync(join(tmpdir(),'flow-box-'));let server,browser;
  try{
    server=await serve(build(tmp+'/app'));browser=await chromium.launch();
    for(const viewport of [{width:1280,height:720},{width:1440,height:900}]){
      const page=await flowPage(browser,server.url,viewport,1);
      await page.locator('[data-item-action="new"][data-speech="1AC"]').first().click();
      for(let i=1;i<=12;i++){assert.equal(await seen(page),'in view',viewport.width+', entry '+i);await page.keyboard.type('Entry '+i);await page.keyboard.press('Enter');}
      assert.equal(await page.locator('[data-entry]').count(),13);
      // A box that is in view already stays where it is.
      const at=()=>page.evaluate(()=>[scrollY,document.activeElement.closest('.item-editor').getBoundingClientRect().top]);
      const before=await at();await page.evaluate(()=>{document.activeElement.blur();FlowItems.focusCursor();});
      assert.deepEqual(await at(),before,'no jump');
      await page.close();
    }
    // On a low window the box moves the page; the ballot still opens at its top, and Flow comes back as it was.
    const low=await flowPage(browser,server.url,{width:1366,height:560},1);
    await low.locator('[data-item-action="new"][data-speech="1AC"]').first().click();
    for(let i=1;i<=3;i++){await low.keyboard.type('Entry '+i);await low.keyboard.press('Enter');}
    const flowAt=await low.evaluate(()=>scrollY);assert.ok(flowAt>0,'the box moved the page');
    await low.evaluate(()=>showTab('ballot'));assert.equal(await low.evaluate(()=>scrollY),0);
    await low.evaluate(()=>showTab('flow'));assert.equal(await low.evaluate(()=>scrollY),flowAt);
    // The box closes first: the page gets shorter and the browser moves it a little by itself.
    await low.keyboard.press('Control+Shift+Enter');await low.keyboard.press('Control+Shift+Enter');await low.keyboard.press('Escape');
    assert.equal(await low.locator('.item-editor').count(),0);
    await low.evaluate(()=>showTab('ballot'));assert.equal(await low.evaluate(()=>scrollY),0,'after the box is closed');
    await low.close();
    for(const viewport of [{width:390,height:664},{width:320,height:568}]){
      const page=await flowPage(browser,server.url,viewport,12);
      for(let i=0;i<12;i++){
        const entry=page.locator('[data-entry]').nth(i);await entry.locator('[data-item-action="menu"]').press('Enter');await entry.locator('[data-item-action="edit"]').press('Enter');await page.locator('.item-editor').waitFor();
        assert.equal(await seen(page),'in view',viewport.width+', edit '+(i+1));
        await page.keyboard.press('Escape');
      }
      // Up the list too: an entry that stands half behind the header opens in view, with its label.
      for(let i=11;i>=0;i--){
        const entry=page.locator('[data-entry]').nth(i);await entry.locator('[data-item-action="menu"]').press('Enter');
        await page.evaluate((n)=>{const e=document.querySelectorAll('[data-entry]')[n];scrollBy(0,e.getBoundingClientRect().top-10);e.querySelector('[data-item-action="edit"]').click();},i);
        assert.equal(await seen(page),'in view',viewport.width+', edit '+(i+1)+' on the way up');
        await page.keyboard.press('Escape');
      }
      await page.close();
    }
  }finally{await browser?.close();await server?.close();rmSync(tmp,{recursive:true,force:true});}
});
