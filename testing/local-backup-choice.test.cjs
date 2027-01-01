const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs');
const {fixture,own,remote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',fs.readFileSync('main.js','utf8')+';fromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {saveManualNoteCopy,compareNoteBackup,historyBackupConfig,pcBackupMode,setPCBackupMode,resetContentBackupChoice,WorkingFolderModal,SyncChangesModal,connectionContext,confirmConflictDownload,contentBackupPolicy,reviewedContentBackup,saveNoteBackup,restoreNoteBackup,resolveConflict,applyLocalReview,reviewWorkingFolder,applyWorkingFolder,prepareSyncChanges,applySyncChanges,prepareConfluenceReload,applyConfluenceReload,digest,publicationTarget};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function changed(){const f=fixture(['Docs'],{});await own(f,'Docs/One.md','601');const page=f.client.records.get('601');page.version.number=2;page.body.storage.value='<p>Remote edit</p>';return f;}
const backups=f=>[...f.bodies.keys()].filter(p=>p.includes('/Backups/'));
test('per-operation policy defaults ON, is immutable and rejects unknown rather than guessing OFF',()=>{
 for(const options of [undefined,{}, {contentBackup:true}])assert.deepEqual(lib.contentBackupPolicy(options),{contentBackup:true});assert.deepEqual(lib.contentBackupPolicy({contentBackup:false}),{contentBackup:false});assert.ok(Object.isFrozen(lib.contentBackupPolicy()));for(const options of [null,false,{contentBackup:0},{unknown:false}])assert.throws(()=>lib.contentBackupPolicy(options));assert.throws(()=>lib.reviewedContentBackup({contentBackup:false}),/Confirm/);assert.deepEqual(lib.reviewedContentBackup({contentBackup:false,noCopyAcknowledged:true}),{contentBackup:false});
});
test('working folder and unified sync OFF overwrite reviewed text without any fake restore receipt or copy storage',async()=>{
 for(const kind of ['working','sync']){const f=await changed(),receipts=[];if(kind==='working'){const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(review.rows[0].status,'Remote changes');await lib.applyWorkingFolder(f.app,f.client,f.profile,f.save,review,['601'],r=>receipts.push(r),undefined,undefined,{contentBackup:false});}else{const review=await lib.prepareSyncChanges(f.app,f.client,f.profile);const row=review.rows.find(r=>r.group==='Incoming');assert.ok(row);await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',[row.key],r=>receipts.push(r),{backupOptions:{contentBackup:false}});}assert.equal(f.bodies.get('Docs/One.md'),'Remote edit\n');assert.deepEqual(backups(f),[]);assert.deepEqual(receipts,[]);assert.equal(f.client.stats.updates,0);}
});
test('conflict and partial changes OFF keep all version/editor guards; ON storage failure stops overwrite',async()=>{
 for(const kind of ['conflict','partial'])for(const mode of ['off','storage-failure','remote-change']){const f=await changed(),entry=f.profile.pages['file:Docs/One.md'],page=f.client.records.get('601');const review={id:'601',path:'Docs/One.md',original:'Base\n',remote:'Remote edit\n',version:2,baseVersion:1,title:'One',parent:'100',bodyHash:await lib.digest(page.body.storage.value),inventory:[],target:lib.publicationTarget(f.config),origin:f.config.origin,folderId:'100',hunks:[{at:0,remove:['Base'],insert:['Chosen']}]};if(mode==='storage-failure')f.vault.create=async()=>{throw Error('copy denied');};if(mode==='remote-change')page.version.number=3;const run=()=>kind==='conflict'?lib.resolveConflict(f.app,f.client,f.profile,f.save,review,'Chosen\n',undefined,{contentBackup:mode!=='off'}):lib.applyLocalReview(f.app,f.client,f.profile,{...page,version:{number:2}},review,[0],undefined,{contentBackup:mode!=='off'});if(mode==='off'){const result=await run();assert.equal(result.backup,null);assert.equal(f.bodies.get('Docs/One.md'),'Chosen\n');assert.deepEqual(backups(f),[]);}else{await assert.rejects(run());assert.equal(f.bodies.get('Docs/One.md'),'Base\n');}}
});
test('restore OFF validates original receipt but produces no new copy/history entry; default ON still creates real copy',async()=>{
 for(const off of [true,false]){const f=await changed(),receipts=[];const receipt=await lib.saveNoteBackup(f.app,f.config,'Docs/One.md','Earlier\n','Base\n',r=>receipts.push(r));const result=await lib.restoreNoteBackup(f.app,f.config,receipt,r=>receipts.push(r),{contentBackup:!off});assert.equal(f.bodies.get('Docs/One.md'),'Earlier\n');assert.equal(backups(f).length,off?1:2);assert.equal(receipts.length,off?1:2);assert.equal(result===null,off);}
});
test('reload OFF retains mandatory connection recovery record and pins its policy across a producer interruption',async()=>{
 const f=fixture(['Docs','Docs/Group'],{'Docs/Group/One.md':'Prior draft'});f.profile.folders['dir:Docs/Group']={id:'201',title:'Group',parent:'100'};f.profile.pages['file:Docs/Group/One.md']={id:'202',title:'One',parent:'201',version:1,sourceHash:'old',bodyHash:'old'};remote(f,'201','folder','Group');remote(f,'202','page','One','201');f.client.records.get('201').status='trashed';f.client.records.get('202').status='trashed';remote(f,'301','folder','Group');remote(f,'302','page','One','301');
 const review=await lib.prepareConfluenceReload(f.app,f.client,f.profile),process=f.vault.process;f.vault.process=async()=>{throw Error('interrupted after intent');};await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,review,undefined,undefined,{contentBackup:false}),/interrupted/);assert.equal(f.profile.reconnect.contentBackup,false);assert.ok(f.profile.reconnect.backup.path.includes('/Mappings/'));assert.deepEqual(backups(f),[]);f.vault.process=process;
 const resumed=await lib.prepareConfluenceReload(f.app,f.client,f.profile);await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,resumed),/Review Reload/);await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,resumed,undefined,undefined,{contentBackup:false});assert.equal(f.bodies.get('Docs/Group/One.md'),'Remote text\n');assert.deepEqual(backups(f),[]);assert.ok(f.profile.lastReconnect.backup.path);
});
test('backup OFF still rejects an unsaved editor and does not weaken remote checks after an asynchronous skipped copy',async()=>{
 const f=await changed(),page=f.client.records.get('601'),review={id:'601',path:'Docs/One.md',original:'Base\n',remote:'Remote edit\n',version:2,baseVersion:1,title:'One',parent:'100',bodyHash:await lib.digest(page.body.storage.value),inventory:[],target:lib.publicationTarget(f.config)};
 f.app.workspace.getLeavesOfType=()=>[{view:{file:{path:'Docs/One.md'},editor:{getValue:()=> 'unsaved edit'}}}];await assert.rejects(lib.resolveConflict(f.app,f.client,f.profile,f.save,review,'Chosen',undefined,{contentBackup:false}),/local note changed/);assert.equal(f.bodies.get('Docs/One.md'),'Base\n');assert.deepEqual(backups(f),[]);
});
test('PC backup defaults are per connection, persist only on success and never change a pending reload',async()=>{
 const {plugin}=await changed(),entry=plugin.data.connections.default;
 plugin.exclusive=task=>task();
 const context=lib.connectionContext(plugin);
 const choices=(pending)=>{
   const transfer=Object.assign(Object.create(lib.SyncChangesModal.prototype),{plugin});
   const conflict={plugin};
   lib.resetContentBackupChoice(transfer,pending);lib.resetContentBackupChoice(conflict);
   return [lib.reviewedContentBackup(transfer).contentBackup,lib.reviewedContentBackup(conflict).contentBackup];
 };
 assert.deepEqual(choices(),[true,true]);
 await lib.setPCBackupMode(plugin,context,'edits');
 assert.deepEqual(choices(),[false,true]);
 await lib.setPCBackupMode(plugin,context,'manual');
 assert.deepEqual(choices(),[false,false]);
 assert.deepEqual(choices({contentBackup:true}),[true,false]);
 plugin.data.activeConnectionId='second';
 assert.deepEqual(choices(),[true,true]);
 await assert.rejects(lib.setPCBackupMode(plugin,context,'edits'));
 plugin.data.activeConnectionId='default';
 await assert.rejects(lib.setPCBackupMode(plugin,context,'bad'));
 let saves=0;plugin.persist=async()=>{if(!saves++)throw Error('disk');};
 await assert.rejects(lib.setPCBackupMode(plugin,context,'standard'),/disk/);
 assert.equal(entry.pcBackupMode,'manual');
 entry.pcBackupMode='unknown';assert.deepEqual(choices(),[true,true]);
});
test('manual backup validates the actual copy, skips identical manual copies and protects later edits',async()=>{
 const f=await changed(),{plugin}=f,path='Docs/One.md';
 const records=plugin.data.backups=[];
 plugin.recordBackup=async receipt=>records.push(receipt);
 plugin.data.connections.default.pcBackupMode='manual';
 const save=()=>lib.saveManualNoteCopy(plugin,path,()=>{});
 const first=await save();
 assert.equal(first.receipt.manual,true);
 assert.equal((await save()).existing,true);
 assert.equal(records.length,1);
 assert.equal(f.bodies.get(first.receipt.backup),'Base\n');
 f.bodies.set(first.receipt.backup,'corrupt');
 const second=await save();
 assert.equal(second.existing,false);
 assert.equal(records.length,2);
 f.bodies.set(path,'later');
 const config=lib.historyBackupConfig(plugin);
 const compared=await lib.compareNoteBackup(f.app,config,second.receipt);
 assert.equal(compared.canRestore,false);
 assert.equal(compared.text,'Base\n');
 const approved={...second.receipt,afterHash:await lib.digest(compared.original)};
 f.bodies.set(path,'newest');
 await assert.rejects(lib.restoreNoteBackup(f.app,config,approved,null,{contentBackup:false}));
 assert.equal(f.bodies.get(path),'newest');
 f.app.workspace.getLeavesOfType=()=>[{view:{file:{path},editor:{getValue:()=> 'unsaved'}}}];
 await assert.rejects(save());
 assert.equal(records.length,2);
});
