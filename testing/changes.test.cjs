const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\nreturn {mergeSyncReviews,checkedSyncSelection,visibleSyncRows,ReviewReads,prepareSyncChanges,applySyncChanges,validatedConfig,preparedNotes,publicationReview,publishSelection};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
const incoming = (status, extra = {}) => ({ id:'201',title:'One',path:'Docs/One.md',status,version:2,parent:'100',fingerprint:'in',...extra });
const outgoing = (status, extra = {}) => ({ id:'201',title:'One',path:'Docs/One.md',status,version:2,parent:'100',fingerprint:'out',...extra });
const review = (ins, outs, local = 'Unchanged') => lib.mergeSyncReviews({target:'target',context:'ctx',rows:ins},
  {target:'target',connectionContext:'ctx',rows:outs},new Map([['Docs/One.md',local]]));
const remoteBlock = () => outgoing('Conflict',{version:undefined,parent:undefined,blocker:'remote-version'});

test('remote-only edit is incoming despite the expected publication version blocker', () => {
  assert.equal(review([incoming('Remote changes')],[remoteBlock()]).rows[0].group,'Incoming');
});
test('remote-only review never overrides a different publication error or missing structured blocker', () => {
  for (const blocker of ['other',undefined,'working-import']) {
    assert.equal(review([incoming('Remote changes')],[outgoing('Conflict',{blocker})]).rows[0].group,'Conflict');
  }
});
test('local attachment/diagram changes and unknown baselines prevent incoming overwrite', () => {
  for (const local of ['Changed','Unknown']) {
    assert.equal(review([incoming('Remote changes')],[remoteBlock()],local).rows[0].group,'Conflict');
    assert.equal(review([incoming('Formatting update')],[outgoing('Unchanged')],local).rows[0].group,'Conflict');
  }
});
test('new remote pages, source-preserving format updates and import journals retain their direction', () => {
  assert.equal(review([incoming('New remote page')],[],'Unknown').rows[0].group,'Incoming');
  assert.equal(review([incoming('Formatting update')],[outgoing('Unchanged')]).rows[0].group,'Incoming');
  assert.equal(review([incoming('Resume download')],[outgoing('Conflict',{blocker:'working-import'})],'Unknown').rows[0].group,'Incoming');
});
test('local changes, local-only notes, pending publication and rename are outgoing only when publication is eligible', () => {
  assert.equal(review([incoming('Local changes')],[outgoing('Changed')],'Changed').rows[0].group,'Outgoing');
  assert.equal(review([],[outgoing('New',{id:null,version:null,parent:null})]).rows[0].group,'Outgoing');
  for (const pending of [true]) {
    assert.equal(review([incoming('Conflict',{publishPending:pending})],[outgoing('Changed')]).rows[0].group,'Outgoing');
    assert.equal(review([incoming('Conflict',{publishPending:pending})],[outgoing('Conflict')]).rows[0].group,'Conflict');
  }
});
test('both changed and incompatible review snapshots are blocked', () => {
  assert.equal(review([incoming('Conflict')],[outgoing('Changed')]).rows[0].group,'Conflict');
  assert.equal(review([incoming('Remote changes')],[outgoing('Changed')]).rows[0].group,'Conflict');
  assert.equal(review([incoming('Unchanged')],[outgoing('Changed',{version:3})]).rows[0].group,'Conflict');
  assert.equal(review([incoming('Unchanged')],[outgoing('Changed',{parent:'999'})]).rows[0].group,'Conflict');
});
test('duplicate IDs, path collisions and transitive link ambiguity cannot offer any sync action', () => {
  for(const result of [
    review([incoming('Unchanged')],[outgoing('Changed'),outgoing('Changed',{path:'Docs/Two.md'})]),
    review([incoming('New remote page')],[outgoing('New',{id:'202'})]),
    review([incoming('Unchanged'),incoming('Unchanged',{id:'202',path:'Docs/Two.md'})],[outgoing('Changed',{path:'Docs/Two.md'})]),
  ]) assert.ok(result.rows.every(row=>row.group==='Conflict'));
});
test('portable path collisions never expose a second create or upload',()=>{
  for(const [left,right] of [['Report','REPORT'],['한글','한글'.normalize('NFD')]]){
    const result=review([incoming('New remote page',{path:'Docs/'+left+'.md'})],
      [outgoing('New',{id:null,path:'Docs/'+right+'.md'})]);
    assert.deepEqual(result.rows.map(row=>row.group),['Conflict']);
  }
});
test('duplicate keys and item kind drift cannot reuse an approval in either direction',()=>{
  for (const direction of ['Incoming','Outgoing']){
    const prior=direction==='Incoming'?review([incoming('Remote changes')],[remoteBlock()]):
      review([incoming('Local changes')],[outgoing('Changed')],'Changed');
    const current=structuredClone(prior);
    current.rows.push({...current.rows[0],path:'Docs/Other.md'});
    assert.throws(()=>lib.checkedSyncSelection(prior,current,direction,['page:201']),/changed during review/);
    current.rows.pop();current.rows[0].kind='folder';
    assert.throws(()=>lib.checkedSyncSelection(prior,current,direction,['page:201']),/changed during review/);
  }
});
test('bridged groups keep their first document and include later links through either original group', () => {
  const result=review([
    incoming('Unchanged',{id:'201',path:'Docs/A.md',title:'A'}),
    incoming('Unchanged',{id:'202',path:'Docs/B.md',title:'B'}),
    incoming('Unchanged',{id:'203',path:'Docs/C.md',title:'C'}),
  ],[
    outgoing('Changed',{id:'202',path:'Docs/A.md',title:'Bridge'}),
    outgoing('Changed',{id:'203',path:'Docs/B.md',title:'Second bridge'}),
    outgoing('Changed',{id:'202',path:'Docs/D.md',title:'Later'}),
  ]);
  assert.equal(result.rows.length,1);
  assert.equal(result.rows[0].group,'Conflict');
  assert.equal(result.rows[0].incoming.title,'A');
  assert.equal(result.rows[0].outgoing.title,'Bridge');
  assert.match(result.rows[0].reason,/ambiguous/);
});
test('large ordinary reviews avoid repeated scans of unrelated document identities', () => {
  let accesses=0;
  const tracked=(row,id)=>Object.defineProperty(row,'id',{get(){accesses++;return id;},enumerable:true});
  const count=2000;
  const ins=Array.from({length:count},(_,i)=>tracked(incoming('Unchanged',{path:`Docs/${i}.md`}),String(i+1)));
  const outs=Array.from({length:count},(_,i)=>tracked(outgoing('Unchanged',{path:`Docs/${i}.md`}),String(i+1)));
  const result=review(ins,outs);
  assert.equal(result.rows.length,count);
  assert.ok(result.rows.every(row=>row.group==='Unchanged'));
  assert.ok(accesses<count*60,`identity reads: ${accesses}`);
});
test('bulk selection uses bounded key lookups while retaining order, deduplication and stale checks', () => {
  let accesses=0;
  const count=2000;
  const make=()=>({target:'target',context:'ctx',rows:Array.from({length:count},(_,i)=>({
    get key(){accesses++;return `page:${i}`;},id:String(i),path:`Docs/${i}.md`,group:'Incoming',
    localInputState:'Unchanged',incoming:{fingerprint:`in-${i}`},
  }))});
  const prior=make(),current=make(),keys=Array.from({length:count},(_,i)=>`page:${count-1-i}`);
  const selected=lib.checkedSyncSelection(prior,current,'Incoming',[...keys,keys[0]]);
  assert.equal(selected.length,count);
  assert.equal(selected[0],current.rows.at(-1));
  assert.equal(selected.at(-1),current.rows[0]);
  assert.ok(accesses<count*10,`key reads: ${accesses}`);
  current.rows[0].incoming.fingerprint='changed';
  assert.throws(()=>lib.checkedSyncSelection(prior,current,'Incoming',keys),/changed during review/);
});
test('a later duplicate selection key cannot hide a changed first row', () => {
  const prior=review([incoming('Remote changes')],[remoteBlock()]);
  const current=structuredClone(prior);
  current.rows.unshift({...current.rows[0],incoming:{...current.rows[0].incoming,fingerprint:'changed'}});
  assert.throws(()=>lib.checkedSyncSelection(prior,current,'Incoming',['page:201']),/changed during review/);
});
test('stable page/path keys survive reordering and search includes emoji folder paths', () => {
  const a=review([incoming('Unchanged')],[outgoing('Unchanged'),outgoing('New',{id:null,path:'Docs/📁/Other.md',title:'Other'})]);
  const b=review([incoming('Unchanged')],[outgoing('New',{id:null,path:'Docs/📁/Other.md',title:'Other'}),outgoing('Unchanged')]);
  assert.deepEqual(a.rows.map(row=>row.key),b.rows.map(row=>row.key));
  assert.equal(lib.visibleSyncRows(a,'Outgoing','📁')[0].path,'Docs/📁/Other.md');
  assert.equal(lib.visibleSyncRows(a,'Incoming','').length,0);
});
test('selection revalidates both directions and local inputs without following stale hidden selections', () => {
  const original=review([incoming('Remote changes')],[remoteBlock()]);
  assert.equal(lib.checkedSyncSelection(original,structuredClone(original),'Incoming',['page:201']).length,1);
  for(const mutate of [
    next=>next.rows[0].incoming.fingerprint='new-in',next=>next.rows[0].outgoing.fingerprint='new-out',
    next=>next.rows[0].localInputState='Changed',next=>next.rows[0].group='Outgoing',next=>next.rows[0].path='Docs/New.md',
    next=>next.context='new',next=>next.target='new',
  ]) {const next=structuredClone(original);mutate(next);assert.throws(()=>lib.checkedSyncSelection(original,next,'Incoming',['page:201']));}
  assert.throws(()=>lib.checkedSyncSelection(original,original,'Outgoing',['page:201']));
  assert.throws(()=>lib.checkedSyncSelection(original,original,'Incoming',[]));
});
test('shared catalog cache is confined to one review and never crosses new review instances', async () => {
  let reads=0; const client={config:{},catalog:async()=>new Map([['201',{version:++reads}]])};
  const first=new lib.ReviewReads(client); const a=await first.catalog();a.get('201').version=99;
  assert.equal((await first.catalog()).get('201').version,1);assert.equal(reads,1);
  assert.equal((await new lib.ReviewReads(client).catalog()).get('201').version,2);
});


test('cancelled initial and pre-apply scans stop before additional local/remote reads and restore the client guard', async () => {
  const {selectionFixture}=require('./fixtures.cjs');
  for(const mode of ['initial','apply']) {
    const fixture=selectionFixture(lib);
    let cancelled=false,reads=0,titles=0,priorChecks=0;
    const previous=async()=>{priorChecks++;};fixture.remote.check=previous;
    fixture.remote.catalog=async()=>{cancelled=true;return new Map();};
    fixture.app.vault.read=async()=>{reads++;return 'text';};
    fixture.remote.pageTitles=async()=>{titles++;return [];};
    const check=()=>{if(cancelled){const error=new Error('cancelled');error.name='AbortError';throw error;}};
    if(mode==='initial')await assert.rejects(lib.prepareSyncChanges(fixture.app,fixture.remote,fixture.profile,check),{name:'AbortError'});
    else await assert.rejects(lib.applySyncChanges(fixture.app,fixture.remote,fixture.profile,async()=>{}, {}, 'Incoming',['page:201'],()=>{}, {check}),{name:'AbortError'});
    assert.equal(reads,0);assert.equal(titles,0);assert.ok(priorChecks>0);assert.equal(fixture.remote.check,previous);
  }
});
test('create recovery requires exact structured ownership evidence rather than occupied names or missing baselines', () => {
  for(const blocker of ['occupied-local-path','both-changed']) {
    const input=incoming('Conflict',{blocker,version:1});
    const output=outgoing('Changed',{recovery:'create',version:1});
    assert.equal(review([input],[output],'Unknown').rows[0].group,'Outgoing');
    assert.equal(review([input],[{...output,recovery:undefined}],'Unknown').rows[0].group,'Conflict');
    assert.equal(review([{...input,blocker:'other'}],[output],'Unknown').rows[0].group,'Conflict');
    assert.equal(review([{...input,title:'Different'}],[output],'Unknown').rows[0].group,'Conflict');
    assert.equal(review([input],[{...output,version:2}],'Unknown').rows[0].group,'Conflict');
  }
});
