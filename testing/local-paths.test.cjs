const {test}=require('node:test');const assert=require('node:assert/strict');
const {lib,fixture,remote,own,metadata}=require('./local-paths-fixture.cjs');
async function changedFixture(local=false,cloud=false){const f=fixture(['Docs','Docs/Old']);remote(f,'201','folder','Old');f.profile.folders['dir:Docs/Old']={id:'201',title:'Old',parent:'100'};await own(f,'Docs/Old/One.md','202','Base\n','201','One');if(local)f.bodies.set('Docs/Old/One.md','Local draft\n');f.client.records.get('201').title='New';f.client.records.get('202').title='Renamed';if(cloud){f.client.records.get('202').version.number=2;f.client.records.get('202').body.storage.value='<p>Remote edit</p>';}return f;}
test('same-ID folder and page edits move bytes, preserve all comparison baselines, and expose both-sided conflict',async()=>{
 for(const [local,cloud,status] of [[false,false,'Unchanged'],[true,false,'Local changes'],[false,true,'Remote changes'],[true,true,'Conflict']]){
  const f=await changedFixture(local,cloud),before=structuredClone(f.profile.pages['file:Docs/Old/One.md']),bytes=f.bodies.get('Docs/Old/One.md'),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);
  assert.deepEqual(plan.blocked,[]);assert.equal(f.events.length,0);await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,plan);
  assert.equal(f.bodies.get('Docs/New/Renamed.md'),bytes);const after=f.profile.pages['file:Docs/New/Renamed.md'];for(const key of ['version','sourceHash','bodyHash','inputHash','remoteAttachments'])assert.deepEqual(after[key],before[key]);
  assert.equal((await lib.reviewWorkingFolder(f.app,f.client,f.profile)).rows[0].status,status);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);assert.ok(f.dirs.has('Docs/Old'));
 }
});
test('missing notes relink to remote current parent and title without downloading or claiming unowned copies',async()=>{
 const f=await changedFixture();f.bodies.delete('Docs/Old/One.md');const plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);assert.ok(plan.rows.some(r=>r.action==='relink-missing'));await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,plan);assert.equal((await lib.reviewWorkingFolder(f.app,f.client,f.profile)).rows[0].status,'Restore missing local note');
 const g=await changedFixture();g.bodies.delete('Docs/Old/One.md');g.dirs.add('Docs/New');g.bodies.set('Docs/New/Renamed.md','Unproved changed copy');assert.ok((await lib.prepareStructureRecovery(g.app,g.client,g.profile)).blocked.length);
});
test('exact owned stale logical property pins current title without remote writes; unowned, modified, root and space mismatches fail closed',async()=>{
 for(const change of ['owned','changed','root','space','unowned']){
  const f=fixture(['Docs','Docs/Original']);remote(f,'201','folder','02-01. Old');const prop=metadata(f,'201','Original');f.profile.folders['dir:Docs/Original']={id:'201',title:'02-01. Old',parent:'100',nameProof:lib.folderPropertyProof(prop)};await own(f,'Docs/Original/One.md','202','Base\n','201');f.client.records.get('201').title='Current';
  if(change==='changed')f.client.properties.get('201').version.number++;if(change==='root')f.client.properties.get('201').value.rootId='999';if(change==='space')f.client.properties.get('201').value.spaceId='999';if(change==='unowned')delete f.profile.folders['dir:Docs/Original'].nameProof;
  const plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);if(change!=='owned'){assert.ok(plan.blocked.length);continue;}
  await assert.rejects(lib.readFolderName(f.client,f.client.records.get('201')));await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,plan);assert.equal((await lib.readFolderName(f.client,f.client.records.get('201'))).localName,'Current');assert.equal(f.client.properties.get('201').value.remoteTitle,'02-01. Old');assert.equal((await lib.reviewWorkingFolder(f.app,f.client,f.profile)).rows[0].path,'Docs/Current/One.md');
 }
});
test('semantic proof blocks changed outbound relative assets, unchanged-note inbound targets and root-qualified links; internal relative graph moves pass',async()=>{
 const f=await changedFixture();f.bodies.set('Docs/Old/One.md','![x](./image.png)');f.bodies.set('Docs/Old/image.png','old');assert.ok((await lib.prepareStructureRecovery(f.app,f.client,f.profile)).blocked.some(s=>/link target/.test(s)));
 const g=await changedFixture();g.bodies.set('Docs/Other.md','[[Old/One]]');assert.ok((await lib.prepareStructureRecovery(g.app,g.client,g.profile)).blocked.some(s=>/link target/.test(s)));
 const h=fixture(['Docs','Docs/A'],{'Docs/A/One.md':'[Two](Two.md#anchor)','Docs/A/Two.md':'[One](One.md)'});await own(h,'Docs/A/One.md','201','[Two](Two.md#anchor)');await own(h,'Docs/A/Two.md','202','[One](One.md)');let p=await lib.prepareRootTransfer(h.app,h.client,h.profile,h.data,'Moved','move');assert.deepEqual(p.blocked,[]);await lib.applyRootTransfer(h.plugin,h.client,h.profile,h.save,p);assert.equal(h.bodies.get('Moved/A/One.md'),'[Two](Two.md#anchor)');assert.equal(h.events.length,1);
 const q=fixture(['Docs'],{'Docs/One.md':'[[Docs/Two]]','Docs/Two.md':'T'});await own(q,'Docs/One.md','201','[[Docs/Two]]');await own(q,'Docs/Two.md','202','T');assert.ok((await lib.prepareRootTransfer(q.app,q.client,q.profile,q.data,'Moved','move')).blocked.length);
});
test('root move preserves independently edited bytes, hidden files, hierarchy, saved peers, paths of backups and baselines; missing root relocates without ownership adoption',async()=>{
 const f=fixture(['Docs','Docs/Empty','Docs/.hidden'],{'Docs/.hidden/data.bin':'bytes'});await own(f,'Docs/One.md','201');f.bodies.set('Docs/One.md','Local edit');f.profile.imports.a={path:'Backups/original.md'};f.data.connections.other={name:'HR',settings:{...f.data.connections.default.settings,source:'HR',inbox:'HR backups'}};const peer=structuredClone(f.data.connections.other),old=structuredClone(f.profile.pages['file:Docs/One.md']);
 const review=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');assert.deepEqual(review.blocked,[]);assert.equal(f.data.settings.source,'Docs');await lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,review);const next=f.data.profiles[review.newTarget];assert.equal(f.data.settings.source,'Moved');assert.equal(f.data.settings.autoCheck,false);assert.equal(f.data.profiles[review.target].movedTo,review.newTarget);assert.deepEqual(next.pages['file:Moved/One.md'],old);assert.deepEqual(f.data.connections.other,peer);assert.equal(next.imports.a.path,'Backups/original.md');assert.equal(f.bodies.get('Moved/One.md'),'Local edit');assert.ok(f.dirs.has('Moved/Empty'));assert.equal(f.bodies.get('Moved/.hidden/data.bin'),'bytes');
 const g=fixture([]);await own(g,'Docs/One.md','201');g.bodies.delete('Docs/One.md');const plan=await lib.prepareRootTransfer(g.app,g.client,g.profile,g.data,'New source','missing');assert.deepEqual(plan.blocked,[]);await lib.applyRootTransfer(g.plugin,g.client,g.profile,g.save,plan);assert.ok(g.dirs.has('New source'));assert.equal(g.bodies.has('New source/One.md'),false);
});
test('already moved exact input reconnects, edited/unowned copies block; shared source, overlap, case and existing destination block',async()=>{
 const f=fixture(['Moved']);await own(f,'Moved/One.md','201');f.profile.pages['file:Docs/One.md']=f.profile.pages['file:Moved/One.md'];delete f.profile.pages['file:Moved/One.md'];let plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','reconnect');assert.deepEqual(plan.blocked,[]);await lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,plan);assert.equal(f.events.length,0);
 for(const change of ['edited','unowned','shared','overlap','case','occupied']){
  const g=fixture(['Docs']);await own(g,'Docs/One.md','201');let to='Moved',mode='move';
  if(change==='edited'||change==='unowned'){await g.vault.rename(g.vault.getFolderByPath('Docs'),'Moved');mode='reconnect';if(change==='edited')g.bodies.set('Moved/One.md','draft');else g.bodies.set('Moved/Other.md','unowned');}
  if(change==='shared')g.data.connections.peer={name:'Shared',settings:{...g.data.connections.default.settings}};if(change==='overlap')to='Docs/Inside';if(change==='case')to='docs';if(change==='occupied')g.dirs.add('Moved');
  assert.ok((await lib.prepareRootTransfer(g.app,g.client,g.profile,g.data,to,mode)).blocked.length,change);
 }
});
test('both old and destination exclusions, aliases and another owner block structure recovery',async()=>{
 for(const rule of ['Old/','New/']){const f=await changedFixture();f.config.excludedPaths=rule;assert.ok((await lib.prepareStructureRecovery(f.app,f.client,f.profile)).blocked.length);}
 const f=await changedFixture();f.dirs.add('Docs/new');assert.ok((await lib.prepareStructureRecovery(f.app,f.client,f.profile)).blocked.length);
 const g=await changedFixture();g.data.profiles.foreign={pages:{'file:Else.md':{id:'202'}},folders:{}};assert.ok((await lib.prepareStructureRecovery(g.app,g.client,g.profile)).blocked.length);
});
test('structure restart after rename unknown and final-save failure resumes exact plan, one backup, and keeps ordinary writers blocked',async()=>{
 for(const failure of ['rename','commit']){
  const f=await changedFixture(true,true),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);let once=true;const rename=f.vault.rename;
  if(failure==='rename')f.vault.rename=async(...args)=>{await rename(...args);if(once){once=false;throw Error('rename response lost');}};
  const save=async()=>{if(failure==='commit'&&!f.profile.localPathOperation&&once){once=false;throw Error('commit response lost');}await f.save();};
  await assert.rejects(lib.applyStructureRecovery(f.app,f.client,f.profile,save,plan),/response lost/);assert.ok(f.profile.localPathOperation);assert.equal(f.bodies.get('Docs/New/Renamed.md'),'Local draft\n');await assert.rejects(lib.reviewWorkingFolder(f.app,f.client,f.profile),/interrupted folder/);
  assert.throws(()=>new lib.Publisher(f.client,f.app,f.profile,f.save),/interrupted folder/);
  const resume=await lib.prepareStructureRecovery(f.app,f.client,f.profile);await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,resume);assert.equal(f.events.length,1);assert.equal([...f.bodies.keys()].filter(p=>p.includes('/Mappings/')).length,1);
 }
});
test('root restart after rename and commit unknown preserves intent and atomically resumes without a second rename',async()=>{
 for(const failure of ['rename','commit']){
  const f=fixture();await own(f,'Docs/One.md','201');const plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');let once=true;const rename=f.vault.rename;
  if(failure==='rename')f.vault.rename=async(...args)=>{await rename(...args);if(once){once=false;throw Error('root rename response lost');}};
  const save=async()=>{if(failure==='commit'&&f.data.settings.source==='Moved'&&once){once=false;throw Error('root commit response lost');}await f.save();};
  await assert.rejects(lib.applyRootTransfer(f.plugin,f.client,f.profile,save,plan),/response lost/);assert.ok(f.data.profiles[plan.target].localPathOperation);assert.equal(f.data.settings.source,'Docs');
  // Commit failure restores the in-memory data snapshot, just as reopening persisted data would.
  const pending=f.data.profiles[plan.target],resume=await lib.prepareRootTransfer(f.app,f.client,pending,f.data,'Moved','move');await lib.applyRootTransfer(f.plugin,f.client,pending,f.save,resume);assert.equal(f.data.settings.source,'Moved');assert.equal(f.events.length,1);
 }
});
test('backup/intent failures, cancellation and source/remote/property/settings races never start a rename',async()=>{
 for(const timing of ['backup','intent','cancel','local','remote','property','settings']){
  const f=await changedFixture(),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile),create=f.vault.create;let cancel=false;
  f.vault.create=async(p,t)=>{if(p.includes('/Mappings/')){if(timing==='backup')throw Error('backup failed');const r=await create(p,t);if(timing==='cancel')cancel=true;if(timing==='local')f.bodies.set('Docs/Old/One.md','changed');if(timing==='remote')f.client.records.get('202').title='Later';if(timing==='property')metadata(f,'201','Changed');if(timing==='settings')f.config.excludedPaths='Later/';return r;}return create(p,t);};
  const save=async()=>{if(timing==='intent')throw Error('intent save failed');await f.save();};
  await assert.rejects(lib.applyStructureRecovery(f.app,f.client,f.profile,save,plan,()=>{if(cancel){const e=Error('cancelled');e.name='AbortError';throw e;}}));assert.equal(f.events.length,0,timing);assert.ok(f.bodies.has('Docs/Old/One.md'));
 }
});
test('a post-intent source edit or backup tamper blocks exact resume without rollback or deletion',async()=>{
 for(const type of ['local','backup','remote','rename-event']){
  const f=await changedFixture(),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);await assert.rejects(lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('save failed');},plan));const job=f.profile.localPathOperation;
  if(type==='local')f.bodies.set('Docs/Old/One.md','new draft');if(type==='backup')f.bodies.set(job.backup.path,'tampered');if(type==='remote')f.client.records.get('201').parentId='999';if(type==='rename-event')job.unexpectedRenames=[{oldPath:'Docs/x',newPath:'Docs/y'}];
  await assert.rejects(lib.prepareStructureRecovery(f.app,f.client,f.profile));assert.equal(f.events.length,0);
 }
});

test('durable structure and root jobs survive a fresh connection epoch and unrelated connection activity',async()=>{
 for(const root of [false,true]){const f=await changedFixture(),review=root?await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'):await lib.prepareStructureRecovery(f.app,f.client,f.profile);await assert.rejects(root?lib.applyRootTransfer(f.plugin,f.client,f.profile,async()=>{throw Error('stopped');},review):lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('stopped');},review));f.config.connectionContext='["default",91]';f.data.settings.autoCheck=true;f.data.settings.autoPublish=false;f.data.profiles.unrelated={pages:{'file:HR/New.md':{id:'999'}},folders:{}};
 const resume=root?await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'):await lib.prepareStructureRecovery(f.app,f.client,f.profile);if(root)await lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,resume);else await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,resume);assert.ok(root?f.dirs.has('Moved'):f.bodies.has('Docs/New/Renamed.md'));}
});
test('root transfer rebases only equivalent asset-path inputs and keeps independently changed asset baselines',async()=>{
 for(const edited of [false,true]){
  const f=fixture(['Docs'],{'Docs/image.png':'original bytes'});await own(f,'Docs/One.md','201','![image](image.png)\n');
  const entry=f.profile.pages['file:Docs/One.md'],tree=await lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile);entry.inputHash=tree.notes[0].inputHash;const baseline=entry.inputHash;
  if(edited)f.bodies.set('Docs/image.png','edited asset bytes');
  const plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');assert.deepEqual(plan.blocked,[]);await lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,plan);
  const moved=f.data.profiles[plan.newTarget].pages['file:Moved/One.md'];assert.equal(moved.inputHash,baseline);
  if(edited)assert.equal(moved.migratedInputHash,undefined);else{const config={...f.config,source:'Moved'},next=await lib.preparedNotes(f.app,config,undefined,undefined,f.data.profiles[plan.newTarget]);assert.equal(moved.migratedInputHash,next.notes[0].inputHash);assert.notEqual(moved.migratedInputHash,baseline);}
 }
});
test('plan tampering and a new destination alias while saving cannot escape the pinned backup or create a rename',async()=>{
 const f=await changedFixture(),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);await assert.rejects(lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('stop');},plan));f.profile.localPathOperation.plan.moves[0].to='Outside/One.md';await assert.rejects(lib.prepareStructureRecovery(f.app,f.client,f.profile));assert.equal(f.events.length,0);
 const g=fixture();await own(g,'Docs/One.md','201');const root=await lib.prepareRootTransfer(g.app,g.client,g.profile,g.data,'Moved','move');let calls=0;await assert.rejects(lib.applyRootTransfer(g.plugin,g.client,g.profile,async()=>{await g.save();if(++calls===1)g.dirs.add('moved');},root));assert.equal(g.events.length,0);assert.ok(g.bodies.has('Docs/One.md'));
});
test('orphan profiles with different remote IDs and saved nested/inbox roots block physical path changes',async()=>{
 for(const place of ['from','to']){
  const f=await changedFixture();f.data.profiles.orphan={pages:{['file:Docs/'+(place==='from'?'Old/One.md':'New/Renamed.md')]:{id:'999'}},folders:{}};const p=await lib.prepareStructureRecovery(f.app,f.client,f.profile);assert.ok(p.blocked.some(s=>/local path/.test(s)));assert.equal(f.events.length,0);
 }
 for(const place of ['from','to','ancestor','nested','inbox']){
  const f=fixture();await own(f,'Docs/One.md','201');
  if(place==='from'||place==='to')f.data.profiles.orphan={pages:{['file:'+(place==='from'?'Docs':'Moved')+'/Other.md']:{id:'999'}},folders:{}};
  else f.data.connections.peer={name:'Nested peer',settings:{...f.data.connections.default.settings,source:place==='ancestor'?'Outer':place==='nested'?'Docs/Sub':'Else',inbox:place==='inbox'?'Docs/Backups':'Other backups'}};
  let to=place==='ancestor'?'Outer/Moved':'Moved';const p=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,to,'move');assert.ok(p.blocked.length,place);assert.equal(f.events.length,0);
 }
});
test('a source edit during the committing save stays preserved behind the exact structure journal',async()=>{
 const f=await changedFixture(),plan=await lib.prepareStructureRecovery(f.app,f.client,f.profile);let edited=false;await assert.rejects(lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{await f.save();if(f.profile.localPathOperation?.phase==='committing'&&!edited){edited=true;f.bodies.set('Docs/New/Renamed.md','Edited while committing');}},plan));assert.ok(f.profile.localPathOperation);assert.equal(f.bodies.get('Docs/New/Renamed.md'),'Edited while committing');assert.equal(f.profile.pages['file:Docs/Old/One.md'].id,'202');
});

// Find the real last pre-write await rather than relying on a fixed call count.
test('late physical owners, profile edits, settings and editor/file changes stop before all reviewed writes',async()=>{
 async function run(kind,inject,mutation='owner') {
  const f=kind==='structure'?await changedFixture():fixture();
  if(kind==='folder')remote(f,'201','folder','Empty');else if(kind==='root')await own(f,'Docs/One.md','201');
  const plan=kind==='structure'?await lib.prepareStructureRecovery(f.app,f.client,f.profile):kind==='root'?await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'):await lib.reviewWorkingFolder(f.app,f.client,f.profile);
  let calls=0,at,writes=0;const source=kind==='structure'?'Docs/Old/One.md':'Docs/One.md';
  f.client.check=async()=>{if(++calls!==inject)return;
   if(mutation==='owner')f.data.profiles.orphan={pages:{['file:'+(kind==='folder'?'Docs/Empty/Peer.md':source)]:{id:'999'}},folders:{}};
   if(mutation==='profile')f.profile.pages['file:Docs/Unreviewed.md']={id:'998'};
   if(mutation==='settings')f.config.email='changed@example.com';
   if(mutation==='source'){f.bodies.set(source,'Changed after final read');f.vault.getFileByPath(source).stat.mtime++;}
   if(mutation==='editor')f.app.workspace.getLeavesOfType=()=>[{view:{file:{path:source},editor:{getValue:()=> 'Unsaved edit'}}}];
  };
  const rename=f.vault.rename,create=f.vault.createFolder;
  f.vault.rename=async(...args)=>{at=calls;writes++;return rename(...args);};
  f.vault.createFolder=async path=>{if(path==='Docs/Empty'){at=calls;writes++;}return create(path);};
  let error;try{if(kind==='structure')await lib.applyStructureRecovery(f.app,f.client,f.profile,f.save,plan);else if(kind==='root')await lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,plan);else await lib.applyWorkingFolder(f.app,f.client,f.profile,f.save,plan,['folder:201']);}catch(e){error=e;}
  return {at,writes,error};
 }
 for(const kind of ['structure','root','folder']){
  const baseline=await run(kind);assert.equal(baseline.writes,1);assert.ok(baseline.at);
  for(const mutation of kind==='folder'?['owner','settings']:['owner','profile','settings','source','editor']){
   const result=await run(kind,baseline.at,mutation);assert.ok(result.error,kind+':'+mutation);assert.equal(result.writes,0,kind+':'+mutation);
  }
 }
});
test('physical hidden descendants are hashed even when Vault omits them; unowned reconnect copies and hidden mutations block',async()=>{
 const f=fixture(['Docs','Docs/.secret'],{'Docs/.hidden.txt':'hidden','Docs/.secret/data.txt':'nested'});await own(f,'Docs/One.md','201');
 // Model actual Obsidian: the adapter knows these paths, the Vault index does not.
 const root=f.vault.getRoot,folder=f.vault.getFolderByPath;
 function visible(item){if(!item)return item;return {...item,children:item.children.filter(x=>!x.name?.startsWith('.')&&!x.path.split('/').at(-1).startsWith('.')).map(x=>Array.isArray(x.children)?visible(x):x)};}
 f.vault.getRoot=()=>visible(root());f.vault.getFolderByPath=path=>visible(folder(path));
 const plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');assert.deepEqual(plan.blocked,[]);assert.deepEqual(plan.manifest.filter(x=>x.path.includes('.hidden')||x.path.includes('.secret')).map(x=>x.path),['/.hidden.txt','/.secret','/.secret/data.txt']);
 await f.vault.rename(folder('Docs'),'Moved');f.bodies.set('Moved/.hidden.txt','unreviewed');
 assert.ok((await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','reconnect')).blocked.some(x=>/Unowned files/.test(x)));
 const g=fixture(['Docs'],{'Docs/.hidden.txt':'before'});await own(g,'Docs/One.md','201');const review=await lib.prepareRootTransfer(g.app,g.client,g.profile,g.data,'Moved','move');let once=true;
 await assert.rejects(lib.applyRootTransfer(g.plugin,g.client,g.profile,async()=>{await g.save();if(once){once=false;g.bodies.set('Docs/.hidden.txt','after');}},review));assert.equal(g.events.length,0);
});

test('path progress reports real reads and keeps exact review fingerprints, source files and settings',async()=>{
 const f=await changedFixture(true,true),before=JSON.stringify(f.profile),settings=JSON.stringify(f.data.settings),plain=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'),events=[];
 f.client.reviewProgress=e=>events.push(e);const observed=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');
 assert.deepEqual(observed,plain);assert.equal(JSON.stringify(f.profile),before);assert.equal(JSON.stringify(f.data.settings),settings);assert.equal(f.events.length,0);
 const counts=events.filter(e=>e.phase==='pathMetadata');assert.equal(counts[0].done,0);assert.equal(counts.at(-1).done,counts.at(-1).total);assert.ok(counts.at(-1).total>0);assert.ok(events.some(e=>e.phase==='local'));assert.equal(f.client.stats.updates,0);
});
test('required connection backup failure stops a root change before any original file or connection mutation',async()=>{
 const f=fixture(['Docs']);await own(f,'Docs/One.md','201');const plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'),before=structuredClone(f.data),create=f.vault.create;
 f.vault.create=async(path,text)=>{if(path.includes('/Mappings/'))throw Error('Synthetic backup unavailable');return create(path,text);};
 await assert.rejects(lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,plan),/backup unavailable/);
 assert.deepEqual(f.data,before);assert.equal(f.events.length,0);assert.equal(f.bodies.get('Docs/One.md'),'Base\n');assert.equal(f.dirs.has('Moved'),false);
});

test('interrupted root resume distinguishes changed remote, local links and connection settings while retaining intent',async()=>{
 for(const kind of ['remote','links','settings','destination']){
  const f=fixture(['Docs']);await own(f,'Docs/One.md','201');const plan=await lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'),rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);throw Error('Synthetic rename response lost');};await assert.rejects(lib.applyRootTransfer(f.plugin,f.client,f.profile,f.save,plan),/response lost/);
  const job=f.profile.localPathOperation;assert.ok(job);
  if(kind==='remote')f.client.records.get('201').title='Renamed remotely';
  if(kind==='links')f.profile.pages['file:Docs/One.md'].version++;
  if(kind==='settings')f.config.email='changed@example.com';
  if(kind==='destination')f.data.profiles[plan.newTarget]={pages:{},folders:{},unexpected:true};
  const expected={remote:/Confluence folder names/,links:/Local document connections/,settings:/Connection settings differ/,destination:/destination folder now/}[kind];
  await assert.rejects(lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move'),error=>{assert.match(error.pathChangeReason,expected);return true;});
  assert.equal(f.profile.localPathOperation,job);assert.equal(f.events.length,1);assert.equal(f.bodies.get('Moved/One.md'),'Base\n');assert.equal(f.client.stats.updates,0);
 }
});
