const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), fsp = require('node:fs/promises'), path = require('node:path'), os = require('node:os');
const { freshFixture } = require('./fresh-folder-fixture.cjs');
class SyntheticAdapter {
  constructor(base) { this.base = base; }
  getBasePath() { return this.base; }
  async stat(relative) { try { const stat = await fsp.lstat(path.join(this.base, relative)); return {type: stat.isDirectory() ? 'folder' : 'file'}; } catch (error) { if(error.code==='ENOENT')return null;throw error; } }
  async list(relative) { const entries=await fsp.readdir(path.join(this.base,relative),{withFileTypes:true});return {files:entries.filter(e=>!e.isDirectory()).map(e=>relative+'/'+e.name),folders:entries.filter(e=>e.isDirectory()).map(e=>relative+'/'+e.name)}; }
}
const api = {Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{},Platform:{isDesktopApp:true},FileSystemAdapter:SyntheticAdapter};
const lib = new Function('require','module',fs.readFileSync('main.js','utf8')+';return {syncRecoveryScope,prepareLatestCleanup,applyLatestCleanup,prepareSyncRecovery,applySyncRecovery,ApiError,prepareLocalFolderCleanup,applyLocalFolderCleanup,resumeLocalFolderCleanup,endLocalFolderCleanup,cleanupValidateJournal,cleanupNativeInspect,inspectPCNote,cleanupNativeRemoveEmpty,freshUnknown,assertNoLocalPathJob,assertFreshConnectionWrite,ConfluenceFolderSync,loadPluginData};')(name=>name==='obsidian'?api:require(name),{exports:{}});
async function fixture(t, relatives=['Old']) {
  const f=freshFixture(['Docs',...relatives.map(p=>'Docs/'+p)]), base=await fsp.mkdtemp(path.join(os.tmpdir(),'cfs-cleanup-'));
  t.after(()=>fsp.rm(base,{recursive:true,force:true}));
  for(const relative of ['Docs',...relatives.map(p=>'Docs/'+p)])await fsp.mkdir(path.join(base,relative),{recursive:true});
  f.vault.adapter=new SyntheticAdapter(base);
  const indexedFolder=f.vault.getFolderByPath,indexedAbstract=f.vault.getAbstractFileByPath;
  f.vault.getFolderByPath=p=>fs.existsSync(path.join(base,p))?indexedFolder(p):null;
  f.vault.getAbstractFileByPath=p=>fs.existsSync(path.join(base,p))?indexedAbstract(p):null;
  for(let i=0;i<relatives.length;i++){const relative='Docs/'+relatives[i],id=String(600+i);f.profile.folders['dir:'+relative]={id,title:relatives[i].split('/').at(-1),parent:'100',remoteKind:'folder'};}
  let reads=0,catalogs=0;
  f.client.get=async route=>{reads++;if(route.endsWith('/folders/100'))return {id:'100',type:'folder',spaceId:'300',status:'current'};throw new lib.ApiError('folder read',404);};
  f.client.catalog=async()=>{catalogs++;return new Map();};
  f.config.checkLocalPathWrite=()=>{};f.config.prepareCleanupPersistence=()=>{f.plugin.data.freshPersistence=1;};
  f.syncDisk();await f.plugin.exclusive(async()=>{}, {fresh:true});
  f.plugin.freshSavingScopes=1;
  return {...f,base,get disk(){return f.disk;},set disk(value){f.disk=value;},get counts(){return {reads,catalogs};},save:()=>f.plugin.persist()};
}
const choose=review=>review.rows.filter(r=>r.eligible).map(r=>r.key);
async function apply(f,review){const keys=choose(review);return lib.applyLocalFolderCleanup(f.app,f.client,f.profile,f.save,review,keys,keys);}
test('producer review keeps404 unproven, requires own attestation, releases only explicit deepest empty paths',async t=>{
  const f=await fixture(t,['Old','Old/Child']),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);
  assert.equal(review.rows.length,2);assert.ok(review.rows.every(r=>r.eligible&&r.origin==='user-attested-local-cleanup'));
  await assert.rejects(lib.applyLocalFolderCleanup(f.app,f.client,f.profile,f.save,review,choose(review),[]),/Confirm/);
  await assert.rejects(lib.applyLocalFolderCleanup(f.app,f.client,f.profile,f.save,review,['dir:Docs/Old'],['dir:Docs/Old']),/child/);
  assert.equal(await apply(f,review),2);assert.equal(fs.existsSync(path.join(f.base,'Docs/Old')),false);
  assert.deepEqual(f.profile.folders,{});assert.equal(f.profile.localFolderCleanup,undefined);assert.equal(f.disk.profiles[review.target].lastLocalFolderCleanup.rows.length,2);lib.freshUnknown(f.profile);
});
test('complete catalog/root and per-id failures never permit the local fallback',async t=>{
 for(const mode of ['401','403','timeout','malformed','current-outside','root-denied','unstable','partial']) {
  const f=await fixture(t);const original=f.client.get;let catalogCalls=0;
  if(mode==='unstable')f.client.catalog=async()=>++catalogCalls===1?new Map():new Map([['800',{id:'800',type:'folder',title:'New',parentId:'100'}]]);
  else if(mode==='partial')f.client.catalog=async()=>{throw Error('partial catalog failed');};
  else f.client.get=async route=>{if(route.endsWith('/folders/100')){if(mode==='root-denied')throw new lib.ApiError('root',403);return original(route);}if(/^\d+$/.test(mode))throw new lib.ApiError('folder',Number(mode));if(mode==='timeout')throw Error('timeout');if(mode==='malformed')return null;return{id:'600',type:'folder',spaceId:'300',status:'current',parentId:'999'};};
  try{const review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);assert.ok(review.rows.every(r=>!r.eligible));}catch(error){assert.ok(['unstable','partial','root-denied'].includes(mode),mode+': '+error.message);}
  assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')));assert.ok(f.profile.folders['dir:Docs/Old']);assert.equal(f.profile.localFolderCleanup,undefined);
 }
});
test('only exact typed same-space trashed200 is confirmed; current/foreign identities remain blocked',async t=>{
 for(const status of ['trashed','deleted','current','malformed']){const f=await fixture(t),get=f.client.get;f.client.get=async route=>route.endsWith('/folders/100')?get(route):{id:status==='malformed'?'601':'600',type:'folder',spaceId:'300',status};const review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);assert.equal(review.rows[0].eligible,['trashed','deleted'].includes(status));if(review.rows[0].eligible)assert.equal(review.rows[0].origin,'confirmed-remote-removal');}
});
test('hidden files, unmapped children, structural parents, page folders, excluded and peer-owned nodes preserve everything',async t=>{
 for(const mode of ['hidden','unmapped','page-parent','page-kind','excluded','peer','shared-id']){const f=await fixture(t);if(mode==='hidden')await fsp.writeFile(path.join(f.base,'Docs/Old/.space'),'keep');if(mode==='unmapped')await fsp.mkdir(path.join(f.base,'Docs/Old/Unknown'));if(mode==='page-parent')f.profile.pages['file:Docs/Old/Missing.md']={id:'701'};if(mode==='page-kind')f.profile.folders['dir:Docs/Old'].remoteKind='page';if(mode==='excluded')f.config.excludedPaths='Old/Keep.md';if(mode==='peer')f.config.localPathConnections=()=>[{id:'other'}];if(mode==='shared-id')f.config.folderOwners=()=>[{target:'peer',path:'dir:Elsewhere'}];f.syncDisk();const review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);assert.equal(review.rows[0].eligible,false,mode);assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')));assert.ok(f.profile.folders['dir:Docs/Old']);}
});
test('real hidden-file arrival at native rmdir retains file, mapping and durable intent',async t=>{
 const f=await fixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile),original=fsp.rmdir;let entered=false;
 fsp.rmdir=async absolute=>{entered=true;await fsp.writeFile(path.join(absolute,'.sentinel'),'keep');return original(absolute);};
 try{await assert.rejects(apply(f,review));}finally{fsp.rmdir=original;}
 assert.equal(entered,true);assert.equal(await fsp.readFile(path.join(f.base,'Docs/Old/.sentinel'),'utf8'),'keep');assert.ok(f.profile.folders['dir:Docs/Old']);assert.ok(f.disk.profiles[review.target].localFolderCleanup);
});
test('save-before and unknown-save producer faults prevent filesystem writes and preserve serialized peer state',async t=>{
 for(const mode of ['before','unreadable','divergent']){const f=await fixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);let writes=0,save=f.plugin.saveData,load=f.plugin.loadData;f.plugin.saveData=async value=>{writes++;if(mode!=='before')await save(value);if(mode==='unreadable')f.plugin.loadData=async()=>{throw Error('offline storage');};if(mode==='divergent'){let d=f.disk;d.peerMarker='preserve';f.disk=d;}throw Error('save response lost');};await assert.rejects(apply(f,review));assert.equal(writes,1);assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')));if(mode!=='before'){assert.ok(f.plugin.persistenceHold);let later=0;f.plugin.saveData=async()=>later++;await assert.rejects(async()=>f.plugin.persist());assert.equal(later,0);}f.plugin.loadData=load;}
});
test('lost syscall response is reconciled after serialized restart without deleting a present replacement',async t=>{
 const f=await fixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile),original=fsp.rmdir;
 fsp.rmdir=async absolute=>{await original(absolute);throw Error('synthetic removal response lost');};
 try{await assert.rejects(apply(f,review));}finally{fsp.rmdir=original;}
 assert.equal(fs.existsSync(path.join(f.base,'Docs/Old')),false);const stored=f.disk;
 f.plugin.data=lib.loadPluginData(JSON.parse(JSON.stringify(stored)));const profile=f.plugin.data.profiles[review.target];f.plugin.confirmedFreshData=structuredClone(stored);
 assert.equal(await lib.resumeLocalFolderCleanup(f.app,f.client,profile,()=>f.plugin.persist()),1);assert.equal(profile.folders['dir:Docs/Old'],undefined);
 const g=await fixture(t),r=await lib.prepareLocalFolderCleanup(g.app,g.client,g.profile);let fail=true;const saved=g.plugin.saveData;g.plugin.saveData=async value=>{await saved(value);if(fail&&value.profiles[r.target].localFolderCleanup?.phase==='prepared'){fail=false;throw Error('saved response lost');}};
 // Stop after the durable prepared producer state, before the first rmdir.
 let calls=0;await assert.rejects(lib.applyLocalFolderCleanup(g.app,g.client,g.profile,g.save,r,choose(r),choose(r),()=>{if(++calls>1)throw Error('cancel');}));
 assert.ok(g.profile.localFolderCleanup);await assert.rejects(lib.resumeLocalFolderCleanup(g.app,g.client,g.profile,g.save),/present after/);assert.ok(fs.existsSync(path.join(g.base,'Docs/Old')));await lib.endLocalFolderCleanup(g.app,g.client,g.profile,g.save);assert.equal(g.profile.localFolderCleanup,undefined);assert.ok(g.profile.folders['dir:Docs/Old']);
});
test('already absent records require the same attestation and release honestly with no removal syscall',async t=>{
 const f=await fixture(t);await fsp.rmdir(path.join(f.base,'Docs/Old'));const review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);assert.equal(review.rows[0].nativeProof.absent,true);const original=fsp.rmdir;fsp.rmdir=()=>{throw Error('must not call');};try{assert.equal(await apply(f,review),1);}finally{fsp.rmdir=original;}
});
test('cleanup request budget grows linearly with rows and has constant complete traversals',async t=>{
 const f=await fixture(t,Array.from({length:24},(_,i)=>'Empty-'+i)),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);await apply(f,review);assert.equal(f.counts.catalogs,6);assert.equal(f.counts.reads,12+24*4); // Two traversals per review/apply boundary and four GETs per candidate.
});
test('cancel between producer rows retains truthful partial journal; unknown nested fields, fresh/setup/automatic and rename gates remain closed',async t=>{
 const f=await fixture(t,['One','Two']),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile),save=f.save;
 let released=false;f.save=async()=>{await save();released=Object.values(f.profile.localFolderCleanup?.rows??[]).some(row=>row.state==='released');};
 await assert.rejects(lib.applyLocalFolderCleanup(f.app,f.client,f.profile,f.save,review,choose(review),choose(review),()=>{if(released)throw Error('cancelled between rows');}),/cancelled/);
 assert.equal(f.profile.localFolderCleanup.rows.filter(row=>row.state==='released').length,1);assert.equal(f.profile.localFolderCleanup.rows.filter(row=>row.state==='prepared').length,1);
 const durable=JSON.parse(JSON.stringify(f.disk));const loaded=lib.loadPluginData(durable),profile=loaded.profiles[review.target];lib.freshUnknown(profile);assert.deepEqual(profile.localFolderCleanup,f.profile.localFolderCleanup);
 assert.throws(()=>lib.assertNoLocalPathJob(profile),/empty-folder/);assert.throws(()=>lib.assertFreshConnectionWrite({data:loaded}),/empty-folder/);
 for(const mutate of [j=>j.schema=999,j=>j.unknown=false,j=>j.rows[0].origin='deleted404',j=>j.rows[0].nativeProof.unknown=1,j=>j.rows[0].originalMapping.unknown=1]){const j=structuredClone(profile.localFolderCleanup);mutate(j);assert.throws(()=>lib.cleanupValidateJournal(j));}
 const old=lib.loadPluginData({});assert.equal(old.profiles.localFolderCleanup,undefined);assert.deepEqual(lib.loadPluginData({...durable,privatePeerMetadata:{unchanged:['yes']}}).privatePeerMetadata,{unchanged:['yes']});
});
test('stale index after physical removal keeps mapping plus intent until a later observed reconciliation',async t=>{
 const f=await fixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);const get=f.vault.getAbstractFileByPath;f.vault.getAbstractFileByPath=p=>p==='Docs/Old'?{path:p,children:[]}:get(p);
 await assert.rejects(apply(f,review),/file list/);assert.equal(fs.existsSync(path.join(f.base,'Docs/Old')),false);assert.ok(f.profile.folders['dir:Docs/Old']);assert.ok(f.profile.localFolderCleanup);
 f.vault.getAbstractFileByPath=get;assert.equal(await lib.resumeLocalFolderCleanup(f.app,f.client,f.profile,f.save),1);assert.equal(f.profile.folders['dir:Docs/Old'],undefined);
});
test('token/context/mapping/exclusion changes during final guards invalidate original review; recreated empty node is preserved',async t=>{
 for(const mode of ['mapping','exclusions','token','recreated']){const f=await fixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);if(mode==='mapping')f.profile.folders['dir:Docs/Old'].title='Changed';if(mode==='exclusions')f.config.excludedPaths='Old/';if(mode==='token')f.config.checkLocalPathWrite=()=>{throw Error('token changed');};if(mode==='recreated'){await fsp.rename(path.join(f.base,'Docs/Old'),path.join(f.base,'Docs/Original'));await fsp.mkdir(path.join(f.base,'Docs/Old'));}await assert.rejects(apply(f,review));assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')));assert.ok(f.profile.folders['dir:Docs/Old']);}
});
test('PC note inspection rejects changed native identity, hard links and directories',async t=>{
  const f=await fixture(t),relative='Docs/Old/One.md',file=path.join(f.base,relative);
  await fsp.writeFile(file,'same');
  const proof=await lib.inspectPCNote(f.app,f.config,relative);
  assert.equal(proof.absent,false);
  await fsp.rename(file,file+'.old');
  await fsp.writeFile(file,'same');
  await assert.rejects(lib.inspectPCNote(f.app,f.config,relative,proof));
  await fsp.link(file,file+'.linked');
  await assert.rejects(lib.inspectPCNote(f.app,f.config,relative));
  await assert.rejects(lib.inspectPCNote(f.app,f.config,'Docs/Old'));
});

async function movedFixture(t, nested=false) {
  const {remote}=require('./local-paths-fixture.cjs');
  const f=freshFixture(['Docs','Docs/Old',...(nested?['Docs/Old/Child']:[])]);
  f.profile.folders['dir:Docs/Old']={id:'600',title:'Old',parent:'100',remoteKind:'folder'};
  remote(f,'600','folder','New');
  if (nested) {
    f.profile.folders['dir:Docs/Old/Child']={id:'601',title:'Child',parent:'600',remoteKind:'folder'};
    remote(f,'601','folder','Child','600');
  }
  f.config.verifySyncRecoveryPersistence=async()=>true;
  const plan=await lib.prepareSyncRecovery(f.app,f.client,f.profile);
  const result=await lib.applySyncRecovery(f.app,f.client,f.profile,async()=>{},plan,plan.rows.map(r=>r.key));
  assert.equal(result.verified,true);
  const base=await fsp.mkdtemp(path.join(os.tmpdir(),'cfs-moved-'));
  t.after(()=>fsp.rm(base,{recursive:true,force:true}));
  for(const dir of f.dirs) await fsp.mkdir(path.join(base,dir),{recursive:true});
  f.vault.adapter=new SyntheticAdapter(base);
  for (const method of ['getFolderByPath','getAbstractFileByPath']) {
    const indexed=f.vault[method];
    f.vault[method]=p=>fs.existsSync(path.join(base,p))?indexed(p):null;
  }
  f.config.prepareCleanupPersistence=()=>{f.plugin.data.freshPersistence=1;};
  f.syncDisk();await f.plugin.exclusive(async()=>{}, {fresh:true});f.plugin.freshSavingScopes=1;
  return {...f,base,save:()=>f.plugin.persist()};
}

test('a reviewed same-ID directory move can clean only the old empty tree and retains all current links',async t=>{
  const f=await movedFixture(t,true),links=structuredClone(f.profile.folders);
  const review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);
  assert.deepEqual(choose(review),['dir:Docs/Old/Child','dir:Docs/Old'],JSON.stringify(review.rows.map(r=>r.reason)));
  assert.ok(review.rows.every(row=>row.origin==='moved-folder'));
  await assert.rejects(lib.applyLocalFolderCleanup(f.app,f.client,f.profile,f.save,review,['dir:Docs/Old']),/child/);
  assert.equal(await apply(f,review),2);
  assert.deepEqual(f.profile.folders,links);
  assert.equal(links['dir:Docs/New/Child'].id,'601');
  assert.ok(fs.existsSync(path.join(f.base,'Docs/New/Child')));
  assert.ok(!fs.existsSync(path.join(f.base,'Docs/Old')));
  assert.deepEqual((await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile)).rows,[]);
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});

test('a new remote folder reusing the old name protects the previous path',async t=>{
  const f=await movedFixture(t);
  require('./local-paths-fixture.cjs').remote(f,'777','folder','OLD');
  assert.deepEqual(choose(await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile)),[]);
  assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')));
});

test('resume reconfirms absent children even when their reviewed parent is already gone',async t=>{
  const f=await movedFixture(t,true),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);
  const save=f.save;
  f.save=async()=>{await save();if(f.profile.localFolderCleanup?.phase==='committing') throw Error('response lost');};
  await assert.rejects(apply(f,review),/response lost/);
  assert.equal(await lib.resumeLocalFolderCleanup(f.app,f.client,f.profile,save),2);
  assert.equal(f.profile.localFolderCleanup,undefined);
  assert.ok(fs.existsSync(path.join(f.base,'Docs/New/Child')));
});

test('moved-folder cleanup rechecks previous ownership, contents, backup, destination and remote identity',async t=>{
  for (const mode of ['hidden','personal','new-link','foreign','backup','destination','remote']) {
    const f=await movedFixture(t),review=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);
    assert.equal(choose(review).length,1,mode);
    if (mode==='hidden'||mode==='personal') await fsp.writeFile(path.join(f.base,'Docs/Old',mode==='hidden'?'.hidden':'personal.md'),'keep');
    if (mode==='new-link') f.profile.pages['file:Docs/Old/Another.md']={id:'900'};
    if (mode==='foreign') f.config.localPathConnections=()=>[{id:'other'}];
    if (mode==='backup') f.bodies.set(f.profile.lastSyncRecovery.backup.path,'corrupt');
    if (mode==='destination') await fsp.rmdir(path.join(f.base,'Docs/New'));
    if (mode==='remote') f.client.records.get('600').title='Changed again';
    await assert.rejects(apply(f,review));
    assert.ok(fs.existsSync(path.join(f.base,'Docs/Old')),mode);
    assert.equal(f.profile.folders['dir:Docs/New'].id,'600');
  }
});

async function cleanupDownloadFixture(t,relatives) {
 const f=await fixture(t,relatives),get=f.client.get;
 f.client.readOnly=true;
 f.client.get=async route=>route.endsWith('/folders/100')?get(route):
   {id:route.split('/').at(-1),type:'folder',spaceId:'300',status:'trashed'};
 const scope=lib.syncRecoveryScope(f.config);
 const plan={...scope,
   review:{recovery:scope,rows:Object.entries(f.profile.folders).map(([key,e])=>({recovery:{missingFolder:true,from:key.slice(4),id:e.id}}))}};
 f.prepare=async()=>{plan.cleanup=await lib.prepareLatestCleanup(f.app,f.client,f.profile,plan);return plan.cleanup;};
 f.completed={};f.plan=plan;
 f.apply=paths=>{plan.cleanupSelection=new Set(paths);return lib.applyLatestCleanup(f.plugin,f,plan,plan.review,{counts:f.completed});};
 return f;
}
test('latest download can remove a verified empty subtree only after selecting every child',async t=>{
 const f=await cleanupDownloadFixture(t,['Old','Old/Child']);
 const choices=await f.prepare();
 assert.deepEqual(choices?.folders.map(({row})=>row.path),['Docs/Old/Child','Docs/Old']);
 await assert.rejects(f.apply(['Docs/Old']));
 assert.ok(fs.existsSync(path.join(f.base,'Docs/Old/Child')));
 await f.apply(['Docs/Old','Docs/Old/Child']);
 assert.equal(f.completed.cleanedFolders,2);
 assert.equal(fs.existsSync(path.join(f.base,'Docs/Old')),false);
 assert.deepEqual(f.profile.folders,{});
});
test('latest download does not admit a 404 folder or remove folders with a new hidden file',async t=>{
 const f=await cleanupDownloadFixture(t,['Old']);
 const get=f.client.get;
 f.client.get=async route=>{if(route.endsWith('/folders/100'))return get(route);throw new lib.ApiError('GET',404);};
 assert.equal(await f.prepare(),undefined);
 f.client.get=get;
 assert.equal((await f.prepare()).folders.length,1);
 await fsp.writeFile(path.join(f.base,'Docs/Old/.hidden'),'personal');
 await assert.rejects(f.apply(['Docs/Old']));
 assert.equal(await fsp.readFile(path.join(f.base,'Docs/Old/.hidden'),'utf8'),'personal');
 assert.ok(f.profile.folders['dir:Docs/Old']);
});
test('folder preview requires every approved note and never relaxes the physical empty check',async t=>{
 const f=await cleanupDownloadFixture(t,['Old']);
 const note='Docs/Old/Note.md';
 await fsp.writeFile(path.join(f.base,note),'Base');
 f.profile.pages['file:'+note]={id:'701'};
 f.plan.review.rows.push({recovery:{kind:'page',from:note,oldId:'701',missingPage:true,removalProof:'test',
   oldRemoteProof:{kind:'non-current',id:'701',status:'trashed'},localText:'Base'}});
 const choices=await f.prepare();
 assert.deepEqual(choices.folders[0].requires,[note]);
 await assert.rejects(f.apply(['Docs/Old']));
 const actual=await lib.prepareLocalFolderCleanup(f.app,f.client,f.profile);
 assert.equal(choose(actual).length,0);
 assert.equal(await fsp.readFile(path.join(f.base,note),'utf8'),'Base');
 f.plan.review.rows.pop();
 f.plan.locations=[{kind:'page',mode:'same-id',from:note,to:'Docs/Note.md'}];
 assert.equal((await f.prepare()).folders.length,1);
 await assert.rejects(f.apply(['Docs/Old']));
 f.plan.locations[0].to='Docs/Old/Renamed.md';
 assert.equal(await f.prepare(),undefined);
});
