import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync,mkdirSync,existsSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {build} from './build-app.mjs';
import {serve} from './events/tools/serve.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
// Why: source hints must reveal origin without inventing spoken evidence, changing a card, or interrupting scanning.
test('Flow source cues preserve evidence, hide explanations, and respond only to deliberate interaction', {timeout:120000},async()=>{
 const tmp=mkdtempSync(join(existsSync('/Volumes/cre-scratch') ? '/Volumes/cre-scratch' : tmpdir(), 'flow-source-'));let server,browser;
 try{server=await serve(build(tmp+'/app'));browser=await chromium.launch();
 for(const theme of ['light','dark'])for(const width of [390,1440]){
 const context=await browser.newContext({viewport:{width,height:1000},colorScheme:theme,hasTouch:width===390});
 // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
 // dialog covers the page under test (was: no aiToolsNote).
 await context.addInitScript(()=>localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown'})));
 const page=await context.newPage();await page.goto(server.url);await page.locator('#start-flow').click();
 await page.evaluate(()=>{
 R=freshRound();R.started=true;const A=L.atomicFlow,f=A.migrate(R),g=f.sheets[0].groups[0],speech=FMT().flowSpeeches[0];
 const add=(title,source)=>A.addItem(f,g,speech,{title,author:'Rivera',date:'2025'},{source});
 add('Manual argument','manual');add('Audio argument','transcript');add('Document pending','document');
 const matched=add('Document matched','document');matched.status='read';matched.observations=[{speech,quote:'Spoken substance',position:0}];
 A.setStatus(add('Document confirmed','document'),'read');A.setStatus(add('Document not read','document'),'unread');
 save();renderFlow();renderClock();if(FlowMobile.active())document.querySelector('#phone-show-flow')?.click();
 });
 const cues=page.locator('.flow-source-cue');await cues.first().waitFor();assert.equal(await cues.count(),5);
 assert.deepEqual(await cues.evaluateAll(ns=>ns.map(n=>({icons:[...n.querySelectorAll('svg')].map(s=>s.dataset.sourceIcon),state:n.dataset.sourceState}))),[{icons:['audio'],state:'neutral'},{icons:['document','pending'],state:'pending'},{icons:['document','audio'],state:'matched'},{icons:['document','check'],state:'confirmed'},{icons:['document','unread'],state:'unread'}]);
 const before=await page.evaluate(()=>JSON.stringify(R.itemFlow));
 const facts=await page.evaluate(()=>({manual:FlowSource.describe({source:'manual'}),unknown:FlowSource.describe({source:'legacyAI'}),override:FlowSource.describe({source:'document',status:'unread',statusOverride:true,speech:'1AC',observations:[{speech:'1AC',quote:'x',position:0}]}),extension:FlowSource.describe({source:'manual',origin:'document',from:'old',status:'unconfirmed',speech:'2AC',observations:[]})}));
 assert.equal(facts.manual,null);assert.deepEqual(facts.unknown.icons,[]);assert.equal(facts.override.state,'unread');assert.equal(facts.extension.state,'pending');
 assert.equal(await page.locator('#tip-label').isVisible(),false);
 const target=page.getByRole('button',{name:'From document. Matched in transcript',exact:true});
 await target.hover();await page.waitForTimeout(300);assert.equal(await page.locator('#tip-label').isVisible(),false);
 await page.waitForTimeout(550);await page.locator('#tip-label').waitFor();assert.match(await page.locator('#tip-label').innerText(),/Matched in transcript/);
 await page.keyboard.press('Escape');assert.equal(await page.locator('#tip-label').isVisible(),false);
 await page.waitForTimeout(await page.evaluate(()=>L.ESC_FOCUS_QUIET_MS+20));
 await page.mouse.move(0,0);await page.keyboard.press('Tab');await target.focus();await page.locator('#tip-label').waitFor();
 await page.keyboard.press('Escape');await target.blur();
 if(width===390){await target.dispatchEvent('pointerdown',{pointerType:'touch'});await page.waitForTimeout(550);await target.dispatchEvent('pointerup',{pointerType:'touch'});await page.locator('#tip-label').waitFor();const cardBox=await page.locator('.flow-item').first().boundingBox();await page.touchscreen.tap(width-2,cardBox.y+10);assert.equal(await page.locator('#tip-label').isVisible(),false);}
 assert.equal(await page.evaluate(()=>JSON.stringify(R.itemFlow)),before);
 await target.hover();await page.waitForTimeout(850);await page.evaluate(()=>renderFlow());await page.waitForTimeout(50);assert.equal(await page.locator('#tip-label').isVisible(),false);
 if(process.env.FLOW_SOURCE_EVIDENCE){mkdirSync(process.env.FLOW_SOURCE_EVIDENCE,{recursive:true});await page.screenshot({path:process.env.FLOW_SOURCE_EVIDENCE+'/'+theme+'-'+width+'.png',fullPage:true});}
 await context.close();
 }
 }finally{await browser?.close();await server?.close();rmSync(tmp,{recursive:true,force:true});}
});
