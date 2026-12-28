const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,own,remote:addRemote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+
  '\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {localMermaid,selectionRecheck,verifiedSelections,SelectionChanged,applySyncChanges,prepareLatestImport,applyLatestImport,prepareSyncChanges,verifiedMergePlan,threeWayMergeModel,composeMarkdownMerge,independentChoices,changeFolders,visibleSyncRows,digest,IMPORT_FORMAT_REVISION,changeKind,registerPathReview,noteLocalActivity,connectionContext,setOpener:fn=>{openSyncChanges=fn;}};')(
    ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function library(size=100) {
  const f=fixture(), counts={bodies:0,attachments:0,batches:0};
  for(let i=0;i<size;i++) {
    const path='Docs/Note'+i+'.md';
    await own(f,path,String(1001+i));
    f.profile.pages['file:'+path].importFormatRevision=lib.IMPORT_FORMAT_REVISION;
  }
  const {currentPages,page,attachments}=f.client;
  f.client.currentPages=async(ids,options)=>{
    counts.batches++;
    const items=structuredClone(await currentPages(ids,options));
    if(options?.readBody) counts.bodies+=ids.length;
    else for(const item of items.values()) delete item.body;
    return items;
  };
  f.client.page=async(id,v,readBody)=>{
    if(readBody) counts.bodies++;
    return page(id,v,readBody);
  };
  f.client.attachments=async id=>{ counts.attachments++; return attachments(id); };
  f.client.readOnly=true;
  const check=options=>lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},undefined,options);
  return {...f,check,counts};
}
for (const incomingOnly of [true,false]) test('access retry skips only previously unchanged siblings and preserves final checks · '+incomingOnly,async()=>{
  const f=await library();
  const accessSkip=new Set(Array.from({length:99},(_,i)=>String(1002+i)));
  const target=f.client.records.get('1001');
  target.version.number++;target.body.storage.value='<p>Restored</p>';
  const options={incomingOnly,accessSkip,verifyIds:new Set(['1001'])};
  const read=f.app.vault.read, files=new Set();
  f.app.vault.read=async file=>{files.add(file.path);return read(file);};
  const result=await f.check(options);
  assert.deepEqual([...files],['Docs/Note0.md']);
  assert.equal(result.accessSkipped.size,99);
  assert.equal(result.rows.filter(row=>row.kind!=='folder').length,1);
  assert.equal(f.counts.attachments,1);
  assert.equal(f.counts.bodies,1);
  const sibling=f.client.records.get('1003');
  sibling.version.number++;sibling.body.storage.value='<p>Team</p>';
  const changed=await f.check(options);
  assert.equal(changed.accessSkipped.size,98);
  assert.equal(changed.rows.find(row=>row.id==='1003').group,'Incoming');
  assert.equal(f.counts.attachments,3);
  const all=await f.check({incomingOnly});
  assert.equal(all.accessSkipped,undefined);
  assert.equal(f.counts.attachments,103);
  target.version.number++;
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,result,'Incoming',['page:1001'],async()=>{}));
  assert.notEqual(f.bodies.get('Docs/Note0.md'),'Restored\\n');
});
test('regular status skips unchanged bodies, still checking every independent attachment inventory', async()=>{
  const f=await library();
  const r=await f.check({});
  assert.equal(r.rows.filter(row=>row.group==='Unchanged').length,100);
  assert.deepEqual(f.counts,{bodies:0,attachments:100,batches:4});
  await f.check({quick:false});
  assert.equal(f.counts.bodies,100);
});
for (const incomingOnly of [false,true]) test('selected import narrows revalidation while retaining the final attachment check · '+incomingOnly,async()=>{
  const f=await library(), item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  const review=await f.check({incomingOnly});
  assert.equal(f.counts.attachments,100);
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',['page:1001'],async()=>{});
  assert.equal(f.bodies.get('Docs/Note0.md'),'Changed\n');
  assert.equal(f.counts.attachments,104);
});
for(const incomingOnly of [true,false])for(const stage of ['before','after'])
test('selected import protects local image edits '+stage+' write, incoming='+incomingOnly,async()=>{
  const f=await library(1),path='Docs/Note0.md',entry=f.profile.pages['file:'+path];
  const original='Base\n![](image.png)\n';
  f.bodies.set('Docs/image.png','first');f.bodies.set(path,original);
  const tree=await f.lib.preparedNotes(f.app,f.config,()=>{},new Set([path]),f.profile);
  entry.sourceHash=tree.notes[0].sourceHash;entry.inputHash=tree.notes[0].inputHash;
  const item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  const review=await f.check({incomingOnly}),baseline=structuredClone(entry);
  assert.equal(review.rows.find(row=>row.id==='1001').group,'Incoming');
  const process=f.vault.process;
  f.vault.process=async(file,fn)=>{
    const result=await process(file,fn);
    if(stage==='after')f.bodies.set('Docs/image.png','edited');
    return result;
  };
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',['page:1001'],
    async()=>{if(stage==='before')f.bodies.set('Docs/image.png','edited');},{backupOptions:{contentBackup:true}}));
  assert.equal(f.bodies.get('Docs/image.png'),'edited');
  if(stage==='before')assert.equal(f.bodies.get(path),original);
  assert.deepEqual(f.profile.pages['file:'+path],baseline);
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('one selected upload among 100 notes checks all inventories once then only the selected page',async()=>{
  const f=await library(100);
  f.client.readOnly=false;
  f.bodies.set('Docs/Note0.md','Local edit\n');
  f.dirs.add('Docs/Unselected empty folder');
  const review=await f.check({});
  assert.equal(f.counts.attachments,100);
  const read=f.client.attachments,ids=[];
  f.client.attachments=async id=>{ids.push(id);return read(id);};
  const reads=[];
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Outgoing',['page:1001'],async()=>{},
    {stage:event=>{if(event.phase==='localRead')reads.push([event.current,event.total]);}});
  // Working copy comparison, upload review, then the final writer preflight.
  assert.deepEqual(reads,[['Docs/Note0.md',null],['Docs/Note0.md',1],['Docs/Note0.md',1]]);
  assert.equal(f.counts.attachments,105);
  assert.ok(ids.every(id=>id==='1001'));
  assert.equal(f.client.records.get('1001').version.number,2);
  assert.equal(f.profile.pages['file:Docs/Note0.md'].id,'1001');
  assert.deepEqual(f.client.stats,{creates:0,updates:1,uploads:0});
});
for (const drift of ['inventory','settings','mode','title']) test('selected upload rejects changed '+drift+' without writes',async()=>{
  const f=await library(5);
  f.client.readOnly=false;
  f.bodies.set('Docs/Note0.md','Local edit\n');
  const review=await f.check({});
  const read=f.client.attachments;let checks=0;
  if(drift==='inventory')f.client.attachments=async id=>id==='1001' && ++checks>=2 ?
    [{id:'att11',title:'changed.png',fileSize:21,version:{number:1}}] : read(id);
  if(drift==='settings')f.config.inbox='Different';
  if(drift==='mode')f.config.downloadOnly=true;
  if(drift==='title'){f.dirs.add('Docs/Other');f.bodies.set('Docs/Other/Note0.md','A different note');}
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Outgoing',['page:1001'],async()=>{}));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  assert.equal(f.bodies.get('Docs/Note0.md'),'Local edit\n');
});
test('selected import rejects an attachment-only change just before writing',async()=>{
  const f=await library(10), item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  const review=await f.check({}),read=f.client.attachments;
  let checks=0;
  f.client.attachments=async id=>id==='1001' && ++checks===3 ? [{id:'att11',title:'changed.png',fileSize:21,version:{number:1}}] : read(id);
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',['page:1001'],async()=>{}));
  assert.equal(checks,3);assert.equal(f.bodies.get('Docs/Note0.md'),'Base\n');
});
test('one incoming edit among 100 notes reads only the affected content through post-write verification',async()=>{
  const f=await library(), item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  const plan=await lib.prepareLatestImport(f.app,f.client,f.profile);
  assert.equal(f.counts.bodies,1);
  const done=await lib.applyLatestImport(f.app,f.client,f.profile,f.save,plan,async()=>{});
  assert.equal(done.imported,1);assert.equal(done.remaining,0);
  assert.equal(f.bodies.get('Docs/Note0.md'),'Changed\n');
  assert(f.counts.bodies<=8);assert(f.counts.attachments<=206);
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('local edits, old formats and attachment changes bypass the fast baseline',async()=>{
  const f=await library(3);
  f.bodies.set('Docs/Note0.md','Local edit');
  f.profile.pages['file:Docs/Note1.md'].importFormatRevision=1;
  f.profile.pages['file:Docs/Note2.md'].remoteAttachments=[{title:'removed.png',version:1}];
  const review=await f.check({});
  assert.equal(f.counts.bodies,3);
  assert.equal(review.rows.find(x=>x.id==='1001').group,'Outgoing');
  assert.notEqual(review.rows.find(x=>x.id==='1003').group,'Unchanged');
});
async function versionlessReview(size,changed) {
  const f=await library(size),catalog=f.client.catalog,read=f.client.page;
  f.client.catalog=async()=>{const tree=structuredClone(await catalog());for(const item of tree.values())delete item.version;return tree;};
  const singles=[];
  f.client.page=async(id,v,body)=>{if(body)singles.push(id);return read(id,v,body);};
  for(let i=0;i<changed;i++){
    const page=f.client.records.get(String(1001+i));
    page.version.number++;page.body.storage.value='<p>Remote '+i+'</p>';
  }
  return {...f,singles};
}
for (const incomingOnly of [true,false]) test('group changed bodies after metadata-only checks, incoming='+incomingOnly,async()=>{
  const f=await versionlessReview(100,51);
  const review=await f.check({incomingOnly});
  assert.equal(review.rows.filter(row=>row.group==='Incoming').length,51);
  assert.equal(review.rows.filter(row=>row.group==='Unchanged').length,49);
  assert.deepEqual(f.counts,{bodies:51,attachments:100,batches:7});
  assert.deepEqual(f.singles,[]);
});
test('access retry also batches unexpected remote edits without trusting a versionless catalog',async()=>{
  const f=await versionlessReview(100,51);
  const accessSkip=new Set(Array.from({length:99},(_,i)=>String(1002+i)));
  const review=await f.check({incomingOnly:true,accessSkip,verifyIds:new Set(['1001'])});
  assert.equal(review.rows.filter(row=>row.group==='Incoming').length,51);
  assert.equal(review.accessSkipped.size,49);
  assert.equal(f.counts.attachments,51);
  assert.equal(f.counts.bodies,51);
  assert.deepEqual(f.singles,[]);
});
for (const mode of ['retryIds','recheckIds']) test('versionless '+mode+' batches changed targets and skips unchanged siblings',async()=>{
  const f=await versionlessReview(100,51), events=[];
  f.client.config.downloadOnly=mode==='retryIds';
  f.client.reviewProgress=event=>events.push(event);
  const ids=new Set(Array.from({length:51},(_,i)=>String(1001+i)));
  const review=await f.check({incomingOnly:true,[mode]:ids});
  assert.equal(review.rows.filter(row=>row.group==='Incoming').length,51);
  assert.equal(f.singles.length,0);
  assert.deepEqual(f.counts,{bodies:51,attachments:51,batches:7});
  const progress=events.filter(e=>e.phase==='pageContent' && e.total===51);
  assert.equal(progress[0]?.done,0);
  assert.equal(progress.at(-1)?.done,51);
});
test('targeted recheck blocks a page moved between metadata and content reads',async()=>{
  const f=await versionlessReview(4,2), current=f.client.currentPages;
  f.client.currentPages=async(ids,opts)=>{
    const pages=await current(ids,opts);
    if(opts?.readBody) pages.get('1001').parentId='9001';
    return pages;
  };
  const review=await f.check({incomingOnly:true,recheckIds:new Set(['1001','1002'])});
  assert.equal(review.rows.find(row=>row.id==='1001').group,'Conflict');
  assert.equal(review.rows.find(row=>row.id==='1002').group,'Incoming');
  assert.deepEqual(f.singles,[]);
  assert.equal(f.bodies.get('Docs/Note0.md'),'Base\n');
});
test('a changed version or missing ID between batches blocks only that page, absent storage falls back',async()=>{
  const f=await versionlessReview(5,4),current=f.client.currentPages;
  f.client.currentPages=async(ids,opts)=>{
    const pages=await current(ids,opts);
    if(opts?.readBody){
      pages.get('1001').version.number++;
      pages.delete('1002');
      delete pages.get('1003').body;
    }
    return pages;
  };
  const review=await f.check({incomingOnly:true});
  const group=id=>review.rows.find(row=>row.id===id)?.group;
  assert.deepEqual(['1001','1002','1003','1004','1005'].map(group),['Conflict','Conflict','Incoming','Incoming','Unchanged']);
  assert.deepEqual(f.singles,['1003']);
});
test('the live version from a batch wins when the hierarchy has no versions',async()=>{
  const f=await library(3),catalog=f.client.catalog;
  f.client.catalog=async()=>{const tree=structuredClone(await catalog()); for(const record of tree.values()) delete record.version;return tree;};
  const item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  assert.equal((await f.check({})).rows.find(x=>x.id==='1001').group,'Incoming');
  assert.equal(f.counts.bodies,1);
});
test('a stale selected page is rejected even with matching catalog metadata',async()=>{
  const f=await library(5),item=f.client.records.get('1001');
  item.version.number++;item.body.storage.value='<p>Changed</p>';
  const plan=await lib.prepareLatestImport(f.app,f.client,f.profile);
  item.body.storage.value='<p>Other content</p>';
  await assert.rejects(lib.applyLatestImport(f.app,f.client,f.profile,f.save,plan,async()=>{}));
  assert.equal(f.bodies.get('Docs/Note0.md'),'Base\n');
});
test('selected items span transfer directions and remain searchable by path',()=>{
  const rows=['Incoming','Outgoing','Recovery','Incoming'].map((group,i)=>({group,key:String(i),path:'Docs/'+i+'.md',title:'Note '+i}));
  const selected=new Set(['1','0','2','obsolete']);
  assert.deepEqual(lib.visibleSyncRows({rows},'Selected','',selected),rows.slice(0,3));
  assert.deepEqual(lib.visibleSyncRows({rows},'Selected','Docs/1',selected),[rows[1]]);
  assert.deepEqual(lib.visibleSyncRows({rows},'Selected','',new Set()),[]);
});

test('scoped search includes the subtree and moves but never a similarly named sibling',()=>{
  const review={rows:[
    {group:'Incoming',path:'Docs/One/A.md'},
    {group:'Unchanged',path:'Docs/One/B.md'},
    {group:'Outgoing',path:'Docs/OneTwo/C.md'},
    {group:'Recovery',path:'Docs/Two/D.md',recovery:{from:'Docs/One/D.md'}},
  ]};
  const visible=lib.visibleSyncRows(review,'Changes','path:Docs/One');
  assert.deepEqual(visible,[review.rows[0],review.rows[3]]);
  assert.deepEqual(lib.changeFolders(visible,'Docs').get('Docs/One'),[review.rows[0]]);
});
const base='Alpha\n\nMiddle\n\nOmega\n',local=base.replace('Alpha','Local'),remote=base.replace('Omega','Remote');
test('missing local copies, unreadable pages and edits have distinct labels',()=>{
  assert.equal(lib.changeKind({group:'Incoming',incoming:{original:null,restoreMissing:true}})[0],'D');
  assert.equal(lib.changeKind({group:'Conflict',incoming:{blocker:'unavailable'}})[0],'?');
  assert.equal(lib.changeKind({group:'Conflict',incoming:{blocker:'both-changed'}})[0],'!');
  assert.equal(lib.changeKind({group:'Incoming',incoming:{original:null}})[0],'A');
});
test('file menu scopes a review without disturbing pending work, ignored paths or a changed connection',async()=>{
  let menuHandler,loads=0,opens=0;
  const settings={source:'Docs',excludedPaths:'Private/'};
  const plugin={data:{settings},registerEvent(){},t:x=>x,
    app:{workspace:{on(event,handler){assert.equal(event,'file-menu');menuHandler=handler;}}}};
  const panel={selected:new Set(),load:async incoming=>{assert.equal(incoming,false);loads++;}};
  lib.setOpener(async()=>{opens++;return panel;});
  lib.registerPathReview(plugin);
  const action=file=>{
    let click;
    menuHandler({addItem(fn){fn({setTitle(){return this;},setIcon(){return this;},onClick(cb){click=cb;}});}},file);
    return click;
  };
  for(const path of ['Other/A.md','Docs/.hidden/A.md','Docs/Private/A.md'])
    assert.equal(action({path,extension:'md'}),undefined);
  assert.equal(action({path:'Docs/a.png',extension:'png'}),undefined);
  const request=action({path:'Docs/한글',children:[]});
  await request();assert.equal(panel.query,'path:Docs/한글');assert.equal(loads,1);
  panel.selected.add('page:20');
  await action({path:'Docs/Else.md',extension:'md'})();
  assert.equal(loads,1);assert.equal(panel.query,'path:Docs/한글');assert.equal(panel.selected.size,1);
  plugin.connectionEpoch=2;await request();assert.equal(opens,2);
  settings.downloadOnly=true;assert.equal(action({path:'Docs/Only.md',extension:'md'}),undefined);
});
test('local activity is a refresh hint, including a rename out of scope',()=>{
  const plugin={data:{settings:{source:'Docs',excludedPaths:'Private/'}},t:x=>x,syncTaskStatusEl:{setAttribute(){}}};
  plugin.syncSummary={context:lib.connectionContext(plugin),text:'clean'};
  for(const path of ['Docs/Private/A.md','Other/A.md','Docs/.system/A.md'])lib.noteLocalActivity(plugin,{path});
  assert.equal(plugin.syncSummary.text,'clean');
  lib.noteLocalActivity(plugin,{path:'Other/A.md'},'Docs/A.md');
  assert.equal(plugin.syncSummary.dirty,true);
  assert.match(plugin.syncTaskStatusEl.textContent,/Refresh/);
});
test('three-way drafts require a matching historical body, exact local baseline and unchanged attachment state',async()=>{
  const marker='---\nconfluence-sync-import: 00000000-0000-0000-0000-000000000000\n---\n\n';
  const entry={workingCopy:true,sourceHash:await lib.digest(marker+base),bodyHash:await lib.digest('old'),remoteAttachments:[]};
  const draft=async(edits={},files=[])=> (await lib.verifiedMergePlan({...entry,...edits},'old',base,marker+local,remote,files))?.draft??null;
  assert.equal(await draft(),marker+'Local\n\nMiddle\n\nRemote\n');
  for(const change of [{bodyHash:'wrong'},{sourceHash:'wrong'},{workingCopy:false},{syncContentReview:{}},{remoteAttachments:[{}]}])
    assert.equal(await draft(change),null);
  assert.equal(await draft({},[{}]),null);
});
const suggestedDraft=(...texts)=>lib.threeWayMergeModel(...texts)?.draft??null;
test('overlaps, repeated fragments, moves and missing baselines keep manual review',()=>{
  for(const [before,left,right] of [[base,local,base.replace('Alpha','Other')],[base,local,'New\n\n'+base],
      [base,local,'Middle\n\nOmega\n'],['',local,remote],['A\n\nA\n\nB\n','C\n\nA\n\nB\n','A\n\nA\n\nD\n']])
    assert.equal(suggestedDraft(before,left,right),null);
});
test('unique interior insertions keep both edits, line endings and Markdown blocks intact',()=>{
  const original='First\r\n\r\nAnchor one\r\n\r\nAnchor two\r\n\r\nEnd\r\n';
  const left=original.replace('First','Edited');
  const right=original.replace('Anchor two','New paragraph\r\n\r\nAnchor two');
  for (const [a,b] of [[left,right],[right,left]])
    assert.equal(suggestedDraft(original,a,b),right.replace('First','Edited'));
  for (const other of [original.replace('Anchor one','Other'),original.replace('Anchor two','Other'),
    original.replace('Anchor one','Edited Anchor one'),
    original.replace('First','New paragraph'),original.replace('Anchor two','Alternative\r\n\r\nAnchor two')])
    assert.equal(suggestedDraft(original,other,right),null);
  assert.equal(suggestedDraft(original,left,right.replace('New paragraph','First')),null);
});
test('identical edits from both sides occur once in a combined draft',()=>{
  const original='Shared\n\nOne\n\nTwo\n\nThree\n\nFour\n';
  const common=original.replace('Shared','Changed');
  const a=common.replace('Two','Left'),b=common.replace('Four','Right');
  assert.equal(suggestedDraft(original,a,b),a.replace('Four','Right'));
  assert.equal(suggestedDraft(original,a,b.replace('Changed','Different')),null);
});

test('a verified mixed merge isolates overlaps and round-trips each peer exactly',async()=>{
  const before='가\r\n\r\n## B\r\n\r\nOriginal\r\n\r\n## C\r\n\r\nThird\r\n';
  const a=before.replace('가','로컬').replace('Original','PC');
  const b=before.replace('Third','Web').replace('Original','Confluence');
  const entry={workingCopy:true,remoteAttachments:[],sourceHash:await lib.digest(before),bodyHash:await lib.digest('v1')};
  const plan=await lib.verifiedMergePlan(entry,'v1',before,a,b,[]);
  assert.equal(plan.draft,null);
  const {model}=plan, sections=model.segments.filter(s=>s.type==='change');
  assert.deepEqual(sections.map(s=>s.source),['local','both','remote']);
  assert.equal(sections[1].before,'Original\r\n\r\n');
  assert.equal(lib.composeMarkdownMerge(model),a);
  assert.equal(lib.composeMarkdownMerge(model,new Map(sections.map(s=>[s.index,'remote']))),b);
  const choices=lib.independentChoices(model);
  assert.deepEqual([...choices],[[0,'local'],[2,'remote']]);
  choices.set(1,{edited:'함께 수정\r\n\r\n'});
  assert.equal(lib.composeMarkdownMerge(model,choices),a.replace('PC','함께 수정').replace('Third','Web'));
  for (const change of [{bodyHash:'bad'},{sourceHash:'bad'},{structureMove:{}},{renamedFrom:'Old'},{syncContentReview:{}},{workingCopy:false},{remoteAttachments:[{}]}])
    assert.equal(await lib.verifiedMergePlan({...entry,...change},'v1',before,a,b,[]),null);
  assert.equal(await lib.verifiedMergePlan(entry,'v1',before,a,b,[{}]),null);
});

test('partially overlapping ranges stay together, adjacent distinct edits remain independent',()=>{
  const before='First\n\nSecond\n\nThird\n\nFourth\n\nLast\n';
  const left=before.replace('First','Alpha').replace('Second','Beta');
  const right=before.replace('Second','New').replace('Third','More').replace('Last','End');
  const {model}=lib.threeWayMergeModel(before,left,right);
  assert.equal(model.changes,2);
  assert.equal(model.segments[0].source,'both');
  assert.equal(model.segments[0].before,'First\n\nSecond\n\nThird\n\n');
  assert.equal(lib.composeMarkdownMerge(model,lib.independentChoices(model)),left.replace('Last','End'));
  assert.equal(lib.composeMarkdownMerge(model,new Map([[0,'remote'],[1,'remote']])),right);
  const adjacent=lib.threeWayMergeModel(before,before.replace('First','Alpha'),before.replace('Second','Beta'));
  assert.equal(adjacent.draft,left);
  assert.deepEqual([...lib.independentChoices(adjacent.model)],[[0,'local'],[1,'remote']]);
});

test('multiple local changes during approval stop the batch and restore only verified selections',async()=>{
  const f=await library(4);
  f.client.readOnly=false;
  for(let i=0;i<3;i++) f.bodies.set('Docs/Note'+i+'.md','Local edit '+i+'\n');
  const review=await f.check({}),keys=['page:1001','page:1002','page:1003'];
  f.bodies.set('Docs/Note0.md','Second edit\n');
  f.bodies.set('Docs/Note2.md','Third edit\n');
  let held;
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Outgoing',keys,async()=>{}),error=>{
    assert.ok(error instanceof lib.SelectionChanged);
    assert.deepEqual(error.keys,['page:1001','page:1003']);
    held=lib.selectionRecheck(review,new Set(keys),'',error.keys);
    return true;
  });
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  const fresh=await f.check({verifyIds:held.ids});
  assert.deepEqual(lib.verifiedSelections(held.saved,fresh),['page:1002']);
  assert.deepEqual(lib.verifiedSelections(held.saved,review),['page:1002']);
  assert.deepEqual(lib.verifiedSelections(held.saved,{...fresh,reviewPath:'Docs/Note1.md'}),[]);
});

test('a remote revision bump reports both versions and keeps untouched upload choices',async()=>{
  const f=await library(2);
  f.client.readOnly=false;
  for (let i=0;i<2;i++) f.bodies.set('Docs/Note'+i+'.md','Edited locally\n');
  const review=await f.check({}), keys=['page:1001','page:1002'];
  const remote=f.client.records.get('1001');
  remote.body.storage.value='<p>Online</p>'; remote.version.number++;
  await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Outgoing',keys,async()=>{}),error=>{
    assert.ok(error instanceof lib.SelectionChanged);
    assert.deepEqual([error.before,error.after],[1,2]);
    assert.deepEqual(error.keys,['page:1001']);
    return true;
  });
  assert.equal(f.client.stats.updates,0);
  const manual=lib.selectionRecheck(review,new Set(keys),'');
  assert.deepEqual(lib.verifiedSelections(manual.saved,await f.check({verifyIds:manual.ids})),['page:1002']);
});

test('selected publication resolves linked page IDs without loading their images or diagrams again',async()=>{
  const f=await library(3);
  f.client.readOnly=false;
  f.config.mermaidMode='image';
  f.bodies.set('Docs/Note0.md','See [[Note1]] and [[Note2]]');
  f.bodies.set('Docs/Note1.md','![asset](image.png)');
  f.bodies.set('Docs/image.png','example bytes');
  f.bodies.set('Docs/Note2.md','```mermaid\ngraph LR\nA --> B\n```');
  const read=f.app.vault.readBinary;
  let images=0,diagrams=0;
  f.app.vault.readBinary=async file=>{images++;return read(file);};
  lib.localMermaid(f.app).render=async()=>{
    diagrams++;
    const data=new Uint8Array([1,2,3]).buffer,hash=await lib.digest(data);
    return {data,hash,name:'cfs-'+hash.slice(0,24)+'-mermaid.png'};
  };
  const review=await f.check({});
  assert.ok(images>0 && diagrams>0);
  images=diagrams=0;
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Outgoing',['page:1001'],async()=>{});
  assert.deepEqual({images,diagrams},{images:0,diagrams:0});
  const html=f.client.records.get('1001').body.storage.value;
  for(const id of ['1002','1003'])assert.ok(html.includes('pageId='+id));
  assert.deepEqual(f.client.stats,{creates:0,updates:1,uploads:0});
});

for(const direction of ['Incoming','Outgoing'])for(const focused of [false,true])
test('one selected '+direction+' keeps conversion and attachment reads local to the selection, focused='+focused, async()=>{
  const f=await library(0);
  f.client.readOnly=false;
  const folder='Docs/Team',path=folder+'/Note0.md';
  f.dirs.add(folder);
  addRemote(f,'301','folder','Team');
  f.profile.folders['dir:'+folder]={id:'301',title:'Team',parent:'100',remoteKind:'folder'};
  for(let i=0;i<100;i++) {
    const name=folder+'/Note'+i+'.md';
    await own(f,name,String(i+1001),'Base\n','301');
    f.profile.pages['file:'+name].importFormatRevision=lib.IMPORT_FORMAT_REVISION;
  }
  if (direction==='Incoming') {
    const item=f.client.records.get('1001');
    item.version.number++;item.body.storage.value='<p>Incoming</p>';
  } else f.bodies.set(path,'Outgoing\n');
  const review=await f.check(focused?{reviewPath:folder}:{});
  assert.equal(review.rows.find(row=>row.id==='1001').group,direction);
  // Other team members have updated the rest since the last review.
  for (let i=1;i<100;i++) {
    const peer=f.client.records.get(String(1001+i));
    peer.version.number++;peer.body.storage.value='<p>Another edit</p>';
  }
  const bodyIds=new Set(),{currentPages,page}=f.client;
  f.client.currentPages=(ids,options)=>{
    if (options?.readBody) for(const id of ids) bodyIds.add(id);
    return currentPages(ids,options);
  };
  f.client.page=(id,v,body)=>{if(body)bodyIds.add(id);return page(id,v,body);};
  const converted=[],inventories=new Set(),read=f.client.attachments;
  f.client.attachments=async id=>{inventories.add(id);return read(id);};
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,direction,['page:1001'],async()=>{},
    {stage:e=>{if(e.phase==='localRead' && e.total!=null)converted.push(e.current);}});
  assert.deepEqual({converted:converted.length,unique:new Set(converted).size,inventories:inventories.size},
    {converted:direction==='Incoming'?1:2,unique:1,inventories:1});
  assert.ok(converted.every(p=>p===path) && inventories.has('1001'));
  assert.deepEqual([...bodyIds],['1001']);
  assert.equal(f.bodies.get(path),direction+'\n');
  assert.equal(f.client.stats.updates,direction==='Incoming'?0:1);
  assert.equal(f.profile.pages['file:'+folder+'/Note1.md'].version,1);
  const after=await f.check(focused?{reviewPath:folder}:{});
  assert.equal(after.rows.filter(row=>row.group==='Incoming' && row.id!=='1001').length,99);
  assert.equal(after.rows.find(row=>row.id==='1001').group,'Unchanged');
});
