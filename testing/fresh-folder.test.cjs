const test=require('node:test'),assert=require('node:assert/strict');
const {freshFixture,begin,lib,remote,own,metadata}=require('./fresh-folder-fixture.cjs');
test('occupied fresh destination identifies hidden files and folders without changing them',async()=>{
 for(const kind of ['file','folder']){
  const f=freshFixture(kind==='folder'?['Docs','Fresh','Fresh/.space']:['Docs','Fresh'],kind==='file'?{'Fresh/.space':'keep metadata'}:{});f.syncDisk();
  const before=JSON.stringify(f.data),bytes=[...f.bodies],dirs=[...f.dirs];
  await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),error=>error.message.includes('.space'+(kind==='folder'?'/':''))&&error.values.count===1);
  assert.equal(JSON.stringify(f.data),before);assert.deepEqual([...f.bodies],bytes);assert.deepEqual([...f.dirs],dirs);
 }
});
test('occupied destination error bounds its item list while retaining the total count',async()=>{
 const text=Object.fromEntries(Array.from({length:8},(_,i)=>['Fresh/.space-'+i,'keep']));const f=freshFixture(['Docs','Fresh'],text);f.syncDisk();
 await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),error=>error.values.count===8&&error.values.items.includes('.space-0')&&!error.values.items.includes('.space-7')&&error.values.items.endsWith(' …'));
 assert.deepEqual(Object.fromEntries(f.bodies),text);
});
test('fresh read-only download never reads old tree, preserves originals and imports logical empty hierarchy with baseline',async()=>{
 const f=freshFixture(['Docs'],{'Docs/Old.md':'Old private draft\n'});await own(f,'Docs/Old.md','501');remote(f,'502','folder','Remote alias');metadata(f,'502','Empty local');remote(f,'503','page','New','100','<p>New</p>');
 f.data.settings.connectionMode='read-only';f.data.settings.allowPublish=false;f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.rebind();
 const read=f.vault.read,reads=[];f.vault.read=async file=>{reads.push(file.path);return read(file);};f.syncDisk();
 const preview=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh');assert.equal(reads.some(p=>p.startsWith('Docs/')),false);assert.equal(f.data.settings.source,'Docs');assert.equal(f.bodies.has('Fresh/New.md'),false);
 const original=structuredClone(f.profile);await lib.startFreshFolder(f.plugin,f.client,preview);const intent=f.data.freshFolderImport;assert.equal(intent.phase,'importing');
 const archived=JSON.parse(f.bodies.get(intent.archivePath));assert.deepEqual(archived.profile,original);assert.equal(f.data.settings.allowPublish,false);f.rebind();
 const receipt=await lib.resumeFreshFolder(f.plugin,f.client);assert.equal(receipt.outcome,'complete');assert.equal(f.data.freshFolderImport,undefined);assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');assert.ok(f.dirs.has('Fresh/Empty local'));const e=f.data.profiles[intent.newTarget].pages['file:Fresh/New.md'];assert.ok(e.workingCopy&&e.sourceHash&&e.migratedInputHash&&!e.workingImport);
 assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('occupied physical hidden target, old source/recovery overlap and peer ownership reject without writes',async()=>{
 for(const mode of ['hidden','old','inbox','peer']) {const f=freshFixture(['Docs','Fresh'],mode==='hidden'?{'Fresh/.hidden':'keep'}:{});remote(f,'501','page','Page');if(mode==='peer')f.data.profiles[JSON.stringify([f.config.origin,'100','Elsewhere'])]={pages:{'file:Elsewhere/Page.md':{id:'501'}},folders:{}};f.syncDisk();const before=JSON.stringify(f.data),bytes=[...f.bodies];await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,mode==='old'?'Docs/Child':mode==='inbox'?f.config.inbox+'/Other':'Fresh'));assert.equal(JSON.stringify(f.data),before);assert.deepEqual([...f.bodies],bytes);}
});
test('save unknown outcome reconciles applied-then-throw; unreadable and divergent hold all persistence',async()=>{
 for(const mode of ['after','before','unreadable','divergent']) {const f=freshFixture();remote(f,'501','page','Page');f.syncDisk();const preview=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),save=f.plugin.saveData,load=f.plugin.loadData;let once=true;
 f.plugin.saveData=async d=>{if(once){once=false;if(mode!=='before')await save(d);if(mode==='unreadable')f.plugin.loadData=async()=>{throw Error('read unavailable');};if(mode==='divergent'){const disk=f.disk;disk.peerChange=true;f.disk=disk;}throw Error('response lost');}return save(d);};
 if(mode==='after'){await lib.startFreshFolder(f.plugin,f.client,preview);assert.equal(f.disk.freshFolderImport.phase,'importing');}
 else {await assert.rejects(lib.startFreshFolder(f.plugin,f.client,preview));if(mode==='before'){assert.equal(f.disk.freshFolderImport,undefined);assert.equal(f.data.freshFolderImport,undefined);}else{assert.ok(f.plugin.persistenceHold);let writes=0;f.plugin.saveData=async()=>writes++;await assert.rejects(async()=>f.plugin.persist());assert.equal(writes,0);f.plugin.loadData=load;if(mode==='unreadable'){await lib.freshReconcile(f.plugin);assert.equal(f.data.freshFolderImport.phase,'prepared');}else await assert.rejects(lib.freshReconcile(f.plugin));}}
 }
});
test('partial note create response loss resumes exact ticket; remote change can finish preserving journals then next fresh acknowledged retirement',async()=>{
 const f=freshFixture();remote(f,'501','page','First');remote(f,'502','page','Last');await begin(f);const create=f.vault.create;let failed=true;
 f.vault.create=async(p,t)=>{if(p==='Fresh/First.md'&&failed){failed=false;await create(p,t);throw Error('create response lost');}return create(p,t);};
 await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));const intent=f.data.freshFolderImport,profile=f.data.profiles[intent.newTarget];assert.ok(profile.pages['file:Fresh/First.md'].workingImport);f.client.records.get('501').version.number++;
 await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));const before=structuredClone(profile),bytes=[...f.bodies];await lib.finishFreshFolder(f.plugin,'finished-partial');assert.deepEqual(profile,before);assert.deepEqual([...f.bodies],bytes);assert.equal(f.data.freshFolderImport,undefined);
 const preview=await lib.prepareFreshFolder(f.plugin,f.client,'Again');assert.ok(preview.retained);await assert.rejects(lib.startFreshFolder(f.plugin,f.client,preview,false));await lib.startFreshFolder(f.plugin,f.client,preview,true);assert.deepEqual(JSON.parse(f.bodies.get(f.data.freshFolderImport.archivePath)).profile,before);
});
test('absent-file intent is archived on next acknowledged fresh; normal recovery gate removed',async()=>{
 const f=freshFixture();remote(f,'501','page','First');await begin(f);const save=f.plugin.saveData;let failed=true;
 f.plugin.saveData=async d=>{if(failed&&d.profiles[f.data.freshFolderImport.newTarget]?.pages['file:Fresh/First.md']?.workingImport){failed=false;await save(d);throw Error('lost');}await save(d);};
 const create=f.vault.create;f.vault.create=async(p,t)=>{if(p==='Fresh/First.md')throw Error('permission');return create(p,t);};await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));assert.equal(f.bodies.has('Fresh/First.md'),false);f.client.records.get('501').version.number++;
 await lib.finishFreshFolder(f.plugin,'finished-partial');let ran=false;await f.plugin.exclusive(()=>{ran=true;});assert.ok(ran);
 const p=await lib.prepareFreshFolder(f.plugin,f.client,'Again');assert.ok(p.retained);await lib.startFreshFolder(f.plugin,f.client,p,true);const archive=JSON.parse(f.bodies.get(f.data.freshFolderImport.archivePath));assert.ok(archive.profile.pages['file:Fresh/First.md'].workingImport);assert.deepEqual(archive.journalObservation,[['Fresh/First.md',null]]);
});
test('known root and structure jobs retire in every supported phase without reading missing originals or stale remote names; exact old to reused',async()=>{
 for(const kind of ['root','structure'])for(const phase of ['prepared','files','committing']) {
  const f=freshFixture();await own(f,'Docs/Old.md','501');
  if(kind==='root'){f.bodies.delete('Docs/Old.md');f.dirs.delete('Docs');const plan=await f.lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Empty prior target','missing');await assert.rejects(f.lib.applyRootTransfer(f.plugin,f.client,f.profile,async()=>{throw Error('stop after job');},plan));f.dirs.add('Empty prior target');}
  else {f.client.records.get('501').title='Renamed';const plan=await f.lib.prepareStructureRecovery(f.app,f.client,f.profile);await assert.rejects(f.lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('stop after job');},plan));f.bodies.delete('Docs/Old.md');f.dirs.delete('Docs');}
  f.profile.localPathOperation.phase=phase;f.client.records.get('501').title='Later remote title';f.syncDisk();const saved=structuredClone(f.profile),read=f.vault.read;f.vault.read=async file=>{assert.ok(!file.path.startsWith('Docs/'),'old original was read');return read(file);};
  const p=await lib.prepareFreshFolder(f.plugin,f.client,kind==='root'?'Empty prior target':'Fresh');await lib.startFreshFolder(f.plugin,f.client,p);assert.deepEqual(JSON.parse(f.bodies.get(f.data.freshFolderImport.archivePath)).profile,saved);assert.equal(f.data.settings.source,p.destination);
 }
});
test('unsafe original backup/plan/external pending/shared profile jobs fail closed',async()=>{
 for(const kind of ['corrupt','plan','external','shared']) {
  const f=freshFixture();await own(f,'Docs/Old.md','501');const plan=await f.lib.prepareRootTransfer(f.app,f.client,f.profile,f.data,'Moved','move');await assert.rejects(f.lib.applyRootTransfer(f.plugin,f.client,f.profile,async()=>{throw Error('stop');},plan));
  if(kind==='corrupt')f.bodies.set(f.profile.localPathOperation.backup.path,'corrupt');if(kind==='plan')f.profile.localPathOperation.plan.toSource='Altered';if(kind==='external')f.profile.pages['file:Docs/Old.md'].pending={};if(kind==='shared')f.data.connections['11111111-1111-1111-1111-111111111111']={name:'Other',settings:f.lib.connectionSettings(f.data.settings)};
  f.syncDisk();const before=JSON.stringify(f.data),bytes=[...f.bodies];await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'));assert.equal(JSON.stringify(f.data),before);assert.deepEqual([...f.bodies],bytes);
 }
});
test('archive create response loss and root/parent/first/last create response loss restart safely with the exact ticket',async()=>{
 for(const boundary of ['archive','parent','root','first','last']) {
  const f=freshFixture();remote(f,'501','page','First');remote(f,'502','page','Last');f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Parent/Fresh'),create=f.vault.create,mkdir=f.vault.createFolder;let fault=true;
  f.vault.create=async(path,text)=>{const file=await create(path,text);if(fault&&(boundary==='archive'&&path.includes('/Mappings/fresh-')||boundary==='first'&&path.endsWith('/First.md')||boundary==='last'&&path.endsWith('/Last.md'))){fault=false;throw Error('create response lost');}return file;};
  f.vault.createFolder=async path=>{await mkdir(path);if(fault&&(boundary==='parent'&&path==='Parent'||boundary==='root'&&path==='Parent/Fresh')){fault=false;throw Error('mkdir response lost');}};
  let ticket;try{await lib.startFreshFolder(f.plugin,f.client,p);f.rebind();await lib.resumeFreshFolder(f.plugin,f.client);}catch{}assert.ok(!fault,'fault did not execute: '+boundary);if(boundary==='parent'){assert.equal(f.disk.freshFolderReceipts.at(-1).outcome,'complete');continue;}ticket=f.disk.freshFolderImport?.ticket;assert.ok(ticket,'pending lost: '+boundary);
  // Actual serialized durable snapshot is the restart authority.
  const disk=f.disk;for(const key of Object.keys(f.data))delete f.data[key];Object.assign(f.data,structuredClone(disk));f.plugin.confirmedFreshData=structuredClone(disk);f.plugin.saving=Promise.resolve();f.rebind();
  let result=await lib.resumeFreshFolder(f.plugin,f.client);if(result.handoff){f.rebind();result=await lib.resumeFreshFolder(f.plugin,f.client);}
  assert.equal(result.outcome,'complete',boundary);assert.equal(result.ticket,ticket);assert.equal([...f.bodies.keys()].filter(path=>path.includes('/Mappings/fresh-')).length,1);assert.equal([...f.bodies.keys()].filter(path=>path.startsWith('Parent/Fresh/')).length,2);
 }
});
test('cancel prepared and finish partial survive before/after/unreadable/divergent save outcomes without changing item journals or files',async()=>{
 for(const ending of ['cancelled','finished-partial'])for(const mode of ['before','after','unreadable','divergent']) {
  const f=freshFixture();remote(f,'501','page','Page');
  if(ending==='cancelled'){f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),create=f.vault.create;f.vault.create=async(path,t)=>{if(path.includes('/Mappings/fresh-'))throw Error('permission');return create(path,t);};await assert.rejects(lib.startFreshFolder(f.plugin,f.client,p));}
  else await begin(f);
  const profiles=structuredClone(f.data.profiles),bytes=[...f.bodies],save=f.plugin.saveData,load=f.plugin.loadData;let fault=true;
  f.plugin.saveData=async data=>{if(fault&&!data.freshFolderImport){fault=false;if(mode!=='before')await save(data);if(mode==='unreadable')f.plugin.loadData=async()=>{throw Error('unavailable');};if(mode==='divergent'){const disk=f.disk;disk.other=true;f.disk=disk;}throw Error('lost');}await save(data);};
  if(mode==='after'){const receipt=await lib.finishFreshFolder(f.plugin,ending);assert.equal(receipt.outcome,ending);assert.equal(f.data.freshFolderImport,undefined);}
  else {await assert.rejects(lib.finishFreshFolder(f.plugin,ending));if(mode==='before')assert.ok(f.data.freshFolderImport);else {assert.ok(f.plugin.persistenceHold);assert.throws(()=>f.plugin.persist());f.plugin.loadData=load;if(mode==='unreadable'){await lib.freshReconcile(f.plugin);assert.equal(f.data.freshFolderImport,undefined);}else await assert.rejects(lib.freshReconcile(f.plugin));}}
  assert.deepEqual(f.data.profiles,profiles);assert.deepEqual([...f.bodies],bytes);
 }
});
test('importer baseline applied-then-throw survives next exclusive, automatic gate and rename; unknown readback prevents all queued writers',async()=>{
 for(const mode of ['after','hold']) {
  const f=freshFixture();remote(f,'501','page','Page');await begin(f);const save=f.plugin.saveData,load=f.plugin.loadData;let fault=true;
  f.plugin.saveData=async data=>{const e=data.profiles[f.lib.publicationTarget(f.config)]?.pages['file:Fresh/Page.md'];if(fault&&e?.workingCopy&&!e.workingImport){fault=false;await save(data);if(mode==='hold')f.plugin.loadData=async()=>{throw Error('unavailable');};throw Error('baseline reply lost');}await save(data);};
  if(mode==='after'){await lib.resumeFreshFolder(f.plugin,f.client);let ran=false;await f.plugin.exclusive(()=>{ran=true;});assert.ok(ran);assert.equal(f.data.profiles[f.lib.publicationTarget(f.config)].pages['file:Fresh/Page.md'].workingImport,undefined);}
  else {await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));const saved=JSON.stringify(f.disk);f.plugin.renameEvents.push({oldPath:'Fresh/Page.md',newPath:'Fresh/Renamed.md'});assert.throws(()=>f.plugin.applyRenames());await assert.rejects(f.plugin.exclusive(()=>{}));const auto=new lib.AutomaticSync(f.plugin,{setTimeout(){throw Error('unexpected timer');},clearTimeout(){},clearInterval(){}});auto.configure();auto.schedule();await auto.run();assert.equal(JSON.stringify(f.disk),saved);f.plugin.loadData=load;await lib.freshReconcile(f.plugin);assert.equal(f.data.profiles[f.lib.publicationTarget(f.config)].pages['file:Fresh/Page.md'].workingImport,undefined);}
 }
});
test('late hidden file, edited local note and unsaved editor preserve partial progress for explicit finish',async()=>{
 for(const mode of ['hidden','edit','editor']) {const f=freshFixture();remote(f,'501','page','Page');await begin(f);const create=f.vault.create;f.vault.create=async(p,t)=>{const file=await create(p,t);if(p.endsWith('/Page.md'))throw Error('lost');return file;};await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));if(mode==='hidden')f.bodies.set('Fresh/.hidden','foreign');if(mode==='edit')f.bodies.set('Fresh/Page.md','User changed\n');if(mode==='editor')f.app.workspace.getLeavesOfType=()=>[{view:{file:{path:'Fresh/Page.md'},editor:{getValue:()=> 'Unsaved'}}}];const bytes=[...f.bodies];await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));await lib.finishFreshFolder(f.plugin,'finished-partial');assert.deepEqual([...f.bodies],bytes);}
});
test('recognized completed metadata and legacy creation proofs are archived; active runs and unknown nested journals block',async()=>{
 const f=freshFixture();await own(f,'Docs/Old.md','501');const ticket='11111111-1111-1111-1111-111111111111';
 f.profile.pages['file:Docs/Old.md'].repairedFrom='Docs/Former.md';f.profile.folders['dir:Docs/Old folder']={id:'502',title:'Old folder',parent:'100',ticket:'working-'+ticket,creatingParent:'100',creatingTitle:'Old folder',localName:'Old folder',nameProof:null,repairedFrom:'Docs/Before'};
 f.profile.lastFolderNameOperation={ticket,backup:{path:'Backups/metadata.json',hash:'a'.repeat(64)},result:'completed',completed:1,total:1,completedAt:'2026-01-01T00:00:00Z'};
 f.profile.lastLinkRepair={state:'complete',ticket,backup:{path:'Backups/links.json',hash:'a'.repeat(64)},before:'b'.repeat(64),after:'c'.repeat(64),changes:[],reservations:[]};
 f.profile.structureRuns=[{id:ticket,target:f.lib.publicationTarget(f.config),paths:[],cleanup:[],backups:[],state:'complete'}];f.profile.imports['500']={path:'Incoming/Old.md',version:1,title:'Old',parent:'100',remoteAttachments:[]};
 f.profile.trashed={'file:Docs/Trashed.md':{id:'503',title:'Trashed',parent:'100',trashPending:{state:'confirmed',backup:{},remote:{}}}};
 f.syncDisk();const original=structuredClone(f.profile),p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh');await lib.startFreshFolder(f.plugin,f.client,p);assert.deepEqual(JSON.parse(f.bodies.get(f.data.freshFolderImport.archivePath)).profile,original);
 const unsafe=freshFixture();remote(unsafe,'501','page','Page');unsafe.profile.structureRuns=[{id:ticket,state:'interrupted'}];unsafe.syncDisk();await assert.rejects(lib.prepareFreshFolder(unsafe.plugin,unsafe.client,'Fresh'));
});
test('archive corruption cannot hand off, foreign directory cannot masquerade as an intended scaffold',async()=>{
 const f=freshFixture();remote(f,'501','folder','Empty');f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),create=f.vault.create;f.vault.create=async(path,text)=>{const file=await create(path,text);if(path.includes('/Mappings/fresh-'))f.bodies.set(path,'corrupt');return file;};await assert.rejects(lib.startFreshFolder(f.plugin,f.client,p));assert.equal(f.data.settings.source,'Docs');assert.equal(f.data.freshFolderImport.phase,'prepared');assert.equal(f.dirs.has('Fresh'),false);
 const g=freshFixture();remote(g,'501','folder','Empty');await begin(g);g.dirs.add('Fresh');g.dirs.add('Fresh/Empty');await assert.rejects(lib.resumeFreshFolder(g.plugin,g.client));assert.equal(Object.keys(g.data.profiles[g.data.freshFolderImport.newTarget].folders).length,0);
});
test('handoff and completion save faults keep exact before/after state and same-ticket resumability',async()=>{
 for(const boundary of ['handoff','complete'])for(const mode of ['before','after','hold']){
  const f=freshFixture();remote(f,'501','page','Page');f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),save=f.plugin.saveData,load=f.plugin.loadData;let failed=false;
  f.plugin.saveData=async data=>{if(!failed&&(boundary==='handoff'?data.freshFolderImport?.phase==='importing':data.freshFolderReceipts?.at(-1)?.outcome==='complete')){failed=true;if(mode!=='before')await save(data);if(mode==='hold')f.plugin.loadData=async()=>{throw Error('read unavailable');};throw Error('save failed');}await save(data);};
  try{await lib.startFreshFolder(f.plugin,f.client,p);f.rebind();await lib.resumeFreshFolder(f.plugin,f.client);}catch{}assert.ok(failed,boundary+mode);
  if(mode==='hold'){assert.ok(f.plugin.persistenceHold);const epoch=f.plugin.connectionEpoch;f.plugin.loadData=load;await lib.freshReconcile(f.plugin);if(boundary==='handoff')assert.equal(f.plugin.connectionEpoch,epoch+1);}
  if(f.data.freshFolderImport){f.rebind();let result=await lib.resumeFreshFolder(f.plugin,f.client);if(result.handoff){f.rebind();result=await lib.resumeFreshFolder(f.plugin,f.client);}assert.equal(result.outcome,'complete');}
  assert.equal(f.disk.freshFolderImport,undefined);assert.equal(f.disk.freshFolderReceipts.at(-1).outcome,'complete');assert.equal([...f.bodies.keys()].filter(p=>p.startsWith('Fresh/')).length,1);
 }
});
test('production connection guard stops token, epoch, exclusions and peer changes after fresh preview without saving intent',async()=>{
 for(const mode of ['token','epoch','exclusions','peer']) {
  const f=freshFixture();remote(f,'501','page','Page');f.syncDisk();let token='synthetic-one';f.app.secretStorage={getSecret:()=>token};f.plugin.accessEvidence=undefined;
  f.plugin.withConnection=lib.ConfluenceFolderSync.prototype.withConnection;f.plugin.previewFreshFolder=lib.ConfluenceFolderSync.prototype.previewFreshFolder;f.plugin.downloadFreshFolder=lib.ConfluenceFolderSync.prototype.downloadFreshFolder;
  const proto=lib.ConfluenceCloud.prototype,originals={};for(const name of ['connect','catalog','page','currentPages','attachments','folderNameProperty'])originals[name]=proto[name];
  let trip=false;proto.connect=async function(){this.spaceId='300';await this.check?.();return {id:'100',title:'Root'};};
  proto.catalog=async function(){await this.check?.();if(trip){trip=false;if(mode==='token')token='synthetic-two';if(mode==='epoch')f.plugin.connectionEpoch++;if(mode==='exclusions')f.data.settings.excludedPaths='Page.md';if(mode==='peer')f.data.connections['22222222-2222-2222-2222-222222222222']={name:'Peer',settings:{...f.lib.connectionSettings(f.data.settings),source:'Fresh'}};}await this.check?.();return f.client.catalog();};
  proto.currentPages=async function(ids){await this.check?.();return f.client.currentPages(ids);};
  proto.page=async function(...args){await this.check?.();return f.client.page(...args);};proto.attachments=async()=>[];proto.folderNameProperty=async()=>null;
  try{const p=await f.plugin.previewFreshFolder('Fresh');trip=true;await assert.rejects(f.plugin.downloadFreshFolder(p,false));assert.equal(f.disk.freshFolderImport,undefined);assert.equal(f.bodies.has('Fresh/Page.md'),false);}finally{Object.assign(proto,originals);}
 }
});

test('empty cloud and physically empty root complete; exclusions and unrelated peer bytes/metadata remain exact',async()=>{
 for(const root of ['absent','empty']){const f=freshFixture(root==='empty'?['Docs','Fresh']:['Docs']);f.data.settings.autoCheck=true;f.data.settings.autoPublish=true;f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh');await lib.startFreshFolder(f.plugin,f.client,p);f.rebind();const result=await lib.resumeFreshFolder(f.plugin,f.client);assert.equal(result.outcome,'complete');assert.ok(f.dirs.has('Fresh'));assert.equal(f.data.settings.autoCheck,false);assert.equal(JSON.parse(f.bodies.get(result.archivePath)).settings.autoCheck,true);}
 const f=freshFixture(['Docs','Peer'],{'Peer/Keep.md':'Peer bytes'});remote(f,'501','page','Included');remote(f,'502','page','Excluded');f.data.settings.excludedPaths='Excluded.md';f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.rebind();f.data.profiles[JSON.stringify([f.config.origin,'999','Peer'])]={pages:{'file:Peer/Keep.md':{id:'900'}},folders:{},imports:{}};const peer=structuredClone(f.data.profiles[JSON.stringify([f.config.origin,'999','Peer'])]);await begin(f);const receipt=await lib.resumeFreshFolder(f.plugin,f.client);assert.equal(receipt.outcome,'complete');assert.equal(f.bodies.has('Fresh/Excluded.md'),false);assert.equal(f.bodies.get('Peer/Keep.md'),'Peer bytes');assert.deepEqual(f.data.profiles[JSON.stringify([f.config.origin,'999','Peer'])],peer);
});

test('baseline before-save failure restores the durable item intent and resumes without duplicate bytes',async()=>{
 const f=freshFixture();remote(f,'501','page','Page');await begin(f);const save=f.plugin.saveData;let fail=true;f.plugin.saveData=async data=>{const e=data.profiles[f.lib.publicationTarget(f.config)]?.pages['file:Fresh/Page.md'];if(fail&&e?.workingCopy&&!e.workingImport){fail=false;throw Error('before baseline apply');}return save(data);};await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client));assert.ok(f.disk.profiles[f.lib.publicationTarget(f.config)].pages['file:Fresh/Page.md'].workingImport);const text=f.bodies.get('Fresh/Page.md');const result=await lib.resumeFreshFolder(f.plugin,f.client);assert.equal(result.outcome,'complete');assert.equal(f.bodies.get('Fresh/Page.md'),text);
});
test('physically partial old moves are metadata-only retirement and peer endpoints remain protected',async()=>{
 const f=freshFixture();await own(f,'Docs/Old.md','501');f.client.records.get('501').title='Renamed';const plan=await f.lib.prepareStructureRecovery(f.app,f.client,f.profile);await assert.rejects(f.lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('journal only');},plan));f.profile.localPathOperation.phase='files';await f.vault.rename(f.vault.getFileByPath('Docs/Old.md'),'Docs/Renamed.md');const text=f.bodies.get('Docs/Renamed.md');f.client.records.get('501').title='Later title';f.syncDisk();const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh');await lib.startFreshFolder(f.plugin,f.client,p);assert.equal(f.bodies.get('Docs/Renamed.md'),text);assert.equal(f.bodies.has('Docs/Old.md'),false);
 const g=freshFixture();remote(g,'501','page','Page');g.data.profiles[JSON.stringify([g.config.origin,'999','Peer'])]={pages:{},folders:{},imports:{},localPathOperation:{plan:{fromSource:'Peer',toSource:'Reserved'}}};g.syncDisk();await assert.rejects(lib.prepareFreshFolder(g.plugin,g.client,'Reserved'));
});

test('malformed local-only folder/root identities cannot be retired into a new owner',async()=>{
 for(const kind of ['folder','root']){const f=freshFixture();remote(f,'501','page','Page');const target=f.lib.publicationTarget(f.config),intent={ticket:'11111111-1111-1111-1111-111111111111',target,path:kind==='root'?'Elsewhere':'Docs/Folder',id:'999',identity:[],nameProofs:[],reuse:false,phase:'prepared'};if(kind==='root')f.profile.workingRootImport=intent;else f.profile.folders['dir:Docs/Folder']={id:'502',title:'Folder',parent:'100',workingFolderImport:intent};f.syncDisk();await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'));assert.equal(f.disk.freshFolderImport,undefined);}
});
test('closing during read, archive and note creation stops at a safe boundary and preserves exact resumable progress',async()=>{
 for(const stage of ['read','archive','note']){const f=freshFixture();remote(f,'501','page','Page');let closed=false;const guard=()=>{if(closed){const error=Error('closed');error.name='AbortError';throw error;}};f.client.check=async()=>guard();f.syncDisk();const catalog=f.client.catalog;
 if(stage==='read'){f.client.catalog=async()=>{closed=true;return catalog();};await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'));assert.equal(f.disk.freshFolderImport,undefined);assert.equal(f.bodies.size,0);continue;}
 const p=await lib.prepareFreshFolder(f.plugin,f.client,'Fresh'),create=f.vault.create;f.vault.create=async(path,text)=>{const file=await create(path,text);if(stage==='archive'&&path.includes('/Mappings/fresh-')||stage==='note'&&path==='Fresh/Page.md')closed=true;return file;};
 if(stage==='archive'){await assert.rejects(lib.startFreshFolder(f.plugin,f.client,p,false,guard));assert.equal(f.data.settings.source,'Docs');assert.equal(f.disk.freshFolderImport.phase,'prepared');}
 else{await lib.startFreshFolder(f.plugin,f.client,p,false,guard);f.rebind();await assert.rejects(lib.resumeFreshFolder(f.plugin,f.client,guard));assert.ok(f.disk.profiles[f.lib.publicationTarget(f.config)].pages['file:Fresh/Page.md'].workingImport);assert.ok(f.bodies.has('Fresh/Page.md'));}
 closed=false;const ticket=f.disk.freshFolderImport.ticket;let result=await lib.resumeFreshFolder(f.plugin,f.client,guard);if(result.handoff){f.rebind();result=await lib.resumeFreshFolder(f.plugin,f.client,guard);}assert.equal(result.ticket,ticket);assert.equal(result.outcome,'complete');}
});

function productionFresh(f) {
 f.app.secretStorage={getSecret:()=> 'synthetic-token'};
 for(const name of ['withConnection','previewFreshFolder','downloadFreshFolder','endFreshFolder','configure','configureAutomaticPublication','saveSetup'])f.plugin[name]=lib.ConfluenceFolderSync.prototype[name];
 const proto=lib.ConfluenceCloud.prototype,old={};
 for(const name of ['connect','catalog','currentPages','page','attachments','folderNameProperty','get'])old[name]=proto[name];
 proto.connect=async function(){this.spaceId='300';await this.check?.();return{id:'100',title:'Root'};};
 proto.catalog=async function(){await this.check?.();return f.client.catalog();};
 proto.currentPages=async function(ids){await this.check?.();return f.client.currentPages(ids);};
 proto.page=async function(...args){await this.check?.();return f.client.page(...args);};
 proto.get=async function(...args){await this.check?.();return f.client.get(...args);};
 proto.attachments=async()=>[];proto.folderNameProperty=async()=>null;
 return ()=>Object.assign(proto,old);
}
function externalPeer(f) {
 const disk=f.disk,id='22222222-2222-2222-2222-222222222222',target=JSON.stringify([f.config.origin,'999','Other']);
 disk.connections[id]={name:'Saved elsewhere',settings:{...f.lib.connectionSettings(f.data.settings),source:'Other',inbox:'Other records'},customReceipt:{kept:true}};
 disk.profiles[target]={pages:{'file:Other/Keep.md':{id:'999'}},folders:{},imports:{}};disk.unrelated={kept:true};f.disk=disk;
 return {disk,id,target};
}
function assertPeer(f,peer) {assert.deepEqual(f.disk.connections[peer.id],peer.disk.connections[peer.id]);assert.deepEqual(f.disk.profiles[peer.target],peer.disk.profiles[peer.target]);assert.deepEqual(f.disk.unrelated,peer.disk.unrelated);}
async function preparedFresh(f) {
 const create=f.vault.create;f.vault.create=async(path,text)=>{if(path.includes('/Mappings/fresh-'))throw Error('archive permission denied');return create(path,text);};
 try{const preview=await f.plugin.previewFreshFolder('Fresh');await assert.rejects(f.plugin.downloadFreshFolder(preview,false));}finally{f.vault.create=create;}
 assert.equal(f.disk.freshFolderImport.phase,'prepared');
}

test('F1 production first fresh read/write detects before-preview, after-preview and just-before-save disk divergence, then re-preview safely preserves peers',async()=>{
 for(const timing of ['before-preview','after-preview','before-save']) {
  const f=freshFixture();remote(f,'501','page','Page');f.syncDisk();const restore=productionFresh(f);let writes=0,peer,preview;
  const save=f.plugin.saveData;f.plugin.saveData=async d=>{writes++;await save(d);};
  try{
   if(timing==='before-preview'){peer=externalPeer(f);await assert.rejects(f.plugin.previewFreshFolder('Fresh'),/Saved connections changed/);}
   else {preview=await f.plugin.previewFreshFolder('Fresh');if(timing==='after-preview')peer=externalPeer(f);else{const persist=f.plugin.persist;let once=true;f.plugin.persist=function(){if(once&&this.data.freshFolderImport){once=false;peer=externalPeer(f);}return persist.call(this);};}await assert.rejects(f.plugin.downloadFreshFolder(preview,false),/Saved connections changed/);}
   assert.equal(writes,0,timing);assert.equal(f.bodies.size,0);assert.equal(f.disk.settings.source,'Docs');assert.ok(f.plugin.persistenceHold);assertPeer(f,peer);
   assert.throws(()=>f.plugin.persist());assert.throws(()=>f.plugin.applyRenames());assert.equal(await f.plugin.configureAutomaticPublication(false),false);assert.equal(writes,0);
   const refreshed=await f.plugin.previewFreshFolder('Fresh');assert.equal(f.plugin.persistenceHold,null);assertPeer(f,peer);assert.equal((await f.plugin.downloadFreshFolder(refreshed,false)).outcome,'complete');assertPeer(f,peer);assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  }finally{restore();}
 }
});
test('F1 legitimate legacy/default normalization and first-install setup establish a known base without rewriting storage in preview',async()=>{
 for(const kind of ['legacy','first-install']) {
  const f=freshFixture();remote(f,'501','page','Page');const restore=productionFresh(f);let writes=0;const save=f.plugin.saveData;f.plugin.saveData=async d=>{writes++;await save(d);};
  try{
   if(kind==='legacy'){
    const legacy={settings:{folderUrl:f.data.settings.folderUrl,source:'Docs',inbox:'Incoming',email:'test@example.com',secretId:'fixture',allowPublish:false,connectionMode:'read-only'},profiles:structuredClone(f.data.profiles),legacyReceipt:{kept:true}};
    f.disk=legacy;for(const key of Object.keys(f.data))delete f.data[key];Object.assign(f.data,lib.loadPluginData(legacy));
   }else{
    f.disk={};for(const key of Object.keys(f.data))delete f.data[key];Object.assign(f.data,lib.loadPluginData({}));await lib.freshValidateBase(f.plugin);assert.equal(writes,0);
    const draft={...f.data.settings,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',source:'Docs',inbox:'Incoming',email:'test@example.com',secretId:'fixture'},verified=await lib.verifySetup(f.app,draft,()=>({connect:async()=>{},get:async()=>({results:[]})}));assert.ok(verified.ok);await f.plugin.saveSetup(draft,verified,JSON.stringify(f.data.settings));
   }
   const before=f.disk,count=writes,preview=await f.plugin.previewFreshFolder('Fresh');assert.equal(writes,count);assert.deepEqual(f.disk,before);assert.equal((await f.plugin.downloadFreshFolder(preview,false)).outcome,'complete');if(kind==='legacy')assert.deepEqual(f.disk.legacyReceipt,{kept:true});
  }finally{restore();}
 }
});
test('F1 fresh-exclusive waits for ordinary queued saves, guards pre-review/finally renames, and stale queued snapshots cannot overwrite refreshed disk',async()=>{
 // A legitimate prior ordinary save is settled before the fresh base is checked.
 {const f=freshFixture();remote(f,'501','page','Page');const restore=productionFresh(f);let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r),save=f.plugin.saveData;f.data.settings.autoMinutes=15;f.plugin.saveData=async d=>{entered();await gate;await save(d);};const saving=f.plugin.persist();await started;let read=false;const catalog=f.client.catalog;f.client.catalog=async()=>{read=true;return catalog();};const preview=f.plugin.previewFreshFolder('Fresh');await Promise.resolve();assert.equal(read,false);release();await saving;assert.ok(await preview);assert.equal(f.disk.settings.autoMinutes,15);restore();}
 for(const timing of ['before-preview','finally']) {
  const f=freshFixture();remote(f,'501','page','Page');f.syncDisk();const restore=productionFresh(f);let peer,writes=0;const save=f.plugin.saveData;f.plugin.saveData=async d=>{writes++;await save(d);};
  try{
   if(timing==='before-preview'){f.plugin.renameEvents.push({oldPath:'Docs/Unowned.md',newPath:'Docs/Other.md'});peer=externalPeer(f);}
   else{const catalog=f.client.catalog;let once=true;f.client.catalog=async()=>{if(once){once=false;peer=externalPeer(f);f.plugin.renameEvents.push({oldPath:'Docs/Unowned.md',newPath:'Docs/Other.md'});}return catalog();};}
   await assert.rejects(f.plugin.previewFreshFolder('Fresh'),/Saved connections changed|Saved download state/);assert.equal(writes,0);assertPeer(f,peer);assert.equal(f.plugin.renameEvents.length,1);assert.equal(f.bodies.size,0);assert.ok(await f.plugin.previewFreshFolder('Fresh'));assertPeer(f,peer);assert.equal(f.plugin.renameEvents.length,0);
  }finally{restore();}
 }
 {const f=freshFixture();f.syncDisk();await lib.freshValidateBase(f.plugin);let release;f.plugin.saving=new Promise(r=>release=r);f.plugin.freshSavingScopes=1;const stale=f.plugin.persist();const peer=externalPeer(f);await assert.rejects(lib.freshValidateBase(f.plugin));await lib.freshReconcile(f.plugin);f.plugin.freshSavingScopes=0;release();await assert.rejects(stale,/Saved connections changed/);assertPeer(f,peer);}
});
test('F1 ordinary non-fresh persistence keeps its existing no-read behavior',async()=>{
 const f=freshFixture();let reads=0;f.plugin.loadData=async()=>{reads++;throw Error('not needed for ordinary persistence');};await f.plugin.persist();assert.equal(reads,0);assert.equal(f.plugin.persistenceHold,undefined);assert.equal(f.disk.freshPersistence,undefined);
});
test('F2 pending prepared/importing settings writers and switches cannot poison immutable proofs; finish/cancel survives restart',async()=>{
 for(const phase of ['prepared','importing'])for(const mode of ['publisher','read-only']) {
  const f=freshFixture();remote(f,'501','page','Page');f.data.settings.connectionMode=mode;f.data.settings.allowPublish=mode==='publisher';f.data.settings.autoCheck=mode==='publisher';f.data.settings.autoPublish=mode==='publisher';f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  const peerId='22222222-2222-2222-2222-222222222222';f.data.connections[peerId]={name:'Peer',settings:{...f.lib.connectionSettings(f.data.settings),source:'Peer',inbox:'Peer records',autoCheck:false,autoPublish:false}};f.syncDisk();const restore=productionFresh(f);
  try{
   if(phase==='prepared')await preparedFresh(f);else{const p=await f.plugin.previewFreshFolder('Fresh');await lib.startFreshFolder(f.plugin,f.client,p);f.rebind();}
   const disk=f.disk;let confirmations=0;f.plugin.confirm=async()=>{confirmations++;return true;};
   assert.equal(await f.plugin.configureAutomaticPublication(mode!=='publisher'),false);assert.equal(confirmations,0);
   const draft={...f.data.settings,email:'changed@example.com'},verified=await lib.verifySetup(f.app,draft,()=>({connect:async()=>{},get:async()=>({results:[]})}));await assert.rejects(f.plugin.saveSetup(draft,verified,JSON.stringify(f.data.settings)),/Finish or resume/);
   for(const key of ['email','source','inbox','secretId','mermaidMode','language'])assert.equal(await f.plugin.configure(key,key==='language'?'ko':'Changed'),false);
   await assert.rejects(f.lib.changeConnection(f.plugin,{kind:'switch',id:peerId},f.lib.connectionContext(f.plugin)),/Finish or resume/);
   await assert.rejects(lib.saveSyncExclusions(f.plugin,'Page.md',null,f.lib.connectionContext(f.plugin)),/Finish or resume/);
   await assert.rejects(f.plugin.configureNoteMermaid?.('Fresh/Page.md','code',f.lib.connectionContext(f.plugin))??lib.ConfluenceFolderSync.prototype.configureNoteMermaid.call(f.plugin,'Fresh/Page.md','code',f.lib.connectionContext(f.plugin)),/Finish or resume/);
   assert.deepEqual(f.disk,disk);assert.deepEqual(f.data.settings,disk.settings);
   // Reload the actual serialized snapshot using the production startup normalizer.
   for(const key of Object.keys(f.data))delete f.data[key];Object.assign(f.data,lib.loadPluginData(disk));f.plugin.confirmedFreshData=structuredClone(disk);f.plugin.freshBaseConfirmed=true;f.plugin.saving=Promise.resolve();f.rebind();const result=await f.plugin.endFreshFolder();assert.equal(result.outcome,phase==='prepared'?'cancelled':'finished-partial');assert.deepEqual(f.disk.connections[peerId],disk.connections[peerId]);assert.equal(f.disk.settings.connectionMode,mode);if(phase==='prepared')assert.equal(f.disk.settings.autoCheck,mode==='publisher');
  }finally{restore();}
 }
});
test('F2 late automatic confirmation, late verified-setup guard and global unknown hold reject before settings mutation',async()=>{
 for(const phase of ['prepared','importing']) {
  const f=freshFixture();remote(f,'501','page','Page');f.data.settings.connectionMode='read-only';f.data.settings.allowPublish=false;f.data.settings.autoCheck=true;f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.syncDisk();const restore=productionFresh(f);let release,entered;const gate=new Promise(r=>release=r),started=new Promise(r=>entered=r);f.plugin.confirm=async()=>{entered();return gate;};
  try{const change=f.plugin.configureAutomaticPublication(true);await started;if(phase==='prepared')await preparedFresh(f);else{const p=await f.plugin.previewFreshFolder('Fresh');await lib.startFreshFolder(f.plugin,f.client,p);f.rebind();}const disk=f.disk;release(true);assert.equal(await change,false);assert.deepEqual(f.disk,disk);assert.equal(f.disk.settings.connectionMode,'read-only');assert.equal((await f.plugin.endFreshFolder()).outcome,phase==='prepared'?'cancelled':'finished-partial');}finally{restore();}
 }
 {const f=freshFixture();const restore=productionFresh(f);f.syncDisk();const draft={...f.data.settings,email:'new@example.com'},verified=await lib.verifySetup(f.app,draft,()=>({connect:async()=>{},get:async()=>({results:[]})}));const before=f.disk;let once=true;await assert.rejects(f.plugin.saveSetup(draft,verified,JSON.stringify(f.data.settings),()=>{if(once){once=false;f.plugin.persistenceHold={before:null,after:null};}}),/Saved download state/);assert.deepEqual(f.disk,before);assert.deepEqual(f.data.settings,before.settings);assert.equal(await f.plugin.configureAutomaticPublication(false),false);restore();}
});
test('F2 malformed/null pending markers remain blockers and A1 malformed peer archive markers never hide active mappings',async()=>{
 for(const marker of [null,{}, {schema:999,phase:'unknown'}]) {
  const f=freshFixture();f.data.freshFolderImport=marker;f.syncDisk();const restore=productionFresh(f);const before=f.disk;
  try{assert.equal(await f.plugin.configureAutomaticPublication(false),false);assert.equal(await f.plugin.configure('email','new@example.com'),false);await assert.rejects(f.plugin.saveSetup({}, {}, JSON.stringify(f.data.settings)),/Finish or resume/);await assert.rejects(f.lib.changeConnection(f.plugin,{kind:'switch',id:'default'},f.lib.connectionContext(f.plugin)),/Finish or resume/);assert.deepEqual(f.disk,before);}finally{restore();}
 }
 const f=freshFixture();remote(f,'501','page','Page');const target=JSON.stringify([f.config.origin,'100','Peer']);f.data.profiles[target]={movedTo:'elsewhere',freshArchive:{ticket:'arbitrary'},pages:{'file:Peer/Page.md':{id:'501'}},folders:{},imports:{}};f.syncDisk();await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Fresh'));assert.equal(f.disk.settings.source,'Docs');assert.ok(f.disk.profiles[target].pages['file:Peer/Page.md']);assert.equal(f.bodies.size,0);
});
test('same current folder Preview download is local-only for missing, empty and recreated folders; explicit pending intent is not intercepted',async()=>{
 for(const mode of ['missing','empty','recreated']){const f=freshFixture(mode==='missing'?[]:['Docs']);f.syncDisk();let calls=0;f.plugin.withConnection=()=>{calls++;throw Error('network must not run');};const before=JSON.stringify(f.data),dirs=[...f.dirs];const result=await lib.ConfluenceFolderSync.prototype.previewFreshFolder.call(f.plugin,'Docs');assert.equal(result.sameSource,true);assert.equal(calls,0);assert.equal(JSON.stringify(f.data),before);assert.deepEqual([...f.dirs],dirs);}
 const f=freshFixture();await begin(f);let calls=0;f.plugin.withConnection=()=>{calls++;return Promise.resolve({resumed:true});};assert.deepEqual(await lib.ConfluenceFolderSync.prototype.previewFreshFolder.call(f.plugin,f.plugin.data.settings.source),{resumed:true});assert.equal(calls,1);
});
test('same-folder local preflight rejects pending operations and stale callers without any connection call',async()=>{
 for(const mode of ['root-change','cleanup','stale','hold']){const f=freshFixture();let calls=0;f.plugin.withConnection=()=>{calls++;return Promise.resolve();};if(mode==='root-change')f.profile.localPathOperation={};if(mode==='cleanup')f.profile.localFolderCleanup={};if(mode==='hold')f.plugin.persistenceHold={};const options=mode==='stale'?{check:()=>{throw Error('stale modal');}}:{};await assert.rejects(lib.ConfluenceFolderSync.prototype.previewFreshFolder.call(f.plugin,'Docs',options));assert.equal(calls,0);}
});
