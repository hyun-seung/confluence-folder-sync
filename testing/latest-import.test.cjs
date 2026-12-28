const test=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs');
const {fixture,own,remote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {prepareLatestImport,applyLatestImport,publicationTarget,IMPORT_FORMAT_REVISION};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function setup(){const f=fixture();await own(f,'Docs/Old.md','201');f.profile.pages['file:Docs/Old.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;
 f.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)],expected);
 const page=f.client.records.get('201');page.title='New';page.version.number=2;page.body.storage.value='<p>Updated</p>';return f;}
const prepare=f=>lib.prepareLatestImport(f.app,f.client,f.profile);
const apply=(f,p,control={})=>lib.applyLatestImport(f.app,f.client,f.profile,f.save,p,()=>{}, {backupOptions:{contentBackup:false},...control});
const noWrites=f=>assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
async function movedFolder(){
 const f=fixture(['Docs','Docs/Old','Docs/Old/Empty']);
 f.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)],expected);
 for(const [id,path,title,parent] of [['301','Old','Old','100'],['302','Old/Empty','Empty','301']]){
   remote(f,id,'folder',title,parent);
   f.profile.folders['dir:Docs/'+path]={id,title,parent,remoteKind:'folder'};
 }
 await own(f,'Docs/Old/One.md','201','Base\n','301');
 f.profile.pages['file:Docs/Old/One.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;
 remote(f,'303','folder','Shared');
 Object.assign(f.client.records.get('301'),{title:'Module',parentId:'303'});
 const page=f.client.records.get('201');page.version.number++;page.body.storage.value='<p>Updated</p>';
 return f;
}
test('latest download follows nested folders, an empty child and an edited page in one approval',async()=>{
 const f=await movedFolder(),plan=await prepare(f);
 assert.equal(plan.keys.length,3);
 const result=await apply(f,plan);
 assert.equal(f.bodies.get('Docs/Shared/Module/One.md'),'Updated\n');
 assert.equal(f.profile.pages['file:Docs/Shared/Module/One.md'].id,'201');
 assert.equal(f.profile.folders['dir:Docs/Shared/Module/Empty'].id,'302');
 assert.equal(result.remaining,0);assert.equal((await prepare(f)).keys.length,0);noWrites(f);
});
test('latest download holds empty descendants when an unsent edit blocks the moved parent',async()=>{
 const f=await movedFolder();f.bodies.set('Docs/Old/One.md','PC edits\n');
 const plan=await prepare(f);
 assert.deepEqual(plan.keys,[]);
 assert.equal(f.bodies.get('Docs/Old/One.md'),'PC edits\n');assert.equal(f.events.length,0);noWrites(f);
});
test('one reviewed download moves the same ID, imports its new body and verifies no remaining changes',async()=>{
 const f=await setup(),p=await prepare(f);assert.deepEqual(p.keys,['file:Docs/Old.md']);
 const r=await apply(f,p);assert.equal(r.locations,1);assert.equal(r.imported,1);assert.equal(r.remaining,0);
 assert.equal(f.profile.pages['file:Docs/New.md'].id,'201');assert.equal(f.bodies.get('Docs/New.md'),'Updated\n');assert(!f.bodies.has('Docs/Old.md'));noWrites(f);
 await assert.rejects(apply(f,p),/review|Review/);
});
test('the complete move preview reuses link proofs while a partial plan limits rewrites to the selected moves',async()=>{
 const f=await setup();
 await own(f,'Docs/Other.md','202');
 f.client.records.get('202').title='Second';
 f.bodies.set('Docs/Index.md','[[Old]] and [[Other]]\n');
 const plan=await prepare(f);
 assert.equal(plan.keys.length,2);
 assert.equal(plan.recovery,plan.review.recovery);
 const partial=await lib.prepareLatestImport(f.app,f.client,f.profile,()=>{},undefined,{retry:new Set(['recovery:file:Docs/Old.md'])});
 assert.deepEqual(partial.keys,['file:Docs/Old.md']);
 assert.equal(partial.recovery.rewrites.length,1);
 assert.match(partial.recovery.rewrites[0].after,/New/);
 assert.match(partial.recovery.rewrites[0].after,/\[\[Other\]\]/);
 noWrites(f);
});
test('two equivalent move destinations hold both IDs and allow independent downloads',async()=>{
 const f=await setup();await own(f,'Docs/Other.md','202');
 f.client.records.get('202').title='NEW';
 remote(f,'203','page','Separate');
 const plan=await prepare(f);
 assert.deepEqual(plan.keys,[]);
 assert.equal(plan.review.recovery.rows.filter(row=>!row.selectable).length,2);
 assert.ok(plan.review.recovery.rows.every(row=>row.reason.includes('same destination')));
 await apply(f,plan);
 assert.ok(f.bodies.has('Docs/Old.md')&&f.bodies.has('Docs/Other.md')&&f.bodies.has('Docs/Separate.md'));
 assert.equal(f.events.length,0);noWrites(f);
});
test('location-only change preserves text without importing it again',async()=>{
 const f=await setup();f.client.records.get('201').body.storage.value='<p>Base</p>';
 const r=await apply(f,await prepare(f));assert.equal(r.locations,1);assert.equal(r.imported,0);assert.equal(f.bodies.get('Docs/New.md'),'Base\n');noWrites(f);
});
test('normal incoming edits and a moved document share the same approval',async()=>{
 const f=await setup();await own(f,'Docs/Other.md','202');f.profile.pages['file:Docs/Other.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;
 f.client.records.get('202').version.number++;f.client.records.get('202').body.storage.value='<p>Other changed</p>';
 const r=await apply(f,await prepare(f));assert.equal(r.imported,2);assert.equal(f.bodies.get('Docs/Other.md'),'Other changed\n');noWrites(f);
});
test('a fresh document without any move is imported and checked',async()=>{
 const f=fixture();remote(f,'201','page','New');const p=await prepare(f),r=await apply(f,p);
 assert.equal(r.locations,0);assert.equal(r.imported,1);assert.equal(r.remaining,0);noWrites(f);
});
for(const drift of ['body','title','local','asset-baseline'])test('approval rejects '+drift+' drift before a location write',async()=>{
 const f=await setup(),p=await prepare(f);
 if(drift==='body')f.client.records.get('201').body.storage.value='<p>Unreviewed</p>';
 if(drift==='title')f.client.records.get('201').title='Unreviewed';
 if(drift==='local')f.bodies.set('Docs/Old.md','My edit\n');
 if(drift==='asset-baseline')f.profile.pages['file:Docs/Old.md'].inputHash='changed';
 await assert.rejects(apply(f,p));assert(f.bodies.has('Docs/Old.md'));assert(!f.bodies.has('Docs/New.md'));noWrites(f);
});
for(const drift of ['remote','local','cancel'])test('after moving, '+drift+' stops content replacement and preserves completed work',async()=>{
 const f=await setup(),p=await prepare(f);let cancelled=false;
 await assert.rejects(apply(f,p,{check:()=>{if(cancelled)throw Error('Cancelled');},locations:()=>{
  if(drift==='remote')f.client.records.get('201').body.storage.value='<p>Later</p>';
  if(drift==='local')f.bodies.set('Docs/New.md','My later edit\n');
  if(drift==='cancel')cancelled=true;
 }}));
 assert(!f.profile.syncRecovery);assert.equal(f.profile.pages['file:Docs/New.md'].id,'201');
 assert.equal(f.bodies.get('Docs/New.md'),drift==='local'?'My later edit\n':'Base\n');noWrites(f);
});
test('local modifications, occupied destinations and replaced IDs stay outside the routine approval',async()=>{
 for(const kind of ['local','occupied','id']){const f=await setup();
  if(kind==='local')f.bodies.set('Docs/Old.md','My changes\n');
  if(kind==='occupied')f.bodies.set('Docs/New.md','Unrelated\n');
  if(kind==='id'){f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Base</p>');}
  const p=await prepare(f);assert.equal(p.keys.length,0);assert(!p.documents.some(row=>row.moved));assert(p.attention>0);noWrites(f);
 }
});
test('a failed content import is reviewed afresh without repeating the finished move',async()=>{
 const f=await setup(),p=await prepare(f),process=f.vault.process;f.vault.process=async()=>{throw Error('disk unavailable');};
 await assert.rejects(apply(f,p));assert.equal(f.events.length,1);assert.equal(f.bodies.get('Docs/New.md'),'Base\n');
 f.vault.process=process;const next=await prepare(f);assert.equal(next.keys.length,0);await apply(f,next);assert.equal(f.events.length,1);assert.equal(f.bodies.get('Docs/New.md'),'Updated\n');noWrites(f);
});
test('default content backup retains the text at its new path',async()=>{
 const f=await setup();await apply(f,await prepare(f),{backupOptions:{contentBackup:true}});
 assert([...f.bodies].some(([path,text])=>path.startsWith(f.config.inbox+'/Backups/')&&text==='Base\n'));noWrites(f);
});
for(const stage of ['raw-read','backup','after-write'])test('late local attachment edits at '+stage+' are never adopted as the import baseline',async()=>{
 const f=await setup();f.bodies.set('Docs/image.png','original-image');f.bodies.set('Docs/Old.md','Base\n![](image.png)\n');
 const tree=await f.lib.preparedNotes(f.app,f.config,()=>{},new Set(['Docs/Old.md']),f.profile),note=tree.notes[0];
 const entry=f.profile.pages['file:Docs/Old.md'];entry.sourceHash=note.sourceHash;entry.inputHash=note.inputHash;
 const p=await prepare(f);assert.equal(p.keys.length,1);let armed=false,changed=false;
 const page=f.client.page,create=f.vault.create,process=f.vault.process;
 const change=()=>{if(!changed){changed=true;f.bodies.set('Docs/image.png','edited-image');}};
 f.client.page=async(...args)=>{const result=await page(...args);if(armed&&stage==='raw-read'&&args[0]==='201'&&args[2]===true)change();return result;};
 f.vault.create=async(path,text)=>{const result=await create(path,text);if(armed&&stage==='backup'&&path.includes('/Backups/'))change();return result;};
 f.vault.process=async(file,fn)=>{const result=await process(file,fn);if(armed&&stage==='after-write'&&file.path==='Docs/New.md')change();return result;};
 let baseline;
 await assert.rejects(apply(f,p,{backupOptions:{contentBackup:true},locations:()=>{armed=true;baseline=structuredClone(f.profile.pages['file:Docs/New.md']);}}));
 assert(changed);assert.equal(f.bodies.get('Docs/image.png'),'edited-image');assert(!f.bodies.has('Docs/Old.md'));
 if(stage!=='after-write')assert.equal(f.bodies.get('Docs/New.md'),'Base\n![](image.png)\n');
 const after=f.profile.pages['file:Docs/New.md'];for(const key of ['sourceHash','inputHash','migratedInputHash','bodyHash','version'])assert.equal(after[key],baseline[key],key);
 noWrites(f);
});
test('a file created before a lost response resumes its download without a completed input baseline',async()=>{
 const f=fixture();remote(f,'201','page','New');const create=f.vault.create;let failed=false;
 f.vault.create=async(path,text)=>{const result=await create(path,text);if(!failed&&path==='Docs/New.md'){failed=true;throw Error('create response lost');}return result;};
 await assert.rejects(apply(f,await prepare(f)));assert(f.profile.pages['file:Docs/New.md'].workingImport);assert(f.bodies.has('Docs/New.md'));
 const plan=await prepare(f);assert.equal(plan.review.rows.find(row=>row.id==='201').incoming.status,'Resume download');
 const result=await apply(f,plan);assert.equal(result.remaining,0);assert(!f.profile.pages['file:Docs/New.md'].workingImport);noWrites(f);
});

test('focused latest download only imports selected descendants, including new pages and after revalidation',async()=>{
 const f=fixture(['Docs','Docs/모듈']);
 remote(f,'301','folder','모듈');
 f.profile.folders['dir:Docs/모듈']={id:'301',title:'모듈',parent:'100',remoteKind:'folder'};
 remote(f,'201','page','Inside','301');
 remote(f,'202','page','Outside');
 const reviewPath='Docs/모듈';
 const plan=await lib.prepareLatestImport(f.app,f.client,f.profile,undefined,undefined,{reviewPath});
 assert.deepEqual(plan.documents.map(doc=>doc.id),['201']);
 remote(f,'203','page','Elsewhere');
 const result=await apply(f,plan);
 assert.equal(result.review.reviewPath,reviewPath);
 assert.equal(result.remaining,0);
 assert.deepEqual([...f.bodies.keys()],['Docs/모듈/Inside.md']);
 assert.equal(f.profile.pages['file:Docs/모듈/Inside.md'].id,'201');
 assert.deepEqual((await prepare(f)).documents.map(doc=>doc.id).sort(),['202','203']);
 noWrites(f);
});
test('focused download holds cross-boundary moves for an explicit broader review',async()=>{
 const f=await movedFolder();
 const plan=await lib.prepareLatestImport(f.app,f.client,f.profile,undefined,undefined,{reviewPath:'Docs/Old'});
 assert.equal(plan.keys.length,0);
 assert.equal(plan.incomingKeys.length,0);
 assert.ok(plan.attention>0);
 assert.equal(f.bodies.get('Docs/Old/One.md'),'Base\n');
 noWrites(f);
});
