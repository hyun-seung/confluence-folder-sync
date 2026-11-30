const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\nreturn {noteMermaidMode,saveNoteMermaidPreference,connectionContext,ConfluenceFolderSync,validatedConfig,preparedNotes,publicationReview,publishSelection,publicationTarget,digest,mermaidRenderers,automaticCandidates,rekeySource,prepareMappingChange,applyMappingChange};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}), {exports:{}});
const {selectionFixture}=require('./fixtures.cjs');
async function fixture(globalMode='image') {
  const f=selectionFixture(lib);f.files.splice(1);f.config.mermaidMode=globalMode;
  f.bodies.set('Docs/One.md','# One\n\n```mermaid\nflowchart LR\n A-->B\n```');
  const data=new Uint8Array([137,80,78,71,13,10,26,10,1]).buffer,hash=await lib.digest(data);
  lib.mermaidRenderers.set(f.app,{render:async()=>({data,hash,name:'cfs-'+hash.slice(0,24)+'-mermaid.png'})});
  const prepare=()=>lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile);
  const review=async()=>lib.publicationReview(f.app,f.remote,f.profile,await prepare(),await f.remote.catalog());
  const publish=async plan=>lib.publishSelection(f.app,f.remote,f.profile,async()=>{},plan,['Docs/One.md']);
  await publish(await review());
  const plugin={app:f.app,data:{settings:f.config,profiles:{[lib.publicationTarget(f.config)]:f.profile}},connectionEpoch:1,
    saving:Promise.resolve(),applyRenames:async()=>{},persist:async()=>{plugin.disk=structuredClone(plugin.data);},
    automatic:{configure:()=>{plugin.automaticConfigured=(plugin.automaticConfigured??0)+1;}}};
  plugin.exclusive=task=>lib.ConfluenceFolderSync.prototype.exclusive.call(plugin,task);
  plugin.configureNoteMermaid=(...args)=>lib.ConfluenceFolderSync.prototype.configureNoteMermaid.call(plugin,...args);
  return{...f,plugin,prepare,review,publish,entry:f.profile.pages['file:Docs/One.md']};
}

test('owned preference changes only local metadata, disables automation and requires manual review',async()=>{
  const f=await fixture();const original=f.bodies.get('Docs/One.md'),stats={...f.remote.stats},epoch=f.plugin.connectionEpoch;
  f.config.autoPublish=true;
  await f.plugin.configureNoteMermaid('Docs/One.md','code',lib.connectionContext(f.plugin),true);
  assert.equal(f.entry.mermaidMode,'code');assert.equal(f.entry.requiresReview,true);assert.equal(f.config.autoPublish,false);
  assert.equal(f.plugin.connectionEpoch,epoch+1);assert.equal(f.plugin.disk.profiles[lib.publicationTarget(f.config)].pages['file:Docs/One.md'].mermaidMode,'code');
  assert.deepEqual(f.remote.stats,stats);assert.equal(f.bodies.get('Docs/One.md'),original);
  const tree=await f.prepare(),review=await f.review();assert.equal(tree.notes[0].mermaidMode,'code');assert.equal(tree.notes[0].diagrams.size,0);
  assert.equal(review.rows[0].status,'Changed');assert.deepEqual(lib.automaticCandidates(review,f.profile,tree),[]);
  const id=f.entry.id;await f.publish(review);
  assert.equal(f.entry.id,id);assert.equal(f.remote.stats.creates,1);assert.ok(!f.remote.records.get(id).body.storage.value.includes('<ac:image'));
  assert.ok(f.remote.records.get(id).body.storage.value.includes('mermaid'));
});
test('an image override is effective under a source-only connection default',async()=>{
  const f=await fixture('code');await f.plugin.configureNoteMermaid('Docs/One.md','image',lib.connectionContext(f.plugin));
  assert.equal((await f.prepare()).notes[0].diagrams.size,1);await f.publish(await f.review());
  assert.equal(f.remote.stats.uploads,1);assert.ok(f.remote.records.get(f.entry.id).body.storage.value.includes('<ac:image'));
});
test('source-only and inherited source-only modes require explicit confirmation',async()=>{
  const f=await fixture();const context=lib.connectionContext(f.plugin);
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','code',context),/Confirm source-only/);
  assert.equal(f.entry.mermaidMode,undefined);assert.equal(lib.connectionContext(f.plugin),context);
  f.config.mermaidMode='code';f.entry.mermaidMode='image';
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','inherit',context),/Confirm source-only/);
  assert.equal(f.entry.mermaidMode,'image');
  await f.plugin.configureNoteMermaid('Docs/One.md','inherit',context,true);assert.equal(f.entry.mermaidMode,undefined);
});
test('stale context and replaced page identity cannot change preferences',async()=>{
  const f=await fixture();const context=lib.connectionContext(f.plugin);let saves=0;f.plugin.persist=async()=>{saves++;};
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','image',context+'stale'),/active connection changed/);
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','image',context,false,()=>{},'999'),/mapping changed/);
  assert.equal(saves,0);assert.equal(f.entry.mermaidMode,undefined);
});
test('unowned, pending, duplicate-owned and outside-source notes are rejected before saving',async()=>{
  for(const mutate of [
    f=>delete f.entry.id,f=>f.entry.pending={},f=>f.entry.renamedFrom='Docs/Previous.md',
    f=>f.plugin.data.profiles[JSON.stringify([f.config.origin,f.config.folderId,'Other'])]={pages:{'file:Other/One.md':{id:f.entry.id}},folders:{}},
  ]){
    const f=await fixture();mutate(f);let saved=false;f.plugin.persist=async()=>{saved=true;};
    await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','image',lib.connectionContext(f.plugin)));assert.equal(saved,false);
  }
  const f=await fixture();await assert.rejects(f.plugin.configureNoteMermaid('Other/One.md','code',lib.connectionContext(f.plugin),true));
});
test('failed save restores the prior setting, invalidates old reviews and keeps automatic publication disabled',async()=>{
  const f=await fixture('code');f.entry.mermaidMode='image';f.config.autoPublish=true;
  const context=lib.connectionContext(f.plugin);let saves=0;
  f.plugin.persist=async()=>{if(++saves===1)throw new Error('synthetic save failure');f.plugin.disk=structuredClone(f.plugin.data);};
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','code',context,true),/prior Mermaid setting was restored/);
  assert.equal(f.entry.mermaidMode,'image');assert.equal(f.config.autoPublish,false);assert.notEqual(lib.connectionContext(f.plugin),context);
  assert.equal(f.plugin.running,false);assert.equal(saves,2);assert.equal(f.plugin.disk.profiles[lib.publicationTarget(f.config)].pages['file:Docs/One.md'].mermaidMode,'image');
});
test('uncertain rollback is reported without claiming the new setting was saved',async()=>{
  const f=await fixture();f.plugin.persist=async()=>{throw new Error('synthetic storage unavailable');};
  await assert.rejects(f.plugin.configureNoteMermaid('Docs/One.md','code',lib.connectionContext(f.plugin),true),/outcome is uncertain/);
  assert.equal(f.entry.mermaidMode,undefined);assert.equal(f.config.autoPublish,false);assert.equal(f.plugin.running,false);
});
test('a review prepared with the wrong profile mode cannot publish',async()=>{
  const f=await fixture();f.entry.mermaidMode='code';const oldTree=await lib.preparedNotes(f.app,f.config);
  const review=await lib.publicationReview(f.app,f.remote,f.profile,oldTree,await f.remote.catalog());
  assert.equal(review.rows[0].status,'Conflict');assert.match(review.rows[0].reason,/Mermaid setting changed/);
});
test('rename retains the mapped preference without changing the source',async()=>{
  const f=await fixture();f.entry.mermaidMode='code';const source=f.bodies.get('Docs/One.md');
  lib.rekeySource(f.profile,'Docs/One.md','Docs/Renamed.md');f.files[0].path='Docs/Renamed.md';f.files[0].basename='Renamed';
  f.bodies.set('Docs/Renamed.md',source);f.bodies.delete('Docs/One.md');
  assert.equal(f.profile.pages['file:Docs/Renamed.md'].mermaidMode,'code');assert.equal((await f.prepare()).notes[0].mermaidMode,'code');
});
test('root migration and missing-path reconnect prepare using the moved preference rather than the new global default',async()=>{
  for(const action of ['migrate','reconnect']){
    const f=await fixture();await f.plugin.configureNoteMermaid('Docs/One.md','code',lib.connectionContext(f.plugin),true);await f.publish(await f.review());
    const oldTarget=lib.publicationTarget(f.config),oldId=f.entry.id,source=f.bodies.get('Docs/One.md');
    const destination=action==='migrate'?'Moved/One.md':'Docs/Renamed.md';
    f.files[0].path=destination;f.files[0].basename=destination.split('/').at(-1).slice(0,-3);f.bodies.delete('Docs/One.md');f.bodies.set(destination,source);
    if(action==='migrate'){f.config.source='Moved';f.plugin.data.profiles[lib.publicationTarget(f.config)]={pages:{},folders:{},imports:{}};}
    const request=action==='migrate'?{action,fromTarget:oldTarget}:{action,path:destination,from:'Docs/One.md',id:oldId};
    const plan=await lib.prepareMappingChange(f.app,f.remote,f.plugin.data,request);
    await lib.applyMappingChange(f.app,f.remote,f.plugin.data,async()=>{},plan);
    const profile=f.plugin.data.profiles[lib.publicationTarget(f.config)];
    assert.equal(profile.pages['file:'+destination].mermaidMode,'code');assert.equal(profile.pages['file:'+destination].id,oldId);
    assert.equal((await lib.preparedNotes(f.app,f.config,undefined,undefined,profile)).notes[0].mermaidMode,'code');
  }
});
