const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {freshFixture,begin,remote,lib}=require('./fresh-folder-fixture.cjs');
const {performanceFixture}=require('./fresh-performance-fixture.cjs');
const extra=new Function('require','module',fs.readFileSync('main.js','utf8')+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n"; return{ReviewReads,ReviewProgress,freshWriteFence,prepareRenameRetirements,FRESH_WRITES,prepareFreshFolder,startFreshFolder,resumeFreshFolder,reviewRemoteItems,prepareRemoteTrash,applyRemoteTrash,finishRemoteTrash,freshUnknown};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const {reload}=require('./fresh-legacy-fixture.cjs');
// Only the descendants list has to report the kind. Model the REST v2 page
// endpoint separately so a catalog entry never stands in for PageSingle.
function pageResponse(f, change=()=>{}) {
 f.hook=({category,route})=>{
  if(category!=='pageBody')return;
  const page=structuredClone(f.records.get(route.split('/').at(-1)));
  delete page.type;
  change(page);
  return {status:200,json:page};
 };
}
test('a page without type can be a document and the parent of another document',async()=>{
 const f=performanceFixture({shape:'page-parent',pages:2,folders:1});
 pageResponse(f);
 assert.equal((await f.run()).receipt.outcome,'complete');
 assert.equal(f.counts.remoteWrites,0);
});
for(const [field,change] of Object.entries({
 'wrong type':p=>{p.type='folder';},'null type':p=>{p.type=null;},
 'wrong id':p=>{p.id='999';},'missing body':p=>{delete p.body;},
 'wrong space':p=>{p.spaceId='111';},'changed version':p=>{p.version.number++;},
 'changed body':p=>{p.body.storage.value='Other';}
}))test('page detail check blocks '+field+' before writing',async()=>{
 const f=performanceFixture({pages:1,folders:0});
 f.records.get('2000').body.storage.value='';
 let tested=false;
 pageResponse(f,page=>{
  if(Object.values(f.plugin.data.profiles).some(profile=>Object.values(profile.pages??{}).some(p=>p.workingImport))){
   change(page);tested=true;
  }
 });
 await assert.rejects(f.run(),/changed/);
 assert(tested);
 assert(!f.vault.getFileByPath('Fresh/Document 0.md'));
 assert.equal(f.counts.remoteWrites,0);
});
for(const stage of ['prepared','importing','root','folder','page'])test('real serialized 0.27.1 '+stage+' resumes with fresh authority and no double create',async()=>{
 const f=reload(stage);let client=f.client;const first=await lib.resumeFreshFolder(f.plugin,client);if(first?.handoff){f.rebind();client=Object.create(f.client);await lib.resumeFreshFolder(f.plugin,client);}
 assert.equal(f.plugin.data.freshFolderReceipts.at(-1).outcome,'complete');assert.equal(f.bodies.get('Docs/Original.md'),'Original independent draft\n');assert.equal(f.client.stats.updates+f.client.stats.creates,0);
});
for(const folder of [false,true])test('production queued '+(folder?'folder':'file')+' rename after genuine serialized 0.27.1 completion reaches ordinary review',async()=>{
 const f=reload(),old=f.plugin.data.freshFolderReceipts.at(-1).oldTarget,tomb=JSON.stringify(f.data.profiles[old]),archives=[...f.bodies].filter(([p])=>p.endsWith('.json'));
 const from=folder?'Fresh/Sub':'Fresh/Sub/Page.md',to=folder?'Fresh/Renamed':'Fresh/Sub/Renamed.md';await f.vault.rename(f.vault.getAbstractFileByPath(from),to);const event={oldPath:from,newPath:to};f.plugin.renameEvents.push(event);await f.plugin.applyRenames();
 assert.equal(f.plugin.renameEvents.length,0);assert.equal(JSON.stringify(f.data.profiles[old]),tomb);for(const[p,t]of archives)assert.equal(f.bodies.get(p),t);
 const target=f.lib.publicationTarget(f.config),profile=f.data.profiles[target];assert(profile.pages['file:'+(folder?'Fresh/Renamed/Page.md':to)]);
 const review=await f.lib.prepareSyncChanges(f.app,f.client,profile);assert(review);assert.equal(f.plugin.persistenceHold,undefined);
 // Replay the actual captured event: the queue is memory-only, this is explicit replay.
 f.plugin.renameEvents.push(event);await f.plugin.applyRenames();assert.equal(f.plugin.renameEvents.length,0);assert.equal(JSON.stringify(f.data.profiles[old]),tomb);
});
test('successive fresh retirement chain validates historical settings and preserves both archives',async()=>{
 const f=reload();const preview=await lib.prepareFreshFolder(f.plugin,f.client,'Again');await lib.startFreshFolder(f.plugin,f.client,preview);f.rebind();await lib.resumeFreshFolder(f.plugin,f.client);
 const tombs=Object.entries(f.data.profiles).filter(([,p])=>p.freshArchive).map(([k,p])=>[k,JSON.stringify(p)]),archives=tombs.map(([k])=>{const path=f.data.profiles[k].freshArchive.path;return[path,f.bodies.get(path)];});assert.equal(tombs.length,2);
 f.data.settings.connectionMode='read-only';f.data.settings.inbox='New records';f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);await f.plugin.persist();f.rebind();
 await f.vault.rename(f.vault.getFileByPath('Again/Sub/Page.md'),'Again/Sub/Renamed.md');f.plugin.renameEvents.push({oldPath:'Again/Sub/Page.md',newPath:'Again/Sub/Renamed.md'});await f.plugin.applyRenames();
 for(const[k,t]of tombs)assert.equal(JSON.stringify(f.data.profiles[k]),t);for(const[p,t]of archives)assert.equal(f.bodies.get(p),t);assert(f.data.profiles[f.lib.publicationTarget(f.config)].pages['file:Again/Sub/Renamed.md']);
});
for(const fault of ['missing','corrupt','extra','ticket','target','missing-maps','late-event','late-context','late-profile','late-archive','late-hold'])test('retirement '+fault+' rejects before live-map mutation and keeps queued event',async()=>{
 const f=reload(),receipt=f.data.freshFolderReceipts.at(-1),live=f.data.profiles[receipt.newTarget],tomb=f.data.profiles[receipt.oldTarget];
 await f.vault.rename(f.vault.getFileByPath('Fresh/Sub/Page.md'),'Fresh/Sub/Renamed.md');const event={oldPath:'Fresh/Sub/Page.md',newPath:'Fresh/Sub/Renamed.md'};f.plugin.renameEvents.push(event);
 if(fault==='missing')f.bodies.delete(receipt.archivePath);if(fault==='corrupt')f.bodies.set(receipt.archivePath,'{}');if(fault==='extra')tomb.pages={};if(fault==='ticket')tomb.freshArchive.ticket='invalid';if(fault==='target')tomb.movedTo=receipt.oldTarget;if(fault==='missing-maps')delete live.folders;
 const before=JSON.stringify(live),read=f.vault.read;let once=true;
 if(fault.startsWith('late-'))f.vault.read=async file=>{const text=await read(file);if(once&&file.path===receipt.archivePath){once=false;if(fault==='late-event')f.plugin.renameEvents.unshift({oldPath:'Other',newPath:'Else'});if(fault==='late-context')f.plugin.connectionEpoch++;if(fault==='late-profile')f.data.settings.language='ko';if(fault==='late-archive')file.stat.mtime++;if(fault==='late-hold')f.plugin.persistenceHold={before:f.disk,after:f.disk};}return text;};
 await assert.rejects(f.plugin.applyRenames(),/recovery record|confirmed/);assert.equal(JSON.stringify(live),before);assert(f.plugin.renameEvents.includes(event));assert(f.vault.getFileByPath('Fresh/Sub/Renamed.md'));
});
for(const outcome of ['before','after','unreadable','divergent'])test('rename '+outcome+' save uses unchanged readback and consumes event only on confirmation',async()=>{
 const f=reload(),receipt=f.data.freshFolderReceipts.at(-1),save=f.plugin.saveData,load=f.plugin.loadData;await f.vault.rename(f.vault.getFileByPath('Fresh/Sub/Page.md'),'Fresh/Sub/Renamed.md');f.plugin.renameEvents.push({oldPath:'Fresh/Sub/Page.md',newPath:'Fresh/Sub/Renamed.md'});let once=true;
 f.plugin.saveData=async value=>{if(!once)return save(value);once=false;if(outcome!=='before')await save(value);if(outcome==='unreadable')f.plugin.loadData=async()=>{throw Error('unreadable');};if(outcome==='divergent'){const divergent=structuredClone(value);divergent.unrelated='external';f.disk=divergent;}throw Error('save reply lost');};
 if(outcome==='after'){await f.plugin.applyRenames();assert.equal(f.plugin.renameEvents.length,0);}else{await assert.rejects(f.plugin.applyRenames());assert.equal(f.plugin.renameEvents.length,1);if(outcome==='before'){await f.plugin.applyRenames();assert.equal(f.plugin.renameEvents.length,0);}else{assert(f.plugin.persistenceHold);await assert.rejects(f.plugin.exclusive(async()=>{}));}}
 assert(f.data.profiles[receipt.oldTarget].freshArchive);f.plugin.loadData=load;
});
for(const boundary of ['root','scaffold','folder','page'])for(const response of [403,'missing','malformed'])test(`bounded hierarchy ${response} after last durable ${boundary} journal blocks actual create`,async()=>{
 const f=performanceFixture({pages:1,folders:1,destination:boundary==='scaffold'?'Deep/Fresh':'Fresh'});let armed=false;const save=f.plugin.saveData;
 f.plugin.saveData=async value=>{await save(value);const i=value.freshFolderImport;if(i?.phase!=='importing')return;const p=value.profiles[i.newTarget];if(boundary==='root'&&p.workingRootImport?.phase==='creating'||boundary==='scaffold'&&p.workingRootImport?.phase==='prepared'||boundary==='folder'&&Object.values(p.folders).some(e=>e.workingFolderImport?.phase==='creating')||boundary==='page'&&Object.values(p.pages).some(e=>e.workingImport))armed=true;};
 f.hook=({category})=>armed&&category==='hierarchyPermission'?(response===403?{status:403,headers:{}}:{status:200,json:response==='missing'?{}:{results:[{}]}}):null;
 await assert.rejects(f.run());const path={root:'Fresh',scaffold:'Deep',folder:'Fresh/Folder 0',page:'Fresh/Folder 0/Document 0.md'}[boundary];assert(!f.vault.getAbstractFileByPath(path));assert(f.plugin.data.freshFolderImport);assert.equal(f.counts.remoteWrites,0);
 await lib.finishFreshFolder(f.plugin,'finished-partial');assert(!f.plugin.data.freshFolderImport,'revoked hierarchy blocked partial finish');
});
for(const kind of ['empty','folder-only','existing-root'])for(const field of ['id','type','status','spaceId','403','missing'])test(`final ${kind} direct root ${field} fails completion with all descendants readable`,async()=>{
 const f=performanceFixture({pages:0,folders:kind==='folder-only'?1:0});if(kind==='existing-root')f.dirs.add('Fresh');let final=false;
 f.api.reviewProgress=e=>{if(e.fresh?.validation==='running')final=true;};f.hook=({route})=>final&&route==='/wiki/api/v2/folders/100'?(field==='403'?{status:403,headers:{}}:{status:200,json:field==='missing'?{}:{...f.root,[field]:field==='status'?'archived':'999'}}):null;
 await assert.rejects(f.run());assert(f.plugin.data.freshFolderImport);assert(!f.plugin.data.freshFolderReceipts?.some(r=>r.outcome==='complete'));await lib.finishFreshFolder(f.plugin,'finished-partial');
});
for(const drift of ['root','ancestor-title','ancestor-parent','ancestor-type','ancestor-status','property','page-version','page-body','page-parent','page-title','attachment'])test('fresh complete at-write proof blocks '+drift+' injected by last durable page journal',async()=>{
 const f=freshFixture();remote(f,'502','folder','Sub');remote(f,'501','page','Page','502');await begin(f);const save=f.plugin.saveData;let armed=false;
 f.plugin.saveData=async value=>{await save(value);const p=value.profiles[value.freshFolderImport?.newTarget];if(armed||!p?.pages['file:Fresh/Sub/Page.md']?.workingImport)return;armed=true;const a=f.client.records.get('502'),page=f.client.records.get('501');
 if(drift==='root'){const get=f.client.get;f.client.get=async route=>route.endsWith('/folders/100')?{id:'100',type:'folder',title:'Root',status:'archived',spaceId:'300'}:get(route);}
 if(drift==='ancestor-title')a.title='Changed';if(drift==='ancestor-parent')a.parentId='999';if(drift==='ancestor-type')a.type='page';if(drift==='ancestor-status')a.status='archived';if(drift==='property')f.client.properties.set('502',{id:'7',key:f.lib.FOLDER_NAME_KEY,value:{schema:'invalid'},version:{number:1}});
 if(drift==='page-version')page.version.number++;if(drift==='page-body')page.body.storage.value='Changed';if(drift==='page-parent')page.parentId='100';if(drift==='page-title')page.title='Changed';if(drift==='attachment')f.client.attachments=async()=>[{id:'9',title:'Added',version:{number:1},fileSize:1}];};
 await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));assert(armed);assert(!f.vault.getFileByPath('Fresh/Sub/Page.md'));assert(f.plugin.data.freshFolderImport);
});
test('progress counts are confirmed-only, exclude root, preserve full counts while final validation fails',async()=>{
 const f=freshFixture();remote(f,'502','folder','Sub');remote(f,'501','page','Page','502');await begin(f);const tracker=new extra.ReviewProgress(),events=[];let final=false;
 f.client.reviewProgress=e=>{events.push(structuredClone(e));tracker.report(e);if(e.fresh?.validation==='running'){final=true;f.client.records.get('501').version.number++;}};
 const save=f.plugin.saveData;f.plugin.saveData=async value=>{const before=tracker.snapshot().fresh;await save(value);const p=value.profiles[value.freshFolderImport?.newTarget];if(p?.pages['file:Fresh/Sub/Page.md']?.workingImport)assert.equal(before?.documents.done,0);if(p?.folders['dir:Fresh/Sub']?.workingFolderImport)assert.equal(before?.folders.done,0);};
 await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));assert(final);assert.deepEqual(tracker.snapshot().fresh,{documents:{done:1,total:1},folders:{done:1,total:1},validation:'running'});assert(!events.some(e=>e.fresh?.validation==='complete'));
});
test('a fresh review unwraps even a previously populated caller cache and a new command rereads',async()=>{
 const f=performanceFixture({pages:1,folders:0});f.syncDisk();const cached=new lib.ReviewReads(f.api);await cached.catalog();const before=f.counts.catalog;f.records.get('2000').title='Current title';
 const first=await lib.prepareFreshFolder(f.plugin,cached,'Fresh');assert.equal(first.remote.pages[0][2],'Current title');assert(f.counts.catalog>before);
 const next=f.counts.catalog;await lib.prepareFreshFolder(f.plugin,cached,'Fresh');assert(f.counts.catalog>next);
});
test('the importer consumes its fresh review once while every filesystem creation still gets a raw proof',async()=>{
 const f=performanceFixture({pages:2,folders:1});let consumed=0,authority;
 f.api.reviewProgress=event=>{
  if(authority||!event.fresh||event.fresh.validation!=='pending')return;
  authority=extra.FRESH_WRITES.get(f.api);assert(authority);
  const take=authority.reviewed;
  authority.reviewed=review=>{consumed++;assert.equal(take(review),review);assert.equal(take(review),null);return review;};
 };
 const {receipt}=await f.run(extra);assert.equal(receipt.outcome,'complete');assert.equal(consumed,1);
 assert.equal(f.counts.hierarchyPermission,4); // root, one folder and two pages
 assert.equal(extra.FRESH_WRITES.has(f.api),false);
});
for(const drift of ['profile','review-copy','review-payload','context'])test('a changed '+drift+' cannot reuse a fresh importer review',async()=>{
 const f=performanceFixture({pages:1,folders:0});let armed=false;
 f.api.reviewProgress=event=>{
  if(armed||!event.fresh||event.fresh.validation!=='pending')return;armed=true;
  const authority=extra.FRESH_WRITES.get(f.api),take=authority.reviewed;
  if(drift==='profile')f.plugin.data.profiles[f.plugin.data.freshFolderImport.newTarget].unexpected='changed after review';
  if(drift==='context')f.api.config.connectionContext='changed-after-review';
  if(drift==='review-copy')authority.reviewed=review=>take(structuredClone(review));
  if(drift==='review-payload')authority.reviewed=review=>{review.rows[0].body='unreviewed body';return take(review);};
 };
 await assert.rejects(f.run(extra));assert(armed);assert(!f.vault.getAbstractFileByPath('Fresh'));
 assert.equal(f.counts.remoteWrites,0);assert.equal(extra.FRESH_WRITES.has(f.api),false);
});
for(const drift of ['same-version-body','attachment'])test('final batched review still detects '+drift+' after the last creation',async()=>{
 const f=performanceFixture({pages:1,folders:0});let final=false,original;
 f.api.reviewProgress=event=>{
  if(final||event.fresh?.validation!=='running')return;final=true;
  original=f.bodies.get('Fresh/Document 0.md');assert.equal(typeof original,'string');
  if(drift==='same-version-body')f.records.get('2000').body.storage.value='<p>Independent edit without a version increment</p>';
 };
 if(drift==='attachment')f.hook=({category})=>final&&category==='attachments'?{status:200,json:{results:[{id:'900',title:'new.txt',fileSize:1,version:{number:1}}]}}:null;
 await assert.rejects(f.run(extra));assert(final);assert.equal(f.records.get('2000').version.number,1);
 assert.equal(f.bodies.get('Fresh/Document 0.md'),original);assert(f.plugin.data.freshFolderImport);
 assert(!f.plugin.data.freshFolderReceipts?.some(receipt=>receipt.outcome==='complete'));
 assert.equal(f.counts.pageBody,1); // raw at-write proof; final storage body arrives in the fresh batch
});
module.exports={reload};
for(const folder of [false,true])test('fresh retirement permits ordinary guarded synthetic '+(folder?'folder':'file')+' rename upload and preserves historical ownership',async()=>{
 const f=reload(),receipt=f.data.freshFolderReceipts.at(-1),tomb=JSON.stringify(f.data.profiles[receipt.oldTarget]),archive=f.bodies.get(receipt.archivePath);
 // Ordinary movedTo records with real maps and unrelated empty profiles retain ordinary semantics.
 f.data.profiles[JSON.stringify(['https://example.atlassian.net','900','Peer'])]={pages:{},folders:{},imports:{},movedTo:'historical ordinary marker'};
 f.syncDisk();f.plugin.confirmedFreshData=structuredClone(f.disk);
 const from=folder?'Fresh/Sub':'Fresh/Sub/Page.md',to=folder?'Fresh/Renamed':'Fresh/Sub/Renamed.md';await f.vault.rename(f.vault.getAbstractFileByPath(from),to);f.plugin.renameEvents.push({oldPath:from,newPath:to});await f.plugin.applyRenames();
 const profile=f.data.profiles[receipt.newTarget],review=await f.lib.prepareSyncChanges(f.app,f.client,profile);assert.equal(review.rows.find(r=>r.key==='page:501').group,'Outgoing');
 await f.lib.applySyncChanges(f.app,f.client,profile,()=>f.plugin.persist(),review,'Outgoing',['page:501'],()=>{});
 assert.equal(f.client.stats.updates,1);assert.equal(JSON.stringify(f.data.profiles[receipt.oldTarget]),tomb);assert.equal(f.bodies.get(receipt.archivePath),archive);assert(f.data.profiles[receipt.oldTarget].movedTo);
});
for(const mode of ['before','after','unreadable','divergent'])test('each fresh journal/baseline/receipt durable save boundary: '+mode,async()=>{
 const baseline=freshFixture();remote(baseline,'502','folder','Sub');remote(baseline,'501','page','Page','502');let number=0;const normal=baseline.plugin.saveData;baseline.plugin.saveData=async data=>{number++;return normal(data);};await begin(baseline);await lib.resumeFreshFolder(baseline.plugin,baseline.client);assert(number>=10);
 for(let index=1;index<=number;index++){
  const f=freshFixture(['Docs'],{'Docs/Keep.md':'Unchanged draft\n'});remote(f,'502','folder','Sub');remote(f,'501','page','Page','502');const save=f.plugin.saveData,load=f.plugin.loadData;let count=0,tripped=false;
  f.plugin.saveData=async data=>{count++;if(count!==index)return save(data);tripped=true;if(mode!=='before')await save(data);if(mode==='unreadable')f.plugin.loadData=async()=>{throw Error('unreadable');};if(mode==='divergent'){const v=structuredClone(data);v.externalMarker=true;f.disk=v;}throw Error('lost response');};
  try{await begin(f);await lib.resumeFreshFolder(f.plugin,f.client);}catch(error){assert(tripped,`unexpected failure at ${index}: ${error}`);}
  assert(tripped);assert.equal(f.bodies.get('Docs/Keep.md'),'Unchanged draft\n');assert.equal(f.client.stats.creates+f.client.stats.updates,0);
  if(mode==='divergent'){assert(f.plugin.persistenceHold);assert.throws(()=>f.plugin.applyRenames());continue;}
  f.plugin.loadData=load;if(f.plugin.persistenceHold)await lib.freshReconcile(f.plugin);f.rebind();
  if(f.plugin.data.freshFolderImport){let result=await lib.resumeFreshFolder(f.plugin,f.client);if(result?.handoff){f.rebind();await lib.resumeFreshFolder(f.plugin,Object.create(f.client));}}
  if(mode==='before'&&index===1)assert(!f.plugin.data.freshFolderImport);else assert.equal(f.plugin.data.freshFolderReceipts.at(-1).outcome,'complete',`index ${index}`);
 }
});
test('closing the fresh modal discards transient count snapshots and late callbacks',()=>{
 const events=[],tracker={fresh:{documents:{done:0,total:1},folders:{done:0,total:0},validation:'pending'},snapshot(){return{fresh:this.fresh};},report:e=>events.push(e),network:e=>events.push(e)};
 const modal={opened:true,scanProgress:tracker,contentEl:{empty(){}},guard(){},plugin:{},connectionContext:null};const options=lib.FreshFolderModal.prototype.options.call(modal);lib.FreshFolderModal.prototype.onClose.call(modal);assert.equal(modal.scanProgress,null);assert.equal(modal.lastFreshProgress,null);options.onProgress({fresh:{validation:'complete'}});options.onActivity({type:'response'});assert.deepEqual(events,[]);
});

test('finished remote trash history permits fresh retirement without losing markers, local bytes or original receipts',async()=>{
 const f=freshFixture(['Docs'],{'Docs/Page.md':'Original local text\n'});
 remote(f,'501','page','Page');
 f.profile.pages['file:Docs/Page.md']={id:'501',title:'Page',parent:'100',version:1};
 f.client.directChildren=async()=>[];
 f.client.trash=async(_kind,id)=>{f.client.records.get(id).status='trashed';};
 f.config.verifyRemoteTrashPersistence=async expected=>assert.deepEqual(f.disk.profiles[f.lib.publicationTarget(f.config)]?.remoteTrash??null,expected);
 f.syncDisk();
 const plan=await extra.prepareRemoteTrash(f.app,f.client,f.profile,await extra.reviewRemoteItems(f.app,f.client,f.profile),['501']);
 await extra.applyRemoteTrash(f.app,f.client,f.profile,()=>f.plugin.persist(),plan);
 assert.throws(()=>extra.freshUnknown(f.profile),/pending operations/);
 await extra.finishRemoteTrash(f.app,f.client,f.profile,()=>f.plugin.persist());
 const original=JSON.stringify(f.profile),preview=await extra.prepareFreshFolder(f.plugin,f.client,'Fresh');
 assert.equal(JSON.stringify(f.profile),original);assert.equal(preview.remote.pages.length,0);
 await extra.startFreshFolder(f.plugin,f.client,preview,true);
 const archive=JSON.parse(f.bodies.get(f.plugin.data.freshFolderImport.archivePath));
 assert.equal(JSON.stringify(archive.profile),original);assert.equal(f.bodies.get('Docs/Page.md'),'Original local text\n');
});

test('fresh retirement rejects malformed terminal histories, unknown states, unmatched markers and live local intents',()=>{
 const ticket='11111111-1111-4111-8111-111111111111',backup={path:'Incoming/proof.json',hash:'a'.repeat(64)};
 const row={id:'501',kind:'page',snapshot:{id:'501',kind:'page'},backup,state:'confirmed',evidence:'delete-success',completedAt:'2026-12-07T00:00:00.000Z'};
 const profile={pages:{'file:Docs/Page.md':{id:'501',remoteRemoved:{id:'501',job:ticket,evidence:row.evidence,time:row.completedAt,backup}}},folders:{},imports:{},
  remoteTrashHistory:{[ticket]:{schema:1,id:ticket,target:JSON.stringify(['https://example.atlassian.net','100','Docs']),state:'complete',rows:[row]}}};
 assert.doesNotThrow(()=>extra.freshUnknown(profile));
 for(const change of [p=>{p.remoteTrashHistory[ticket].rows[0].state='started';},p=>{p.pages['file:Docs/Page.md'].remoteRemoved.time='different';},p=>{p.remoteTrashHistory[ticket].state='future-state';},p=>{p.remoteLinkReleasePending={};},p=>{p.remoteTrashHistory[ticket].rows=[null];},p=>{p.remoteLinkReleases={unknown:{state:'released'}};},p=>{p.remoteTrashHistory[ticket].unknownPending={};},p=>{p.pages['file:Docs/Page.md'].remoteRemoved.unknownPending={};}]) {
  const value=structuredClone(profile);change(value);assert.throws(()=>extra.freshUnknown(value),/pending operations/);
 }
});

test('completed sync recovery receipt can retire, while active or unknown recovery state stays blocked',()=>{
 const profile={pages:{},folders:{},imports:{},lastSyncRecovery:{schema:1,ticket:crypto.randomUUID(),target:'https://example.atlassian.net|100|Docs',backup:{path:'Backups/Mappings/recovery.json',hash:'a'.repeat(64)},updated:1,moved:1,rebound:0,links:0,completedAt:new Date().toISOString(),previousPaths:[{kind:'page',from:'Docs/Old.md',to:'Docs/New.md',id:'201'}]}};
 // Use a real target from the fixture, not an invented profile-key format.
 const f=freshFixture();profile.lastSyncRecovery.target=Object.keys(f.plugin.data.profiles)[0];
 const before=JSON.stringify(profile);assert.doesNotThrow(()=>extra.freshUnknown(profile));assert.equal(JSON.stringify(profile),before);
 assert.throws(()=>extra.freshUnknown({...profile,syncRecovery:{phase:'prepared'}}));
 assert.throws(()=>extra.freshUnknown({...profile,lastSyncRecovery:{...profile.lastSyncRecovery,pending:true}}));
});
