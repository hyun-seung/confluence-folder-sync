const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const lib = new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8') +
  '\nreturn {AccessModal,loadPluginData,loadConnections,connectionSettings,changeConnection,connectionContext,validatedConfig,pathSettingsProof,automaticPublicationEnabled,AutomaticSync,ConfluenceFolderSync,ConfluenceCloud,Publisher,initialSyncGroup,publicationTarget,preparedNotes,publicationReview,publishSelection,digest,verifySetup};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{hide(){}}}), {exports:{}});
const {fixtureConfig,selectionFixture,fixtureFolder} = require('./fixtures.cjs');
const turn = () => new Promise(resolve=>setImmediate(resolve));

test('manual publication works from legacy import-only settings without changing consent or source bytes',async()=>{
  const f=selectionFixture(lib);
  f.config.allowPublish=false;f.config.connectionMode='read-only';
  const before=[...f.bodies];
  const review=await f.review();
  assert.equal(await f.publish(review,['Docs/One.md']),1);
  assert.equal(f.remote.stats.creates,1);
  assert.equal(f.config.allowPublish,false);assert.equal(f.config.connectionMode,'read-only');
  assert.deepEqual([...f.bodies],before);
  const again=await f.review();assert.equal(again.rows.find(row=>row.path==='Docs/One.md').status,'Unchanged');
  assert.equal(f.remote.stats.creates,1);
});

test('a diagnostic capability blocks every mutation before transport and cannot be switched off',async()=>{
  let calls=0;
  const config=lib.validatedConfig({...fixtureConfig,allowPublish:true,connectionMode:'publisher'});
  const client=new lib.ConfluenceCloud(config,'synthetic',async()=>{calls++;return{status:200,json:{}};},{readOnly:true});
  client.gateway='https://api.atlassian.com/ex/confluence/synthetic';
  for(const [method,path] of [['POST','/wiki/api/v2/pages'],['PUT','/wiki/api/v2/pages/201'],['DELETE','/wiki/api/v2/folders/301'],['POST','/wiki/rest/api/content/201/child/attachment'],['POST','/wiki/api/v2/folders/301/properties']]) {
    await assert.rejects(client.call(method,path),/check is read-only/);
  }
  const writer=new lib.Publisher(client,{}, {},async()=>{});
  await assert.rejects(writer.plan({notes:[],folders:[]},new Map()),/read-only/);
  await assert.rejects(writer.publish({notes:[],folders:[]},new Map()),/read-only/);
  client.readOnly=false;assert.equal(client.readOnly,true);assert.equal(calls,0);
  await client.get('/wiki/api/v2/pages/201');assert.equal(calls,1);
});

for(const status of [401,403]) test(`legacy manual settings reach an actual HTTP ${status} response, without a local permission denial or retry`,async()=>{
  const calls=[];
  const client=new lib.ConfluenceCloud(lib.validatedConfig({...fixtureConfig,allowPublish:false,connectionMode:'read-only'}),'synthetic',async request=>{calls.push(request);return{status,json:{}};});
  client.gateway='https://api.atlassian.com/ex/confluence/synthetic';
  await assert.rejects(client.call('PUT','/wiki/api/v2/pages/201',{json:{id:'201'}}),error=>error.status===status&&error.method==='PUT');
  assert.deepEqual(calls.map(call=>call.method),['PUT','GET']);
  assert.match(calls[1].url,/pages\/201\/operations$/);
});

test('automatic publication accepts only strict existing consent; missing, string and dormant read-only values stay off',()=>{
  for(const autoCheck of [undefined,false,true,'true',1]) for(const autoPublish of [undefined,false,true,'true',1])
    for(const allowPublish of [undefined,false,true,'true',1]) for(const connectionMode of ['publisher','read-only']) {
      const value={autoCheck,autoPublish,allowPublish,connectionMode};
      assert.equal(lib.automaticPublicationEnabled(value),autoCheck===true&&autoPublish===true&&allowPublish===true&&connectionMode==='publisher');
    }
  for(const settings of [
    {...fixtureConfig,autoCheck:true,autoPublish:true,allowPublish:true,connectionMode:'read-only'},
    {...fixtureConfig,autoCheck:true,autoPublish:true,allowPublish:false},
    {...fixtureConfig,autoCheck:true,autoPublish:true},
  ]) assert.equal(lib.loadPluginData({settings}).settings.autoPublish,false);
  for(const stored of [{},{settings:{...fixtureConfig}}]) {
    const state=lib.loadPluginData(stored);assert.equal(state.settings.autoPublish,false);
  }
  assert.throws(()=>lib.loadPluginData({settings:{...fixtureConfig,connectionMode:'invalid'}}));
});

function settingsPlugin() {
  const plugin=Object.create(lib.ConfluenceFolderSync.prototype);
  plugin.data=lib.loadPluginData({settings:{...fixtureConfig,connectionMode:'read-only',allowPublish:false,autoCheck:true,autoPublish:false}});
  plugin.data.profiles={};plugin.data.connections['22222222-2222-2222-2222-222222222222']={name:'Peer',settings:{...lib.connectionSettings(plugin.data.settings),source:'Peer',inbox:'Peer backups'}};
  plugin.app={secretStorage:{getSecret:()=> 'synthetic'},vault:{getFolderByPath:path=>path==='Docs'?fixtureFolder('Docs',[]):null,getAbstractFileByPath:path=>path==='Docs'?fixtureFolder('Docs',[]):null}};
  plugin.t=value=>value;plugin.connectionEpoch=1;plugin.saving=Promise.resolve();plugin.applyRenames=async()=>{};
  plugin.confirm=async()=>true;
  let disk=structuredClone(plugin.data),saveHook;
  plugin.saveData=async value=>{if(saveHook)await saveHook();disk=structuredClone(value);};
  const queued=[];const scheduler=new lib.AutomaticSync(plugin,{setTimeout:callback=>{queued.push(callback);return callback;},clearTimeout:()=>{},setInterval:()=>1,clearInterval:()=>{}});
  plugin.automatic=scheduler;
  return{plugin,scheduler,queued,hook:fn=>{saveHook=fn;},disk:()=>disk};
}

test('production setup, access diagnostics, test connection and explicit withConnection all carry a read-only capability',async()=>{
  const f=settingsPlugin(),plugin=f.plugin;
  const oldConnect=lib.ConfluenceCloud.prototype.connect,oldGet=lib.ConfluenceCloud.prototype.get;
  const seen=[];
  lib.ConfluenceCloud.prototype.connect=async function(){seen.push(this.readOnly);this.spaceId='300';return{id:'100',title:'Synthetic root'};};
  lib.ConfluenceCloud.prototype.get=async function(){seen.push(this.readOnly);return{results:[]};};
  try{
    const verified=await plugin.testSetup(plugin.data.settings);assert.equal(verified.ok,true);assert.deepEqual(seen,[true,true]);
    await plugin.withConnection(async({client})=>{assert.equal(client.readOnly,true);await assert.rejects(client.call('POST','/wiki/api/v2/pages'),/check is read-only/);},{readOnly:true,ephemeralProfile:true});
    const operation=plugin.operation;let testOptions;
    plugin.operation=async(_action,task,options)=>{testOptions=options;return task({folder:{title:'Root'},config:{folderId:'100'}});};
    await plugin.run('connect');assert.equal(testOptions.readOnly,true);plugin.operation=operation;
    let accessOptions;
    const original=plugin.withConnection;
    plugin.withConnection=async(_task,options)=>{accessOptions=options;return{complete:true};};
    const modal=Object.assign(Object.create(lib.AccessModal.prototype),{plugin,opened:true,t:value=>value,render:()=>{},checkConnection:()=>{}});
    await modal.verify();assert.equal(accessOptions.readOnly,true);assert.equal(accessOptions.ephemeralProfile,true);plugin.withConnection=original;
  }finally{lib.ConfluenceCloud.prototype.connect=oldConnect;lib.ConfluenceCloud.prototype.get=oldGet;f.scheduler.dispose();}
});

for(const rejectSave of [false,true]) test(`automatic enable ${rejectSave?'rollback':'success'} blocks a queued scheduler during persistence and preserves peer consent`,async()=>{
  const f=settingsPlugin(),{plugin,scheduler}=f;
  const beforeSettings=structuredClone(plugin.data.settings),beforeActive=structuredClone(plugin.data.connections.default.settings),peer=structuredClone(plugin.data.connections['22222222-2222-2222-2222-222222222222']);
  let release,reject,operations=0;
  const pending=new Promise((yes,no)=>{release=yes;reject=no;});f.hook(()=>pending);
  plugin.operation=async()=>{operations++;throw Error('Must not start while settings save is pending');};
  scheduler.schedule();const queued=f.queued[0];
  const enabling=plugin.configureAutomaticPublication(true);await turn();
  assert.equal(plugin.configurationSaving,true);assert.equal(plugin.data.settings.autoPublish,true);
  queued();await scheduler.run();await turn();assert.equal(operations,0);
  assert.equal(await plugin.configure('email','later@example.com'),false);
  if(rejectSave)reject(Error('Synthetic save failed'));else release();
  assert.equal(await enabling,!rejectSave);assert.equal(plugin.configurationSaving,false);
  assert.deepEqual(plugin.data.connections['22222222-2222-2222-2222-222222222222'],peer);
  if(rejectSave){
    assert.deepEqual(plugin.data.settings,beforeSettings);assert.deepEqual(plugin.data.connections.default.settings,beforeActive);
    assert.equal(lib.loadPluginData(JSON.parse(JSON.stringify(plugin.data))).settings.autoPublish,false);
    f.hook(null);
    await lib.changeConnection(plugin,{kind:'switch',id:'22222222-2222-2222-2222-222222222222'},lib.connectionContext(plugin));
    await lib.changeConnection(plugin,{kind:'switch',id:'default'},lib.connectionContext(plugin));
    assert.equal(plugin.data.settings.autoPublish,false);assert.equal(f.disk().connections.default.settings.autoPublish,false);
  }else{
    const reloaded=lib.loadPluginData(f.disk());assert.equal(lib.automaticPublicationEnabled(reloaded.settings),true);
    assert.equal(reloaded.connections.default.settings.connectionMode,'publisher');
  }
  scheduler.dispose();
});

test('old read-only pending path proofs and archives survive serialization and read-only resume inspection',async()=>{
  const {freshFixture,own}=require('./fresh-folder-fixture.cjs');
  const f=freshFixture();await own(f,'Docs/Old.md','501');
  f.data.settings.connectionMode='read-only';f.data.settings.allowPublish=false;f.data.settings.autoCheck=false;f.data.settings.autoPublish=false;
  f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);f.rebind();f.client.records.get('501').title='Renamed';
  const review=await f.lib.prepareStructureRecovery(f.app,f.client,f.profile);
  await assert.rejects(f.lib.applyStructureRecovery(f.app,f.client,f.profile,async()=>{throw Error('Synthetic checkpoint');},review),/checkpoint/);
  const target=lib.publicationTarget(f.config);f.data.profiles.retired={movedTo:target,freshArchive:{ticket:'11111111-1111-1111-1111-111111111111'}};
  const serialized=JSON.stringify(f.data),loaded=lib.loadPluginData(JSON.parse(serialized)),profile=loaded.profiles[target];
  assert.equal(JSON.stringify(loaded.profiles),JSON.stringify(f.data.profiles));
  assert.equal(lib.pathSettingsProof(f.config),profile.localPathOperation.plan.settingsProof);
  assert.equal(lib.pathSettingsProof({...lib.validatedConfig(loaded.settings),connectionId:'default'}),profile.localPathOperation.plan.settingsProof);
  const before=JSON.stringify(profile.localPathOperation),files=[...f.bodies];
  const resumed=await f.lib.reviewLocalPathResume(f.app,f.client,profile);
  assert.equal(resumed.resume,true);assert.equal(JSON.stringify(profile.localPathOperation),before);assert.deepEqual([...f.bodies],files);
  assert.equal(loaded.settings.autoPublish,false);
});

test('initial review chooses an unambiguous direction without selecting documents',()=>{
  for(const [groups,expected] of [[['Outgoing','Unchanged'],'Outgoing'],[['Incoming','Conflict'],'Incoming'],[['Incoming','Outgoing'],'Changes'],[['Conflict','Unchanged'],'Conflict'],[['Unchanged'],'Changes'],[[],'Changes']]) {
    const review={rows:groups.map(group=>({group}))};assert.equal(lib.initialSyncGroup(review),expected);
  }
});
