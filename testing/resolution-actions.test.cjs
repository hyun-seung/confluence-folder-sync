const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,own}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
  fromStorage=async body=>body.replace(/<[^>]+>/g,'')+'\\n';
  return {rollbackItem,restoreReviewedResolutions,resolutionProof,finishResolution,ConflictModal,workingImportMarker,resolutionItem,prepareReviewedResolution,resolveConflict,downloadReport,ApiError,digest,
    NewerResolutionVersion,retainedSectionChoices,threeWayMergeModel,resolutionSnapshotItem};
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

test('outgoing rollback needs a verified text change at the linked location',async()=>{
  const {row}=await setup(false);
  const incoming={...row.incoming,resolutionProof:await lib.resolutionProof(row.incoming)};
  const outgoing={status:'Changed',id:row.id,path:row.path};
  const changed={...row,group:'Outgoing',incoming,outgoing};
  assert.equal(lib.rollbackItem(changed)?.rollback,true);
  for(const overrides of [{status:'New'},{move:true},{renamedFrom:'Docs/Old.md'},{diagramReview:true},{blocker:'unavailable'}])
    assert.equal(lib.rollbackItem({...changed,outgoing:{...outgoing,...overrides}}),undefined);
  for(const overrides of [{resolutionProof:null},{proposedPath:'Docs/Other.md'},{id:'202'},{remote:incoming.original},
      {publishPending:true},{interrupted:true},{status:'Conflict',blocker:'both-changed'}])
    assert.equal(lib.rollbackItem({...changed,incoming:{...incoming,...overrides}}),undefined);
  assert.equal(lib.rollbackItem({...changed,kind:'folder'}),undefined);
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

test('a newer team version requires an explicit new review and is checked again at save',async()=>{
  for(const both of [true,false]) {
    const f=await setup(both),before=await f.open();
    const refresh=()=>lib.prepareReviewedResolution(f.app,f.client,f.profile,before,false,true);
    const initial=structuredClone(f.entry);
    f.page.version.number++;
    f.page.body.storage.value='<p>Published while reviewing</p>';
    await assert.rejects(f.open(),lib.NewerResolutionVersion);
    await assert.rejects(f.apply(before,before.remote),lib.NewerResolutionVersion);
    f.reads.length=0;
    const after=await refresh();
    assert.equal(after.category,'Both');
    assert.equal(after.version,before.version+1);
    assert.equal(after.remote,'Published while reviewing\n');
    assert.equal(after.original,before.original);
    assert.equal(after.proof,await lib.resolutionProof(after));
    assert.deepEqual(f.reads,[[f.item.id,undefined],[f.item.id,1]]);
    const current=lib.resolutionSnapshotItem(after);
    assert.equal(current.version,after.version);
    assert.equal(current.bodyHash,after.bodyHash);
    assert.ok(!JSON.stringify(current).includes('Published while reviewing'));
    assert.deepEqual(f.entry,initial);
    assert.equal(f.backups.length,0);
    f.page.version.number++;
    await assert.rejects(f.apply(after,after.remote),lib.NewerResolutionVersion);
    assert.equal(f.bodies.get(f.path),before.original);
    assert.deepEqual(f.entry,initial);
    assert.equal(f.backups.length,0);
  }
});

test('refresh rejects local, mapping, hierarchy, attachment and access drift without writes',async()=>{
  for (const reason of ['local','link','moved','renamed','attachment','access','older','same-version','late local']) {
    const f=await setup(),review=await f.open();
    f.page.version.number++;
    if (reason==='local') f.bodies.set(f.path,'Local change');
    if (reason==='link') f.entry.sourceHash='different';
    if (reason==='moved') f.page.parentId='102';
    if (reason==='renamed') f.page.title='Renamed';
    if (reason==='attachment') f.client.attachments=async()=>[{id:'810',title:'new.png',fileSize:1,version:{number:1}}];
    if (reason==='access') f.client.page=async()=>{throw new lib.ApiError('GET',403);};
    if (reason==='older') f.page.version.number=1;
    if (reason==='same-version') { f.page.version.number--;f.page.body.storage.value='<p>Changed</p>'; }
    if (reason==='late local') f.client.attachments=async()=>{f.bodies.set(f.path,'Later');return [];};
    const entry=structuredClone(f.entry);
    await assert.rejects(lib.prepareReviewedResolution(f.app,f.client,f.profile,review,false,true),undefined,reason);
    assert.deepEqual(f.entry,entry);
    assert.equal(f.backups.length,0);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  }
});

test('only identical verified ranges carry decisions, even when another edit shifts section numbers',()=>{
  const base='First\n\n## Part\n\nMiddle\n\n## Last\n\nLast\n';
  const local=base.replace('Middle','Mine').replace('Last\n','Final\n');
  const old=base.replace('Middle','Theirs'),next=old.replace('First','New');
  const review=remote=>({base,original:local,verifiedModel:lib.threeWayMergeModel(base,local,remote).model});
  const original=review(old),updated=review(next);
  const choice={editing:false,edited:'Together\n\n'};
  const state={mergeChoices:new Map([[0,choice],[1,'local']])};
  assert.deepEqual([...lib.retainedSectionChoices(original,updated,state)],[[1,choice]]);
  assert.deepEqual([...lib.retainedSectionChoices(original,review(next.replace('Theirs','Another')),state)],[]);
  for (const change of [{manualDraft:true},{chosen:true},{mergeChoices:new Map([[0,{...choice,editing:true}]])}])
    assert.equal(lib.retainedSectionChoices(original,updated,{...state,...change}).size,0);
  for (const change of [{verifiedModel:null},{base:'other'},{original:'new'},{entryHash:'new'},{target:'other'}])
    assert.equal(lib.retainedSectionChoices(original,{...updated,...change},state).size,0);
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

for (const downloadOnly of [true,false]) test('single conflict save focuses another conflict without choosing a side · '+downloadOnly,async()=>{
  const f=await setup(), plugin=f.plugin;
  plugin.data.settings.downloadOnly=downloadOnly;
  const other={...f.row,key:'page:202',id:'202',path:'Docs/Other.md',incoming:{...f.row.incoming,id:'202',path:'Docs/Other.md'}};
  const rows=[other,{...f.row,key:'page:201'}];
  const report=plugin.downloadReport=lib.downloadReport(plugin,{pending:rows},f.client);
  let next;
  const modal={plugin,t:text=>text,connectionContext:report.context,opened:true,review:{rows},selected:new Set(),
    query:'',downloadRemaining:report.items,render(){next=this.restoreDownloadId;},
    async load(mode,full,inspect,recovery,transfer){next=transfer.changedKey;assert.equal(transfer.nextConflict,true);}};
  await lib.finishResolution(modal,f.item,report.context,{matchesRemote:true},false);
  assert.equal(next,downloadOnly?'202':'page:202');
  assert.equal(modal.selected.size,0);
  assert.equal(f.reads.length,0);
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

test('mixed three-way review preserves both independent edits and stops on another publication during backup',async()=>{
  for (const publishAgain of [false,true]) {
    const f=await setup(), {entry,item,page,path}=f;
    const base='First\n\n## Shared\n\nOriginal\n\n## End\n\nLast\n';
    const original=base.replace('First','My change').replace('Original','Local');
    const remote=base.replace('Original','Server').replace('Last','Their change');
    const history=structuredClone(page);
    history.version.number=1;
    history.body.storage.value=base.trimEnd();
    entry.sourceHash=await lib.digest(base);
    entry.bodyHash=await lib.digest(history.body.storage.value);
    f.bodies.set(path,original);
    page.body.storage.value=remote.trimEnd();
    item.bodyHash=await lib.digest(page.body.storage.value);
    item.entryHash=await lib.digest(JSON.stringify(entry));
    item.proof=await lib.resolutionProof({original,remote,inventory:[],imageRecords:[]});
    f.client.page=async(id,v)=>structuredClone(v===1?history:page);
    const review=await f.open(), panel=new lib.ConflictModal(f.plugin,review);
    panel.editor={};panel.updateMergeControls=()=>{};
    assert.equal(panel.pendingChoices(),1);
    assert.deepEqual(panel.overlaps,[1]);
    panel.chooseSection(1,'remote');
    assert.equal(panel.text,remote.replace('First','My change'));
    const apply=()=>lib.resolveConflict(f.app,f.client,f.profile,f.save,review,panel.text,receipt=>{
      f.backups.push(receipt);
      if (publishAgain) page.version.number++;
    });
    if (publishAgain) await assert.rejects(apply(),/Confluence page changed/);
    else await apply();
    assert.equal(f.bodies.get(path),publishAgain?original:panel.text);
    assert.equal(f.bodies.get(f.backups[0].backup),original);
    assert.equal(entry.version,publishAgain?1:2);
    assert.equal(page.body.storage.value,remote.trimEnd());
  }
});
test('manual conflict pull skips copies only when requested and preserves late edits',async()=>{
 const f=await batchFixture();
 const apply=items=>lib.restoreReviewedResolutions(f.app,f,items,r=>f.backups.push(r),()=>{},f.completed,()=>{},false,{contentBackup:false});
 await apply(f.items.slice(0,2));
 assert.equal(f.backups.length,0);
 assert.deepEqual(f.reads,['201','201','202','202']);
 assert.ok(f.completed.every(c=>c.result.matchesRemote && !c.result.backup));
 assert.equal(f.bodies.get(f.items[0].path),'Cloud 201\n');
 f.bodies.set(f.items[2].path,'Edited after review');
 await assert.rejects(apply(f.items.slice(2)));
 assert.equal(f.bodies.get(f.items[2].path),'Edited after review');
});
test('no-copy restore rechecks the remote page before each write and stops at a late publication',async()=>{
 const f=await batchFixture();
 const read=f.client.page;
 f.client.page=async(id,...args)=>{
   if (id==='202' && f.reads.includes(id)) f.client.records.get(id).version.number++;
   return read(id,...args);
 };
 await assert.rejects(lib.restoreReviewedResolutions(f.app,f,f.items,r=>f.backups.push(r),()=>{},f.completed,()=>{},false,
   {contentBackup:false}),lib.NewerResolutionVersion);
 assert.deepEqual(f.reads,['201','201','202','202']);
 assert.deepEqual(f.completed.map(c=>c.item.id),['201']);
 assert.equal(f.backups.length,0);
 assert.equal(f.bodies.get('Docs/202.md'),'PC 202\n');
 assert.equal(f.bodies.get('Docs/203.md'),'PC 203\n');
});
test('a stash always retains a restore copy with manual backup defaults',async()=>{
 const f=await batchFixture(),current=f.client.page;
 f.client.page=async(id,version)=>version===1?{...await current(id),version:{number:1},body:{storage:{value:'<p>Base</p>'}}}:current(id,version);
 await lib.restoreReviewedResolutions(f.app,f,[f.items[0]],r=>f.backups.push(r),()=>{},f.completed,()=>{},true,{contentBackup:false});
 assert.equal(f.backups[0].stash.pageId,'201');
 assert.equal(f.bodies.get(f.backups[0].backup),'PC 201\n');
});
