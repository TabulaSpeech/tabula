// Focused coaching feedback. Local drafts never include round notes or ballot content.
(function (root) {
  'use strict';
  const ID = /^[A-Za-z0-9_-]{8,64}$/;
  // Server path for this feature; switches to a neutral alias later.
  const PRACTICE_BASE = '/programs/';
  const FORMATS = Object.freeze({ 'policy-hs': 'Policy', ld: 'Lincoln-Douglas', pf: 'Public Forum' });
  const fields = ['worked', 'improve', 'nextTask'];
  const validId = v => typeof v === 'string' && ID.test(v);
  const format = v => typeof v === 'string' && Object.hasOwn(FORMATS, v);
  function ready(d) { return fields.every(k => typeof d?.[k] === 'string' && d[k].trim().length > 0 && d[k].trim().length <= (k === 'nextTask' ? 200 : 3000)); }
  function retention(r) { return Boolean(r && typeof r.previewToken === 'string' && r.previewToken.length > 0 && r.previewToken.length <= 4000 && Number.isSafeInteger(r.policyVersion) && r.policyVersion > 0 && Number.isSafeInteger(r.accessEndsAt) && Number.isSafeInteger(r.purgeBy) && r.accessEndsAt > Date.now() && r.purgeBy >= r.accessEndsAt); }
  function payload(d, c, r) { return { clientEventId: d.eventId, studentId: c.student, sourceRoundId: c.round, event: c.event, purpose: 'practice', worked: d.worked.trim(), improve: d.improve.trim(), nextTask: d.nextTask.trim(), retention: { previewToken: r.previewToken, accessEndsAt: r.accessEndsAt, purgeBy: r.purgeBy, policyVersion: r.policyVersion } }; }
  function validPayload(p, c) { return Boolean(p && validId(p.clientEventId) && p.studentId === c.student && p.sourceRoundId === c.round && p.event === c.event && p.purpose === 'practice' && ready(p) && p.retention && typeof p.retention.previewToken === 'string' && Number.isSafeInteger(p.retention.accessEndsAt) && Number.isSafeInteger(p.retention.purgeBy) && Number.isSafeInteger(p.retention.policyVersion) && Object.keys(p).sort().join(',') === 'clientEventId,event,improve,nextTask,purpose,retention,sourceRoundId,studentId,worked'); }
  function scope(c) { return [c.account, c.program, c.round, c.event, c.student].every(v => typeof v === 'string') && [c.account,c.program,c.round,c.student].every(validId) && format(c.event) ? 'tabula.programPractice.debate.v1.' + [c.account,c.program,c.round,c.event,c.student].join('.') : null; }
  function parseDraft(d, c) {
    if (!d || !validId(d.eventId) || !fields.every(k => typeof d[k] === 'string' && d[k].length <= (k === 'nextTask' ? 200 : 3000))) return null;
    if (d.pending && (!validPayload(d.pending,c) || d.pending.clientEventId !== d.eventId)) return null;
    if (d.receipt && (!validId(d.receipt.id) || !validId(d.receipt.taskId) || d.receipt.studentId !== c.student || !d.pending)) return null;
    return { eventId:d.eventId, worked:d.worked, improve:d.improve, nextTask:d.nextTask, ...(d.pending ? {pending:JSON.parse(JSON.stringify(d.pending))} : {}), ...(d.receipt ? {receipt:{id:d.receipt.id,taskId:d.receipt.taskId,studentId:c.student}} : {}) };
  }
  const ERRORS = Object.freeze({
    practice_ballots_off:'This student’s practice ballots are off. They can turn them on in Who sees what, then reload.',
    no_season:'Your program needs a current season. Practice is still available.',
    practice_policy_unavailable:'Your school’s approved data settings are not available. Practice is still available.',
    account_changed:'The signed-in account changed. Reopen feedback to check your account.',
    not_allowed:'Only an authorized coach can send this feedback.',
    not_a_student:'This student is no longer in this program.',
    retention_preview_changed:'The approved preview changed or expired. This send stays frozen. Check the student page before starting another attempt.',
    delivery_removed:'The saved feedback was removed. This retry cannot create it again.',
    idempotency_conflict:'This send has a conflicting receipt. Keep the draft and ask support for help.',
    team_data_closed:'Team saving is not open yet. Practice is still available.',
    team_data_off:'Team saving is not available yet. Practice is still available.',
  });
  async function call(path, body, account, fetcher = root.fetch) {
    if (root.TabulaDemo) return { ok:false,status:403,data:{error:'demo_unavailable'} };
    try {
      const headers = { accept:'application/json', ...(account ? {'x-tabula-account':account} : {}), ...(body ? {'content-type':'application/json','x-tabula':'1'} : {}) };
      const r = await fetcher('/api/v1'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',referrerPolicy:'strict-origin',headers,...(body ? {body:JSON.stringify(body)} : {}),signal:AbortSignal.timeout(15000)});
      return {ok:r.ok,status:r.status,data:await r.json().catch(()=>({}))};
    } catch { return {ok:false,status:0,data:{}}; }
  }
  // A school without the feature answers 403 team_data_not_enabled: shown like team_data_off. Every other 403 keeps its own text.
  const notEnabled = r => r?.status===403 && r?.data?.error==='team_data_not_enabled';
  const errorText = r => (notEnabled(r) ? ERRORS.team_data_off : ERRORS[r?.data?.error]) || (r?.status===401 ? 'Sign in, then reopen focused feedback.' : r?.status===403 ? 'This account cannot send feedback for this program.' : 'Could not confirm the send. Keep your draft and try again.');
  function create(options) {
    const { getContext, store, changed, fetcher = root.fetch } = options;
    let generation=0, signature='', c=null, draft=null, draftKey=null;
    let state={stage:'closed',programs:[],students:[],message:'',purpose:false};
    const emit=()=>changed(state);
    const context=()=>{ const x=getContext(); return x && !x.demo && validId(x.round) && format(x.event) ? x : null; };
    const same=n=>n===generation && context() && signature===JSON.stringify(context());
    const tell=(message,stage=state.stage)=>{state={...state,message,stage};emit();};
    const save=()=>store.set(draftKey,draft);
    const failSave=()=>tell('This browser could not save the draft for safe retry. Nothing new was sent. Keep this page open and copy your feedback.','storage-error');
    function reset() { generation++; c=null;draft=null;draftKey=null;signature=context()?JSON.stringify(context()):'';state={stage:'closed',programs:[],students:[],message:'',purpose:false};emit(); }
    function sync() { const next=context(); if (!next || signature!==JSON.stringify(next)) reset(); }
    async function account() { const r=await call('/me',null,null,fetcher); return r.ok && validId(r.data?.id) ? r.data.id : null; }
    async function open() {
      reset(); if(!context()) return;
      const n=generation; state={...state,stage:'loading',message:'Checking your account…'};emit();
      const me=await call('/me',null,null,fetcher); if(!same(n))return;
      if(!me.ok || !validId(me.data?.id)) { tell(errorText(me),'error');return; }
      const profile=await call('/me/profile',null,me.data.id,fetcher);if(!same(n))return;
      const end=await account();if(!same(n))return;
      if(end!==me.data.id){tell(ERRORS.account_changed,'error');return;}
      if(!profile.ok){tell(errorText(profile),'error');return;}
      const programs=(Array.isArray(profile.data?.programs)?profile.data.programs:[]).filter(p=>p?.role==='coach'&&validId(p.id)&&typeof p.name==='string');
      c={account:me.data.id,...context()};state={...state,stage:programs.length?'choose':'error',programs,message:programs.length?'Choose Practice, your program, and one student.':'This account has no current coach program. Practice is still available.'};emit();
    }
    async function chooseProgram(program) {
      if(!c || !state.programs.some(p=>p.id===program)||state.stage==='sending')return;
      const n=++generation;draft=null;draftKey=null;c={account:c.account,...context(),program};
      state={...state,stage:'loading',students:[],student:'',program,message:'Checking the current student list…',preview:null,draft:null};emit();
      const r=await call(PRACTICE_BASE+program+'/practice-feedback/students',null,c.account,fetcher);if(!same(n))return;
      const end=await account();if(!same(n))return;
      if(end!==c.account){tell(ERRORS.account_changed,'error');return;}
      if(!r.ok){tell(errorText(r),'error');return;}
      const students=(Array.isArray(r.data?.students)?r.data.students:[]).filter(s=>validId(s?.id)&&(s.name===null||typeof s.name==='string')&&typeof s.practiceBallots==='boolean');
      state={...state,stage:'choose',students,season:r.data.season,retention:r.data.retention,message:!r.data.season?ERRORS.no_season:!retention(r.data.retention)?ERRORS.practice_policy_unavailable:students.length?'Choose one student.':'There are no current students in this program.'};emit();
    }
    function chooseStudent(student) {
      if(!c || state.stage==='sending')return;
      const person=state.students.find(s=>s.id===student);if(!person)return;
      generation++;c={...c,student};const base=scope(c);if(!base)return;
      let attempt=store.get(base+'.current',null); draftKey=validId(attempt)?base+'.'+attempt:null;
      const saved=draftKey?store.get(draftKey,null):null;draft=saved?parseDraft(saved,c):null;
      if(saved&&!draft){tell('The saved attempt is not valid for this account and round. Keep it and ask support for help.','error');return;}
      if(!draft){draft={eventId:'practice_'+crypto.randomUUID().replace(/-/g,''),worked:'',improve:'',nextTask:''};draftKey=base+'.'+draft.eventId;if(!save()||!store.set(base+'.current',draft.eventId)){failSave();return;}}
      state={...state,student,person,draft,preview:null,stage:draft.receipt?'sent':draft.pending?'uncertain':'edit',message:draft.receipt?'Sent. This student and the team’s coaches can see the feedback and the next task.':draft.pending?'Delivery has not been confirmed. Retry keeps the same saved send.':!person.practiceBallots?ERRORS.practice_ballots_off:!state.season?ERRORS.no_season:!retention(state.retention)?ERRORS.practice_policy_unavailable:'Draft stays on this device until you review and send.'};emit();
    }
    function purpose(value){if(state.stage==='sending')return;generation++;state={...state,purpose:value===true,preview:null};emit();}
    function edit(k,value) {
      if(!draft||draft.pending||draft.receipt||!fields.includes(k))return;
      const withdrawPreview=Boolean(state.preview)||state.stage==='preview';
      draft[k]=String(value).slice(0,k==='nextTask'?200:3000);
      state={...state,preview:null,...(withdrawPreview?{stage:'edit',message:'Feedback changed. Review the updated copy before sending.'}:{})};
      if(!save()){failSave();return;}
      // Only the first edit after review rebuilds the panel. Later keystrokes keep their live textarea.
      if(withdrawPreview)emit();
    }
    async function preview(){
      if(!draft||!c||!state.purpose||draft.receipt||state.stage==='sending'||!state.person?.practiceBallots)return;
      if(!draft.pending&&!ready(draft)){tell('Complete all three fields before review.');return;}
      const n=generation;const expected={...c};tell('Checking your account and preview…','loading');
      if(await account()!==expected.account){if(same(n))tell(ERRORS.account_changed,'error');return;}if(!same(n))return;
      let r=state.retention;
      if(!draft.pending){const answer=await call(PRACTICE_BASE+expected.program+'/practice-feedback/students',null,expected.account,fetcher);if(!same(n))return;if(!answer.ok){tell(errorText(answer),'edit');return;}const person=answer.data.students?.find(s=>s.id===expected.student);if(!person?.practiceBallots){tell(ERRORS.practice_ballots_off,'edit');return;}r=answer.data.retention;if(!retention(r)){tell(ERRORS.practice_policy_unavailable,'edit');return;}}
      if(await account()!==expected.account){if(same(n))tell(ERRORS.account_changed,'error');return;}if(!same(n))return;
      const p=draft.pending||payload(draft,expected,r);state={...state,stage:'preview',preview:JSON.parse(JSON.stringify(p)),message:'Review the exact copy below. Nothing is sent until you choose Send to your team.'};emit();
    }
    function cancel(){if(state.stage==='sending')return;state={...state,stage:draft?.pending?'uncertain':'edit',preview:null,message:'Preview closed. Nothing new was sent.'};emit();}
    async function send(){
      if(!draft||!c||state.stage!=='preview'||!state.preview||!state.purpose)return;
      const n=generation, expected={...c},saved=draft,key=draftKey,p=JSON.parse(JSON.stringify(state.preview));
      tell('Checking your account…','sending');
      if(await account()!==expected.account){if(same(n))tell(ERRORS.account_changed,'error');return;}if(!same(n))return;
      if(!saved.pending){saved.pending=p;if(!store.set(key,saved)){delete saved.pending;failSave();return;}}
      tell('Sending…','sending');const r=await call(PRACTICE_BASE+expected.program+'/practice-feedback',saved.pending,expected.account,fetcher);
      const valid=r.ok&&validId(r.data?.id)&&validId(r.data?.taskId)&&r.data.studentId===expected.student;
      if(valid){saved.receipt={id:r.data.id,taskId:r.data.taskId,studentId:r.data.studentId};const persisted=store.set(key,saved);if(same(n)){state={...state,stage:'sent',preview:null,draft:saved,message:persisted?'Sent. This student and the team’s coaches can see the feedback and the next task.':'Sent. This student and the team’s coaches can see the feedback and the next task. This device could not save the receipt. Keep this page open.'};emit();}}
      else if(same(n)){state={...state,stage:'uncertain',preview:null,message:errorText(r)};emit();}
    }
    function newAttempt(){if(!draft?.receipt||!c)return;const base=scope(c);if(!store.set(base+'.current',null)){failSave();return;}chooseStudent(c.student);}
    return {open,sync,reset,chooseProgram,chooseStudent,purpose,edit,preview,cancel,send,newAttempt,getState:()=>state};
  }
  const api={FORMATS,validId,ready,retention,payload,validPayload,scope,parseDraft,call,create,errorText};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.TabulaPracticeFeedback=api;
})(typeof window!=='undefined'?window:globalThis);
