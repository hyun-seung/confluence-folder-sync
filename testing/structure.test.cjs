const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8') + '\nreturn { structureReview,applyStructure,recoverStructureTrash,rekeySource,validatedConfig,preparedNotes,publicationReview,publishSelection,authoritativeReview,publicationTarget,digest,ApiError,Publisher };')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const { authorityFixture } = require('./authoritative-fixture.cjs');
const writes = f => f.client.stats.creates + f.client.stats.updates + f.client.stats.uploads + (f.client.stats.trashes ?? 0);
async function fixture(alias = false) {
 const f = await authorityFixture(lib);
 for (const [path,text] of [['Docs/Old/Nested structure/Deep.md','Deep'],['Docs/Old/Pair.md','Parent'],['Docs/Old/Pair structure/Child.md','Child']]) f.bodies.set(path,text);
 for (const path of ['Docs/Old','Docs/Old/Nested structure','Docs/Old/Pair structure']) f.folders.add(path);
 const normal = await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());
 await lib.publishSelection(f.app,f.client,f.profile,f.save,normal,normal.rows.filter(row => row.status === 'New').map(row=>row.path));
 if (alias) {
  const id=f.id('Docs/Old/Pair.md'),old=f.profile.folders['dir:Docs/Old/Pair structure'].id;
  f.bodies.set('Docs/Old/Pair/Child.md',f.bodies.get('Docs/Old/Pair structure/Child.md'));f.bodies.delete('Docs/Old/Pair structure/Child.md');f.folders.delete('Docs/Old/Pair structure');f.folders.add('Docs/Old/Pair');
  const childEntry=f.profile.pages['file:Docs/Old/Pair structure/Child.md'];delete f.profile.pages['file:Docs/Old/Pair structure/Child.md'];f.profile.pages['file:Docs/Old/Pair/Child.md']=childEntry;delete f.profile.folders['dir:Docs/Old/Pair structure'];
  f.client.records.delete(old);f.client.records.get(f.id('Docs/Old/Pair/Child.md')).parentId=id;f.profile.pages['file:Docs/Old/Pair/Child.md'].parent=id;
  f.profile.folders['dir:Docs/Old/Pair']={id,remoteKind:'page',title:'Pair',parent:f.profile.folders['dir:Docs/Old'].id};
 }
 const move = (oldPath='Docs/Old',newPath='Docs/New') => {
  const movePath=path=>path===oldPath||path.startsWith(oldPath+'/');
  const destination=path=>(newPath+path.slice(oldPath.length)).replace('/Nested structure/','/New Nested structure/').replace('/Pair structure/','/New Pair structure/');
  for(const[path,text]of [...f.bodies])if(movePath(path)){f.bodies.delete(path);f.bodies.set(destination(path),text);}
  for(const path of [...f.folders])if(movePath(path)){f.folders.delete(path);f.folders.add((newPath+path.slice(oldPath.length)).replace('/Nested structure','/New Nested structure').replace('/Pair structure','/New Pair structure'));}
  const count=lib.rekeySource(f.profile,oldPath,newPath);lib.rekeySource(f.profile,newPath+'/Nested structure',newPath+'/New Nested structure');if(!alias)lib.rekeySource(f.profile,newPath+'/Pair structure',newPath+'/New Pair structure');return count;
 };
 Object.assign(f.client.stats,{creates:0,updates:0,uploads:0,trashes:0});
 return {...f,get disk(){return f.disk;},move,review:()=>lib.structureReview(f.app,f.client,f.profile),apply:(review,paths=[],cleanup=[],control={})=>lib.applyStructure(f.app,f.client,f.profile,f.save,review,paths,cleanup,control)};
}
test('structure preview is read-only; nested folder moves retain IDs and original source; repeat is stable',async()=>{
 const f=await fixture(),ids=Object.values(f.profile.pages).map(e=>e.id);f.move();const baseline=JSON.stringify(f.profile),original=[...f.bodies];
 const review=await f.review();assert.equal(JSON.stringify(f.profile),baseline);assert.equal(writes(f),0);assert.equal(review.rows.filter(r=>r.move).length,3);assert.deepEqual(review.folders,['Docs/New','Docs/New/New Nested structure','Docs/New/New Pair structure']);
 const result=await f.apply(review,review.rows.filter(r=>r.status==='Changed').map(r=>r.path));assert.equal(result.published,3);assert.equal(result.publicationError,undefined);assert.deepEqual(Object.values(f.profile.pages).map(e=>e.id).sort(),ids.sort());assert.equal(f.stats.sourceWrites,0);
 for(const[path,text]of original)assert.equal(f.bodies.get(path),text);
 assert.equal((await f.review()).rows.filter(r=>r.status!=='Unchanged').length,0);assert.equal(result.backupPaths.length,3);assert.equal(f.client.stats.trashes,0);
});
test('paired imported parent-page subtree moves reuse the parent page and do not make a duplicate folder',async()=>{
 const f=await fixture(true),parent=f.id('Docs/Old/Pair.md'),child=f.id('Docs/Old/Pair/Child.md');f.move();
 const ordinary=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile),await f.client.catalog());assert.equal(ordinary.rows.find(r=>r.id===parent).status,'Conflict');
 const review=await f.review();assert.ok(review.rows.every(r=>r.status!=='Conflict'),JSON.stringify(review.rows));const selected=review.rows.filter(r=>r.status==='Changed').map(r=>r.path);
 await assert.rejects(f.apply(review,['Docs/New/Pair/Child.md']),/Also select/);assert.equal(writes(f),0);
 const result=await f.apply(review,selected);assert.equal(result.publicationError,undefined);assert.equal(result.published,3);assert.equal(f.id('Docs/New/Pair.md'),parent);assert.equal(f.client.records.get(child).parentId,parent);assert.equal(f.profile.folders['dir:Docs/New/Pair'].id,parent);assert.equal(f.client.stats.creates,2);assert.ok(!f.profile.folders['dir:Docs/New/Pair'].structureMove);
 assert.equal((await f.review()).rows.filter(r=>r.status!=='Unchanged').length,0);
});
test('moving only one half of an imported parent pair rejects mappings atomically',async()=>{
 const f=await fixture(true),before=JSON.stringify(f.profile);assert.throws(()=>lib.rekeySource(f.profile,'Docs/Old/Pair','Docs/Elsewhere'),/Move the parent note/);assert.equal(JSON.stringify(f.profile),before);
 assert.throws(()=>lib.rekeySource(f.profile,'Docs/Old/Pair.md','Docs/Old/Renamed.md'),/Move the parent note/);assert.equal(JSON.stringify(f.profile),before);
});
test('retired empty-folder cleanup requires a fresh separate review; nested parents need another review',async()=>{
 const f=await fixture();f.move();let review=await f.review();assert.ok(review.cleanup.every(r=>r.status==='Conflict'));await f.apply(review,review.rows.filter(r=>r.move).map(r=>r.path));
 review=await f.review();const empty=review.cleanup.filter(r=>r.status==='Trash');assert.equal(empty.length,2);assert.equal(f.client.stats.trashes,0);
 const result=await f.apply(review,[],empty.map(r=>r.key));assert.equal(result.trashed,2);assert.equal(result.remaining.length,0);
 review=await f.review();assert.equal(review.cleanup.find(r=>r.path==='Docs/Old').status,'Trash');await f.apply(review,[],['dir:Docs/Old']);assert.equal(f.client.stats.trashes,3);assert.equal(Object.keys(f.profile.retiredFolders).length,0);
});
test('local/remote changes after preview reject before mutation; backup failure rejects before moves',async()=>{
 for(const change of [f=>f.bodies.set('Docs/New/Pair.md','Edited after review'),f=>{f.client.records.get(f.id('Docs/New/Pair.md')).version.number++;},f=>{f.client.records.get(f.id('Docs/New/Pair.md')).body.storage.value='same-version mutation';},f=>f.config.excludedPaths='New/Pair.md']){
  const f=await fixture();f.move();const review=await f.review();change(f);await assert.rejects(f.apply(review,review.rows.filter(r=>r.move).map(r=>r.path)));assert.equal(writes(f),0);
 }
 const f=await fixture();f.move();const review=await f.review();f.vault.create=async()=>{throw Error('backup unavailable');};await assert.rejects(f.apply(review,review.rows.filter(r=>r.move).map(r=>r.path)),/backup unavailable/);assert.equal(writes(f),0);
});
test('unknown/nonempty/out-of-scope/duplicate-owner folders cannot be cleaned up',async()=>{
 const f=await fixture();f.move();await f.apply(await f.review(),['Docs/New/New Nested structure/Deep.md','Docs/New/Pair.md','Docs/New/New Pair structure/Child.md']);
 const key='dir:Docs/Old/Pair structure',entry=f.profile.retiredFolders[key];f.client.records.set('999',{id:'999',parentId:entry.id,title:'Unrelated',status:'current',spaceId:'300',type:'page'});
 assert.equal((await f.review()).cleanup.find(r=>r.key===key).status,'Conflict');f.client.records.delete('999');
 f.config.folderOwners=id=>[{target:lib.publicationTarget(f.config),path:key,retired:true},{target:'other',path:'dir:Other',retired:true}];assert.equal((await f.review()).cleanup.find(r=>r.key===key).status,'Conflict');
 delete f.config.folderOwners;f.profile.folders['dir:Docs/UnrelatedAlias']={id:entry.id};assert.equal((await f.review()).cleanup.find(r=>r.key===key).status,'Conflict');
});
test('lost page update response is reconciled on explicit reviewed retry without another update',async()=>{
 const f=await fixture();f.move();const original=f.client.update;let lost=true;f.client.update=async(...args)=>{const result=await original(...args);if(lost){lost=false;throw Error('lost update response');}return result;};
 const selected=['Docs/New/New Nested structure/Deep.md'];let result=await f.apply(await f.review(),selected);assert.equal(result.published,0);assert.ok(result.publicationError);assert.equal(f.client.stats.updates,1);
 result=await f.apply(await f.review(),selected);assert.equal(result.publicationError,undefined);assert.equal(result.published,1);assert.equal(f.client.stats.updates,1);
});
test('cancelled writes preserve completed pages; no cleanup starts with publication',async()=>{
 const f=await fixture();f.move();let cancelled=false;const original=f.client.update;f.client.update=async(...args)=>{const result=await original(...args);cancelled=true;return result;};
 const result=await f.apply(await f.review(),['Docs/New/New Nested structure/Deep.md','Docs/New/Pair.md'],[],{check:()=>{if(cancelled){const e=Error('cancel');e.name='AbortError';throw e;}}});assert.equal(f.client.stats.updates,1);assert.ok(result.publicationError);assert.equal(f.client.stats.trashes,0);assert.equal(f.stats.sourceWrites,0);
});
test('unknown trash outcome is never retried automatically and explicit read-only recovery reconciles confirmed trash',async()=>{
 const f=await fixture();f.move();await f.apply(await f.review(),['Docs/New/New Nested structure/Deep.md','Docs/New/Pair.md','Docs/New/New Pair structure/Child.md']);const key='dir:Docs/Old/Pair structure',id=f.profile.retiredFolders[key].id;let requests=0;
 f.client.trash=async()=>{requests++;throw Error('lost trash response');};const result=await f.apply(await f.review(),[],[key]);assert.equal(result.trashed,0);assert.equal(f.profile.retiredFolders[key].trashPending.state,'uncertain');
 await assert.rejects(lib.recoverStructureTrash(f.app,f.client,f.profile,f.save,key),/uncertain/);assert.equal(requests,1);
 f.client.records.get(id).status='trashed';await lib.recoverStructureTrash(f.app,f.client,f.profile,f.save,key);assert.ok(!f.profile.retiredFolders[key]);assert.equal(requests,1);
});
test('a destination collision discovered after durable create preparation stops before the request',async()=>{
 const f=await fixture();f.move();const review=await f.review(),catalog=f.client.catalog;let injected=false;
 f.client.catalog=async()=>{if(f.profile.folders['dir:Docs/New']?.creating&&!injected){injected=true;f.client.records.set('999',{id:'999',title:'New',parentId:'100',spaceId:'300',status:'current',type:'folder'});}return catalog();};
 const result=await f.apply(review,['Docs/New/New Nested structure/Deep.md']);assert.ok(result.publicationError);assert.equal(writes(f),0);assert.ok(injected);
});
test('late remote body changes after backup are blocked before page updates, including a reused existing destination',async()=>{
 const f=await fixture();f.move();const review=await f.review(),create=f.client.create;let injected=false;
 f.client.create=async(...args)=>{const result=await create(...args);if(!injected){injected=true;f.client.records.get(f.id('Docs/New/New Nested structure/Deep.md')).body.storage.value='<p>late remote edit</p>';}return result;};
 const result=await f.apply(review,['Docs/New/New Nested structure/Deep.md']);assert.ok(result.publicationError);assert.equal(f.client.stats.updates,0);assert.equal(f.client.records.get(f.id('Docs/New/New Nested structure/Deep.md')).body.storage.value,'<p>late remote edit</p>');
});
test('cleanup emptiness is checked after the durable journal; late unrelated children are preserved',async()=>{
 const f=await fixture();f.move();await f.apply(await f.review(),['Docs/New/New Nested structure/Deep.md','Docs/New/Pair.md','Docs/New/New Pair structure/Child.md']);const key='dir:Docs/Old/Pair structure',id=f.profile.retiredFolders[key].id,review=await f.review();let injected=false;
 const save=async()=>{if(f.profile.retiredFolders[key]?.trashPending&&!injected){injected=true;f.client.records.set('999',{id:'999',title:'Late child',parentId:id,spaceId:'300',type:'page',status:'current'});}await f.save();};
 const result=await lib.applyStructure(f.app,f.client,f.profile,save,review,[],[key]);assert.ok(injected);assert.equal(result.trashed,0);assert.equal(f.client.stats.trashes,0);assert.equal(f.profile.retiredFolders[key].trashPending.state,'not-started');assert.ok(f.client.records.has('999'));
});
test('confirmed normalized storage is durable before final mapping save; restart recovery does not PUT again',async()=>{
 const f=await fixture();f.move();const path='Docs/New/New Nested structure/Deep.md',key='file:'+path,update=f.client.update;
 f.client.update=async(...args)=>{const result=await update(...args),record=f.client.records.get(result.id);record.body.storage.value=record.body.storage.value.replace('<p>','<p data-normalized="true">');return structuredClone(record);};
 const save=async()=>{if(f.client.stats.updates&&!f.profile.pages[key].pending)throw Error('final save unavailable');await f.save();};
 await assert.rejects(lib.applyStructure(f.app,f.client,f.profile,save,await f.review(),[path]),/final save unavailable/);assert.equal(f.client.stats.updates,1);
 const durable=f.disk;for(const prop of Object.keys(f.profile))delete f.profile[prop];Object.assign(f.profile,durable);assert.ok(f.profile.pages[key].pending.confirmedBodyHash);assert.notEqual(f.profile.pages[key].pending.confirmedBodyHash,f.profile.pages[key].pending.bodyHash);
 const result=await f.apply(await f.review(),[path]);assert.equal(result.publicationError,undefined);assert.equal(f.client.stats.updates,1);assert.ok(!f.profile.pages[key].pending);
});
test('unconfirmed normalized lost update stays blocked rather than treating its observed body as proof',async()=>{
 const f=await fixture();f.move();const path='Docs/New/New Nested structure/Deep.md',update=f.client.update;f.client.update=async(...args)=>{const result=await update(...args);f.client.records.get(result.id).body.storage.value='<p data-normalized="true">Deep</p>';throw Error('lost normalized response');};
 const result=await f.apply(await f.review(),[path]);assert.ok(result.publicationError);assert.equal((await f.review()).rows.find(row=>row.path===path).status,'Conflict');assert.equal(f.client.stats.updates,1);
});
test('moved local links and binary assets use stable target IDs and production attachment publication',async()=>{
 const f=await fixture(),asset='Docs/Old/asset.png';f.bodies.set(asset,new Uint8Array([1,2,3]).buffer);f.bodies.set('Docs/Old/Pair.md','[[Child]]\n\n![[asset.png]]');
 let normal=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());await lib.publishSelection(f.app,f.client,f.profile,f.save,normal,['Docs/Old/Pair.md']);
 const child=f.id('Docs/Old/Pair structure/Child.md');Object.assign(f.client.stats,{creates:0,updates:0,uploads:0});f.move();f.bodies.set('Docs/New/Pair.md','[[Child]]\n\n![[asset.png]]\n\nLocal edit');
 const result=await f.apply(await f.review(),['Docs/New/Pair.md','Docs/New/New Pair structure/Child.md']);assert.equal(result.publicationError,undefined);const stored=f.client.records.get(f.id('Docs/New/Pair.md')).body.storage.value;assert.ok(stored.includes('pageId='+child));assert.ok(stored.includes('ri:attachment'));assert.ok(stored.includes('Local edit'));assert.equal(f.stats.sourceWrites,0);
});
test('an imported structural page shared as a folder by another connection cannot be moved',async()=>{
 const f=await fixture(true),parent=f.id('Docs/Old/Pair.md');f.move();f.config.folderOwners=id=>id===parent?[{target:lib.publicationTarget(f.config),path:'dir:Docs/New/Pair'},{target:'other',path:'dir:Foreign/Pair'}]:[];
 const review=await f.review();assert.equal(review.rows.find(row=>row.id===parent).status,'Conflict');await assert.rejects(f.apply(review,['Docs/New/Pair.md']));assert.equal(writes(f),0);
});
