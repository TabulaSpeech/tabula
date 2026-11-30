'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const P=require('./logic/practice-feedback.js');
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

// Answers the student list (and the send) with one fixed reply, so each server answer can be checked on screen.
function refusing(status,data){const f=fixture({fetcher:async(url,init)=>{if(url.endsWith('/me'))return f.response(200,{id:ids.account});if(url.endsWith('/me/profile'))return f.response(200,{programs:[{id:ids.program,name:'School',role:'coach'}]});return f.response(status,data);}});return f;}
const NOT_AVAILABLE='Team saving is not available yet. Practice is still available.';
// Why: a school whose team saving is off must see the calm not-available state, not an error.
test('503 team_data_off shows the not-available state',async()=>{const f=refusing(503,{error:'team_data_off'});await f.controller.open();f.controller.purpose(true);await f.controller.chooseProgram(ids.program);assert.equal(f.controller.getState().message,NOT_AVAILABLE);assert.equal(P.errorText({status:503,data:{error:'team_data_off'}}),NOT_AVAILABLE);});
// Why: a school without the feature (403 team_data_not_enabled) must see the same not-available state, not "cannot send".
test('403 team_data_not_enabled shows the not-available state',async()=>{const f=refusing(403,{error:'team_data_not_enabled'});await f.controller.open();f.controller.purpose(true);await f.controller.chooseProgram(ids.program);assert.equal(f.controller.getState().message,NOT_AVAILABLE);assert.equal(P.errorText({status:403,data:{error:'team_data_not_enabled'}}),NOT_AVAILABLE);});
// Why: a real permission refusal must keep its own message, so a coach is never told "not available yet" when the account is not allowed.
test('other 403 answers, and the code on other statuses, keep their current state',async()=>{
  for(const [data,want] of [[{error:'not_allowed'},'Only an authorized coach can send this feedback.'],[{error:'something_else'},'This account cannot send feedback for this program.'],[{},'This account cannot send feedback for this program.'],[null,'This account cannot send feedback for this program.']]){
    const f=refusing(403,data);await f.controller.open();f.controller.purpose(true);await f.controller.chooseProgram(ids.program);
    assert.equal(f.controller.getState().message,want,JSON.stringify(data));assert.equal(P.errorText({status:403,data}),want);
  }
  assert.equal(P.errorText({status:401,data:{error:'team_data_not_enabled'}}),'Sign in, then reopen focused feedback.','the code only counts on a 403');
  assert.equal(P.errorText({status:500,data:{error:'team_data_not_enabled'}}),'Could not confirm the send. Keep your draft and try again.','the code only counts on a 403');
});
// Why: if the feature is turned off for the school between review and send, the coach must see why, with the draft kept for a retry.
test('403 team_data_not_enabled on send shows the not-available state',async()=>{
  let refuse=false;
  const f=fixture({fetcher:async(url,init)=>{
    if(url.endsWith('/me'))return f.response(200,{id:ids.account});
    if(url.endsWith('/me/profile'))return f.response(200,{programs:[{id:ids.program,name:'School',role:'coach'}]});
    if(url.endsWith('/students'))return f.response(200,{students:[{id:ids.student,name:'Sam',practiceBallots:true}],season:{id:'season_123456'},retention:keep()});
    return refuse?f.response(403,{error:'team_data_not_enabled'}):f.response(201,{id:'feedback_123456',taskId:'task_123456',studentId:ids.student});
  }});
  await f.start();await f.controller.preview();assert.equal(f.controller.getState().stage,'preview');
  refuse=true;await f.controller.send();
  assert.equal(f.controller.getState().message,NOT_AVAILABLE);assert.notEqual(f.controller.getState().stage,'sent');
});
