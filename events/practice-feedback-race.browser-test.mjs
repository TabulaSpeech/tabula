import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {serve} from './tools/serve.mjs';
const {chromium}=createRequire(import.meta.url)('playwright');
const root=new URL('../',import.meta.url).pathname;
for(const action of ['edit','cancel']) {
 // Why: a late retention response must not reopen a preview that the coach has invalidated.
 test(`OO ${action} invalidates an in-flight preview before its roster response returns`,{timeout:60000},async()=>{
  const server=await serve(root),browser=await chromium.launch();
  const context=await browser.newContext({serviceWorkers:'block'});const errors=[],posts=[];
  let release,blockedResolve,reads=0;const blocked=new Promise(r=>blockedResolve=r);
  // Test seam: the school-account switch served as on, so this screen runs in the real page.
  await context.route('**/events/js/account-flags.js', (route) => route.fulfill({ contentType: 'text/javascript', body: 'export const SCHOOL_ACCOUNT_ON = true;\n' }));
  await context.route('**/api/v1/**',async route=>{
   const req=route.request(),path=new URL(req.url()).pathname;let data={};
   if(req.method()==='POST'){posts.push(path);return route.fulfill({status:403,json:{error:'unexpected_send'}});}
   if(path==='/api/v1/me')data={id:'coach_1234'};
   else if(path==='/api/v1/me/profile')data={programs:[{id:'program_1234',name:'Synthetic school',role:'coach'}]};
   else if(path.endsWith('/practice-feedback/students')){
    reads++;if(reads===(action==='cancel'?3:2)){const gate=new Promise(r=>release=r);blockedResolve();await gate;}
    data={students:[{id:'student_1234',name:'Synthetic student',practiceBallots:true}],season:{id:'season_1234'},retention:{policyVersion:1,accessEndsAt:Date.UTC(2027,5,15),purgeBy:Date.UTC(2027,6,15),previewToken:'synthetic-preview'}};
   }
   return route.fulfill({json:data});
  });
  const page=await context.newPage();page.on('pageerror',e=>errors.push(e.message));
  try{
   await page.goto(server.url+'/events/#/practice-feedback?team=program_1234&student=student_1234');
   await page.getByLabel('What worked',{exact:true}).fill('Original opening.');
   await page.getByLabel('One thing to improve',{exact:true}).fill('Explain the warrant.');
   await page.getByLabel('Next practice task',{exact:true}).fill('Repeat the opening.');
   if(action==='cancel'){
    await page.getByRole('button',{name:'Review before sending',exact:true}).click();
    await page.locator('#practice-preview').waitFor({state:'visible'});
   }
   await page.getByRole('button',{name:'Review before sending',exact:true}).click();await blocked;
   assert.equal(await page.locator('#practice-preview').isVisible(),action==='cancel');
   if(action==='edit')await page.getByLabel('What worked',{exact:true}).fill('Changed opening.');
   else await page.getByRole('button',{name:'Cancel',exact:true}).click();
   const response=page.waitForResponse(r=>r.url().includes('/practice-feedback/students'));
   release();await(await response).finished();
   await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   assert.equal(await page.locator('#practice-preview').isVisible(),false,'invalidated pending preview stays closed');
   assert.equal(posts.length,0);assert.deepEqual(errors,[]);
   await page.getByRole('button',{name:'Review before sending',exact:true}).click();
   await page.locator('#practice-preview').waitFor({state:'visible'});
   assert.ok((await page.locator('#practice-preview-fields').innerText()).includes(action==='edit'?'Changed opening.':'Original opening.'));
   assert.equal(posts.length,0);
  } finally {release?.();await context.close();await browser.close();await server.close();}
 });
}
