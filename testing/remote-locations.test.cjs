const test = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {fixture, own, remote, metadata} = require('./local-paths-fixture.cjs');
const lib = new Function('require','module',readFileSync('main.js','utf8') + '\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";\nreturn {prepareSyncChanges,routineRemoteLocationRows,applyRoutineRemoteLocations,applySyncChanges,connectionContext,assertConnection,publicationTarget};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
async function setup(dirs=['Docs']) {
  const f = fixture(dirs), plugin=f.plugin;
  f.app.secretStorage={getSecret:()=> 'synthetic-token'};
  f.config.verifySyncRecoveryPersistence=async expected => { assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)],expected); return true; };
  const process=f.vault.process; f.vault.process=async(file,fn)=>{await process(file,fn);file.stat.size=f.bodies.get(file.path).length;};
  plugin.t=(text,values={})=>text.replace(/\{(\w+)\}/g,(_,key)=>values[key]??'{'+key+'}'); plugin.language='en';
  plugin.withConnection=async task=>task({client:f.client,config:f.config,profile:f.profile,save:f.save});
  plugin.operation=async(_title,task)=>plugin.withConnection(task);
  let confirmations=0; plugin.confirm=async()=>{confirmations++;return true;};
  const context=lib.connectionContext(plugin), modal={plugin,app:f.app,t:plugin.t,opened:true,selected:new Set(),recoveryChoices:{},localRecoveryChoices:{},
    checkConnection(){lib.assertConnection(plugin,context);},guard(){this.checkConnection();assert.equal(this.cancelled,false);},render(){},
    selectedRows(group){return this.review.rows.filter(row=>row.group===group&&this.selected.has(row.key)&&row.recovery?.selectable);},
    async load(){this.review=await lib.prepareSyncChanges(f.app,f.client,f.profile);this.selected.clear();},
  };
  modal.cancelled=false;
  return {...f,modal,get confirmations(){return confirmations;}};
}
function rename(f,id,title){const page=f.client.records.get(id);page.title=title;page.version.number++;}
function noRemoteWrites(f){assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});}

test('location review preserves unrelated selections on cancel and verifies them after applying',async()=>{
  const f=await setup();
  await own(f,'Docs/Old.md','201');await own(f,'Docs/Other.md','202');
  rename(f,'201','New');
  f.client.records.get('202').version.number++;f.client.records.get('202').body.storage.value='<p>Unrelated</p>';
  await f.modal.load();
  f.modal.selected.add('page:202');
  let confirmed=false;
  f.plugin.confirm=async()=>{confirmed=true;return false;};
  await lib.applyRoutineRemoteLocations(f.modal);
  assert.ok(confirmed && f.bodies.has('Docs/Old.md'));
  assert.deepEqual([...f.modal.selected],['page:202']);
  f.plugin.confirm=async()=>true;
  await lib.applyRoutineRemoteLocations(f.modal);
  assert.ok(f.bodies.has('Docs/New.md'));
  assert.deepEqual([...f.modal.selected],['page:202']);
  noRemoteWrites(f);
});

test('read-only PC follows same-ID remote rename in one reviewed batch, then selects only fresh content imports',async()=>{
  const f=await setup();await own(f,'Docs/Old.md','201');await own(f,'Docs/Other.md','202');
  f.config.allowPublish=f.data.settings.allowPublish=false;f.config.connectionMode=f.data.settings.connectionMode='read-only';
  rename(f,'201','New');f.client.records.get('201').body.storage.value='<p>New remote body</p>';
  f.client.records.get('202').version.number++;f.client.records.get('202').body.storage.value='<p>Unrelated update</p>';
  await f.modal.load();assert.deepEqual(lib.routineRemoteLocationRows(f.modal.review).map(row=>row.id),['201']);
  await lib.applyRoutineRemoteLocations(f.modal);
  assert.equal(f.confirmations,1);assert.equal(f.bodies.has('Docs/Old.md'),false);assert.equal(f.bodies.get('Docs/New.md'),'Base\n');
  assert.equal(f.profile.pages['file:Docs/New.md'].id,'201');assert.equal(f.modal.group,'Incoming');
  const selected=f.modal.review.rows.filter(row=>f.modal.selected.has(row.key));assert.deepEqual(selected.map(row=>row.id),['201']);
  assert.ok(selected.every(row=>row.group==='Incoming'));assert.match(f.modal.status,/Content updates ready to import: 1/);noRemoteWrites(f);
});

test('local edits, occupied destinations and unknown input baselines never enter the routine batch',async()=>{
  for(const mode of ['edited','occupied','unknown']) {
    const f=await setup();await own(f,'Docs/Old.md','201');rename(f,'201','New');
    if(mode==='edited')f.bodies.set('Docs/Old.md','My changes\n');
    if(mode==='occupied')f.bodies.set('Docs/New.md','Unrelated\n');
    if(mode==='unknown')f.profile.pages['file:Docs/Old.md'].inputHash='different-input';
    await f.modal.load();assert.equal(lib.routineRemoteLocationRows(f.modal.review).length,0,mode);
    await lib.applyRoutineRemoteLocations(f.modal);assert.equal(f.confirmations,0);assert.ok(f.bodies.has('Docs/Old.md'));noRemoteWrites(f);
  }
});

test('a new local change after review invalidates the routine shortcut before confirmation or moving',async()=>{
  const f=await setup();await own(f,'Docs/Old.md','201');rename(f,'201','New');await f.modal.load();
  assert.equal(lib.routineRemoteLocationRows(f.modal.review).length,1);f.bodies.set('Docs/Old.md','Unsaved until now\n');
  await lib.applyRoutineRemoteLocations(f.modal);assert.equal(f.confirmations,0);assert.equal(f.bodies.get('Docs/Old.md'),'Unsaved until now\n');
  assert.equal(f.bodies.has('Docs/New.md'),false);assert.match(f.modal.status,/Local inputs or related locations changed/);noRemoteWrites(f);
});

test('changed attachment input after review invalidates the shortcut even when note text is unchanged',async()=>{
  const f=await setup();await own(f,'Docs/Old.md','201','Base\n![](image.png)\n');f.bodies.set('Docs/image.png','original image');
  const tree=await f.lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile);
  f.profile.pages['file:Docs/Old.md'].inputHash=tree.notes.find(note=>note.path==='Docs/Old.md').inputHash;
  rename(f,'201','New');await f.modal.load();assert.equal(lib.routineRemoteLocationRows(f.modal.review).length,1);
  f.bodies.set('Docs/image.png','changed image');await lib.applyRoutineRemoteLocations(f.modal);
  assert.equal(f.confirmations,0);assert.ok(f.bodies.has('Docs/Old.md'));assert.match(f.modal.status,/Local inputs or related locations changed/);noRemoteWrites(f);
});

test('retry drops a long incomplete dependency chain in one traversal and keeps separate moves',()=>{
  const count=2000;let reads=0;
  const rows=Array.from({length:count},(_,i)=>({key:String(i),kind:'page',group:'Recovery',localInputState:'Unchanged',
    recovery:{key:String(i),mode:'same-id',selectable:true,get dependencies(){reads++;return i+1<count?[String(i+1)]:[];}}}));
  const independent={...rows[0],key:'solo',recovery:{...rows[0].recovery,key:'solo',dependencies:[]}};
  assert.deepEqual(lib.routineRemoteLocationRows({rows:[...rows,independent]},row=>row!==rows.at(-1)),[independent]);
  assert.ok(reads<=count+1);
});
test('folder and descendant cycles are included together, while any dirty descendant excludes its dependent family',()=>{
  const row=(key,kind,dependencies,localInputState='Unchanged')=>({key:'recovery:'+key,kind,group:'Recovery',localInputState,recovery:{key,mode:'same-id',selectable:true,dependencies,localEdits:false}});
  const folder=row('dir:Docs/Old','folder',['file:Docs/Old/One.md']);
  const child=row('file:Docs/Old/One.md','page',['dir:Docs/Old']);
  const independent=row('file:Docs/Other.md','page',[]);
  const review={rows:[folder,child,independent]};assert.equal(lib.routineRemoteLocationRows(review).length,3);
  child.localInputState='Changed';assert.deepEqual(lib.routineRemoteLocationRows(review),[independent]);
  child.localInputState='Unchanged';review.recovery={linkIssue:'Ambiguous inbound link'};assert.equal(lib.routineRemoteLocationRows(review).length,0);
});


test('renamed remote folder and unchanged descendants follow together, retaining page IDs and avoiding duplicate notes',async()=>{
  const f=await setup(['Docs','Docs/Old']);remote(f,'301','folder','Old');metadata(f,'301','Old');
  await own(f,'Docs/Old/One.md','201','Base\n','301');
  f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder',localName:'Old'};
  const folder=f.client.records.get('301');folder.title='New';folder.version.number++;metadata(f,'301','New');
  await f.modal.load();assert.equal(lib.routineRemoteLocationRows(f.modal.review).length,2);
  await lib.applyRoutineRemoteLocations(f.modal);
  assert.equal(f.confirmations,1);assert.equal(f.bodies.has('Docs/Old/One.md'),false);assert.equal(f.bodies.get('Docs/New/One.md'),'Base\n');
  assert.equal(f.profile.pages['file:Docs/New/One.md'].id,'201');assert.equal(f.profile.folders['dir:Docs/New'].id,'301');
  assert.equal(Object.values(f.profile.pages).filter(item=>item.id==='201').length,1);noRemoteWrites(f);
});
