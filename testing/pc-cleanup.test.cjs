const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,remote,own,metadata}=require('./local-paths-fixture.cjs');
const runtime=readFileSync('main.js','utf8');
const lib=new Function('require','module',runtime+'\nfromStorage=async body=>body.replace(/<[^>]+>/g,"")+"\\n";inspectPCNote=async(app,c,path)=>({absent:!app.vault.getFileByPath(path)});return {prepareSyncRecovery,missingItem,applyRemovedPCNotes,ApiError,missingLabel};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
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
