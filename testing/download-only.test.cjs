const test = require('node:test');
const assert = require('node:assert/strict');
const {freshFixture,remote,own,metadata,lib} = require('./fresh-folder-fixture.cjs');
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
test('reset keeps an approved local filename only for the same page ID and published title',async()=>{
  const f=await standardConnection();
  const entry=f.profile.pages['file:Docs/A.md'];
  entry.localName='A';entry.title='Alpha A';
  f.client.records.get('101').title=entry.title;
  f.syncDisk();
  await f.reset();
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  assert.equal(f.bodies.has('Docs/Alpha A.md'),false);
  const profile=Object.values(f.data.profiles).find(p=>p.pages['file:Docs/A.md']);
  assert.equal(profile.pages['file:Docs/A.md'].localName,'A');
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

for (const name of ['renamedFrom','structureMove','creating','pending','authoritative','uploadIntents','trashPending','workingImport','unknownJournal']) {
  test('reset archives '+name+' without replay or discarding the affected note', async()=>{
    const f=await standardConnection(), target=f.lib.publicationTarget(f.config);
    const entry=f.profile.pages['file:Docs/A.md'];
    entry[name]=name==='renamedFrom'?'Docs/Old.md':{state:'unknown'};
    if (name==='creating') delete entry.id;
    f.syncDisk();
    const before=structuredClone(f.profile);
    let ticket;
    const result=await f.reset({confirm:async(plan,items)=>{
      assert.equal(plan.retirePending,true);
      assert.ok(items.some(row=>row.path==='/A.md'));
      assert.deepEqual(f.profile,before);
      ticket=plan.ticket;
      return true;
    }});
    const backup=JSON.parse(f.bodies.get(f.config.inbox+'/Mappings/'+ticket+'.json'));
    assert.deepEqual(backup.profile,before);
    assert.equal(f.bodies.get(result.kept+'/A.md'),'Base\n');
    assert.match(f.bodies.get('Docs/A.md'),/Updated/);
    const saved=await f.plugin.loadData();
    assert.equal(saved.settings.autoPublish,false);
    assert.equal(saved.connections.default.settings.autoPublish,false);
    assert.equal(saved.profiles[target].pages['file:Docs/A.md'][name],undefined);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  });
}

for (const name of ['renameConflicts','localFolderCleanup','remoteTrash','localPathOperation','remoteLinkReleasePending','pageOrder','linkRepair','folderNameOperation','reconnect','workingRootImport','unknownTask']) {
  test('same-path reset replaces stale '+name+' only after confirmation and verification',async()=>{
    const f=await setup(),target=f.lib.publicationTarget(f.config);
    f.profile[name]=name==='renameConflicts'?[]:{state:'interrupted'};
    f.syncDisk();
    const before=structuredClone(await f.plugin.loadData());
    await f.reset({confirm:async()=>false});
    assert.deepEqual(await f.plugin.loadData(),before);
    assert.equal(f.events.length,0);
    assert.equal((await f.reset()).count,1);
    assert.equal(f.data.profiles[target][name],undefined);
    assert.deepEqual(f.data.profiles[target].imports,before.profiles[target].imports);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  });
}

test('explicit start over ignores a missing old move backup but still checks its own backup before swapping',async()=>{
  const {f,recovery,replace,target}=await interruptedLocation();
  f.bodies.delete(recovery.backup.path);
  const original=f.plugin.saveData;
  f.plugin.saveData=async data=>{
    await original(data);
    if(data.folderRebuild?.phase==='ready')f.bodies.set(data.folderRebuild.backup.path,'changed');
  };
  await assert.rejects(replace({startOver:true}),/could not be verified/);
  assert.equal(f.data.folderRebuild.phase,'ready');
  assert.equal(f.events.length,0);
  assert.equal(f.data.profiles[target].syncRecovery.ticket,recovery.ticket);
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
});

test('stopped remote operation is retained through a lost switch response, offline restore or final commit',async()=>{
  for(const restore of [true,false]){
    const f=await standardConnection(),target=f.lib.publicationTarget(f.config),rename=f.vault.rename;
    f.profile.remoteTrash={rows:[{state:'unknown',id:'101'}]};
    f.syncDisk();
    f.vault.rename=async(...args)=>{await rename(...args);throw Error('reply lost');};
    await assert.rejects(f.reset(),/reply lost/);
    f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
    assert.deepEqual(f.plugin.data.profiles[target].remoteTrash,f.profile.remoteTrash);
    f.vault.rename=rename;
    if(restore)await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true,rebuild:true});
    else await f.reset({confirm:()=>assert.fail('unexpected second approval')});
    const saved=await f.plugin.loadData();
    assert.equal(saved.folderRebuild,undefined);
    assert.equal(saved.settings.autoPublish,restore);
    assert.deepEqual(saved.profiles[target].remoteTrash,restore?f.profile.remoteTrash:undefined);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  }
});

test('only a read-only reset can skip active connection locks and it never skips peer cleanup',async t=>{
  const f=await standardConnection();
  f.app.secretStorage={getSecret:()=> 'synthetic'};
  t.mock.method(lib.ConfluenceCloud.prototype,'connect',async()=>({id:'100'}));
  const open=options=>lib.ConfluenceFolderSync.prototype.withConnection.call(f.plugin,({client})=>client.readOnly,options);
  const reset={rebuild:true,readOnly:true,fresh:true,ephemeralProfile:true};
  for(const key of ['pageOrder','remoteTrash','syncRecovery','remoteLinkReleasePending','localFolderCleanup']){
    f.profile[key]={};f.syncDisk();
    await assert.rejects(open({...reset,rebuild:false}),/order|cleanup|link release|location changes/i);
    await assert.rejects(open({...reset,readOnly:false}),/order|cleanup|link release|location changes/i);
    assert.equal(await open(reset),true);
    delete f.profile[key];
  }
  f.data.profiles.peer={localFolderCleanup:{}};
  f.syncDisk();
  await assert.rejects(open(reset),/cleanup/i);
});

test('a duplicate old page ID cannot authorize trash, and a stale snapshot intent stays in the archive',async()=>{
  const f=await setup(),target=f.lib.publicationTarget(f.config);
  f.profile.pages['file:Docs/Duplicate.md']=structuredClone(f.profile.pages['file:Docs/A.md']);
  f.profile.imports['101'].pending={};
  f.syncDisk();
  const result=await f.reset();
  assert.equal(f.bodies.get(result.kept+'/A.md'),'Base\n');
  assert.deepEqual(f.data.profiles[target].imports,{});
  assert.equal(f.trash.length,0);
});

test('a reset cannot reuse approval when the interrupted publication changes',async()=>{
  const f=await standardConnection();
  f.profile.pages['file:Docs/A.md'].pending={version:2};
  f.syncDisk();
  await assert.rejects(f.reset({confirm:async()=>{
    f.profile.pages['file:Docs/A.md'].pending.version=3;
    return true;
  }}),/could not be verified/);
  assert.equal(f.events.length,0);
  assert.equal(f.data.folderRebuild,undefined);
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
});

function renamedTree(f) {
  remote(f,'110','folder','Original');
  const property=metadata(f,'110','Original');
  remote(f,'201','page','Report','110');
  f.client.records.get('110').title='새 이름';
  return property;
}

// Use the same active/retired lookup as the running plugin. A reset grants
// proof for the original parent, never for the next upload destination.
async function renamedDownload(kind='recovered', second=false) {
  const f=await standardConnection(), original='Docs/01. Old', destination='Docs/New';
  remote(f,'110','folder','01. Old');
  remote(f,'201','page','Report','110');
  if(second) remote(f,'202','page','Sibling','110');
  const property=kind==='plain'?null:metadata(f,'110','01. Old');
  if(kind==='recovered') property.value.remoteTitle='Earlier name';
  if(kind==='foreign') property.value.rootId='999';
  await f.reset();
  f.rebind();
  const target=f.lib.publicationTarget(f.config), profile=f.data.profiles[target];
  const rename=async(oldPath,newPath)=>{
    await f.vault.rename(f.vault.getFolderByPath(oldPath),newPath);
    f.plugin.renameEvents.push({oldPath,newPath});
    await f.plugin.applyRenames();
  };
  const review=async()=>{
    f.client.readOnly=true;
    return f.lib.prepareSyncChanges(f.app,f.client,profile,check,undefined,{incomingOnly:lib.usesCurrentFolderTitles(profile)});
  };
  const upload=async(plan,keys)=>{
    f.client.readOnly=lib.usesCurrentFolderTitles(profile);
    return f.lib.applySyncChanges(f.app,f.client,profile,f.save,plan,'Outgoing',keys,check);
  };
  await rename(original,destination);
  return {...f,original,destination,profile,property,rename,review,upload};
}
for (const kind of ['plain','valid','recovered','legacy']) test('ordinary sync preserves downloaded pages across folder rename, '+kind,async()=>{
  const f=await renamedDownload(kind==='legacy'?'recovered':kind,true);
  if(kind==='legacy') delete f.profile.retiredFolders['dir:'+f.original].movedTo;
  const plan=await f.review(),groups=lib.folderMoveGroups(plan.rows);
  assert.equal(plan.rows.filter(row=>row.group==='Conflict').length,0);
  assert.equal(groups.length,1);
  const rows=groups[0].rows;
  assert.deepEqual(rows.map(row=>row.id),['201','202']);
  assert.ok(rows.every(row=>!row.outgoing.content));
  assert.equal(lib.visibleSyncRows(plan,'Outgoing','01. Old').length,2);
  assert.match(lib.folderMoveSummary(rows,lib.translate.bind(null,'ko')),/01\. Old → Docs\/New · 문서 2개/);
  const before=structuredClone(f.client.records.get('201'));
  assert.equal(await f.upload(plan,rows.map(row=>row.key)),2);
  const folder=f.profile.folders['dir:'+f.destination];
  assert.notEqual(folder.id,'110');
  assert.equal(f.client.records.get('201').parentId,folder.id);
  assert.equal(f.client.records.get('202').parentId,folder.id);
  assert.deepEqual(f.client.records.get('201').body,before.body);
  assert.equal(f.client.records.get('110').status,'current');
  assert.equal(f.client.stats.creates,1);
  assert.equal(f.client.stats.uploads,0);
  assert.ok((await f.review()).rows.every(row=>row.group==='Unchanged'));
  assert.equal((await lib.structureReview(f.app,f.client,f.profile)).cleanup[0].status,'Trash');
  await assert.rejects(f.upload(plan,rows.map(row=>row.key)));
  assert.equal(f.client.stats.updates,2);
});
test('partial folder upload leaves only remaining pages, protects newly arrived children and edits',async()=>{
  const f=await renamedDownload('recovered',true);
  const path=f.destination+'/Report.md';
  f.bodies.set(path,f.bodies.get(path)+'\nLocal draft');
  const review=await f.review();
  assert.match(lib.folderMoveSummary(review.rows,lib.translate.bind(null,'ko')),/1개는 본문도/);
  await f.upload(review,['page:201']);
  remote(f,'205','page','Other update','110');
  const remaining=await f.review();
  assert.deepEqual(remaining.rows.filter(row=>row.group==='Outgoing').map(row=>row.id),['202']);
  assert.equal(remaining.rows.find(row=>row.id==='205').group,'Conflict');
  assert.equal((await lib.structureReview(f.app,f.client,f.profile)).cleanup[0].status,'Conflict');
  assert.match(f.bodies.get(path),/Local draft/);
  assert.match(f.client.records.get('201').body.storage.value,/Local draft/);
  await f.upload(remaining,['page:202']);
  assert.equal(f.client.stats.creates,1);
  assert.equal(f.client.records.get('205').parentId,'110');
});
test('return after a partial upload only moves published pages back and keeps drafts',async()=>{
  const f=await renamedDownload('recovered',true);
  await f.upload(await f.review(),['page:201']);
  const draft=f.bodies.get(f.destination+'/Sibling.md')+'\nLocal edit';
  f.bodies.set(f.destination+'/Sibling.md',draft);
  await f.rename(f.destination,f.original);
  const plan=await f.review();
  assert.deepEqual(plan.rows.filter(row=>row.group==='Conflict'),[]);
  assert.deepEqual(lib.folderMoveGroups(plan.rows).flatMap(move=>move.rows.map(row=>row.id)),['201']);
  assert.equal(f.profile.pages['file:'+f.original+'/Sibling.md'].renamedFrom,undefined);
  await f.upload(plan,['page:201']);
  assert.equal(f.client.records.get('201').parentId,'110');
  assert.equal(f.client.records.get('202').version.number,1);
  assert.equal(f.bodies.get(f.original+'/Sibling.md'),draft);
  assert.deepEqual(f.client.stats,{creates:1,updates:2,uploads:0});
  assert.deepEqual((await f.review()).rows.filter(row=>row.group!=='Unchanged').map(row=>row.id),['202']);
});
test('a lost folder move response is reconciled without a second update or folder',async()=>{
  const f=await renamedDownload(),update=f.client.update;
  f.client.update=async(...args)=>{await update(...args);throw Error('lost response');};
  await assert.rejects(f.upload(await f.review(),['page:201']),/lost response/);
  f.client.update=update;
  const persisted=await f.plugin.loadData();
  const target=f.lib.publicationTarget(f.config);
  assert.ok(persisted.profiles[target].pages['file:'+f.destination+'/Report.md'].pending);
  Object.assign(f.profile,persisted.profiles[target]);
  await f.upload(await f.review(),['page:201']);
  assert.deepEqual(f.client.stats,{creates:1,updates:1,uploads:0});
  assert.ok((await f.review()).rows.every(row=>row.group==='Unchanged'));
});
test('another PC follows a published folder move by page ID while keeping its edits',async()=>{
  const first=await renamedDownload(),second=await renamedDownload();
  await second.rename(second.destination,second.original);
  const from=second.original+'/Report.md',to=second.destination+'/Report.md';
  const draft=second.bodies.get(from)+'\nIndependent edit';
  second.bodies.set(from,draft);
  const target=second.lib.publicationTarget(second.config);
  second.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual((await second.plugin.loadData()).profiles[target],expected);
  await first.upload(await first.review(),['page:201']);
  for(const [id,row] of first.client.records) second.client.records.set(id,structuredClone(row));
  for(const [id,row] of first.client.properties) second.client.properties.set(id,structuredClone(row));
  const review=await second.review();
  const move=review.recovery.rows.find(row=>row.id==='201');
  assert.ok(move.selectable && move.localEdits);
  assert.equal(move.from,from);
  assert.equal(move.to,to);
  await lib.applySyncRecovery(second.app,second.client,second.profile,second.save,review.recovery,[move.key]);
  assert.equal(second.bodies.get(to),draft);
  assert.equal(second.profile.pages['file:'+to].id,'201');
  assert.deepEqual(second.client.stats,{creates:0,updates:0,uploads:0});
});
test('an alias change after upload blocks cleanup of the previous folder',async()=>{
  const f=await renamedDownload();
  await f.upload(await f.review(),['page:201']);
  f.property.version.number++;
  const cleanup=await lib.structureReview(f.app,f.client,f.profile);
  assert.equal(cleanup.cleanup[0].status,'Conflict');
  assert.equal(f.client.records.get('110').status,'current');
});
for(const kind of ['recovered','foreign','legacy']) test('rename twice and undo before upload restores original proof, '+kind,async()=>{
  const f=await renamedDownload(kind==='legacy'?'recovered':kind);
  if(kind==='legacy')delete f.profile.retiredFolders['dir:'+f.original].movedTo;
  if(kind==='foreign'){
    const review=await f.review();
    assert.match(review.rows.find(row=>row.id==='201').reason,/Use Check changes/);
    await assert.rejects(f.upload(review,['page:201']));
  }
  await f.rename(f.destination,'Docs/Another');
  await f.rename('Docs/Another',f.original);
  assert.ok(f.profile.folders['dir:'+f.original].recoveredName);
  assert.ok((await f.review()).rows.every(row=>row.group==='Unchanged'));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
for(const change of ['property','title','parent','page','peer','denied','missing','path']) test('folder move blocks changed '+change+' before publication',async()=>{
  const f=await renamedDownload(),plan=await f.review();
  assert.equal(plan.rows.find(row=>row.id==='201').group,'Outgoing');
  if(change==='property') f.property.version.number++;
  if(change==='title') f.client.records.get('110').title='Renamed elsewhere';
  if(change==='parent') f.client.records.get('110').parentId='888';
  if(change==='page') f.client.records.get('201').version.number++;
  if(change==='peer') f.data.profiles[JSON.stringify([f.config.origin,'999','Elsewhere'])]={folders:{'dir:Elsewhere':{id:'110'}},pages:{}};
  if(change==='denied') f.client.folderNameProperty=async()=>{throw new lib.ApiError('GET',403);};
  if(change==='missing') f.client.records.delete('110');
  if(change==='path') await f.rename(f.destination,'Docs/Another');
  await assert.rejects(f.upload(plan,['page:201']));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  assert.equal(f.client.records.get('201').parentId,'110');
});
for (const missing of [true,false]) test('reset rebuilds moved and renamed folders without old PC links, missing='+missing,async()=>{
  const f=missing?await absentFolder(true,'작업/문서'):await setup(),root=f.config.source;
  renamedTree(f);
  remote(f,'111','folder','Notes — Unit');
  metadata(f,'111','Notes');
  f.client.records.get('111').parentId='110';
  remote(f,'112','folder','Part — Unit','111');
  metadata(f,'112','Part');
  remote(f,'202','page','Items','112');
  const properties=structuredClone(f.client.properties);
  f.client.writeFolderName=async()=>assert.fail('unexpected remote metadata write');
  for (let n=0;n<2;n++) {
    const result=await f.reset();
    assert.equal(result.count,3);
    assert.ok(f.bodies.has(root+'/새 이름/Notes/Part/Items.md'));
    assert.ok(f.bodies.has(root+'/새 이름/Report.md'));
    const saved=await f.plugin.loadData(),next=saved.profiles[f.lib.publicationTarget(f.config)];
    assert.equal(saved.settings.autoPublish,false);
    assert.equal(saved.connections.default.settings.autoPublish,false);
    assert.ok(next.folders['dir:'+root+'/새 이름'].recoveredName.ticket);
    assert.ok(next.folders['dir:'+root+'/새 이름/Notes'].recoveredName.ticket);
    assert.equal(next.folders['dir:'+root+'/새 이름/Notes/Part'].recoveredName,undefined);
    f.rebind();
    const review=await f.lib.reviewWorkingFolder(f.app,f.client,next);
    for (const row of [...review.rows,...review.folderRows]) assert.equal(row.status,'Unchanged',row.reason);
    const ordinary=await f.lib.prepareSyncChanges(f.app,f.client,next,check,undefined,{incomingOnly:!missing});
    assert.deepEqual(ordinary.rows.filter(row=>row.group==='Conflict'||row.recovery).map(row=>row.reason),[]);
  }
  assert.deepEqual(f.client.properties,properties);
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('declining reset does not grant recovery to ordinary reads or a different download',async()=>{
  const f=await standardConnection();renamedTree(f);
  await f.reset({confirm:()=>false});
  await assert.rejects(f.lib.readFolderName(f.client,f.client.records.get('110')),/Folder names/);
  await assert.rejects(lib.prepareFreshFolder(f.plugin,f.client,'Other'),/Folder names/);
  assert.equal(f.data.settings.autoPublish,true);
  assert.equal(f.events.length,0);
});
test('a reset receipt does not authorize changed metadata or a second move',async()=>{
  const f=await setup(),property=renamedTree(f);
  await f.reset();
  const folder=f.client.records.get('110');
  assert.equal((await f.lib.readFolderName(f.client,folder)).localName,'새 이름');
  property.version.number++;
  await assert.rejects(f.lib.readFolderName(f.client,folder),/Folder names/);
  property.version.number--;
  folder.parentId='112';
  await assert.rejects(f.lib.readFolderName(f.client,folder),/Folder names/);
});
test('an excluded alias prunes inaccessible descendants before folder and page lookups',async()=>{
  const f=await setup();
  remote(f,'110','folder','Private — Team');metadata(f,'110','Private');
  remote(f,'111','folder','Restricted','110');
  remote(f,'201','page','Hidden','111');
  f.data.settings.excludedPaths='private/';
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  const reads=[];
  for(const method of ['folderNameProperty','get','page','currentPages']) {
    const read=f.client[method];
    f.client[method]=async(...args)=>{
      if(/(?:^|\/|,)(111|201)(?:$|,)/.test(String(args[0]))) {
        reads.push(method);
        throw new f.lib.ApiError('GET',403);
      }
      return read(...args);
    };
  }
  assert.equal((await f.reset()).count,1);
  assert.deepEqual(reads,[]);
  assert.ok(!f.dirs.has('Docs/Private'));
});
for (const alias of [true,false]) test('reset respects an excluded folder after a move or rename, alias='+alias,async()=>{
  const f=await setup(),property=renamedTree(f);
  if(alias) Object.assign(property.value,{parentId:'900',remoteTitle:'새 이름',localName:'별칭'});
  const excluded=alias?'별칭':'새 이름';
  f.data.settings.excludedPaths=excluded+'/';
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  assert.equal((await f.reset()).count,1);
  assert.ok(!f.bodies.has('Docs/'+excluded+'/Report.md'));
  assert.ok(!f.dirs.has('Docs/'+excluded));
  const next=f.data.profiles[f.lib.publicationTarget(f.config)];
  const review=await f.lib.reviewWorkingFolder(f.app,f.client,next);
  assert.equal(review.folderRows.length,0);
  assert.deepEqual(review.rows.map(row=>row.id),['101']);
});
for(const invalid of ['rootId','spaceId','folderId','parentId','schema','localName','version']) {
  test('reset ignores an unverified alias only after approval, '+invalid,async()=>{
    const f=await standardConnection(),property=renamedTree(f);
    Object.assign(property.value,{remoteTitle:'새 이름',localName:'Foreign alias'});
    if(invalid==='version') property.version.number=0;
    else property.value[invalid]=['parentId','localName'].includes(invalid)?'../':'999';
    const properties=structuredClone(f.client.properties);
    const review=plan=>{
      const proof=plan.remote.folders[0][2].nameProof;
      assert.equal(proof.ignored,({rootId:'root',spaceId:'space',folderId:'folder'})[invalid]??'format');
      assert.doesNotMatch(JSON.stringify(plan.remote),/Foreign alias/);
      assert.match(lib.rebuildCurrentTitleSummary(plan,lib.translate.bind(null,'ko'),'100'),/Docs\/새 이름 \[110\]/);
      return false;
    };
    await f.reset({confirm:review});
    assert.equal(f.data.folderRebuild,undefined);
    assert.equal(f.data.settings.autoPublish,true);
    assert.equal(f.events.length,0);
    assert.equal((await f.reset()).count,2);
    assert.ok(f.bodies.has('Docs/새 이름/Report.md'));
    assert.equal(f.data.settings.autoPublish,false);
    f.rebind();
    const next=f.data.profiles[f.lib.publicationTarget(f.config)];
    assert.equal(lib.usesCurrentFolderTitles(next),true);
    const followup=await f.lib.prepareSyncChanges(f.app,f.client,next,check,check,{incomingOnly:true});
    assert.equal(followup.mode,'incoming');
    assert.ok(followup.rows.length && followup.rows.every(row=>row.group==='Unchanged'));
    assert.deepEqual(f.client.properties,properties);
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  });
}
test('reset counts one stale alias and 248 documents once, without exposing staging paths',async()=>{
  const f=await setup(),property=renamedTree(f);
  property.value.rootId='999';
  for(let i=0;i<247;i++) remote(f,String(300+i),'page','Doc '+i,'110');
  let summary;
  await f.reset({confirm:plan=>{
    summary=lib.rebuildCurrentTitleSummary(plan,lib.translate.bind(null,'ko'),'100');
    return false;
  }});
  assert.match(summary,/최상위 폴더 ID 100.*폴더 1개.*문서는 248개/);
  assert.doesNotMatch(summary,/CFS-stage-|Original|999/);
  assert.equal(f.events.length,0);
});
test('a changed alias invalidates approval and later changes require a fresh review',async()=>{
  const f=await setup(),property=renamedTree(f);
  property.value.rootId='999';
  await assert.rejects(f.reset({confirm:()=>{property.value.localName='Other';return true;}}),/Confluence changed/);
  assert.equal(f.events.length,0);
  await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true,rebuild:true});
  await f.reset();
  f.rebind();
  const next=f.data.profiles[f.lib.publicationTarget(f.config)];
  property.version.number++;
  const review=await f.lib.reviewWorkingFolder(f.app,f.client,next);
  assert.equal(review.rows.find(row=>row.id==='201').status,'Conflict');
  property.value.rootId='100';
  await f.reset();
  assert.equal(lib.usesCurrentFolderTitles(f.data.profiles[f.lib.publicationTarget(f.config)]),false);
});
for(const rule of ['original/','original/report.md']) test('an ignored alias still honors exact exclusion '+rule,async()=>{
  const f=await setup(),property=renamedTree(f);
  property.value.rootId='999';
  remote(f,'202','page','Sibling','110');
  f.data.settings.excludedPaths=rule;
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  await f.reset();
  assert.equal(f.bodies.has('Docs/새 이름/Report.md'),false);
  assert.equal(f.bodies.has('Docs/새 이름/Sibling.md'),rule.endsWith('.md'));
});
test('nested excluded aliases stay excluded after installing the parent receipt',async()=>{
  const f=await setup();
  renamedTree(f).value.rootId='999';
  remote(f,'120','folder','Child','110');
  metadata(f,'120','Old child').value.rootId='999';
  remote(f,'202','page','Private','120');
  f.data.settings.excludedPaths='original/old child/';
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
  f.rebind();f.syncDisk();
  assert.equal((await f.reset()).count,2);
  assert.ok(f.bodies.has('Docs/새 이름/Report.md'));
  assert.ok(!f.dirs.has('Docs/새 이름/Child'));
  f.rebind();
  const review=await f.lib.reviewWorkingFolder(f.app,f.client,f.data.profiles[f.lib.publicationTarget(f.config)]);
  assert.deepEqual(review.rows.map(row=>row.id).sort(),['101','201']);
});
for(const invalid of ['403','404','collision','parentId','spaceId','type','title','root']) {
  test('reset identifies the affected folder and keeps the original for '+invalid,async()=>{
    const f=await setup(),property=renamedTree(f);
    property.value.rootId='999';
    if(invalid==='collision') remote(f,'120','folder','새 이름');
    else if(['403','404'].includes(invalid)) f.client.folderNameProperty=async()=>{throw new f.lib.ApiError('GET',Number(invalid));};
    else {
      const get=f.client.get;
      f.client.get=async path=>{
        const actual=await get(path);
        if(invalid==='root' && path.endsWith('/100')) return {...actual,spaceId:'999'};
        return invalid!=='root' && path.endsWith('/110') ? {...actual,[invalid]:'999'} : actual;
      };
    }
    await assert.rejects(f.reset({confirm:()=>assert.fail('unexpected confirmation')}),err=>{
      if(invalid!=='root') assert.match(err.message,/새 이름 \[110\]/);
      assert.doesNotMatch(err.message,/CFS-stage-/);
      if(invalid==='collision') assert.match(err.message,/already uses|ambiguous/);
      if(['403','404'].includes(invalid)) {
        assert.match(err.message,new RegExp(invalid));
        assert.match(err.message,/1 folders affecting 2 items/);
        assert.equal(err.message.split('[110]').length,2);
      }
      return true;
    });
    assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
    assert.equal(f.data.folderRebuild,undefined);
    assert.equal(f.events.length,0);
  });
}
for(const change of ['property','title']) test('reset invalidates reviewed recovery on subsequent '+change+' change',async()=>{
  const f=await setup(),property=renamedTree(f);
  await assert.rejects(f.reset({confirm:()=>{
    if(change==='property') property.version.number++;
    else f.client.records.get('110').title='Later';
    return true;
  }}),/Confluence changed/);
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
  assert.equal(f.events.length,0);
});
test('restart after a lost folder switch reply installs the approved folder proof exactly once',async()=>{
  const f=await standardConnection(),rename=f.vault.rename;
  renamedTree(f);
  f.vault.rename=async(...args)=>{await rename(...args);throw Error('lost response');};
  await assert.rejects(f.reset(),/lost response/);
  f.vault.rename=rename;
  f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
  const ticket=f.plugin.data.folderRebuild.ticket;
  await f.reset({confirm:()=>assert.fail('unexpected second confirmation')});
  assert.equal(f.events.length,2);
  const saved=await f.plugin.loadData(),next=saved.profiles[f.lib.publicationTarget(f.config)];
  assert.equal(next.folders['dir:Docs/새 이름'].recoveredName.ticket,ticket);
  assert.equal(saved.folderRebuild,undefined);
  assert.equal(saved.settings.autoPublish,false);
});

async function absentFolder(standard=false,source='Docs') {
  const f=await (standard?standardConnection():setup());
  f.bodies.delete('Docs/A.md');
  f.dirs.delete('Docs');
  if(source!=='Docs'){
    const previous=f.lib.publicationTarget(f.config);
    f.data.settings.source=source;
    f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
    f.rebind();
    delete f.data.profiles[previous];
    f.data.profiles[f.lib.publicationTarget(f.config)]={pages:{},folders:{},imports:{}};
  }
  f.syncDisk();
  return f;
}

for(const standard of [false,true])for(const source of ['Docs','업무/하위/문서']){
  test('reset creates absent '+source+' in '+(standard?'standard':'download-only')+' mode',async()=>{
    const f=await absentFolder(standard,source);
    const result=await f.reset({keepBackup:true,confirm:async(plan,items)=>{
      assert.equal(plan.original,null);
      assert.equal(plan.keepBackup,false);
      assert.deepEqual(items,[]);
      assert.equal(f.vault.getFolderByPath(source),null);
      return true;
    }});
    assert.deepEqual(result,{count:1,created:true});
    assert.match(f.bodies.get(source+'/A.md'),/Updated/);
    for(const ancestor of source.split('/').slice(0,-1).keys())
      assert.ok(f.dirs.has(source.split('/').slice(0,ancestor+1).join('/')));
    assert.equal(f.events.length,1);
    assert.equal(f.trash.length,0);
    assert.equal(f.data.profiles[f.lib.publicationTarget(f.config)].pages['file:'+source+'/A.md'].id,'101');
    assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  });
}

test('an absent root stays absent when reset is declined or Confluence has no documents',async()=>{
  const f=await absentFolder(true,'팀/문서');
  assert.equal(await f.reset({confirm:()=>false}),null);
  f.client.records.clear();
  await assert.rejects(f.reset(),/No documents/);
  assert.equal(f.dirs.size,0);
  assert.equal(f.events.length,0);
});

for(const when of ['approval','ready']){
  test('reset never replaces a newly occupied destination at '+when,async()=>{
    const f=await absentFolder(),save=f.plugin.saveData;
    const occupy=()=>{f.dirs.add('Docs');f.bodies.set('Docs/New.md','Local');};
    f.plugin.saveData=async next=>{await save(next);if(when==='ready'&&next.folderRebuild?.phase==='ready')occupy();};
    await assert.rejects(f.reset({confirm:()=>{if(when==='approval')occupy();return true;}}),/could not be verified/);
    if(when==='ready')await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true,rebuild:true});
    assert.equal(f.bodies.get('Docs/New.md'),'Local');
    assert.equal(f.events.length,0);
    assert.equal(f.trash.length,0);
  });
}
for(const stop of [false,true])test('lost install response for missing root supports '+(stop?'offline stop':'resume'),async()=>{
  const f=await absentFolder(),rename=f.vault.rename;
  f.vault.rename=async(...args)=>{await rename(...args);throw Error('reply lost');};
  await assert.rejects(f.reset(),/reply lost/);
  f.plugin.data=lib.loadPluginData(await f.plugin.loadData());
  f.vault.rename=rename;
  if(stop)await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true,rebuild:true});
  else assert.equal((await f.reset({confirm:()=>assert.fail('duplicate approval')})).created,true);
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  assert.equal(f.plugin.data.folderRebuild,undefined);
  assert.equal(f.events.length,1);
  assert.equal(f.trash.length,0);
});

test('an open editor for a missing note prevents creating a new folder over it',async()=>{
  const f=await absentFolder();
  f.app.workspace.getLeavesOfType=()=>[{view:{file:{path:'Docs/A.md'},editor:{getValue:()=>'Unsaved'}}}];
  await assert.rejects(f.reset(),/open note/i);
  assert.equal(f.events.length,0);
  assert.equal(f.data.folderRebuild,undefined);
});

test('a disk-only folder missing from the index cannot be treated as absent',async()=>{
  const f=await absentFolder(),stat=f.vault.adapter.stat;
  f.vault.adapter.stat=async path=>path==='Docs'?{type:'folder'}:stat(path);
  await assert.rejects(f.reset(),/Local paths/);
  assert.equal(f.events.length,0);
  assert.equal(f.data.folderRebuild,undefined);
});

test('a disk-only destination created during final verification stops the install before rename',async()=>{
  const f=await absentFolder(),stat=f.vault.adapter.stat,read=f.vault.read;
  let checkedEmpty=false,occupied=false;
  f.vault.adapter.stat=async path=>{
    if(path==='Docs' && f.data.folderRebuild?.phase==='ready'){
      if(occupied)return {type:'folder'};
      checkedEmpty=true;
    }
    return stat(path);
  };
  f.vault.read=async file=>{
    if(checkedEmpty && file.path===f.data.folderRebuild?.backup.path)occupied=true;
    return read(file);
  };
  await assert.rejects(f.reset(),/could not be verified/);
  assert.equal(occupied,true);
  assert.equal(f.events.length,0);
  assert.equal(f.trash.length,0);
  assert.ok(f.bodies.has(f.data.folderRebuild.destination+'/A.md'));
});

test('a filename exclusion never prunes a same-named folder or its children',async()=>{
  const f=await setup();
  f.data.settings.excludedPaths='Team.md';
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.rebind();f.syncDisk();
  remote(f,'110','folder','Team');
  remote(f,'111','page','Child','110');
  remote(f,'112','page','Team');
  assert.equal((await f.reset()).count,2);
  assert.ok(f.bodies.has('Docs/Team/Child.md'));
  assert.ok(!f.bodies.has('Docs/Team.md'));
});
test('both IDs stay visible when two documents swap paths',async()=>{
  const f=await setup();await own(f,'Docs/B.md','102');
  f.client.records.get('101').title='B';f.client.records.get('102').title='A';f.syncDisk();
  const r=await f.latest(()=>false);
  assert.deepEqual(r.pending.map(row=>row.id).sort(),['101','102']);
  assert.equal(r.locations,0);assert.equal(f.events.length,0);
});
for (const kind of ['moved','alias','removed']) test('same-folder and incremental recovery agree for '+kind,async()=>{
  const f=await setup();
  remote(f,'110','folder','Notes — Unit');const property=metadata(f,'110','Notes');
  remote(f,'111','page','Report','110');await f.reset();f.rebind();
  const profile=f.data.profiles[f.lib.publicationTarget(f.config)];
  if(kind==='moved') {remote(f,'112','folder','Group');f.client.records.get('110').parentId='112';}
  if(kind==='alias'){property.value.localName='Minutes';property.version.number++;}
  if(kind==='removed')f.client.properties.delete('110');
  f.config.verifySyncRecoveryPersistence=async next=>assert.deepEqual((await f.plugin.loadData()).profiles[f.lib.publicationTarget(f.config)],next);
  const result=await f.plugin.exclusive(()=>lib.syncDownloadOnly(f.plugin,{client:f.client,profile,save:f.save},{check,confirm:()=>false}),{fresh:true});
  const expected='Docs/'+({moved:'Group/Notes',alias:'Minutes',removed:'Notes — Unit'})[kind]+'/Report.md';
  assert.equal(result.remaining,0);
  assert.ok(f.bodies.has(expected));
  await f.reset();assert.ok(f.bodies.has(expected));
});
for(const kind of ['version','same edits','CRLF'])test('baseline only preserves exact local bytes for '+kind,async()=>{
  const f=await setup(),page=f.client.records.get('101');
  if(kind==='same edits')f.bodies.set('Docs/A.md','Updated\n');
  else page.body.storage.value='<p>Base</p>';
  if(kind==='CRLF'){page.version.number=1;f.bodies.set('Docs/A.md','Base\r\n');}
  const before=f.bodies.get('Docs/A.md');
  f.vault.process=()=>assert.fail('unexpected rewrite');
  const result=await f.latest(()=>assert.fail('unnecessary confirmation'));
  assert.equal(result.remaining,0);
  assert.equal(f.bodies.get('Docs/A.md'),before);
  assert.equal(f.data.backups.length,0);
  assert.equal((await f.latest()).imported,0);
});
test('a missing page blocks replacement but not unrelated incremental downloads or scoped retry',async()=>{
  const f=await setup();
  remote(f,'102','page','Restricted');
  const current=f.client.currentPages;
  f.client.currentPages=async ids=>current(ids.filter(id=>id!=='102'));
  await assert.rejects(f.reset(),/unavailable|inaccessible/);
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
  const result=await f.latest(()=>false);
  assert.equal(result.remaining,1);
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  f.client.currentPages=current;
  remote(f,'103','page','Unrelated');
  const retry=new Set(result.pending.map(row=>row.key));
  const next=await f.plugin.exclusive(()=>lib.syncDownloadOnly(f.plugin,{client:f.client,profile:f.profile,save:f.save},{check,retry}),{fresh:true});
  assert.ok(f.bodies.has('Docs/Restricted.md'));assert.ok(!f.bodies.has('Docs/Unrelated.md'));
  assert.equal(next.remaining,1);
});
test('an inaccessible branch does not block a healthy document',async()=>{
  const f=await setup(),get=f.client.get;
  remote(f,'112','folder','Restricted');remote(f,'102','page','Inside','112');
  f.client.get=async(url,params)=>{if(url.endsWith('/112'))throw new f.lib.ApiError('GET',403);return get(url,params);};
  const r=await f.latest(()=>false);
  assert.equal(r.imported,1);assert.equal(r.remaining,2);
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);assert.ok(!f.dirs.has('Docs/Restricted'));
});
test('a moved working root no longer traps a stopped reset or grants trash access to a changed stage file',async()=>{
  const f=await setup(),create=f.vault.create;
  remote(f,'102','page','Second');
  let writes=0;
  f.vault.create=async(path,...rest)=>{
    if(path.startsWith('CFS-stage-')&&path.endsWith('.md')&&++writes===2)throw Error('interrupted');
    return create(path,...rest);
  };
  await assert.rejects(f.reset(),/interrupted/);
  await f.vault.rename(f.vault.getFolderByPath('Docs'),'External');
  await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
  assert.ok(!f.data.folderRebuild);
  const items=lib.stoppedDownloadFiles(f.plugin);
  assert.equal(items.length,1);
  f.bodies.set(items[0].path,'My edit');
  await assert.rejects(lib.trashStoppedDownloads(f.plugin,items,check));
  assert.equal(f.trash.length,0);
  await f.reset();
  assert.equal(f.bodies.get('External/A.md'),'Base\n');
  assert.equal(f.bodies.get(items[0].path),'My edit');
  assert.ok(f.bodies.has('Docs/A.md'));
});
test('only the selected unchanged temporary copy can be trashed',async()=>{
  const f=await setup(),rename=f.vault.rename;
  remote(f,'102','page','Second');
  f.vault.rename=async()=>{throw Error('interrupted');};
  await assert.rejects(f.reset(),/interrupted/);
  f.vault.rename=rename;
  await f.plugin.exclusive(()=>lib.restoreRebuild(f.plugin,check),{fresh:true});
  const items=lib.stoppedDownloadFiles(f.plugin);
  assert.equal(items.length,2);
  await lib.trashStoppedDownloads(f.plugin,[items[0]],check);
  assert.deepEqual(f.trash,[items[0].path]);assert.ok(f.bodies.has(items[1].path));
  assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
});
test('unattended downloads are opt-in and bound to the current connection and working folder',async()=>{
  const f=await setup(),p=f.plugin;
  f.app.secretStorage={getSecret:()=> 'synthetic'};
  f.client.readOnly=true;
  const context=f.lib.connectionContext(p);
  p.confirm=async()=>false;
  await lib.setDownloadInterval(p,5,context);
  assert.equal(lib.downloadInterval(p),0);
  p.confirm=async()=>true;
  await lib.setDownloadInterval(p,30,context);
  assert.equal(lib.downloadInterval(p),30);
  const saved=await p.loadData();assert.equal(lib.downloadInterval({data:lib.loadPluginData(saved)}),30);
  const timers={setInterval(_cb,ms){assert.equal(ms,1800000);return 1;},setTimeout(){return 2;},clearTimeout(){},clearInterval(){}};
  const auto=new lib.AutomaticSync(p,timers);
  auto.configure();assert.equal(auto.interval,1);
  f.bodies.set('Docs/A.md','Draft');
  remote(f,'102','page','Download');
  p.withConnection=(fn,opts)=>{
    assert.equal(opts.readOnly,true);
    return p.exclusive(()=>fn({client:f.client,profile:f.profile,save:f.save}),opts);
  };
  p.confirm=()=>assert.fail('background prompt');
  await auto.run();
  assert.equal(f.bodies.get('Docs/A.md'),'Draft');
  assert.ok(f.bodies.has('Docs/Download.md'),p.automaticStatus);
  assert.ok(p.lastAutoTiming.summary.phases.finalChecks>=0);
  assert.ok(!Object.hasOwn(p.data,'lastAutoTiming'));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
  f.data.settings.source='Other';assert.equal(lib.downloadInterval(p),0);
  auto.dispose();
});
test('staged files have bounded rereads and final verification still detects silent edits',async()=>{
  for(const mutate of [false,true]){
    const f=await setup(),read=f.vault.read,create=f.vault.create;
    let stageReads=0,first;
    f.vault.read=async file=>{if(file.path.startsWith('CFS-stage-'))stageReads++;return read(file);};
    for(let i=2;i<=20;i++)remote(f,String(100+i),'page','Document '+i);
    f.vault.create=async(path,...args)=>{
      const result=await create(path,...args);
      if(path.startsWith('CFS-stage-')){
        if(!first)first=path;
        else if(mutate)f.bodies.set(first,'Unapproved edit');
      }
      return result;
    };
    if(mutate){
      await assert.rejects(f.reset());assert.equal(f.bodies.get('Docs/A.md'),'Base\n');
    }else{
      await f.reset();assert.ok(stageReads<=20*7,stageReads);
    }
  }
});
for (const status of [403,404]) test('a batch '+status+' isolates the inaccessible ID without inferring deletion',async()=>{
  const f=await setup(),current=f.client.currentPages;
  remote(f,'102','page','Restricted');
  f.client.currentPages=async(ids,options)=>{
    if(ids.includes('102'))throw new lib.ApiError('GET',status);
    return current(ids,options);
  };
  const r=await f.latest();
  assert.equal(r.remaining,1);
  assert.equal(r.imported,1);
  assert.match(f.bodies.get('Docs/A.md'),/Updated/);
  assert.equal(f.trash.length,0);
});
test('current working copies check metadata and attachments without reading unchanged bodies',async()=>{
  const f=await setup();
  await own(f,'Docs/A.md','101');
  f.profile.pages['file:Docs/A.md'].importFormatRevision=3;
  f.syncDisk();
  const {currentPages,page,attachments}=f.client;
  let bodies=0,inventories=0;
  f.client.currentPages=async(ids,options)=>{
    const result=structuredClone(await currentPages(ids,options));
    if(options?.readBody)bodies+=ids.length;
    else for(const item of result.values())delete item.body;
    return result;
  };
  f.client.page=async(id,version,readBody)=>{
    if(readBody)bodies++;
    return page(id,version,readBody);
  };
  f.client.attachments=async id=>{inventories++;return attachments(id);};
  assert.equal((await f.latest()).remaining,0);
  assert.equal(bodies,0);assert.ok(inventories>0);
  const changed=f.client.records.get('101');
  changed.version.number++;changed.body.storage.value='<p>Changed</p>';
  assert.equal((await f.latest()).imported,1);
  assert.ok(bodies>0);
  assert.match(f.bodies.get('Docs/A.md'),/Changed/);
});

async function downloadCase(options={}) {
  const f=await setup();
  remote(f,'110','folder','Old');
  remote(f,'111','page','Report','110');
  await f.reset();f.rebind();f.client.readOnly=true;
  const target=f.lib.publicationTarget(f.config);
  f.config.verifySyncRecoveryPersistence=async next=>assert.deepEqual((await f.plugin.loadData()).profiles[target],next);
  f.download=(extra={})=>f.plugin.exclusive(()=>lib.syncDownloadOnly(f.plugin,
    {client:f.client,profile:f.data.profiles[target],save:f.save},{check,...options,...extra}),{fresh:true});
  return f;
}
for(const automatic of [false,true])test('one download handles renamed parents and new descendants, automatic='+automatic,async()=>{
  const f=await downloadCase({automatic});
  f.client.records.get('110').title='New';
  remote(f,'112','folder','Sub','110');remote(f,'113','page','More','112');
  const result=await f.download();
  assert.equal(result.remaining,0);
  assert.equal(result.locations,2);
  assert.ok(f.bodies.has('Docs/New/Sub/More.md'));
  assert.equal((await f.download()).imported,0);
});
test('a move with a local edit waits for review instead of inviting a futile retry',async()=>{
  const f=await downloadCase();
  f.client.records.get('110').title='New';
  f.bodies.set('Docs/Old/Report.md','My draft');
  const result=await f.download();
  assert.equal(result.remaining,2);
  assert.equal(result.pending.filter(row=>row.retryable).length,0);
  assert.equal(result.pending.find(row=>row.id==='111').retryable,false);
  assert.equal(f.bodies.get('Docs/Old/Report.md'),'My draft');
});
test('retrying one unavailable note skips unrelated inventories, a normal refresh still checks both',async()=>{
  const f=await downloadCase(),ids=[],attachments=f.client.attachments;
  f.client.attachments=async id=>{ids.push(id);return attachments(id);};
  await f.download({retry:new Set(['page:111'])});
  assert.deepEqual(ids,['111']);
  ids.length=0;await f.download();
  assert.deepEqual(ids.sort(),['101','111']);
});
test('failed automatic creation retains the journal and isolates dependent items across runs',async()=>{
  const f=await downloadCase({automatic:true}),create=f.vault.create;
  remote(f,'112','page','First');remote(f,'113','page','Independent');
  remote(f,'116','page','Child','112');
  f.vault.create=async(path,...args)=>{if(path==='Docs/First.md')throw Error('file locked');return create(path,...args);};
  const result=await f.download();
  assert.equal(result.remaining,3);
  assert.equal(result.pending.find(row=>row.key==='page:112').retryable,true);
  assert.ok(f.bodies.has('Docs/Independent.md'));
  f.vault.create=create;
  remote(f,'114','page','Next');
  assert.equal((await f.download()).remaining,3);
  assert.ok(f.bodies.has('Docs/Next.md'));assert.ok(!f.bodies.has('Docs/First.md'));
  await f.download({automatic:false,retry:new Set(result.pending.map(row=>row.key))});
  assert.ok(f.bodies.has('Docs/First.md'));
  assert.ok(f.bodies.has('Docs/First/Child.md'));
});
test('pausing keeps the interval across restarts, resuming requires the same connection',async()=>{
  const f=await setup(),p=f.plugin,context=f.lib.connectionContext(p);
  p.confirm=async()=>true;
  await lib.setDownloadInterval(p,15,context);
  await lib.pauseDownloads(p,true,context);
  assert.equal(lib.downloadInterval(p),0);
  const loaded=lib.loadPluginData(await p.loadData());
  assert.equal(lib.downloadInterval({data:loaded}),0);
  assert.equal(lib.configuredDownloadInterval({data:loaded}),15);
  await lib.pauseDownloads(p,false,context);
  assert.equal(lib.downloadInterval(p),15);
  await lib.pauseDownloads(p,true,context);
  p.data.settings.source='Changed';f.syncDisk();
  await assert.rejects(lib.pauseDownloads(p,false,context));
  assert.equal(lib.downloadInterval(p),0);
});
test('last full success survives a partial result and a scoped retry, without retaining text',async()=>{
  const f=await downloadCase({record:true});
  const saved=[];
  f.app.saveLocalStorage=(key,record)=>saved.push({key,record});
  await f.download();
  const last=structuredClone(f.data.connections.default.lastDownload);
  assert.ok(Number.isFinite(last.time));
  f.bodies.set('Docs/Old/Report.md','My draft');
  await f.download();
  assert.deepEqual(f.data.connections.default.lastDownload,last);
  assert.equal(f.plugin.downloadReport.items[0].compare,true);
  assert.ok(!JSON.stringify(f.plugin.downloadReport).includes('My draft'));
  assert.equal(saved.length,2);
  assert.equal(saved[1].record.Conflict,0);
  assert.equal(saved[1].record.Kept,1);
  assert.equal(f.plugin.downloadReport.items[0].category,'Kept');
  assert.equal(f.plugin.downloadReport.kept,1);
  assert.ok(!JSON.stringify(saved).includes('My draft'));
  await f.download({retry:new Set(['page:101'])});
  assert.equal(saved.length,2);
  assert.deepEqual(f.data.connections.default.lastDownload,last);
});
for (const lost of [false,true]) test('automatic replacement distinguishes clean failure from lost response '+lost,async()=>{
  const f=await downloadCase({automatic:true}),process=f.vault.process;
  const page=f.client.records.get('111');
  page.body.storage.value='<p>New text</p>';page.version.number++;
  remote(f,'115','page','Independent','110');
  f.vault.process=async(...args)=>{if(lost)await process(...args);throw Error('write error');};
  if (lost) {
    await assert.rejects(f.download(),/write error/);
    assert.match(f.bodies.get('Docs/Old/Report.md'),/New text/);
  } else {
    const result=await f.download();
    assert.equal(result.failed,1);assert.equal(result.counts.created,1);
    assert.match(f.bodies.get('Docs/Old/Report.md'),/Remote text/);
    assert.ok(f.bodies.has('Docs/Old/Independent.md'));
  }
});
test('temporary access loss keeps a related move in the retry group',async()=>{
  const f=await downloadCase(),orig=f.client.currentPages;
  f.client.records.get('110').title='New';
  f.client.currentPages=async(ids,opts)=>orig(ids.filter(id=>id!=='111'),opts);
  const result=await f.download();
  const retry=new Set(result.pending.filter(row=>row.retryable).map(row=>row.key));
  assert.equal(retry.size,2);
  f.client.currentPages=orig;
  assert.equal((await f.download({retry})).remaining,0);
  assert.ok(f.bodies.has('Docs/New/Report.md'));
});
test('a deferred page changed during a move must be reviewed again',async()=>{
  const f=await downloadCase();
  f.client.records.get('110').title='New';
  remote(f,'113','page','More','110');
  const rename=f.vault.rename;
  f.vault.rename=async(...args)=>{
    await rename(...args);
    f.client.records.get('113').body.storage.value='<p>Changed after approval</p>';
  };
  await assert.rejects(f.download());
  assert.ok(!f.bodies.has('Docs/New/More.md'));
});
test('a failed attachment check offers a scoped retry without affecting a healthy note',async()=>{
  const f=await downloadCase(),attachments=f.client.attachments;
  remote(f,'120','page','Healthy');
  f.client.attachments=async id=>{if(id==='111')throw new lib.ApiError('GET',403);return attachments(id);};
  const blocked=await f.download();
  assert.equal(blocked.pending.length,1);
  assert.equal(blocked.pending[0].retryable,true);
  assert.ok(f.bodies.has('Docs/Healthy.md'));
  f.client.attachments=attachments;
  assert.equal((await f.download({retry:new Set(['page:111'])})).remaining,0);
});
test('a scoped retry keeps unrelated local edits in review without replacing them',async()=>{
  const f=await downloadCase();
  f.bodies.set('Docs/A.md','Local edit');
  const result=await f.download({retry:new Set(['page:111']),reviewIds:['101'],confirm:()=>assert.fail('no prompt during retry')});
  assert.equal(result.pending.length,1);assert.equal(result.pending[0].retryable,false);
  assert.equal(f.bodies.get('Docs/A.md'),'Local edit');
});
test('an automatic create with lost response stops and cannot duplicate the file',async()=>{
  const f=await downloadCase({automatic:true}),create=f.vault.create;
  remote(f,'112','page','First');remote(f,'113','page','Second');
  f.vault.create=async(path,...args)=>{
    const result=await create(path,...args);
    if(path==='Docs/First.md')throw Error('lost create response');
    return result;
  };
  await assert.rejects(f.download(),/lost create response/);
  const text=f.bodies.get('Docs/First.md');
  assert.ok(text);assert.ok(!f.bodies.has('Docs/Second.md'));
  assert.equal((await f.download()).remaining,1);
  assert.equal(f.bodies.get('Docs/First.md'),text);
  assert.ok(f.bodies.has('Docs/Second.md'));
  assert.equal((await f.download({automatic:false})).remaining,0);
  assert.equal(f.bodies.get('Docs/First.md'),text);
});
test('retry after parent access returns includes the original dependent subtree only',async()=>{
  const f=await downloadCase(),orig=f.client.currentPages;
  remote(f,'115','page','Parent');remote(f,'116','page','Child','115');
  remote(f,'117','folder','Sub','115');remote(f,'118','page','Grandchild','117');
  f.client.currentPages=async(ids,opts)=>orig(ids.filter(id=>id!=='115'),opts);
  const initial=await f.download({automatic:true});
  const retry=new Set(initial.pending.filter(row=>row.retryable).map(row=>row.key));
  assert.equal(retry.size,5);
  f.client.currentPages=orig;
  remote(f,'119','page','Later','117');
  const result=await f.download({retry});
  assert.deepEqual(result.pending.map(row=>row.key),['page:119']);
  assert.ok(f.bodies.has('Docs/Parent/Child.md'));
  assert.ok(f.bodies.has('Docs/Parent/Sub/Grandchild.md'));
  assert.ok(!f.bodies.has('Docs/Parent/Sub/Later.md'));
});
test('missing local parent holds automatic descendants for review without futile retries',async()=>{
  const f=await downloadCase();
  f.bodies.delete('Docs/Old/Report.md');
  remote(f,'116','page','Child','111');remote(f,'117','page','Independent');
  const result=await f.download({automatic:true});
  assert.equal(result.remaining,3);
  assert.equal(result.pending.filter(row=>row.retryable).length,0);
  assert.ok(!f.bodies.has('Docs/Old/Report.md'));
  assert.ok(f.bodies.has('Docs/Independent.md'));
});
test('a retry after access recovery also downloads the new child of a held move',async()=>{
  const f=await downloadCase(),orig=f.client.currentPages;
  f.client.records.get('110').title='After';
  remote(f,'116','page','Child','110');
  f.client.currentPages=async(ids,opts)=>orig(ids.filter(id=>id!=='111'),opts);
  const result=await f.download();
  const retry=new Set(result.pending.filter(row=>row.retryable).map(row=>row.key));
  f.client.currentPages=orig;
  assert.equal((await f.download({retry})).remaining,0);
  assert.ok(f.bodies.has('Docs/After/Child.md'));
});

function aliasFlow(f) {
  f.config.verifySyncRecoveryPersistence=async expected=>
    assert.deepEqual((await f.plugin.loadData()).profiles[f.lib.publicationTarget(f.config)],expected);
  const review=()=>f.lib.prepareSyncChanges(f.app,f.client,f.profile);
  const confirm=(plan,save=f.save)=>lib.confirmAliasLinks(f.app,f.client,f.profile,save,plan.aliasLinks);
  const upload=(plan,...ids)=>{
    f.client.readOnly=false;
    return f.lib.applySyncChanges(f.app,f.client,f.profile,f.save,plan,'Outgoing',ids.map(id=>'page:'+id),check);
  };
  return {review,confirm,upload};
}
test('a different root holds only its branch until local approval and preserves the old alias and page IDs',async()=>{
  const f=await renamedDownload('foreign',true),{review,confirm,upload}=aliasFlow(f);
  const alias=structuredClone(f.property), path=f.destination+'/Report.md';
  f.bodies.set('Docs/A.md','Edited in unaffected branch');
  f.bodies.set(path,f.bodies.get(path)+'\nUnpublished draft');
  const first=await review();
  assert.equal(first.rows.find(row=>row.id==='201').group,'Conflict');
  assert.equal(first.rows.find(row=>row.id==='101').group,'Outgoing');
  assert.deepEqual(first.pageOrder.plans,[]);
  await assert.rejects(upload(first,'201'));
  await upload(first,'101');
  assert.equal(f.client.records.get('201').parentId,'110');
  assert.equal(f.client.stats.creates,0);
  const plan=await review(), files=structuredClone(f.bodies), records=structuredClone(f.client.records);
  assert.equal(plan.aliasLinks.rows[0].mode,'verify');
  await confirm(plan);
  assert.deepEqual(new Map(f.bodies),files);
  assert.deepEqual(f.client.records,records);
  await assert.rejects(confirm(plan));
  const next=await review();
  assert.equal(next.aliasLinks.rows[0].mode,'confirmed');
  assert.equal(next.rows.find(row=>row.id==='201').outgoing.content,true);
  await upload(next,'201','202');
  const target=f.profile.folders['dir:'+f.destination].id;
  for(const id of ['201','202']) assert.equal(f.client.records.get(id).parentId,target);
  assert.deepEqual(f.client.properties.get('110'),alias);
  assert.equal(f.client.records.get('110').status,'current');
  assert.equal((await lib.structureReview(f.app,f.client,f.profile)).cleanup[0].status,'Conflict');
});
test('confirmed active branch uploads content without overwriting another root’s metadata',async()=>{
  const f=await renamedDownload('foreign'),{review,confirm,upload}=aliasFlow(f);
  await f.rename(f.destination,f.original);
  const path=f.original+'/Report.md', properties=structuredClone(f.client.properties);
  f.bodies.set(path,f.bodies.get(path)+'\nDraft');
  await confirm(await review());
  await upload(await review(),'201');
  assert.deepEqual(f.client.properties,properties);
  assert.equal(f.client.records.get('201').parentId,'110');
  assert.equal(f.client.stats.updates,1);
});
for (const kind of ['fixed','removed']) test('repair '+kind+' metadata locally without reset',async()=>{
  const f=await renamedDownload('foreign'),{review,confirm}=aliasFlow(f);
  if(kind==='fixed') f.property.value.rootId='100';
  else f.client.properties.delete('110');
  const plan=await review();
  assert.equal(plan.aliasLinks.rows[0].mode,'restore');
  await confirm(plan);
  assert.equal(lib.usesCurrentFolderTitles(f.profile),false);
  assert.equal((await review()).rows.find(row=>row.id==='201').group,'Outgoing');
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
for(const change of ['property','peer','403','404','root','settings','rename','receipt','downloadOnly'])
test('local folder confirmation rejects stale '+change,async()=>{
  const f=await renamedDownload('foreign'),{review,confirm}=aliasFlow(f),plan=await review();
  if(change==='property') f.property.version.number++;
  if(change==='peer') f.data.profiles[JSON.stringify([f.config.origin,'999','Elsewhere'])]={folders:{'dir:Elsewhere':{id:'110'}},pages:{}};
  if(change==='403'||change==='404') f.client.folderNameProperty=async()=>{throw new lib.ApiError('GET',Number(change));};
  if(change==='root') f.client.get=async()=>({id:'100',spaceId:'300',type:'folder',status:'trashed'});
  if(change==='settings') f.config.connectionId='other';
  if(change==='rename') await f.rename(f.destination,'Docs/Second');
  if(change==='receipt') f.profile.retiredFolders['dir:'+f.original].recoveredName.identityHash='invalid';
  if(change==='downloadOnly') f.config.downloadOnly=true;
  let saves=0;
  await assert.rejects(confirm(plan,async()=>{saves++;}));
  assert.equal(saves,0);
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('lost approval response is reconciled on disk, changed property stops an approved move',async()=>{
  const f=await renamedDownload('foreign'),{review,confirm,upload}=aliasFlow(f);
  await assert.rejects(confirm(await review(),async()=>{throw Error('save failed');}));
  assert.equal((await review()).aliasLinks.rows[0].mode,'verify');
  await confirm(await review(),async()=>{await f.save();throw Error('lost response');});
  const next=await review();
  assert.equal(next.aliasLinks.rows[0].mode,'confirmed');
  f.property.version.number++;
  await assert.rejects(upload(next,'201'));
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('one approval handles multiple verified folders and excludes mixed foreign and invalid metadata',async()=>{
  const f=await standardConnection();
  for(const [id,key] of [['110','rootId'],['111','rootId'],['112','folderId'],['113','spaceId'],['114','schema']]) {
    remote(f,id,'folder','Branch '+id);
    metadata(f,id,'Branch '+id).value[key]='999';
  }
  await f.reset();f.rebind();
  f.profile=f.data.profiles[f.lib.publicationTarget(f.config)];
  const {review,confirm,upload}=aliasFlow(f);
  const plan=await review();
  assert.deepEqual(plan.aliasLinks.rows.map(row=>row.mode),['verify','verify','blocked','blocked','blocked']);
  await confirm(plan);
  f.bodies.set('Docs/A.md','Draft');
  const next=await review();
  assert.deepEqual(next.aliasLinks.rows.map(row=>row.mode),['confirmed','confirmed','blocked','blocked','blocked']);
  await upload(next,'101');
  assert.deepEqual(f.client.stats,{creates:0,updates:1,uploads:0});
});
test('an unconfirmed folder does not turn unchanged files or incoming edits into upload conflicts',async()=>{
  const f=await renamedDownload('foreign'),{review}=aliasFlow(f);
  await f.rename(f.destination,f.original);
  const row=async()=>(await review()).rows.find(item=>item.id==='201');
  assert.equal((await row()).group,'Unchanged');
  const page=f.client.records.get('201');
  page.body.storage.value='<p>Updated in Confluence</p>';
  page.version.number++;
  assert.equal((await row()).group,'Incoming');
  const path=f.original+'/Report.md';
  f.bodies.set(path,f.bodies.get(path)+'\nLocal draft');
  assert.equal((await row()).group,'Conflict');
});
for (const status of [403,404]) test('unavailable folder alias reports HTTP '+status+' without blocking its sibling',async()=>{
  const f=await renamedDownload('foreign'),{review,upload}=aliasFlow(f);
  f.client.folderNameProperty=async()=>{throw new f.lib.ApiError('GET',status);};
  f.bodies.set('Docs/A.md','Updated in a sibling branch');
  const plan=await review();
  assert.equal(plan.aliasLinks.rows[0].mode,'blocked');
  assert.equal(plan.aliasLinks.rows[0].status,status);
  await upload(plan,'101');
  assert.equal(f.client.records.get('201').parentId,'110');
  assert.deepEqual(f.client.stats,{creates:0,updates:1,uploads:0});
});

test('interrupted download restores only remaining work after a fresh confirmation',async()=>{
  const f=await downloadCase({record:true});
  f.plugin.recordOperation=lib.ConfluenceFolderSync.prototype.recordOperation;
  for(const id of ['101','111']) {
    const page=f.client.records.get(id);
    page.version.number++;page.body.storage.value='<p>Update '+id+'</p>';
  }
  const progress=async done=>{if(done===1) throw Object.assign(Error('Interrupted'),{name:'AbortError'});};
  await assert.rejects(f.download({progress}),{name:'AbortError'});
  const stored=lib.loadPluginData(await f.plugin.loadData());
  const item=stored.history.at(-1);
  assert.equal(item.status,'Cancelled');
  const retry=new Set(item.reviewBookmark.items.map(row=>row.key));
  assert.deepEqual(retry,new Set(['page:101','page:111']));
  assert.ok(!JSON.stringify(item.reviewBookmark).includes('Update 101'));
  const before=structuredClone(f.bodies);
  remote(f,'115','page','Unrelated');
  let prompts=0;
  const confirmRetry=async plan=>{
    prompts++;
    assert.deepEqual(plan.incomingKeys,['page:111']);
    return prompts===2;
  };
  assert.equal(await f.download({retry,confirmRetry}),null);
  assert.deepEqual(new Map(f.bodies),before);
  const result=await f.download({retry,confirmRetry});
  assert.equal(result.imported,1);assert.equal(prompts,2);
  assert.match(f.bodies.get('Docs/Old/Report.md'),/Update 111/);
  assert.equal(f.bodies.get('Docs/A.md'),before.get('Docs/A.md'));
  assert.equal(f.bodies.has('Docs/Unrelated.md'),false);
  assert.equal((await f.plugin.loadData()).history.some(row=>row.reviewBookmark),false);
});
test('scheduled downloads skip unchanged-PC backups only for a selected lighter policy',async()=>{
 for(const mode of ['standard','edits','manual']){
   const f=await downloadCase({automatic:true});
   f.data.connections.default.pcBackupMode=mode;f.syncDisk();
   const page=f.client.records.get('111');
   page.version.number++;page.body.storage.value='<p>Team edit</p>';
   const prior=f.data.backups?.length??0;
   const result=await f.download();
   assert.equal(result.imported,1);
   assert.equal((f.data.backups?.length??0)-prior,mode==='standard'?1:0);
   f.bodies.set('Docs/Old/Report.md','Local');
   page.version.number++;page.body.storage.value='<p>More</p>';
   await f.download();
   assert.equal(f.bodies.get('Docs/Old/Report.md'),'Local');
 }
});
