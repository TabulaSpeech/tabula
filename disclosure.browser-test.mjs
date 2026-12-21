import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {build as buildDebate} from './build-app.mjs';
import {build as buildEvents} from './build-events.mjs';
import {serve} from './events/tools/serve.mjs';
import { answerAccount, debateRecord, eventsRecord } from './test-caps.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
// Why: removing triangle markers must preserve discoverable controls, keyboard and touch access, and in-progress form values.
test('content disclosures use plus/minus in built Debate and Events without changing user work', {timeout:120000}, async()=>{
 const temp=mkdtempSync(join(tmpdir(),'tabula-disclosures-'));let browser;const servers=[];const errors=[];const posts=[];
 try{
  const debate=await serve(buildDebate(join(temp,'debate')));servers.push(debate);
  const events=await serve(buildEvents(join(temp,'events')));servers.push(events);
  browser=await chromium.launch();
  for(const width of [320,390,1440])for(const theme of ['light','dark'])for(const app of ['debate','events']){
   const context=await browser.newContext({viewport:{width,height:900},colorScheme:theme,hasTouch:width<820,serviceWorkers:'block'});
   await context.route('**/api/**',r=>r.fulfill({status:401,json:{}}));
   // CHANGED: AI is off unless the server allows it, so it does here (was: every API call answers 401).
   await answerAccount(context,app==='debate'?debateRecord():eventsRecord());
   // CHANGED: the AI tools switch starts off and hides the AI preferences; this check opens them, so it is on.
   await context.addInitScript(()=>localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,recOn:false,theme:'light',aiTools:true})));
   context.on('request',r=>{if(r.method()!=='GET')posts.push(r.method()+' '+r.url());});
   const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
   await page.goto(app==='debate'?debate.url:events.url+'/#/new/hi');
   if(app==='debate'){
    await page.evaluate(()=>acctBoot);
    if(width<820)await page.locator('#family-account > summary').click();
    await page.locator('#settings-btn').click();
   }else await page.locator('html[data-ready="true"]').waitFor();
   await page.evaluate(theme=>document.documentElement.dataset.theme=theme,theme);
   const summary=page.locator(app==='debate'?'#ai-device-preferences summary':'#setup-more > summary');await summary.waitFor();
   assert.equal(await summary.evaluate(n=>getComputedStyle(n).listStyleType),'none','native triangle is hidden');
   const box=await summary.boundingBox();assert.ok(box.height>=44&&box.width>=44,'full usable row');
   const before=await page.locator('input:visible').evaluateAll(nodes=>nodes.map(n=>[n.id,n.value]));
   if(app==='events'){
    assert.equal(await summary.locator('svg:visible').count(),1);
    assert.equal(await summary.locator('svg:visible use').getAttribute('href'),'#i-plus');
   }else assert.match(await summary.evaluate(n=>getComputedStyle(n,'::before').backgroundSize),/1.5px 10px/);
   await summary.focus();await page.keyboard.press('Enter');assert.equal(await summary.evaluate(n=>n.parentElement.open),true);
   if(app==='events')assert.equal(await summary.locator('svg:visible use').getAttribute('href'),'#i-minus');
   else assert.match(await summary.evaluate(n=>getComputedStyle(n,'::before').backgroundSize),/0px 0px/);
   if(app==='debate'){await page.locator('#pref-device-mode').selectOption('custom');await page.locator('#pref-device-style').fill('Use short sentences for this test.');}
   else await page.locator('#setup-level').selectOption('elim');
   if(process.env.STATUS_EVIDENCE){mkdirSync(process.env.STATUS_EVIDENCE,{recursive:true});await page.screenshot({path:join(process.env.STATUS_EVIDENCE,app+'-'+theme+'-'+width+'.png'),fullPage:true});}
   await summary.focus();await page.keyboard.press('Enter');assert.equal(await summary.evaluate(n=>n.parentElement.open),false);
   await page.keyboard.press('Enter');
   if(app==='debate')assert.equal(await page.locator('#pref-device-style').inputValue(),'Use short sentences for this test.','entered preferences survive collapse');
   else assert.equal(await page.locator('#setup-level').inputValue(),'elim','round setup survives collapse');
   await page.keyboard.press('Enter');
   if(width<820){await summary.tap();assert.equal(await summary.evaluate(n=>n.parentElement.open),true);await summary.tap();assert.equal(await summary.evaluate(n=>n.parentElement.open),false);}
   assert.deepEqual(await page.locator('input:visible').evaluateAll(nodes=>nodes.map(n=>[n.id,n.value])),before,'disclosure leaves entered values intact');
   assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'no horizontal overflow');
   await context.close();
  }
  assert.deepEqual(errors,[]);assert.deepEqual(posts,[],'fold controls never submit work');
 }finally{await browser?.close();await Promise.all(servers.map(s=>s.close()));rmSync(temp,{recursive:true,force:true});}
});
