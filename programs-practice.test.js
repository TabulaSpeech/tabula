'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('./logic/programs-practice.js');
const ids={account:'coach_123456',program:'school_123456',round:'round_123456',student:'student_123456'};
const keep=()=>({previewToken:'sealed-fixture',policyVersion:1,accessEndsAt:Date.now()+86400000,purgeBy:Date.now()+172800000});
function fixture(extra={}) {
  const memory=new Map(),calls=[],changes=[];let ctx={round:ids.round,event:'ld',demo:false},account=ids.account,fail=false,posts=0;
  const response=(status,data)=>({status,ok:status>=200&&status<300,json:async()=>data});
  const fetcher=async(url,init)=>{calls.push({url,init});if(extra.beforeRequest)await extra.beforeRequest(url,init);if(url.endsWith('/me'))return response(200,{id:account});if(url.endsWith('/me/profile'))return response(200,{programs:[{id:ids.program,name:'School',role:'coach'}]});if(init.headers['x-tabula-account']!==account)return response(409,{error:'account_changed'});if(url.endsWith('/students'))return response(200,{students:[{id:ids.student,name:'Sam',practiceBallots:true}],season:{id:'season_123456'},retention:keep()});posts++;return posts===1&&extra.lost?Promise.reject(new Error('lost reply')):response(201,{id:'feedback_123456',taskId:'task_123456',studentId:ids.student});};
  const controller=P.create({getContext:()=>ctx,store:{get:(k,d)=>memory.has(k)?structuredClone(memory.get(k)):d,set:(k,v)=>{if(fail)return false;memory.set(k,structuredClone(v));return true;}},changed:s=>changes.push(s),fetcher:extra.fetcher||fetcher});
  const start=async()=>{await controller.open();controller.purpose(true);await controller.chooseProgram(ids.program);controller.chooseStudent(ids.student);for(const k of ['worked','improve','nextTask'])controller.edit(k,k+' focused text');};
  return {controller,memory,calls,changes,start,setAccount:v=>account=v,setContext:v=>ctx=v,setFail:v=>fail=v,posts:()=>posts,response};
}
// Why: a coach must approve only manual notes for the exact student and format, with no round content leaking.
test('one approved payload contains only three notes and the canonical current format',()=>{const p=P.payload({eventId:'practice_123456',worked:' Clear claim ',improve:' Pause ',nextTask:' Repeat ',notes:'PRIVATE'},{...ids,event:'pf'},keep());assert.equal(p.event,'pf');assert.equal(p.studentId,ids.student);assert.equal(p.worked,'Clear claim');assert.equal('notes'in p,false);assert.equal(P.validPayload(p,{...ids,event:'ld'}),false);assert.equal(P.validPayload(p,{...ids,event:'pf'}),true);});
// Why: merely choosing a student or reviewing feedback must never release a copy.
test('explicit practice and separate send control release',async()=>{const f=fixture();await f.start();assert.equal(f.posts(),0);f.controller.purpose(false);await f.controller.preview();assert.notEqual(f.controller.getState().stage,'preview');f.controller.purpose(true);await f.controller.preview();assert.equal(f.controller.getState().stage,'preview');assert.equal(f.posts(),0);f.controller.cancel();assert.equal(f.posts(),0);await f.controller.preview();await f.controller.send();assert.equal(f.posts(),1);assert.equal(f.controller.getState().stage,'sent');});
// Why: a lost reply may follow a successful commit, so retry must preserve identical bytes and identity.
test('uncertain delivery freezes content and retries the exact send',async()=>{const f=fixture({lost:true});await f.start();await f.controller.preview();await f.controller.send();assert.equal(f.controller.getState().stage,'uncertain');f.controller.edit('worked','CHANGED');await f.controller.preview();await f.controller.send();const sent=f.calls.filter(c=>c.init.method==='POST');assert.equal(sent.length,2);assert.equal(sent[0].init.body,sent[1].init.body);assert.equal(sent[1].init.headers['x-tabula-account'],ids.account);assert.equal(f.controller.getState().stage,'sent');});
// Why: a cookie change must never send an earlier coach's reviewed copy as another account.
test('account change after preview prevents POST',async()=>{const f=fixture();await f.start();await f.controller.preview();f.setAccount('coach_999999');await f.controller.send();assert.equal(f.posts(),0);assert.match(f.controller.getState().message,/account changed/);});
// Why: late network results must not put an old round's private draft into the newly selected round.
test('round switch discards a late account-open result',async()=>{const f=fixture();await f.start();let release;const hold=new Promise(r=>release=r);const g=fixture({fetcher:async()=>{await hold;return f.response(200,{id:ids.account});}});const pending=g.controller.open();g.setContext({round:'round_999999',event:'pf',demo:false});g.controller.sync();release();await pending;assert.equal(g.controller.getState().stage,'closed');});
// Why: failed local persistence must stop a new send before it loses the retry identity.
test('storage failure prevents delivery',async()=>{const f=fixture();await f.start();await f.controller.preview();f.setFail(true);await f.controller.send();assert.equal(f.posts(),0);assert.equal(f.controller.getState().stage,'storage-error');});
// Why: public demos must remain disposable and cannot discover a real roster or save a practice draft.
test('demo performs no transport or storage',async()=>{const f=fixture();f.setContext({round:ids.round,event:'ld',demo:true});await f.controller.open();assert.equal(f.calls.length,0);assert.equal(f.memory.size,0);});
// Why: malformed saved attempts must not credit another student or format with an old send.
test('draft scopes and parsed pending payloads stay exact',()=>{const c={...ids,event:'ld'},d={eventId:'practice_123456',worked:'x',improve:'y',nextTask:'z'};d.pending=P.payload(d,c,keep());assert.ok(P.parseDraft(d,c));assert.equal(P.parseDraft(d,{...c,student:'student_999999'}),null);assert.notEqual(P.scope(c),P.scope({...c,account:'coach_999999'}));assert.notEqual(P.scope(c),P.scope({...c,event:'pf'}));});

// Why: an edit must visibly withdraw approval before another send can be offered, without rebuilding every keystroke.
test('editing a reviewed draft publishes invalidation once and requires review again',async()=>{
  const f=fixture();await f.start();await f.controller.preview();
  assert.equal(f.controller.getState().stage,'preview');
  const published=f.changes.length;
  f.controller.edit('worked','A revised opening');
  assert.equal(f.controller.getState().stage,'edit');
  assert.equal(f.controller.getState().preview,null);
  assert.equal(f.changes.length,published+1);
  f.controller.edit('worked','A revised opening with evidence');
  assert.equal(f.changes.length,published+1);
  await f.controller.send();assert.equal(f.posts(),0);
  await f.controller.preview();assert.equal(f.controller.getState().preview.worked,'A revised opening with evidence');
});
// Why: a round change during the actual preview request must never publish the old round's reviewed copy.
test('round switch discards a pending draft preview and its visible draft',async()=>{
  let pause=false,release,started;
  const held=new Promise(r=>release=r),reached=new Promise(r=>started=r);
  const f=fixture({beforeRequest:async url=>{if(pause&&url.endsWith('/practice-feedback/students')){started();await held;}}});
  await f.start();assert.equal(f.controller.getState().stage,'edit');
  pause=true;const pending=f.controller.preview();await reached;
  f.setContext({round:'round_999999',event:'pf',demo:false});f.controller.sync();release();await pending;
  assert.equal(f.controller.getState().stage,'closed');
  assert.equal(f.controller.getState().preview,undefined);
  assert.equal(f.controller.getState().draft,undefined);
  assert.equal(f.posts(),0);
});
