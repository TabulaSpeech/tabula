// Optional coach feedback beside the ballot. The old practice-slot ballot sheet stays off.
'use strict';
// The one switch. Off until the feature's server parts exist: the panel stays hidden,
// nothing is called and no listener is added.
const SCHOOL_ACCOUNT_ON = false;
const ppLogic = window.TabulaPracticeFeedback;
const ppRoot = $('#practice-feedback-panel');
const pp = !SCHOOL_ACCOUNT_ON ? null : ppLogic.create({
  getContext: () => ({round:R.id,event:FMT().id,demo:demoOn}),
  store,
  changed: renderPracticeFeedbackState,
});
function renderPracticeFeedback() { if (!pp) return; pp.sync(); renderPracticeFeedbackState(pp.getState()); }
function resetPracticeFeedback() { if (pp) pp.reset(); }
// The data page on the same site, as L.plansUrl builds the Pricing page (tabulaspeech.com, or .dev on the test build).
const ppTrustUrl = () => L.accountUrl(location.hostname).replace(/\/account\/$/, '/trust/');
function ppDate(n) { return new Date(n).toLocaleString(undefined,{dateStyle:'long',timeStyle:'short'}); }
function renderPracticeFeedbackState(s) {
  if(!ppRoot)return;
  const off=demoOn||Boolean(R.assigned); // an assigned round goes only to the organiser (js/assigned.js)
  ppRoot.hidden=off;
  if(off){ppRoot.replaceChildren();return;}
  const active=ppRoot.contains(document.activeElement)?document.activeElement:null;
  const oldFocus=active?.id;
  const oldSelection=active?.tagName==='TEXTAREA'?{start:active.selectionStart,end:active.selectionEnd,direction:active.selectionDirection,scrollTop:active.scrollTop}:null;
  const busy=s.stage==='sending'||s.stage==='loading', d=s.draft, locked=Boolean(d?.pending||d?.receipt), preview=s.preview;
  const disabled=busy?' disabled aria-describedby="pp-status"':'';
  ppRoot.innerHTML=`<h2>Coach feedback</h2><p class="muted">Send one student what worked, one improvement, and a next practice task. Your flow, private notes and ballot stay separate.</p>
    ${s.stage==='closed'?'<button class="b" type="button" id="pp-open">Write coach feedback</button>':`
      <div class="b-field"><label class="row check-row"><input type="checkbox" id="pp-purpose" ${s.purpose?'checked':''}${disabled}> This is a practice round</label></div>
      ${s.programs.length?`<div class="b-field"><label for="pp-program">Team</label><select id="pp-program"${disabled}><option value="">Choose a team</option>${s.programs.map(p=>`<option value="${escapeHtml(p.id)}"${p.id===s.program?' selected':''}>${escapeHtml(p.name)}</option>`).join('')}</select></div>`:''}
      ${s.program?`<div class="b-field"><label for="pp-student">Student</label><select id="pp-student"${disabled}><option value="">Choose one student</option>${s.students.map(p=>`<option value="${escapeHtml(p.id)}"${p.id===s.student?' selected':''}>${escapeHtml(p.name||'Student')}${p.practiceBallots?'':' · not opted in'}</option>`).join('')}</select></div>`:''}
      ${d?`<p class="muted">${escapeHtml(ppLogic.FORMATS[FMT().id])} practice · ${escapeHtml(s.person?.name||'Student')}</p>
      <fieldset class="dp-picks"${locked||busy?' disabled':''}><legend>Coach feedback</legend>${[['worked','What worked'],['improve','One thing to improve'],['nextTask','Next practice task']].map(([k,label])=>`<div class="b-field"><label for="pp-${k}">${label}</label><textarea id="pp-${k}" rows="3" maxlength="${k==='nextTask'?200:3000}">${escapeHtml(d[k])}</textarea></div>`).join('')}</fieldset>
      <p class="muted">This student and the team’s coaches will see this. Reflection is optional.</p>
      ${s.stage==='sent'?'<button class="b" type="button" id="pp-new">New practice feedback</button>':`<button class="b primary" type="button" id="pp-review"${busy||!s.purpose||!s.person?.practiceBallots||(!d.pending&&!ppLogic.retention(s.retention))||s.stage==='storage-error'?' disabled aria-describedby="pp-status"':''}>${d.pending?'Review and retry':'Review before sending'}</button>`}`:''}
      ${s.stage==='error'?'<button class="b" type="button" id="pp-open">Check account again</button>':''}`}
    <p class="status-line" id="pp-status" role="status" aria-live="polite">${escapeHtml(s.message||'Practice is available without sending feedback.')}${d&&!s.purpose?' Select Practice before review.':''}</p>
    ${preview?`<section class="card mt-3" id="pp-preview" aria-labelledby="pp-preview-title"><h3 id="pp-preview-title" tabindex="-1">Send to ${escapeHtml(s.person?.name||'Student')}?</h3><p>${escapeHtml(s.person?.name||'Student')} · ${escapeHtml(s.programs.find(p=>p.id===s.program)?.name||'Team')} · ${escapeHtml(ppLogic.FORMATS[preview.event])}</p><p>This student and the team’s coaches will see this. Teammates won’t.</p><p>Tabula keeps this until ${escapeHtml(ppDate(preview.retention.purgeBy))}. <a href="${escapeHtml(ppTrustUrl())}" target="_blank" rel="noopener">How long we keep this</a></p>${[['worked','What worked'],['improve','One thing to improve'],['nextTask','Next practice task']].map(([k,label])=>`<div class="b-field"><label for="pp-preview-${k}">${label}</label><textarea id="pp-preview-${k}" rows="3" readonly>${escapeHtml(preview[k])}</textarea></div>`).join('')}<div class="row mt-2"><button class="b primary" type="button" id="pp-send"${disabled}>Send</button><button class="b" type="button" id="pp-cancel"${disabled}>Cancel</button></div></section>`:''}`;
  const on=(id,event,fn)=>{const e=$('#'+id);if(e)e.addEventListener(event,fn);};
  on('pp-open','click',async()=>{await pp.open();if(pp.getState().stage==='choose')$('#pp-purpose')?.focus();else $('#pp-open')?.focus();});on('pp-purpose','change',e=>pp.purpose(e.target.checked));
  on('pp-program','change',e=>pp.chooseProgram(e.target.value));on('pp-student','change',e=>pp.chooseStudent(e.target.value));
  for(const k of ['worked','improve','nextTask'])on('pp-'+k,'input',e=>pp.edit(k,e.target.value));
  on('pp-review','click',()=>pp.preview());on('pp-send','click',()=>pp.send());
  on('pp-cancel','click',()=>{pp.cancel();$('#pp-review')?.focus();});on('pp-new','click',()=>pp.newAttempt());
  if(preview&&s.stage==='preview')$('#pp-preview-title')?.focus();
  else if(oldFocus) {
    const target=$('#'+oldFocus);target?.focus({preventScroll:true});
    if(oldSelection&&target?.tagName==='TEXTAREA') {
      target.setSelectionRange(oldSelection.start,oldSelection.end,oldSelection.direction);
      target.scrollTop=oldSelection.scrollTop;
    }
  }
}
if (pp) {
  escLayer('practice-feedback',44,()=>pp.getState().stage==='preview',()=>{pp.cancel();$('#pp-review')?.focus();});
  // Returning from another tab can reveal a sign-in change. The next action always checks /me again.
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')resetPracticeFeedback();});
  renderPracticeFeedback();
}
