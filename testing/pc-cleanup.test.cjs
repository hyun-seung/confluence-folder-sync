const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,remote,own,metadata}=require('./local-paths-fixture.cjs');
const runtime=readFileSync('main.js','utf8');
const lib=new Function('require','module',runtime+'\nfromStorage=async body=>body.replace(/<[^>]+>/g,"")+"\\n";inspectPCNote=async(app,c,path)=>({absent:!app.vault.getFileByPath(path)});return {prepareSyncRecovery,missingItem,applyRemovedPCNotes,ApiError,missingLabel,prepareLatestImport,applyLatestImport,syncDownloadOnly,confirmLatestDownload,latestCleanupSummary};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function setup(){
 const f=fixture();
 await own(f,'Docs/A.md','201');
 f.client.records.delete('201');
 f.client.readOnly=true;
 f.client.trashStatus=async (type,id)=>({type,id,spaceId:'300',status:'trashed'});
 f.config.checkLocalPathWrite=()=>{};
 f.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual(Object.values(f.disk.profiles)[0],expected);
 f.vault.adapter.exists=async path=>f.bodies.has(path)||f.dirs.has(path);
 f.vault.trash=async(file,system)=>{assert.equal(system,false);f.events.push(file.path);f.bodies.delete(file.path);};
 f.receipts=[];
 f.plugin.recordBackup=async receipt=>f.receipts.push(receipt);
 f.review=async()=>{
   const scope=await lib.prepareSyncRecovery(f.app,f.client,f.profile);
   const items=scope.rows.map(lib.missingItem).filter(Boolean);
   return {scope,items,apply:(selected=items)=>lib.applyRemovedPCNotes(f.plugin,f,scope,selected,()=>{},()=>{})};
 };
 return f;
}
test('reviewed PC cleanup backs up and trashes only the unchanged linked file once',async()=>{
 const f=await setup(),r=await f.review();
 assert.equal(r.items[0].confirmed,true);
 await r.apply();
 assert.deepEqual(f.events,['Docs/A.md']);
 assert.equal(f.bodies.get(f.receipts[0].backup),'Base\n');
 assert.deepEqual(f.profile.pages,{});
 await assert.rejects(r.apply());
 assert.equal(f.events.length,1);
});
test('unavailable and ambiguous pages are never eligible for PC trash',async()=>{
 for (const status of [403,404,503]) {
   const f=await setup();f.client.trashStatus=async()=>{throw new lib.ApiError('GET',status);};
   const r=await f.review();
   assert.equal(lib.missingLabel(r.items[0]),'Page unavailable');
   await assert.rejects(r.apply());assert.equal(f.events.length,0);
 }
 const f=await setup();remote(f,'222','page','A');
 const r=await f.review();assert.equal(r.items.length,0);
});
test('PC cleanup rechecks editor, connection, edits, remote restore and identity before trash',async()=>{
 for (const change of [f=>f.bodies.set('Docs/A.md','changed'),f=>f.client.readOnly=false,
   f=>remote(f,'211','page','A'),
   f=>f.config.pendingRemoteItem=()=>true,f=>f.config.folderOwners=()=>[{target:'other',path:'dir:Other'}],f=>f.config.workingOwners=()=>[],f=>f.app.workspace.getLeavesOfType=()=>[{view:{file:{path:'Docs/A.md'}}}],
   f=>f.client.trashStatus=async()=>({id:'201',spaceId:'300',status:'current'}),
   f=>f.client.trashStatus=async()=>({id:'201',spaceId:'301',status:'trashed'}),
   f=>f.plugin.recordBackup=async()=>f.bodies.set('Docs/A.md','edit after review')]) {
   const f=await setup(),r=await f.review();change(f);
   await assert.rejects(r.apply());assert.equal(f.events.length,0);assert.ok(f.profile.pages['file:Docs/A.md']);
 }
 const f=await setup();f.bodies.set('Docs/A.md','local edit');
 const r=await f.review();assert.equal(r.items[0].edited,true);await assert.rejects(r.apply());
});
test('lost trash response requires a new link-only review without replaying trash',async()=>{
 const f=await setup(),trash=f.vault.trash;
 f.vault.trash=async(...args)=>{await trash(...args);throw Error('response lost');};
 const first=await f.review();await assert.rejects(first.apply(),/response lost/);
 await assert.rejects(first.apply());
 const next=await f.review();assert.equal(next.items[0].absent,true);
 await next.apply();assert.deepEqual(f.events,['Docs/A.md']);assert.deepEqual(f.profile.pages,{});
});
test('old folder guidance counts verified same-ID moves and preserves personal files',async()=>{
 const f=fixture(['Docs','Docs/Old'],{'Docs/Old/private.txt':'Keep'});
 f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};
 remote(f,'302','folder','New');
 for(const [name,id] of [['A','201'],['B','202']]){
   await own(f,'Docs/Old/'+name+'.md',id,'Base\n','301');
   f.client.records.get(id).parentId='302';
 }
 const review=await lib.prepareSyncRecovery(f.app,f.client,f.profile);
 const old=review.rows.map(lib.missingItem).find(item=>item?.kind==='folder');
 assert.equal(old.moves,2);assert.equal(f.bodies.get('Docs/Old/private.txt'),'Keep');
});
test('partial batch checks remote removal again per path and does not replay completed entries',async()=>{
 const f=await setup();
 await own(f,'Docs/B.md','202');f.client.records.delete('202');
 const r=await f.review(),status=f.client.trashStatus;
 f.client.trashStatus=async(type,id)=>id==='202' && f.events.length ? {...await status(type,id),status:'current'} : status(type,id);
 await assert.rejects(r.apply());
 assert.deepEqual(f.events,['Docs/A.md']);assert.equal(f.bodies.get('Docs/B.md'),'Base\n');
 assert.ok(f.profile.pages['file:Docs/B.md']);assert.equal(f.profile.pages['file:Docs/A.md'],undefined);
 await assert.rejects(r.apply());assert.equal(f.events.length,1);
});

const latest=(f,options={})=>lib.prepareLatestImport(f.app,f.client,f.profile,()=>{},undefined,{includeCleanup:true,...options});
const applyLatest=(f,plan,counts={})=>lib.applyLatestImport(f.app,f.client,f.profile,f.save,plan,f.plugin.recordBackup,{cleanupPlugin:f.plugin,counts,check:()=>{}});
test('latest download explicitly backs up one confirmed removal alongside a new page, then rechecks',async()=>{
 const f=await setup();
 remote(f,'400','page','Fresh','100','<p>New</p>');
 const p=await latest(f),counts={};
 assert.deepEqual(p.cleanup.notes.map(n=>n.path),['Docs/A.md']);
 assert.equal(p.documents.length,1);
 assert.equal(p.cleanupSelection,undefined);
 p.cleanupSelection=new Set(['Docs/A.md']);
 const result=await applyLatest(f,p,counts);
 assert.equal(result.imported,1);
 assert.equal(counts.cleanedNotes,1);
 assert.equal(result.remaining,0);
 assert.ok(f.bodies.get('Docs/Fresh.md').includes('New'));
 assert.equal(f.bodies.get(f.receipts.find(r=>r.path==='Docs/A.md').backup),'Base\n');
 assert.deepEqual(f.events,['Docs/A.md']);
 await assert.rejects(applyLatest(f,p));
 assert.deepEqual(f.events,['Docs/A.md']);
 assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('download cleanup is not implicit, even with a confirmed deleted page',async()=>{
 const f=await setup();
 for (const opts of [{automatic:true},{retry:new Set(['page:201'])},{reviewPath:'Docs/A.md'},{includeCleanup:false}]) {
   const p=await latest(f,opts);
   assert.equal(p.cleanup,undefined);
 }
 const plan=await latest(f);
 await applyLatest(f,plan);
 assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
 assert.equal(f.events.length,0);
});
test('cleanup-only download excludes open, edited, unverified and replacement pages',async()=>{
 for (const variant of ['open','edited','404','403','candidate']) {
   const f=await setup();
   if (variant==='open') f.app.workspace.getLeavesOfType=()=>[{view:{file:f.vault.getFileByPath('Docs/A.md')}}];
   if (variant==='edited') f.bodies.set('Docs/A.md','Edit');
   if (variant==='candidate') remote(f,'322','page','A');
   if (variant==='404'||variant==='403') f.client.trashStatus=async()=>{throw new lib.ApiError('GET',Number(variant));};
   const p=await latest(f);
   assert.equal(p.cleanup,undefined,variant);
   assert.equal(f.events.length,0);
 }
});
test('cleanup-only download refuses changed evidence or unknown selections',async()=>{
 for (const variant of ['open','edited','returned','other','403']) {
   const f=await setup(),p=await latest(f);
   p.cleanupSelection=new Set([variant==='other'?'Docs/B.md':'Docs/A.md']);
   if (variant==='open') f.app.workspace.getLeavesOfType=()=>[{view:{file:f.vault.getFileByPath('Docs/A.md')}}];
   if (variant==='edited') f.bodies.set('Docs/A.md','Edit');
   if (variant==='returned') remote(f,'201','page','A');
   if (variant==='403') f.client.trashStatus=async()=>{throw new lib.ApiError('GET',403);};
   await assert.rejects(applyLatest(f,p),undefined,variant);
   assert.equal(f.events.length,0);
 }
});
test('download-only cleanup requires a fresh manual choice and a review after cancellation',async()=>{
 const f=await setup();f.config.downloadOnly=true;
 const run=confirmCleanup=>lib.syncDownloadOnly(f.plugin,f,{check:()=>{},confirmCleanup});
 assert.equal(await run(async()=>false),null);
 assert.equal(f.events.length,0);
 assert.equal((await run(undefined)).remaining,1);
 const done=await run(async p=>{p.cleanupSelection=new Set([p.cleanup.notes[0].path]);return true;});
 assert.equal(done.counts.cleanedNotes,1);
 assert.equal(done.remaining,0);
 assert.deepEqual(f.events,['Docs/A.md']);
});
test('no note moves if a later backup fails, an earlier backup is corrupt, or a new page appears during backup',async()=>{
 for (const reason of ['write','corrupt','replacement']) {
   const f=await setup();
   await own(f,'Docs/B.md','202');f.client.records.delete('202');
   const review=await f.review();
   f.plugin.recordBackup=async receipt=>{
     f.receipts.push(receipt);
     if (f.receipts.length!==2) return;
     if (reason==='write') throw Error('backup write failed');
     if (reason==='corrupt') f.bodies.set(f.receipts[0].backup,'damaged');
     if (reason==='replacement') remote(f,'203','page','A');
   };
   await assert.rejects(review.apply());
   assert.equal(f.receipts.length,2,reason);
   assert.deepEqual(f.events,[],reason);
   for(const path of ['Docs/A.md','Docs/B.md']) {
     assert.equal(f.bodies.get(path),'Base\n',reason);
     assert.ok(f.profile.pages['file:'+path]);
   }
 }
});
test('download-only reports only verified removals after a partial cleanup and does not replay them',async()=>{
 const f=await setup();f.config.downloadOnly=true;
 await own(f,'Docs/B.md','202');f.client.records.delete('202');
 const status=f.client.trashStatus;
 f.client.trashStatus=async(type,id)=>id==='202' && f.events.length ? {...await status(type,id),status:'current'} : status(type,id);
 let counts;
 const run=()=>lib.syncDownloadOnly(f.plugin,f,{check:()=>{},onPlan:(_,c)=>{counts=c;},
   confirmCleanup:async plan=>{plan.cleanupSelection=new Set(plan.cleanup.notes.map(n=>n.path));return true;}});
 await assert.rejects(run());
 assert.deepEqual(f.events,['Docs/A.md']);
 const text=lib.latestCleanupSummary((key,params)=>key.replace('{done}',params.done).replace('{total}',params.total),counts);
 assert.match(text,/stopped.*1\/2/);
 f.client.trashStatus=status;
 const result=await run();
 assert.equal(result.counts.cleanedNotes,1);
 assert.equal(result.remaining,0);
 assert.deepEqual(f.events,['Docs/A.md','Docs/B.md']);
});
