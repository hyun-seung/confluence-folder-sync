const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {freshFixture}=require('./fresh-folder-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+
  '\nreturn {syncReviewCounts,rememberSyncCheck,previousSyncChecks,loadPluginData,renderPreviousSyncChecks};')(
    ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function setup(){
  const f=freshFixture(),storage=new Map();
  f.app.saveLocalStorage=(key,value)=>storage.set(key,structuredClone(value));
  f.app.loadLocalStorage=key=>structuredClone(storage.get(key));
  const reopen=()=>({app:f.app,data:lib.loadPluginData(f.disk)});
  return {plugin:f.plugin,storage,reopen};
}
const counts=lib.syncReviewCounts({rows:['Incoming','Incoming','Recovery','Outgoing','Conflict','Unchanged'].map(
  group=>({group,path:'PrivateFile.md',original:'private edit',url:'private.example.com',selected:true}))});
test('historical counts survive restart on one PC without altering mappings or approval state',async()=>{
  const {plugin,storage,reopen}=setup(),before=structuredClone(plugin.data);
  await lib.rememberSyncCheck(plugin,counts,false);
  const restarted=reopen(),[result]=await lib.previousSyncChecks(restarted);
  assert.deepEqual(plugin.data,before);
  assert.equal(result.mode,'full');
  assert.deepEqual(result.record,{version:1,time:result.record.time,Incoming:2,Outgoing:1,Recovery:1,Conflict:1});
  assert.equal(storage.size,1);
  assert.match([...storage.keys()][0],/^confluence-folder-sync:checks:1:[a-f0-9]{64}:full$/);
  assert.equal(restarted.syncSummary,undefined);
  assert.deepEqual(await lib.previousSyncChecks({...restarted,app:{}}),[]);
  for(const field of ['source','folderUrl','email','secretId','excludedPaths','connectionMode','downloadOnly','allowPublish','mermaidMode']){
    const other=reopen(),settings=other.data.settings;
    settings[field]=['downloadOnly','allowPublish'].includes(field)?!settings[field]:'changed';
    assert.deepEqual(await lib.previousSyncChecks(other),[],field);
  }
  restarted.data.activeConnectionId='peer';
  assert.deepEqual(await lib.previousSyncChecks(restarted),[]);
});
test('a newer download preserves the last full check without implying zero uploads',async()=>{
  const {plugin,storage,reopen}=setup();
  await lib.rememberSyncCheck(plugin,counts,false);
  storage.values().next().value.time-=1000;
  await lib.rememberSyncCheck(plugin,{...counts,Incoming:0},true);
  const previous=await lib.previousSyncChecks(reopen());
  assert.deepEqual(previous.map(x=>[x.mode,x.record.Incoming]),[['download',0],['full',2]]);
  assert.equal(previous[1].record.Outgoing,1);
  for(const [key,record] of storage)if(key.endsWith(':download'))record.time-=500;
  await lib.rememberSyncCheck(plugin,counts,false);
  assert.deepEqual((await lib.previousSyncChecks(reopen())).map(x=>x.mode),['full']);
});
test('cancelled checks, switched targets and local storage errors cannot install a current result',async()=>{
  const {plugin,storage,reopen}=setup();
  await assert.rejects(lib.rememberSyncCheck(plugin,counts,false,async()=>{throw Error('cancel');}),/cancel/);
  await lib.rememberSyncCheck(plugin,counts,false,async()=>{plugin.data.settings.source='other';});
  const pending=lib.rememberSyncCheck(plugin,counts,false);
  plugin.connectionEpoch=1234;
  await pending;
  assert.equal(storage.size,0);
  plugin.app.saveLocalStorage=()=>{throw Error('full');};
  plugin.app.loadLocalStorage=()=>{throw Error('unavailable');};
  await lib.rememberSyncCheck(plugin,counts,false);
  assert.deepEqual(await lib.previousSyncChecks(reopen()),[]);
});
test('corrupt, future and unknown history is ignored and no stored text is rendered',async()=>{
  const {plugin,storage,reopen}=setup();
  await lib.rememberSyncCheck(plugin,counts,false);
  const [key,record]=[...storage][0];
  for(const invalid of [{version:2},{time:Date.now()+60_000},{time:-1},{Conflict:-1},{Outgoing:'secret'},{Recovery:1.5}]){
    storage.set(key,{...record,...invalid});
    assert.deepEqual(await lib.previousSyncChecks(reopen()),[]);
  }
  storage.set(key,{...record,title:'secret',approval:true});
  const host={createDiv:()=>({parentElement:host,addClass(){},createEl:(_,opts)=>messages.push(opts.text)})}, messages=[];
  const modal={plugin:reopen(),t:(key,values)=>key+JSON.stringify(values)};
  await lib.renderPreviousSyncChecks({...modal,busy:true},host);
  await lib.renderPreviousSyncChecks({...modal,review:{rows:[]}},host);
  assert.deepEqual(messages,[]);
  await lib.renderPreviousSyncChecks(modal,host);
  assert.equal(messages.length,2);
  assert.doesNotMatch(messages.join(' '),/secret|approval/);
});
