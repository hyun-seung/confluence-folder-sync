const test = require('node:test');
const assert = require('node:assert/strict');
const {freshFixture,remote,own,lib} = require('./fresh-folder-fixture.cjs');
const check=()=>{};
async function setup() {
  const f=freshFixture();
  Object.assign(f.data.settings,{downloadOnly:true,allowPublish:false});
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();
  await own(f,'Docs/A.md','101');
  f.profile.imports['101']={path:'Elsewhere/A.md',version:1,title:'A',parent:'100',remoteAttachments:[]};
  remote(f,'101','page','A','100','<p>Updated</p>');
  f.client.records.get('101').version.number++;
  f.plugin.recordBackup=lib.ConfluenceFolderSync.prototype.recordBackup;
  f.trash=[];
  f.vault.trash=async (file,system)=>{
    assert.equal(system,false);
    f.trash.push(file.path);
    for(const paths of [f.dirs,f.bodies]) for(const path of [...paths.keys()])
      if(path===file.path||path.startsWith(file.path+'/'))paths.delete(path);
  };
  f.syncDisk();
  f.reset=options=>f.plugin.exclusive(()=>lib.runRebuild(f.plugin,f.client,{check,confirm:async()=>true,...options}),{fresh:true});
  f.latest=confirm=>f.plugin.exclusive(()=>lib.syncDownloadOnly(f.plugin,{client:f.client,profile:f.profile,save:f.save},{check,confirm}),{fresh:true});
  return f;
}
async function standardConnection() {
  const f=await setup();
  Object.assign(f.data.settings,{downloadOnly:false,allowPublish:true,autoCheck:true,autoPublish:true});
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  f.client.readOnly=true;
  return f;
}
test('standard reset uses read-only access and preserves publication settings and local edits',async()=>{
  const f=await standardConnection(),settings=structuredClone(f.data.settings);
  f.bodies.set('Docs/A.md','Local draft');
  const result=await f.reset();
  assert.equal(f.bodies.get(result.kept+'/A.md'),'Local draft');
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  const saved=await f.plugin.loadData();
  assert.deepEqual(saved.settings,settings);
  assert.deepEqual(saved.connections.default.settings,f.lib.connectionSettings(settings));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('standard reset refuses a writable client before approval',async()=>{
  const f=await standardConnection();
  f.client.readOnly=false;
  await assert.rejects(f.reset({confirm:()=>assert.fail('unexpected approval')}),/could not be verified/);
  assert.equal(f.data.folderRebuild,undefined);
  assert.equal(f.events.length,0);
});
for (const restore of [true,false]) test('standard reset survives restart and supports '+(restore?'offline restore':'resume'),async()=>{
  const f=await standardConnection(),rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);throw Error('lost response');};
  await assert.rejects(f.reset(),/lost response/);
  f.vault.rename=rename;
  f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
  const saved=f.plugin.data;
  assert.equal(saved.folderRebuild.downloadOnly,false);
  saved.settings.downloadOnly=true;
  await assert.rejects(f.reset(),/could not be verified/);
  saved.settings.downloadOnly=false;
  assert.equal(f.events.length,1);
  if (restore) {
    f.client.get=async()=>assert.fail('unexpected remote read');
    await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
    assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
  } else {
    await f.reset({confirm:()=>assert.fail('unexpected second approval')});
    assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  }
  assert.equal(saved.folderRebuild,undefined);
  assert.equal(saved.settings.downloadOnly,false);
});
test('reset defaults to no retained previous folder and installs verified links at the original path',async()=>{
  const f=await setup();
  remote(f,'102','folder','Part');
  remote(f,'103','page','B','102');
  const result=await f.reset({confirm:async plan=>{assert.equal(plan.keepBackup,false);return true;}});
  assert.deepEqual(result,{count:2});
  assert.equal(f.trash.filter(path=>path.endsWith('/A.md')).length,1);
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  assert.match(f.bodies.get('Docs/Part/B.md'),/Remote text/);
  const next=f.data.profiles[f.lib.publicationTarget(f.config)];
  assert.equal(next.pages['file:Docs/A.md'].id,'101');
  assert.equal(next.pages['file:Docs/Part/B.md'].id,'103');
  assert.deepEqual(next.imports,f.profile.imports);
  assert.equal(f.data.folderRebuild,undefined);
  assert.equal((await f.plugin.loadData()).folderRebuild,undefined);
});
test('keep previous folder is an explicit per-reset choice',async()=>{
  const f=await setup();
  const result=await f.reset({keepBackup:true});
  assert.equal(f.bodies.get(result.kept+'/A.md'),'Base\n');
  assert.equal(f.trash.length,0);
  assert.equal(f.data.settings.keepBackup,undefined);
});
test('unpublished edits, unknown IDs and personal files survive with backup off',async()=>{
  const f=await setup();
  await own(f,'Docs/Missing.md','110'); f.client.records.delete('110');
  await own(f,'Docs/Edited.md','111');
  f.bodies.set('Docs/Edited.md','My notes');
  f.bodies.set('Docs/Private.txt','Private');
  f.syncDisk();
  const result=await f.reset();
  assert.equal(f.bodies.get(result.kept+'/Edited.md'),'My notes');
  assert.equal(f.bodies.get(result.kept+'/Private.txt'),'Private');
  assert.equal(f.bodies.get(result.kept+'/Missing.md'),'Base\n');
  assert.deepEqual(f.trash,[result.kept+'/A.md']);
});
test('incremental updates require consent and a verified copy for locally edited notes',async()=>{
  const f=await setup();
  f.bodies.set('Docs/A.md','Mine');
  assert.equal((await f.latest(async()=>false)).remaining,1);
  assert.equal(f.bodies.get('Docs/A.md'),'Mine');
  const result=await f.latest(async edits=>edits.length===1);
  assert.equal(result.remaining,0);
  assert.equal(f.bodies.get(f.plugin.data.backups[0].backup),'Mine');
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
});
test('incremental update never writes unchanged documents',async()=>{
  const f=await setup();
  assert.equal((await f.latest()).imported,1);
  f.vault.process=()=>assert.fail('unchanged write');
  assert.equal((await f.latest()).imported,0);
  assert.equal(f.plugin.data.backups.length,0);
});
test('routine same-ID move plus remote update needs no per-document approval',async()=>{
  const f=await setup();
  f.client.records.get('101').title='New';
  f.config.verifySyncRecoveryPersistence=async next=>assert.deepEqual((await f.plugin.loadData()).profiles[f.lib.publicationTarget(f.config)],next);
  const result=await f.latest(()=>assert.fail('unnecessary prompt'));
  assert.equal(result.remaining,0);
  assert.equal(result.locations,1);
  assert.equal(f.profile.pages['file:Docs/New.md'].id,'101');
  assert.equal(f.bodies.get('Docs/New.md'),'Updated\n');
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
for (const lost of [1,2]) for (const restore of [true,false])
test('lost rename '+lost+' after restart, '+(restore?'offline restore':'resume'),async()=>{
  const f=await setup(),rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);if (f.events.length===lost) throw Error('response lost');};
  await assert.rejects(f.reset(),/response lost/);
  assert.equal(f.trash.length,0);
  f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
  f.vault.rename=rename;
  if (restore) {
    if (lost===1) f.bodies.set(f.plugin.data.folderRebuild.destination+'/Changed.txt','Keep me');
    f.client.get=async()=>assert.fail('offline restore attempted remote read');
    await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
    assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
    assert.equal(f.trash.length,0);
  } else {
    await f.reset();
    assert.equal(f.events.length,2);
    assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  }
  assert.equal(f.plugin.data.folderRebuild,undefined);
});
test('an edit after staging blocks replacement and can be kept by cancelling',async()=>{
  const f=await setup(),save=f.plugin.saveData;
  f.plugin.saveData=async value=>{await save(value);if(value.folderRebuild?.phase==='ready') f.bodies.set('Docs/A.md','Late edit');};
  await assert.rejects(f.reset());
  await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
  assert.equal(f.bodies.get('Docs/A.md'),'Late edit');
  assert.equal(f.data.folderRebuild,undefined);
  assert.deepEqual(f.events,[]);
});
test('lost save response is reconciled and does not repeat a download or cleanup',async()=>{
  const f=await setup(),save=f.plugin.saveData;
  f.plugin.saveData=async value=>{await save(value);throw Error('save reply lost');};
  const result=await f.reset();
  assert.equal(result.count,1);assert.equal(f.events.length,2);
  assert.equal(f.trash.filter(path=>path.endsWith('/A.md')).length,1);
});
test('cancelled or empty reset does not move or discard any original file',async()=>{
  const f=await setup();
  await f.reset({confirm:()=>false});
  f.client.records.clear();
  await assert.rejects(f.reset(),/No documents/);
  assert.deepEqual(f.events,[]); assert.deepEqual(f.trash,[]);
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
});
test('download-only connection disables automatic publication and rejects remote mutation before transport',async()=>{
  const f=await setup();
  const settings=f.lib.connectionSettings({...f.data.settings,autoPublish:true,autoCheck:true,allowPublish:true});
  assert.equal(settings.autoCheck,false);assert.equal(settings.autoPublish,false);assert.equal(settings.allowPublish,false);
  let sent=0;
  const client=new lib.ConfluenceCloud(f.config,'synthetic',async()=>{sent++;});
  await assert.rejects(client.trash('page','101'),/read-only/);
  assert.equal(sent,0);
});
test('a local-only edit cannot be overwritten when a restore copy is corrupted',async()=>{
  const f=await setup(),create=f.vault.create;
  remote(f,'101','page','A','100','<p>Base</p>');
  f.bodies.set('Docs/A.md','Local text');
  f.vault.create=(path,text)=>create(path,path.includes('/Backups/')?'Changed restore copy':text);
  await assert.rejects(f.latest(async()=>true),/restore copy/);
  assert.equal(f.bodies.get('Docs/A.md'),'Local text');
});
test('changed remote after interrupted install stops commit, allowing offline recovery',async()=>{
  const f=await setup(),rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);if(f.events.length===2)f.client.records.get('101').version.number++;};
  await assert.rejects(f.reset());
  assert.equal(f.trash.length,0);
  f.vault.rename=rename;
  await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
});
test('a late unindexed file is never moved to trash with the whole folder',async()=>{
  const f=await setup(),trash=f.vault.trash;
  f.vault.trash=async(file,system)=>{
    assert.ok(file.path.endsWith('/A.md'));
    f.bodies.set(file.path.replace('A.md','.late'),'Unrelated');
    await trash(file,system);
  };
  const result=await f.reset();
  assert.equal(f.bodies.get(result.cleanupPending+'/.late'),'Unrelated');
  assert.equal(f.trash.length,1);
});
test('reset is rejected when another saved connection owns the path',async()=>{
  const f=await setup();
  f.data.connections[crypto.randomUUID()]={name:'Peer',settings:{...f.data.connections.default.settings,source:'Docs/Peer'}};
  f.syncDisk();
  await assert.rejects(f.reset());
  assert.deepEqual(f.events,[]);
  assert.deepEqual(f.trash,[]);
});
test('a background reset ignores activity in unrelated notes while guarding the working tree',async()=>{
  const f=await setup();
  let revision=0;
  f.dirs.add('Personal');
  f.bodies.set('Personal/Journal.md','Draft');
  const view={file:f.vault.getFileByPath('Personal/Journal.md'),editor:{getValue:()=>String(++revision)}};
  f.app.workspace.getLeavesOfType=()=>[{view}];
  const result=await f.reset();
  assert.deepEqual(result,{count:1});
  assert.equal(f.bodies.get('Personal/Journal.md'),'Draft');
  assert.equal(revision,0);
});
test('an unsaved edit in the working tree prevents a reset',async()=>{
  const f=await setup();
  const view={file:f.vault.getFileByPath('Docs/A.md'),editor:{getValue:()=> 'Unsaved edit'}};
  f.app.workspace.getLeavesOfType=()=>[{view}];
  await assert.rejects(f.reset(),/editor/i);
  assert.deepEqual(f.events,[]);
  assert.deepEqual(f.trash,[]);
});

// Interrupt the real location writer rather than fabricating a finished plan.
async function interruptedLocation({moved=false,downloadOnly=true}={}) {
  const f=await setup();
  f.data.settings.downloadOnly=downloadOnly;
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  f.client.readOnly=true;
  f.client.records.get('101').title='New';
  const target=f.lib.publicationTarget(f.config), rename=f.vault.rename;
  f.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual((await f.plugin.loadData()).profiles[target],expected);
  f.vault.rename=async(...args)=>{
    if(moved)await rename(...args);
    throw Object.assign(Error('Cancelled location change'),{name:'AbortError'});
  };
  try {
    await assert.rejects(f.plugin.exclusive(async()=>{
      const plan=await lib.prepareSyncRecovery(f.app,f.client,f.profile);
      await lib.applySyncRecovery(f.app,f.client,f.profile,f.save,plan,['file:Docs/A.md']);
    },{fresh:true}),/Cancelled location change/);
  } finally {f.vault.rename=rename;}
  const recovery=structuredClone(f.profile.syncRecovery);
  assert.equal(recovery.actions.find(row=>row.kind==='move').state,'started');
  const replace=options=>f.reset({recoveryTicket:recovery.ticket,...options});
  return {f,recovery,target,replace};
}
for(const moved of [false,true]) for(const downloadOnly of [true,false])
test('reset replaces an interrupted location change without replay, moved='+moved+' downloadOnly='+downloadOnly,async()=>{
  const {f,recovery,target,replace}=await interruptedLocation({moved,downloadOnly});
  const previousPath=moved?'Docs/New.md':'Docs/A.md';
  f.bodies.set(previousPath,'Unpublished PC edit');
  f.bodies.set('Docs/Private.txt','Keep me');
  f.client.records.get('101').title='Current';
  const result=await replace();
  assert.equal(result.count,1);
  assert.equal(f.bodies.get(result.kept+previousPath.slice(4)),'Unpublished PC edit');
  assert.equal(f.bodies.get(result.kept+'/Private.txt'),'Keep me');
  assert.match(f.bodies.get('Docs/Current.md'),/Updated/);
  const disk=await f.plugin.loadData();
  assert.equal(disk.profiles[target].pages['file:Docs/Current.md'].id,'101');
  assert.equal(disk.profiles[target].syncRecovery,undefined);
  assert.equal(disk.folderRebuild,undefined);
  assert.equal(disk.settings.downloadOnly,downloadOnly);
  assert.equal(f.events.length,moved?3:2);
  assert.ok(f.bodies.has(recovery.backup.path));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('a declined reset preserves the interrupted location change and every file',async()=>{
  const {f,recovery,replace}=await interruptedLocation({moved:true});
  const before=structuredClone([...f.bodies]),saved=await f.plugin.loadData();
  const result=await replace({confirm:async plan=>{assert.equal(plan.recoveryTicket,recovery.ticket);return false;}});
  assert.equal(result,null);
  assert.deepEqual(f.data.profiles,saved.profiles);
  assert.deepEqual(await f.plugin.loadData(),saved);
  assert.deepEqual([...f.bodies],before);
  assert.equal(f.events.length,1);
});
for (const kind of ['wrong ticket','changed backup','changed profile','unrelated pending operation','writable client']) {
  test('recovery reset refuses '+kind+' before changing files',async()=>{
    const {f,recovery,replace}=await interruptedLocation();
    const options={};
    if (kind==='wrong ticket') options.recoveryTicket=crypto.randomUUID();
    if (kind==='changed backup') f.bodies.set(recovery.backup.path,'tampered');
    if (kind==='changed profile') f.profile.pages['file:Docs/A.md'].id='900';
    if (kind==='unrelated pending operation') f.profile.remoteTrash={};
    if (kind==='writable client') f.client.readOnly=false;
    f.syncDisk();
    const before=structuredClone([...f.bodies]);
    await assert.rejects(replace(options));
    assert.deepEqual([...f.bodies],before);
    assert.deepEqual(f.profile.syncRecovery,recovery);
    assert.deepEqual(f.events,[]);
  });
}
for (const restore of [false,true]) test('interrupted replacement after restart supports '+(restore?'offline restore':'resume')+' of a legacy connection',async()=>{
  const {f,recovery,replace,target}=await interruptedLocation({moved:true,downloadOnly:false});
  const rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);throw Error('Reply lost');};
  await assert.rejects(replace(),/Reply lost/);
  f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
  f.rebind();
  f.vault.rename=rename;
  assert.equal(f.plugin.data.folderRebuild.recoveryTicket,recovery.ticket);
  assert.deepEqual(f.plugin.data.profiles[target].syncRecovery,recovery);
  if (restore) {
    f.client.get=()=>assert.fail('no remote reads');
    await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
    assert.equal(f.bodies.get('Docs/New.md'),'Base\n');
    assert.deepEqual(f.plugin.data.profiles[target].syncRecovery,recovery);
  } else {
    await replace({confirm:()=>assert.fail('already approved')});
    assert.match(f.bodies.get('Docs/New.md'),/Updated/);
    assert.equal(f.plugin.data.profiles[target].syncRecovery,undefined);
  }
  assert.equal(f.plugin.data.folderRebuild,undefined);
});
test('a rename queued for the cancelled tree cannot rekey the verified replacement',async()=>{
  const {f,replace,target}=await interruptedLocation({moved:true});
  f.bodies.set('Docs/My draft.md',f.bodies.get('Docs/New.md'));
  f.bodies.delete('Docs/New.md');
  f.plugin.renameEvents.push({oldPath:'Docs/New.md',newPath:'Docs/My draft.md'});
  const result=await replace();
  assert.equal(f.bodies.get(result.kept+'/My draft.md'),'Base\n');
  assert.equal(f.plugin.data.profiles[target].pages['file:Docs/New.md']?.id,'101');
  assert.equal(f.plugin.renameEvents.length,0);
});
test('a lost final readback preserves the new mappings when rename processing resumes',async()=>{
  const {f,target,replace}=await interruptedLocation({moved:true});
  f.plugin.renameEvents.push({oldPath:'Docs/New.md',newPath:'Docs/Old draft.md'});
  const load=f.plugin.loadData, save=f.plugin.saveData;
  let lose=false;
  f.plugin.saveData=async data=>{
    await save(data);
    if(!data.folderRebuild&&!data.profiles[target].syncRecovery)lose=true;
  };
  f.plugin.loadData=async()=>{if(lose){lose=false;throw Error('Unreadable');}return load();};
  await assert.rejects(replace(),/could not be confirmed/);
  assert.ok(f.plugin.persistenceHold);
  f.plugin.saveData=save;
  await lib.freshReconcile(f.plugin);
  await f.plugin.applyRenames();
  assert.equal(f.plugin.data.profiles[target].pages['file:Docs/New.md']?.id,'101');
  assert.equal(f.plugin.data.profiles[target].syncRecovery,undefined);
  assert.deepEqual(f.trash,[]);
});
