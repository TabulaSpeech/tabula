// Synthetic transport fixtures drive the real built Debate UI. This is not Worker authorization proof.
import test,{before,after} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRequire} from 'node:module';
import {build} from './build-app.mjs';
import {serve} from './events/tools/serve.mjs';
import {tempDir} from './test-temp.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const account='coach_123456',program='school_123456',student='student_123456';
let scratch,server,offServer,browser;
// The feature ships switched off (js/practice-feedback.js). These tests drive a build with the switch
// turned on, so they prove the switch is real; offServer serves the build exactly as it ships.
function switchedOn(dir){const f=join(dir,'js','practice-feedback.js'),src=readFileSync(f,'utf8');assert.equal(src.split('const SCHOOL_ACCOUNT_ON = false;').length,2,'the shipped switch is off');writeFileSync(f,src.replace('const SCHOOL_ACCOUNT_ON = false;','const SCHOOL_ACCOUNT_ON = true;'));return dir;}
before(async()=>{scratch=process.env.KEEP_TEST_EVIDENCE?mkdtempSync(join(tmpdir(),'debate-focused-ui-')):tempDir('debate-focused-ui-');mkdirSync(join(scratch,'evidence'));server=await serve(switchedOn(build(join(scratch,'app'))));offServer=await serve(build(join(scratch,'app-off')));browser=await chromium.launch();console.log('Rendered evidence: '+join(scratch,'evidence')+(process.env.KEEP_TEST_EVIDENCE?'':' (deleted when the run ends; set KEEP_TEST_EVIDENCE=1 to keep it)'));});
after(async()=>{await browser?.close();await server?.close();await offServer?.close();});
async function pageFor(fn,{width=390,theme='light',mode='ready'}={}) {
  const context=await browser.newContext({viewport:{width,height:960},colorScheme:theme});
  // CHANGED: these saved settings are of a device that used AI, so the one-time AI tools note counts as seen too, or its
  // dialog covers the page under test (was: no aiToolsNote).
  await context.addInitScript(({theme})=>{localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown',theme}));},{theme});
  const page=await context.newPage(),errors=[],posts=[],requests=[];let currentAccount=account,dropReply=false;
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/v1/**',async route=>{
    const req=route.request(),path=new URL(req.url()).pathname;requests.push({path,method:req.method(),headers:req.headers()});
    let status=200,data={};
    if(path==='/api/v1/me') {if(mode==='signedout'){status=401;data={error:'signed_out'};}else data={id:currentAccount};}
    else if(path==='/api/v1/me/profile')data={displayName:'Coach',paradigm:'',programs:mode==='role'?[]:[{id:program,name:'Lakeside Speech and Debate',role:'coach'}]};
    else if(path.includes('/practice-feedback')){
      if(req.headers()['x-tabula-account']!==currentAccount){status=409;data={error:'account_changed'};}
      else if(mode==='refused'){status=403;data={error:'not_allowed'};}
      else if(req.method()==='POST'){posts.push(req.postDataJSON());if(dropReply){dropReply=false;await route.abort('failed');return;}status=201;data={id:'feedback_123456',taskId:'task_123456',studentId:student};}
      else data={students:[{id:student,name:'Avery Chen',practiceBallots:mode!=='optout'}],season:mode==='noseason'?null:{id:'season_123456'},retention:mode==='policy'||mode==='noseason'?null:{previewToken:'fixture-sealed',policyVersion:1,accessEndsAt:Date.now()+86400000,purgeBy:Date.now()+172800000}};
    }
    else {status=403;data={error:'not_available'};}
    await route.fulfill({status,contentType:'application/json',body:JSON.stringify(data)});
  });
  try{await page.goto(server.url);await page.locator('#start-flow').click();await page.evaluate(()=>showTab('ballot'));await fn(page,{posts,requests,changeAccount:()=>{currentAccount='coach_999999';},loseReply:()=>{dropReply=true;}});assert.deepEqual(errors,[]);}finally{await context.close();}
}
async function open(page){await page.locator('#pp-open').click();await page.locator('#pp-program').waitFor();await page.locator('#pp-purpose').check();await page.locator('#pp-program').selectOption(program);await page.locator('#pp-student').selectOption(student);assert.equal(await page.locator('#pp-worked').count(),1,JSON.stringify(await page.evaluate(()=>({state:pp.getState(),context:{round:R.id,event:FMT().id},panel:document.querySelector('#practice-feedback-panel').innerText}))));}
async function fill(page){await page.locator('#pp-worked').fill('You made the claim clear.\nKeep that pace.');await page.locator('#pp-improve').fill('Explain how the evidence supports your claim.');await page.locator('#pp-nextTask').fill('Repeat the opening with one clear warrant.');}
// Why: every Debate format must preserve manual review and remain usable at phone, tablet and desktop widths.
for(const width of [390,768,1440])for(const theme of ['light','dark'])test(`feedback review and frozen retry at ${width} ${theme}`,()=>pageFor(async(page,fixture)=>{
  for(const format of ['policy-hs','ld','pf']){
    const before=fixture.posts.length;
    await page.evaluate(format=>{R=freshRound(undefined,L.getFormat(format));showTab('ballot');},format);
    await open(page);await fill(page);assert.equal(fixture.posts.length,before);
    await page.locator('#pp-review').click();await page.locator('#pp-preview').waitFor();
    assert.equal(await page.locator('#pp-preview-title').evaluate(e=>e===document.activeElement),true);
    assert.equal(await page.locator('#pp-preview-worked').inputValue(),'You made the claim clear.\nKeep that pace.');
    await page.keyboard.press('Escape');assert.equal(await page.locator('#pp-review').evaluate(e=>e===document.activeElement),true);
    await page.locator('#pp-review').press('Enter');await page.locator('#pp-send').waitFor();
    await page.locator('#pp-preview').screenshot({path:join(scratch,'evidence',`${width}-${theme}-${format}-preview.png`)});
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    fixture.loseReply();await page.locator('#pp-send').click();await page.waitForFunction(()=>document.querySelector('#pp-review')?.textContent==='Review and retry');
    assert.equal(await page.locator('#pp-worked').isDisabled(),true);
    await page.locator('#pp-review').click();await page.locator('#pp-send').click();await page.locator('#pp-new').waitFor();
    const sends=fixture.posts.slice(-2);assert.deepEqual(sends[0],sends[1]);assert.equal(sends[0].event,format);assert.equal(sends[0].studentId,student);assert.deepEqual(Object.keys(sends[0]).sort(),['clientEventId','event','improve','nextTask','purpose','retention','sourceRoundId','studentId','worked']);
    assert.equal(await page.locator('#pp-worked').isDisabled(),true);await page.locator('#pp-new').click();assert.equal(await page.locator('#pp-worked').inputValue(),'');
  }
},{width,theme}));
// Why: unavailable authority must be visible while leaving local practice available.
for(const mode of ['signedout','role','refused','noseason','policy','optout'])test(`visible ${mode} state`,()=>pageFor(async(page)=>{
  await page.locator('#pp-open').click();
  if(['signedout','role'].includes(mode)){await page.locator('#pp-open').waitFor();}
  else{await page.locator('#pp-program').waitFor();await page.locator('#pp-purpose').check();await page.locator('#pp-program').selectOption(program);if(mode!=='refused')await page.locator('#pp-student').selectOption(student);}
  const expected=mode==='signedout'?'Sign in':mode==='role'?'do not coach a team':mode==='refused'?'team’s coaches':mode==='noseason'?'season':mode==='policy'?'approved data':'practice ballots are off';
  await page.waitForFunction(expected=>document.querySelector('#pp-status').textContent.includes(expected),expected);
  await page.locator('#practice-feedback-panel').screenshot({path:join(scratch,'evidence',`${mode}.png`)});
  assert.ok((await page.locator('#pp-status').innerText()).includes(expected));
},{mode}));
// Why: an account change between preview and release must not send the earlier coach's copy.
test('account change after preview has no POST',()=>pageFor(async(page,f)=>{await open(page);await fill(page);await page.locator('#pp-review').click();await page.locator('#pp-send').waitFor();f.changeAccount();await page.locator('#pp-send').click();await page.waitForFunction(()=>document.querySelector('#pp-status').textContent.includes('account changed'));assert.equal(f.posts.length,0);}));
// Why: demos must not expose real school data or persist feedback attempts.
test('demo panel stays hidden and inactive',async()=>{
  const context=await browser.newContext(),page=await context.newPage(),calls=[];await page.route('**/api/v1/**',async route=>{calls.push(route.request().url());await route.abort();});
  try{await page.goto(server.url+'/?demo=ld');await page.waitForFunction(()=>typeof demoOn!=='undefined'&&demoOn);await page.evaluate(()=>showTab('ballot'));assert.equal(await page.locator('#practice-feedback-panel').isVisible(),false);assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tabula.programPractice.debate.'))),[]);assert.deepEqual(calls,[]);}finally{await context.close();}
});

// Why: keyboard users need the same visible controls and explicit release path as pointer users.
test('keyboard tab order reaches every manual field and review',()=>pageFor(async page=>{
  await open(page);await page.locator('#pp-student').focus();
  for(const id of ['pp-worked','pp-improve','pp-nextTask','pp-review']){await page.keyboard.press('Tab');assert.equal(await page.evaluate(()=>document.activeElement.id),id);}
  await page.locator('#pp-review').hover();assert.notEqual(await page.locator('#pp-review').evaluate(e=>getComputedStyle(e).cursor),'not-allowed');
}));

// Why: editing reviewed notes must remove the visible release control and keep the coach's typing position.
test('editing after preview withdraws Send and preserves focus and caret',()=>pageFor(async(page,f)=>{
  await open(page);await fill(page);await page.locator('#pp-review').click();await page.locator('#pp-preview').waitFor();
  const worked=page.locator('#pp-worked');await worked.focus();await worked.evaluate(e=>e.setSelectionRange(4,8,'backward'));
  await page.keyboard.insertText('kept');
  assert.equal(await page.locator('#pp-preview').count(),0);
  assert.equal(await page.locator('#pp-send').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pp-worked');
  assert.deepEqual(await worked.evaluate(e=>[e.selectionStart,e.selectionEnd]),[8,8]);
  assert.equal(await worked.inputValue(),'You kept the claim clear.\nKeep that pace.');
  const connected=await worked.elementHandle();await page.keyboard.insertText('!');
  assert.equal(await connected.evaluate(e=>e.isConnected),true);
  assert.equal(await worked.inputValue(),'You kept! the claim clear.\nKeep that pace.');
  assert.equal(f.posts.length,0);
  await page.locator('#pp-review').click();await page.locator('#pp-preview').waitFor();
  assert.equal(await page.locator('#pp-preview-worked').inputValue(),'You kept! the claim clear.\nKeep that pace.');
  await worked.focus();await worked.evaluate(e=>{e.value+=' Extra note.';e.setSelectionRange(2,7,'backward');e.dispatchEvent(new Event('input',{bubbles:true}));});
  assert.equal(await page.locator('#pp-preview').count(),0);
  assert.equal(await page.evaluate(()=>document.activeElement.id),'pp-worked');
  assert.deepEqual(await worked.evaluate(e=>[e.selectionStart,e.selectionEnd,e.selectionDirection]),[2,7,'backward']);
}));

// WHY: A school feature must not show before its policy and storage exist.
test('switched off as shipped: panel hidden, no feedback request',async()=>{
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  // CHANGED: aiToolsNote added, as at the top of this file (was: no aiToolsNote).
  await context.addInitScript(()=>{localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown'}));});
  const page=await context.newPage(),errors=[],calls=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/v1/**',async route=>{const path=new URL(route.request().url()).pathname;calls.push(path);await route.fulfill({status:200,contentType:'application/json',body:JSON.stringify(path==='/api/v1/me'?{id:account}:path==='/api/v1/me/profile'?{displayName:'Coach',paradigm:'',programs:[{id:program,name:'Lakeside Speech and Debate',role:'coach'}]}:{})});});
  try{
    await page.goto(offServer.url);await page.locator('#start-flow').click();
    for(const format of ['policy-hs','ld','pf']){await page.evaluate(format=>{R=freshRound(undefined,L.getFormat(format));showTab('ballot');},format);assert.equal(await page.locator('#practice-feedback-panel').isVisible(),false);}
    await page.evaluate(()=>{document.querySelector('#pp-open')?.click();document.dispatchEvent(new Event('visibilitychange'));if(typeof resetPracticeFeedback==='function')resetPracticeFeedback();if(typeof renderPracticeFeedback==='function')renderPracticeFeedback();});
    assert.equal(await page.locator('#practice-feedback-panel').isVisible(),false);
    assert.equal(await page.locator('#pp-open').isVisible(),false);
    assert.equal(await page.evaluate(()=>pp),null);
    await page.waitForTimeout(300);
    // Only the page's own account checks run; the feature's student list and send are never asked for.
    // CHANGED: /api/v1/meets added: the page's one question about assigned rounds.
    assert.deepEqual([...new Set(calls)].filter(p=>!['/api/v1/me','/api/v1/me/profile','/api/v1/me/capabilities','/api/v1/meets'].includes(p)),[]);
    assert.deepEqual(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.startsWith('tabula.programPractice.'))),[]);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
});

// WHY: if this breaks, the switch has hidden more than the school feature: a signed-out judge loses Sign in, Your teams or Your data.
test('switched off as shipped: the global sign-in entry points stay',async()=>{
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  // CHANGED: aiToolsNote added, as at the top of this file (was: no aiToolsNote).
  await context.addInitScript(()=>{localStorage.setItem('policyJudge.settings.v1',JSON.stringify({setupDone:true,tourOffered:true,d2NoteShown:true,aiToolsNote:'shown'}));});
  const page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/api/v1/**',route=>route.fulfill({status:401,contentType:'application/json',body:JSON.stringify({error:'signed_out'})}));
  try{
    await page.goto(offServer.url);await page.locator('#start-flow').click();
    assert.equal(await page.evaluate(()=>pp),null,'this is the switched-off build');
    await page.locator('#signin-link').waitFor({state:'visible'});
    for(const link of ['signin','teams','data'])assert.equal(await page.locator(`#family-account [data-tabula-link="${link}"]`).evaluate(e=>e.isConnected&&!e.hidden&&Boolean(e.getAttribute('href'))),true,link);
    await page.locator('#settings-btn').click();
    assert.equal(await page.locator('#signin-card').isVisible(),true);
    assert.equal(await page.locator('#signin-go').isVisible(),true);
    assert.deepEqual(errors,[]);
  }finally{await context.close();}
});
