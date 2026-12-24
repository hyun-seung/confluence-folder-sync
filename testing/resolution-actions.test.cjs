const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,own}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
  fromStorage=async body=>body.replace(/<[^>]+>/g,'')+'\\n';
  return {restoreReviewedResolutions,resolutionProof,finishResolution,ConflictModal,workingImportMarker,resolutionItem,prepareReviewedResolution,resolveConflict,downloadReport,ApiError,digest};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function setup(both=true) {
  const f=fixture(), path='Docs/Compare.md', id='201';
  await own(f,path,id);
  f.bodies.set(path,'Local draft\n');
  const entry=f.profile.pages['file:'+path], page=f.client.records.get(id), old=structuredClone(page);
  if (both) { page.version.number++;page.body.storage.value='<p>Updated remote</p>'; }
  const reads=[];
  f.client.page=async(key,v)=>{reads.push([key,v]);assert.equal(key,id);return structuredClone(v===1?old:page);};
  const incoming={path,id,original:f.bodies.get(path),remote:both?'Updated remote\n':'Base\n',
    bodyHash:await lib.digest(page.body.storage.value),version:page.version.number,entryHash:await lib.digest(JSON.stringify(entry)),
    status:both?'Conflict':'Local changes',blocker:both?'both-changed':undefined};
  const row={id,path,group:'Conflict',incoming}, item=lib.resolutionItem(row);
  const open=()=>lib.prepareReviewedResolution(f.app,f.client,f.profile,item);
  const backups=[];
  const apply=(review,text)=>lib.resolveConflict(f.app,f.client,f.profile,f.save,review,text,b=>backups.push(b));
  return {...f,path,entry,page,reads,row,item,open,apply,backups};
}

for (const side of ['local','remote','custom']) test('both edited resolves only on this PC with backup: '+side,async()=>{
  const f=await setup(), review=await f.open();
  assert.equal(review.category,'Both');
  const original=structuredClone(f.page);
  const text=side==='custom'?'Combined draft\n':review[side];
  const result=await f.apply(review,text);
  assert.deepEqual(f.page,original);
  assert.equal(f.bodies.get(f.path),text);
  assert.equal(f.bodies.get(f.backups[0].backup),'Local draft\n');
  assert.equal(result.matchesRemote,side==='remote');
  assert.equal(f.entry.sourceHash,await lib.digest(review.remote));
  assert.equal(f.entry.version,2);
  assert.equal(f.entry.requiresReview,true);
  await assert.rejects(f.apply(review,text));
  assert.equal(f.backups.length,1);
});

test('kept note review avoids a redundant history read and report contains no draft bodies',async()=>{
  const f=await setup(false);
  const report=lib.downloadReport(f.plugin,{pending:[f.row]},f.client);
  assert.equal(report.items[0].resolution.category,'Kept');
  assert.doesNotMatch(JSON.stringify(report),/Local draft|Base\\n/);
  const review=await f.open();
  assert.equal(review.base,review.remote);
  assert.ok(f.reads.every(([,version])=>version===undefined));
  assert.equal(f.reads.length,1,'Metadata and body should share the direct page read');
  assert.equal(f.backups.length,0);
  await f.apply(review,review.remote);
  assert.equal(f.bodies.get(f.path),'Base\n');
});

test('no resolution for stale, ambiguous, interrupted, unavailable or unrelated items',async()=>{
  const f=await setup();
  for(const blocker of ['review-changed','ambiguous-links','unavailable','remote-structure'])
    assert.equal(lib.resolutionItem({...f.row,blocker}),undefined);
  assert.equal(lib.resolutionItem({...f.row,incoming:{...f.row.incoming,interrupted:true}}),undefined);
  assert.equal(lib.resolutionItem({...f.row,path:'Docs/Elsewhere.md'}),undefined);
  f.entry.id='209';
  await assert.rejects(f.open());
  assert.equal(f.reads.length,0);
});

test('only a missing historical version permits manual comparison without a suggested merge',async()=>{
  for(const status of [403,404,500]) {
    const f=await setup(), page=f.client.page;
    f.client.page=(id,v)=>{if(v===1)throw new lib.ApiError('GET',status);return page(id,v);};
    if(status===500) await assert.rejects(f.open());else {
      const review=await f.open();
      assert.equal(review.baseAvailable,false);assert.equal(review.draft,null);assert.equal(review.remote,'Updated remote\n');
    }
    f.client.page=async()=>{throw new lib.ApiError('GET',status);};
    await assert.rejects(f.open());assert.equal(f.backups.length,0);
  }
});

test('local, remote or mapping edits after comparison invalidate the decision',async()=>{
  for(const change of [f=>f.bodies.set(f.path,'Newer text'),f=>f.page.version.number++,f=>f.entry.sourceHash='changed']) {
    const f=await setup(), review=await f.open();
    change(f);const before=f.bodies.get(f.path);
    await assert.rejects(f.apply(review,review.remote));
    assert.equal(f.bodies.get(f.path),before);assert.equal(f.backups.length,0);
  }
});

test('mixed choices retain exactly one internal marker, user frontmatter and line endings',async()=>{
  const f=await setup();
  const marker='---\r\nconfluence-sync-import: 00000000-0000-4000-8000-000000000000\r\n---\r\n\r\n';
  const local='PC first\r\n\r\n## Common\r\n\r\nPC last\r\n';
  f.bodies.set(f.path,marker+local);
  const review=await f.open();
  assert.equal(review.marker,marker);
  assert.equal(lib.workingImportMarker(marker.replace('---\r\n\r\n','title: My note\r\n---\r\n\r\n')),'');
  review.remote=local.replaceAll('PC','Cloud');
  const panel=new lib.ConflictModal(f.plugin,review);
  panel.editor={};panel.updateMergeControls=()=>{};
  assert.equal(panel.pendingChoices(),2);
  panel.chooseSection(0,'remote');
  assert.equal(panel.pendingChoices(),1);
  panel.chooseSection(1,'local');
  assert.equal(panel.pendingChoices(),0);
  assert.equal(panel.editor.value,local.replace('PC first','Cloud first'));
  assert.equal(panel.text,marker+panel.editor.value);
  panel.chooseSection(1,'remote');
  assert.equal(panel.text,review.remote);
  panel.chooseWhole('local');
  assert.equal(panel.text,marker+local);
});

test('download results retain remaining notes and allow restoring a merged PC draft',async()=>{
  const f=await setup(), plugin=f.plugin;
  plugin.data.settings.downloadOnly=true;
  const report=plugin.downloadReport=lib.downloadReport(plugin,{pending:[f.row,{id:'202',path:'Docs/Other.md',group:'Incoming',retryable:true}]},f.client);
  const modal={plugin,t:text=>text,connectionContext:report.context,opened:true,render(){}};
  const result=await f.apply(await f.open(),'Combined draft\n');
  lib.finishResolution(modal,f.item,report.context,result,false);
  assert.equal(report.kept,1);
  assert.equal(modal.downloadRemaining[0].category,'Kept');
  assert.equal(modal.downloadRemaining[1].retryable,true);
  const item=report.items[0].resolution;
  const fresh=await lib.prepareReviewedResolution(f.app,f.client,f.profile,item);
  assert.equal(fresh.original,'Combined draft\n');
  const restored=await f.apply(fresh,fresh.remote);
  lib.finishResolution(modal,item,report.context,restored,false);
  assert.equal(report.kept,0);
  assert.deepEqual(modal.downloadRemaining.map(row=>row.id),['202']);
  assert.equal(f.backups.length,2);
});

test('upload handoff refreshes the parent only once on close and reports actual publication',async()=>{
  for(const publish of [true,false]) {
    const f=await setup(), review=await f.open(), events=[];
    const panel=new lib.ConflictModal(f.plugin,review,{onSaved:(...args)=>events.push(args)});
    panel.savedResult={path:f.path,matchesRemote:false};
    panel.uploadPanel={};
    panel.notifySaved();panel.notifySaved();
    assert.equal(events.length,0);
    panel.uploadPanel.resolutionPublished=publish;
    panel.uploadPanel.afterResolution();
    assert.deepEqual(events,[[panel.savedResult,publish]]);
  }
});

async function batchFixture() {
  const f=fixture(),items=[],completed=[],backups=[],reads=[];
  for (const id of ['201','202','203']) {
    const path='Docs/'+id+'.md';
    await own(f,path,id);
    const entry=f.profile.pages['file:'+path],page=f.client.records.get(id);
    page.version.number++;
    page.body.storage.value='<p>Cloud '+id+'</p>';
    f.bodies.set(path,'PC '+id+'\n');
    const input={id,path,version:page.version.number,original:f.bodies.get(path),remote:'Cloud '+id+'\n',
      bodyHash:await lib.digest(page.body.storage.value),entryHash:await lib.digest(JSON.stringify(entry)),
      inventory:[],imageRecords:[],status:'Conflict',blocker:'both-changed'};
    input.resolutionProof=await lib.resolutionProof(input);
    items.push(lib.resolutionItem({group:'Conflict',id,path,incoming:input}));
  }
  f.client.page=async(id,version)=>{reads.push(id);assert.equal(version,undefined);return structuredClone(f.client.records.get(id));};
  const apply=(chosen,check=()=>{})=>lib.restoreReviewedResolutions(f.app,f,chosen,b=>backups.push(b),check,completed,()=>{});
  return {...f,items,completed,backups,reads,apply};
}

test('selected restore backs up only chosen notes and skips historical reads',async()=>{
  const f=await batchFixture(), remote=structuredClone(f.client.records);
  await f.apply([f.items[0],f.items[2]]);
  assert.deepEqual(f.completed.map(c=>c.item.id),['201','203']);
  assert.deepEqual(f.backups.map(b=>f.bodies.get(b.backup)),['PC 201\n','PC 203\n']);
  assert.equal(f.bodies.get(f.items[1].path),'PC 202\n');
  assert.equal(f.reads.includes('202'),false);
  assert.deepEqual(f.client.records,remote);
  await assert.rejects(f.apply(f.items));
  assert.equal(f.backups.length,2);
});

test('missing proof and duplicate notes cannot enter batch restore',async()=>{
  const f=await batchFixture();
  for (const chosen of [[],[f.items[0],f.items[0]],[{...f.items[0],proof:null}],[f.items[0],{...f.items[1],path:'Docs/201.md'}]])
    await assert.rejects(f.apply(chosen));
  assert.equal(f.reads.length,0);assert.equal(f.backups.length,0);
});

for(const reason of ['local','mapping','remote','cancel','network']) test('stop a partial restore safely: '+reason,async()=>{
  const f=await batchFixture(), second=f.items[1].path;
  const change=()=>{
    if (!f.completed.length) return;
    if (reason==='local') f.bodies.set(second,'Edited afterwards');
    if (reason==='mapping') f.profile.pages['file:'+second].version=8;
    if (reason==='remote') f.client.records.get('202').version.number=8;
    if (reason==='cancel') throw new Error('Cancelled');
    if (reason==='network') f.client.page=async()=>{throw Error('Offline');};
  };
  await assert.rejects(f.apply(f.items,change));
  assert.deepEqual(f.completed.map(r=>r.item.id),['201']);
  assert.equal(f.bodies.get(f.items[0].path),'Cloud 201\n');
  assert.equal(f.bodies.get(second),reason==='local'?'Edited afterwards':'PC 202\n');
  assert.equal(f.bodies.get(f.items[2].path),'PC 203\n');
  assert.equal(f.backups.length,1);
});
