'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./logic.js');
const A = L.atomicFlow, AI = L.flowReconcile, fmt = L.getFormat('policy-hs');
function fixture() {
  const f=A.migrate({flows:[{name:'Case',cells:{}}]});
  return {f,g:f.sheets[0].groups[0]};
}
// Why: reordering one card must not move its answers or erase the recorded spoken order.
test('drop reordering preserves links, source identity and spoken order',()=>{
  const {f,g}=fixture();
  const a=A.addItem(f,g,'1AC',{title:'First'}), b=A.addItem(f,g,'1AC',{title:'Second'});
  a.spoken=3;a.status='read';
  const answer=A.addItem(f,g,'1NC',{title:'Answer'});A.setLinks(f,answer,[a.id],fmt);
  const aligned=answer.row;
  A.reorderItem(f,a,b,true);
  assert.deepEqual(A.rows(f,g).flatMap(r=>r.items.filter(e=>e.speech==='1AC')).map(e=>e.title),['Second','First']);
  assert.equal(answer.row,aligned);assert.deepEqual(answer.links,[a.id]);assert.equal(a.spoken,3);assert.equal(a.status,'read');
  assert.equal(A.reorderItem(f,a,a),null);
});
// Why: dragging an opposing argument must start an answer without turning it into the user's evidence.
test('cross-speech drop intention respects side and confirmed status',()=>{
  const entry={speech:'1AC',status:'read'};
  assert.equal(A.dropAction(entry,'1NC',fmt),'respond');
  assert.equal(A.dropAction(entry,'2AC',fmt),'extend');
  assert.equal(A.dropAction({...entry,status:'unread'},'2AC',fmt),'move');
  assert.equal(A.dropAction({...entry,status:'unconfirmed'},'2AC',fmt),'choose');
  assert.equal(A.dropAction(entry,'1AC',fmt),'reorder');
});
// Why: saved demo and hosted text must yield small distinct tags without discarding the source explanation.
test('legacy AI replies separate the title and citation and retain both detail levels',()=>{
  const standard='Farm collapse: Hollins 24, irrigation falls by 2050';
  const detailed='Farm collapse: Hollins 24, irrigation loss threatens exports';
  const [item]=AI.observations({sheets:[{sheet:'Case',brief:'Farm collapse',standard,detailed}]});
  assert.equal(item.title,'Farm collapse');assert.equal(item.author,'Hollins');assert.equal(item.date,'24');
  assert.equal(item.standard,standard);assert.equal(item.detailed,detailed);assert.equal(item.notes,detailed);
  const [analytic]=AI.observations({sheets:[{sheet:'Case',standard:'No link: spending stays flat',brief:'No link',detailed:'No link: spending stays flat'}]});
  assert.equal(analytic.author,'');assert.equal(analytic.title,'No link');
});
// Why: changing a citation must not make imported source notes look like a personal observation.
test('only a note edit marks imported notes as personal',()=>{
  const {f,g}=fixture();const entry=A.addItem(f,g,'1AC',{title:'Water',notes:'Source explanation'},{source:'document'});
  A.updateItem(entry,{...entry,author:'Rivera'});assert.equal(entry.notesEdited,undefined);
  A.updateItem(entry,{...entry,notes:'My comparison'});assert.equal(entry.notesEdited,true);
});
// Why: extending evidence must not falsely present copied source words as the user's own note.
test('extensions preserve note authorship until the user changes the notes',()=>{
  const {f,g}=fixture();const source=A.addItem(f,g,'1AC',{title:'Recharge',notes:'Published warrant'},{source:'document'});
  A.setStatus(source,'read');const copy=A.moveItem(f,source,g,'2AC',undefined,undefined,fmt);
  assert.equal(A.hasPersonalNotes(copy),false);
  A.updateItem(copy,{...copy,notes:'Compare their timeframe'});assert.equal(A.hasPersonalNotes(copy),true);
  A.setStatus(copy,'read');const later=A.moveItem(f,copy,g,'1AR',undefined,undefined,fmt);
  assert.equal(A.hasPersonalNotes(later),true);assert.equal(later.notes,'Compare their timeframe');
  assert.equal(A.hasPersonalNotes(source),false);
});
// Why: cross-application must remain one argument even when it appears on several sheets or is exported.
test('cross-applied references preserve identity and do not add speech occurrences',()=>{
  const round={id:'reference-round',flows:[{name:'Case',cells:{}}],transcripts:{}};
  const f=A.migrate(round),g=f.sheets[0].groups[0],destination=A.addSheet(f,'Topicality').groups[0];
  const source=A.addItem(f,g,'1AC',{title:'Monitoring scope',notes:'Original warrant'});A.setStatus(source,'read');source.spoken=10;
  const ref=A.crossApply(f,source,destination);
  assert.equal(A.crossApply(f,source,destination),ref);assert.equal(A.live(f).length,1);assert.equal(A.byTime(f,'1AC').length,1);
  assert.equal(A.referenceEntry(f,ref),source);assert.equal(A.supported(f),true);
  A.updateItem(source,{...source,title:'Basin monitoring scope'});assert.equal(A.referenceEntry(f,ref).title,'Basin monitoring scope');
  const projection=A.projectedSheets(round).find(s=>s.name==='Topicality').cells.join('\n');
  assert.match(projection,/Cross-applied reference: Basin monitoring scope/);assert.match(projection,/not additional evidence or confirmation/);assert.doesNotMatch(projection,/Original warrant/);
  const opened=L.parseRoundFile(JSON.stringify(L.buildRoundFile(round,[])),'opened').round;
  assert.deepEqual(opened.itemFlow.references,f.references);assert.equal(A.supported(opened.itemFlow),true);
  A.removeItem(source);assert.equal(A.referenceEntry(f,ref).removed,true);assert.equal(A.references(f).length,1);
  A.restoreItem(source);assert.equal(A.referenceEntry(f,ref).removed,undefined);
  const copy=A.cloneSheet(f,1);assert.equal(A.references(f).filter(r=>r.group===copy.groups[0].id).length,1);assert.equal(A.supported(f),true);
});
// Why: deleting an imported file must erase its untouched text while leaving a safe unavailable reference.
test('document removal cannot leave an invalid reference or retain erased source text',()=>{
  const {f}=fixture();
  const source=AI.importDoc(f,{id:'file',name:'source.txt',kind:'text',speech:'1AC',data:'## Evidence\nPrivate source text'},fmt)[0];
  const destination=A.addSheet(f,'Other').groups[0],ref=A.crossApply(f,source,destination);
  AI.removeDocument(f,'file');
  assert.equal(A.supported(f),true);assert.equal(A.referenceEntry(f,ref).removed,true);assert.equal(ref.unavailable,true);
  assert.doesNotMatch(JSON.stringify(f),/Private source text/);
  const damaged=structuredClone(f);damaged.references[0].target='missing';delete damaged.references[0].unavailable;
  assert.equal(A.supported(damaged),false);
});
