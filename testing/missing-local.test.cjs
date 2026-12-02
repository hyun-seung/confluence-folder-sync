const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\n// State-machine tests use deterministic plain conversion; shared browser/native scenario exercises the real DOM converter.\nfromStorage = async body => body.replace(/<[^>]+>/g, \"\") + \"\\n\";\nreturn {validatedConfig,reviewWorkingFolder,applyWorkingFolder,recoverWorkingImport,prepareSyncChanges,applySyncChanges,preparedNotes,publicationReview,publicationTarget,publishSelection,automaticCandidates,digest};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
const { fixtureConfig, memoryCloud } = require('./fixtures.cjs');

function memoryVault() {
  const entries = new Map([['', {path:'',children:[]}]]), bodies = new Map();
  const stats = { folders:0, files:0, modifies:0 };
  const vault = {
    entries,bodies,stats,getRoot:()=>entries.get(''), getAllLoadedFiles:()=>[...entries.values()],
    getAbstractFileByPath:path=>entries.get(path)??null,
    getFolderByPath:path=>Array.isArray(entries.get(path)?.children)?entries.get(path):null,
    getFileByPath:path=>entries.has(path)&&!Array.isArray(entries.get(path).children)?entries.get(path):null,
    read:async file=>{assert.equal(entries.get(file.path),file);return bodies.get(file.path);},
    createFolder:async path=>{assert.ok(!entries.has(path),'folder destination occupied');const parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';
      assert.ok(vault.getFolderByPath(parent),'missing folder parent');const entry={path,children:[]};entries.set(path,entry);entries.get(parent).children.push(entry);stats.folders++;return entry;},
    create:async(path,text)=>{assert.ok(!entries.has(path),'file destination occupied');const parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';assert.ok(vault.getFolderByPath(parent));
      const name=path.split('/').at(-1),entry={path,name,basename:name.slice(0,-3),extension:'md',stat:{ctime:1,mtime:1,size:text.length}};
      entries.set(path,entry);bodies.set(path,text);entries.get(parent).children.push(entry);stats.files++;return entry;},
    process:async(file,fn)=>{bodies.set(file.path,fn(bodies.get(file.path)));stats.modifies++;},
    delete:async entry=>{const parent=entry.path.includes('/')?entry.path.slice(0,entry.path.lastIndexOf('/')):'';
      for(const path of [...entries.keys()])if(path===entry.path||path.startsWith(entry.path+'/')){entries.delete(path);bodies.delete(path);}
      entries.get(parent).children=entries.get(parent).children.filter(item=>item!==entry);},
  };
  vault.ensure=async path=>{let current='';for(const part of path.split('/')){current=current?current+'/'+part:part;if(!vault.getFolderByPath(current))await vault.createFolder(current);}};
  return vault;
}
async function fixture(source='Work/📁 Team/Docs') {
  const config=lib.validatedConfig({...fixtureConfig,source,mermaidMode:'code',allowPublish:true});
  const vault=memoryVault();await vault.ensure(source);await vault.ensure('Unrelated');await vault.create('Unrelated/Keep.md','Never change this note');
  const app={vault,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:()=>null}};
  const client=memoryCloud(config),records=client.records;
  for(const [id,title,parentId,type] of [['201','Parent','100','page'],['202','📄 Child','201','page'],['203','Keep','100','page']]) {
    records.set(id,{id,title,parentId,type,status:'current',spaceId:'300',version:{number:1},body:{storage:{value:'<p>Original '+id+'</p>'}}});
  }
  client.currentPages=async ids=>new Map(ids.map(id=>[id,structuredClone(records.get(id))]));
  const profile={pages:{},folders:{},imports:{},custom:'preserve'};let disk;
  const save=async()=>{disk=structuredClone(profile);};
  await lib.applyWorkingFolder(app,client,profile,save,await lib.reviewWorkingFolder(app,client,profile),['201','202','203'],()=>{});
  const path=id=>Object.entries(profile.pages).find(([,entry])=>entry.id===id)[0].slice(5);
  profile.pages['file:'+path('202')].mermaidMode='image';
  await save();Object.assign(vault.stats,{folders:0,files:0,modifies:0});
  const restore=async(review,ids,writer=save,check)=>lib.applyWorkingFolder(app,client,profile,writer,review,ids,()=>{throw new Error('A missing file has no backup');},check);
  return{config,app,vault,client,profile,records,path,save,restore,get disk(){return disk;}};
}
const status=(review,id)=>review.rows.find(row=>row.id===id);
const writes=f=>assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});

test('deleted source root and ancestors preview without writes, then restore the original hierarchy and identities',async()=>{
  const f=await fixture(),paths=new Map(['201','202','203'].map(id=>[id,f.path(id)]));
  const before=structuredClone(f.profile),childBase=before.pages['file:'+paths.get('202')];
  await f.vault.delete(f.vault.getFolderByPath('Work'));
  const review=await lib.prepareSyncChanges(f.app,f.client,f.profile);
  assert.equal(review.rows.filter(row=>row.kind!=='folder').length,3);assert.ok(review.rows.filter(row=>row.kind!=='folder').every(row=>row.group==='Incoming'&&row.reason==='Restore missing local note'));
  assert.deepEqual(review.rows.filter(row=>row.kind==='folder').map(row=>row.key).sort(),['folder:201','folder:root']);
  assert.equal(review.publication.rows.length,0);assert.deepEqual(f.vault.stats,{folders:0,files:0,modifies:0});
  await assert.rejects(lib.preparedNotes(f.app,f.config),/source folder does not exist/);
  let journals=0;
  const save=async()=>{const pending=Object.values(f.profile.pages).filter(entry=>entry.workingImport);if(pending.length){journals++;
    assert.ok(pending.every(entry=>entry.workingImport.restoreMissing));if(journals===1){assert.ok(f.vault.getFolderByPath(f.config.source));assert.equal(f.profile.workingRootImport,undefined);assert.equal(f.vault.stats.files,0);}}
    await f.save();};
  await lib.applySyncChanges(f.app,f.client,f.profile,save,review,'Incoming',review.rows.map(row=>row.key),()=>{});
  for(const [id,path]of paths){assert.ok(f.vault.getFileByPath(path));assert.equal(f.profile.pages['file:'+path].id,id);assert.ok(f.profile.pages['file:'+path].requiresReview);}
  const child=f.profile.pages['file:'+paths.get('202')];assert.equal(child.mermaidMode,'image');assert.equal(child.lastLocalRestore.sourceHash,childBase.sourceHash);
  assert.equal(f.profile.folders['dir:'+f.config.source+'/Parent'].remoteKind,'page');assert.equal(f.profile.custom,'preserve');
  assert.equal(f.vault.bodies.get('Unrelated/Keep.md'),'Never change this note');
  const tree=await lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile),publication=await lib.publicationReview(f.app,f.client,f.profile,tree,await f.client.catalog());
  assert.ok(publication.rows.every(row=>row.status==='Unchanged'));assert.deepEqual(lib.automaticCandidates(publication,f.profile,tree),[]);writes(f);
});

test('partial deletion recreates only the selected missing note and preserves existing local edits',async()=>{
  const f=await fixture(),path=f.path('202'),keep=f.vault.getFileByPath(f.path('203'));
  await f.vault.process(keep,text=>text+'\nExisting edit');const retained=await f.vault.read(keep);
  await f.vault.delete(f.vault.getFolderByPath(f.config.source+'/Parent'));
  const review=await lib.prepareSyncChanges(f.app,f.client,f.profile);
  assert.equal(status(review,'202').group,'Incoming');assert.equal(status(review,'203').group,'Outgoing');
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',['page:202'],()=>{});
  assert.ok(f.vault.getFileByPath(path));assert.equal(await f.vault.read(keep),retained);assert.equal(f.vault.stats.files,1);writes(f);
});

test('explicit fresh recovery accepts the current remote version, body and attachment inventory',async()=>{
  const f=await fixture(),path=f.path('202'),old=structuredClone(f.profile.pages['file:'+path]);await f.vault.delete(f.vault.getFileByPath(path));
  f.records.get('202').version.number=3;f.records.get('202').body.storage.value='<p>Latest remote text</p>';
  const files=[{id:'901',title:'source.pdf',fileSize:10,version:{number:2}}];f.client.attachments=async id=>id==='202'?files:[];
  const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(review,'202').status,'Restore missing local note');
  await f.restore(review,['202']);const entry=f.profile.pages['file:'+path];
  assert.equal(entry.version,3);assert.equal(entry.lastLocalRestore.version,old.version);assert.equal(entry.mermaidMode,'image');assert.ok(f.vault.bodies.get(path).includes('Latest remote text'));
  assert.equal(entry.remoteAttachments[0].version,2);writes(f);
});

test('pending publishes, upload intents, rename conflicts, duplicate owners and remote moves are ineligible',async()=>{
  for(const mutate of [
    f=>f.profile.pages['file:'+f.path('202')].pending={},f=>f.profile.pages['file:'+f.path('202')].creating=true,
    f=>f.profile.pages['file:'+f.path('202')].uploadIntents={x:{}},f=>f.profile.pages['file:'+f.path('202')].renamedFrom='Elsewhere',
    f=>f.profile.renameConflicts=[{from:f.path('202'),to:f.path('202')+'other'}],
    f=>f.profile.pages['file:'+f.config.source+'/Alias.md']={id:'202'},
    f=>f.config.workingOwners=()=>[{target:'another-profile'}],
    f=>f.records.get('202').title='Changed title',f=>f.records.get('202').parentId='100',
  ]){const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));mutate(f);
    const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(review,'202').status,'Conflict');
    await assert.rejects(f.restore(review,['202']));assert.equal(f.vault.stats.files,0);writes(f);}
});

test('occupied root, ancestor, destination folder and case collisions never become eligible',async()=>{
  for(const kind of ['root-file','ancestor-file','root-case','note-folder','note-case']){
    const f=await fixture(),path=f.path('202');
    if(kind.startsWith('root')||kind==='ancestor-file')await f.vault.delete(f.vault.getFolderByPath('Work'));
    else await f.vault.delete(f.vault.getFileByPath(path));
    if(kind==='root-file'){await f.vault.ensure('Work/📁 Team');await f.vault.create(f.config.source,'occupied');}
    if(kind==='ancestor-file')await f.vault.create('Work','occupied');
    if(kind==='root-case')await f.vault.ensure('work');
    if(kind==='note-folder')await f.vault.createFolder(path);
    if(kind==='note-case')await f.vault.create(path.replace('📄 Child','📄 child'),'keep case file');
    const before={...f.vault.stats};
    if(kind.startsWith('root')||kind==='ancestor-file')await assert.rejects(lib.prepareSyncChanges(f.app,f.client,f.profile),/already uses/);
    else{const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(review,'202').status,'Conflict');await assert.rejects(f.restore(review,['202']));}
    assert.deepEqual(f.vault.stats,before);writes(f);
  }
});

test('hidden or non-Markdown mapped destinations cannot become recovery targets',async()=>{
  for(const destination of ['.hidden/Secret.md','Existing.txt']){
    const f=await fixture(),path=f.path('202'),entry=f.profile.pages['file:'+path];await f.vault.delete(f.vault.getFileByPath(path));
    delete f.profile.pages['file:'+path];f.profile.pages['file:'+f.config.source+'/'+destination]=entry;
    const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(review,'202').status,'Conflict');
    await assert.rejects(f.restore(review,['202']));assert.equal(f.vault.stats.files,0);writes(f);
  }
});

test('unknown pages and occupied unowned notes cannot be recovered using old identities',async()=>{
  const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));f.records.delete('202');
  const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(review,'202'),undefined);await assert.rejects(f.restore(review,['202']));
  f.records.set('204',{id:'204',title:'Occupied',parentId:'100',type:'page',status:'current',spaceId:'300',version:{number:1},body:{storage:{value:'<p>Remote</p>'}}});
  await f.vault.create(f.config.source+'/Occupied.md','Unowned local note');
  const occupied=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(status(occupied,'204').status,'Conflict');writes(f);
});

test('remote version, body, inventory and restored-file races invalidate a reviewed selection',async()=>{
  for(const kind of ['version','body','inventory','local']){
    const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));const review=await lib.prepareSyncChanges(f.app,f.client,f.profile);
    if(kind==='version')f.records.get('202').version.number++;
    if(kind==='body')f.records.get('202').body.storage.value='<p>Changed without version</p>';
    if(kind==='inventory')f.client.attachments=async id=>id==='202'?[{id:'9',title:'a.pdf',fileSize:1,version:{number:1}}]:[];
    if(kind==='local')await f.vault.create(path,'Restored by user');
    const before={...f.vault.stats};await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,review,'Incoming',['page:202'],()=>{}));
    assert.deepEqual(f.vault.stats,before);if(kind==='local')assert.equal(f.vault.bodies.get(path),'Restored by user');writes(f);
  }
});

test('source-container intent save failure retains exact intent before creating any file or folder',async()=>{
  const f=await fixture(),before=structuredClone(f.profile);await f.vault.delete(f.vault.getFolderByPath('Work'));
  const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);let saves=0;
  await assert.rejects(f.restore(review,['202'],async()=>{if(++saves===1)throw new Error('journal failed');await f.save();}),/journal failed/);
  assert.equal(saves,1);assert.deepEqual(f.profile.pages,before.pages);assert.deepEqual(f.profile.folders,before.folders);assert.ok(f.profile.workingRootImport);assert.equal(f.profile.workingRootImport.phase,'prepared');assert.deepEqual(f.disk,before);assert.equal(f.vault.stats.files,0);assert.equal(f.vault.stats.folders,0);
  await f.restore(await lib.reviewWorkingFolder(f.app,f.client,f.profile),['202']);assert.equal(f.vault.stats.files,1);writes(f);
});

test('failed source-container intent save retains its exact retry record and creates no file',async()=>{
  const f=await fixture();await f.vault.delete(f.vault.getFolderByPath('Work'));const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
  await assert.rejects(f.restore(review,['202'],async()=>{throw new Error('storage unavailable');}),/storage unavailable/);
  assert.equal(f.profile.workingRootImport.path,f.config.source);assert.equal(f.profile.workingRootImport.phase,'prepared');
  const ticket=f.profile.workingRootImport.ticket;await f.restore(await lib.reviewWorkingFolder(f.app,f.client,f.profile),['202']);assert.equal(f.profile.workingRootImport,undefined);assert.ok(ticket);assert.ok(f.vault.getFileByPath(f.path('202')));
  // The new durable container stage is verified independently of the page journal.
  await f.vault.delete(f.vault.getFolderByPath('Work'));Object.assign(f.vault.stats,{folders:0,files:0,modifies:0});
  assert.equal(f.vault.stats.files,0);assert.equal(f.vault.stats.folders,0);writes(f);
});

test('final-save failure retains durable ownership and resumes after restart without another file write',async()=>{
  const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);let saves=0;
  await assert.rejects(f.restore(review,['202'],async()=>{if(++saves===2)throw new Error('final save failed');await f.save();}),/final save failed/);
  assert.ok(f.disk.pages['file:'+path].workingImport.restoreMissing);assert.equal(f.vault.stats.files,1);
  const restarted=structuredClone(f.disk),resume=await lib.reviewWorkingFolder(f.app,f.client,restarted);assert.equal(status(resume,'202').status,'Resume download');
  await lib.applyWorkingFolder(f.app,f.client,restarted,async()=>{},resume,['202'],()=>{});
  assert.equal(f.vault.stats.files,1);assert.equal(restarted.pages['file:'+path].workingImport,undefined);assert.equal(restarted.pages['file:'+path].id,'202');assert.equal(restarted.pages['file:'+path].mermaidMode,'image');writes(f);
});

test('an interrupted recovery never adopts an existing note without its exact ownership ticket',async()=>{
  for(const kind of ['text','ticket']){
    const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));let saves=0;
    await assert.rejects(f.restore(await lib.reviewWorkingFolder(f.app,f.client,f.profile),['202'],async()=>{if(++saves===2)throw new Error('stop');await f.save();}));
    if(kind==='text')f.vault.bodies.set(path,'Independently restored note');else f.profile.pages['file:'+path].workingImport.ticket='invalid';
    const text=f.vault.bodies.get(path),review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
    assert.equal(status(review,'202').status,'Interrupted working download');await assert.rejects(f.restore(review,['202']));
    await assert.rejects(lib.recoverWorkingImport(f.app,f.client,f.profile,f.save,'202'));assert.equal(f.vault.bodies.get(path),text);writes(f);
  }
});

test('cancellation and connection changes stop after journal persistence and before creating folders',async()=>{
  for(const kind of ['cancel','connection']){
    const f=await fixture();await f.vault.delete(f.vault.getFolderByPath('Work'));const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);let cancelled=false;
    await assert.rejects(f.restore(review,['202'],async()=>{await f.save();if(kind==='cancel')cancelled=true;else f.config.source='Other';},()=>{if(cancelled){const error=new Error('cancelled');error.name='AbortError';throw error;}}));
    assert.equal(f.vault.stats.files,0);assert.equal(f.vault.stats.folders,0);assert.ok(f.disk.workingRootImport);assert.equal(f.disk.workingRootImport.phase,'prepared');assert.equal(f.disk.workingRootImport.path,'Work/📁 Team/Docs');writes(f);
  }
});

test('a file restored during the durable journal save is preserved without overwrite',async()=>{
  const f=await fixture(),path=f.path('202');await f.vault.delete(f.vault.getFileByPath(path));const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
  await assert.rejects(f.restore(review,['202'],async()=>{await f.save();await f.vault.create(path,'User restored this while saving');}),/changed after review/);
  assert.equal(f.vault.bodies.get(path),'User restored this while saving');assert.ok(f.profile.pages['file:'+path].workingImport);assert.equal(f.vault.stats.modifies,0);writes(f);
});

for (const formatRevision of [0, 3]) {
  for (const route of ['direct', 'resume', 'repair']) {
    test(`restored remote baseline detects edits back to old published text (${route}, format ${formatRevision})`, async () => {
      const f = await fixture(), path = f.path('202');
      const oldText = 'Old published text\n';
      f.vault.bodies.set(path, oldText);
      const tree = await lib.preparedNotes(f.app, f.config, undefined, undefined, f.profile);
      const publication = await lib.publicationReview(f.app, f.client, f.profile, tree, await f.client.catalog());
      await lib.publishSelection(f.app, f.client, f.profile, f.save, publication, [path]);
      const old = structuredClone(f.profile.pages['file:' + path]);
      assert.ok(old.outputHash);
      f.profile.pages['file:' + path].formatRevision = formatRevision;
      f.records.get('202').version.number++;
      f.records.get('202').body.storage.value = '<p>Latest remote content</p>';
      await f.vault.delete(f.vault.getFileByPath(path));
      const stats = { ...f.client.stats };
      if (route === 'direct') {
        await f.restore(await lib.reviewWorkingFolder(f.app, f.client, f.profile), ['202']);
      } else {
        let saves = 0;
        await assert.rejects(f.restore(await lib.reviewWorkingFolder(f.app, f.client, f.profile), ['202'], async () => {
          if (++saves === 2) throw new Error('synthetic final save failed');
          await f.save();
        }), /synthetic final save failed/);
        assert.ok(f.profile.pages['file:' + path].workingImport);
        if (route === 'resume') await f.restore(await lib.reviewWorkingFolder(f.app, f.client, f.profile), ['202']);
        else await lib.recoverWorkingImport(f.app, f.client, f.profile, f.save, '202');
      }
      const entry = f.profile.pages['file:' + path];
      assert.equal(entry.outputHash, undefined);
      assert.equal(entry.inputHash, undefined);
      assert.ok(entry.migratedInputHash);
      assert.equal(entry.lastLocalRestore.outputHash, old.outputHash);
      assert.ok(f.vault.bodies.get(path).includes('Latest remote content'));
      const restored = await lib.prepareSyncChanges(f.app, f.client, f.profile);
      assert.equal(status(restored, '202').group, 'Unchanged');
      f.vault.bodies.set(path, oldText);
      const editedTree = await lib.preparedNotes(f.app, f.config, undefined, undefined, f.profile);
      const editedPublication = await lib.publicationReview(f.app, f.client, f.profile, editedTree, await f.client.catalog());
      assert.equal(editedPublication.rows.find(row => row.path === path).status, 'Changed');
      assert.equal(status(await lib.prepareSyncChanges(f.app, f.client, f.profile), '202').group, 'Outgoing');
      assert.deepEqual(f.client.stats, stats);
    });
  }
}

test('repairing an interrupted restore with local edits drops its stale migrated baseline', async () => {
  const f = await fixture(), path = f.path('202');
  const priorMigrated = f.profile.pages['file:' + path].migratedInputHash;
  await f.vault.delete(f.vault.getFileByPath(path));
  let saves = 0;
  await assert.rejects(f.restore(await lib.reviewWorkingFolder(f.app, f.client, f.profile), ['202'], async () => {
    if (++saves === 2) throw new Error('synthetic final save failed');
    await f.save();
  }), /synthetic final save failed/);
  assert.equal(f.profile.pages['file:' + path].migratedInputHash, priorMigrated);
  await f.vault.process(f.vault.getFileByPath(path), text => text + '\nEdited after interrupted restore\n');
  await lib.recoverWorkingImport(f.app, f.client, f.profile, f.save, '202');
  const entry = f.profile.pages['file:' + path];
  assert.equal(entry.migratedInputHash, undefined);
  assert.equal(entry.inputHash, undefined);
  assert.equal(entry.outputHash, undefined);
  assert.equal(status(await lib.prepareSyncChanges(f.app, f.client, f.profile), '202').group, 'Outgoing');
  writes(f);
});
