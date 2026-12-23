// All records, accounts and paths in these tests are synthetic. An optional
// local release bundle exercises the previous writer as well as the new reader.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const {fixtureConfig}=require('./fixtures.cjs');

function build(path){
  return new Function('require','module',readFileSync(path,'utf8')+`
    return {loadPluginData,connectionSettings,changeConnection,connectionContext,ConfluenceFolderSync,
      publicationTarget,validatedConfig,freshDataProof,prepareSyncRecovery,applySyncRecovery,resumeSyncRecovery};`)(()=>({
    Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{},
  }),{exports:{}});
}
const lib=build(join(__dirname,'..','main.js'));
const previous=process.env.CFS_UPGRADE_BASELINE?build(process.env.CFS_UPGRADE_BASELINE):lib;
const peer='12345678-1234-1234-1234-123456789012';
const target=lib.publicationTarget(lib.validatedConfig(fixtureConfig));
const copy=value=>JSON.parse(JSON.stringify(value));

test('resume a previous writer’s interrupted empty folder relocation with implicit parents',async()=>{
  const {fixture,remote}=require('./local-paths-fixture.cjs');
  const f=fixture(['Docs','Docs/Old']);
  f.config.verifySyncRecoveryPersistence=async expected=>assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)],expected);
  f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};
  remote(f,'302','folder','Parent');remote(f,'301','folder','New','302');
  const r=await previous.prepareSyncRecovery(f.app,f.client,f.profile);
  await assert.rejects(previous.applySyncRecovery(f.app,f.client,f.profile,async()=>{
    await f.save();
    if(f.dirs.has('Docs/Parent/New'))throw Error('interrupted after mkdir');
  },r,['dir:Docs/Old']),/interrupted after mkdir/);
  const saved=f.disk.profiles[lib.publicationTarget(f.config)];
  Object.assign(f.profile,copy(saved));
  f.vault.createFolder=async()=>{throw Error('repeated folder creation');};
  const result=await lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save);
  assert.equal(result.verified,true);
  assert.equal(f.profile.folders['dir:Docs/Parent/New'].id,'301');
  assert.equal(f.profile.folders['dir:Docs/Parent'].id,'302');
  assert.ok(f.dirs.has('Docs/Old'));
  assert.equal(f.profile.syncRecovery,undefined);
});

function records(){
  return {
    settings:{...fixtureConfig,language:'ko',connectionMode:'publisher',excludedPaths:'Private/',autoCheck:false},
    profiles:{[target]:{pages:{'file:Docs/한글/One.md':{id:'201',version:7,parent:'200',sourceHash:'local',bodyHash:'remote'}},
      folders:{'dir:Docs/한글':{id:'200',parent:'100'}},imports:{202:{path:'Incoming/Copy.md'}}}},
    history:[{id:'previous',action:'Review publication',status:'Interrupted'}],
    backups:[{id:'before',path:'Docs/한글/One.md',target}],mappingBackups:[{path:'Incoming/Mappings/review.json'}],
    extra:{revision:9},
  };
}

function host(runtime,stored){
  let disk=copy(stored),writes=0;
  const instance=Object.create(runtime.ConfluenceFolderSync.prototype);
  Object.assign(instance,{connectionEpoch:1,data:runtime.loadPluginData(copy(disk)),saving:Promise.resolve(),
    app:new Proxy({},{get(){throw Error('Migration may not access the vault or secret storage');}}),
    applyRenames:async()=>{},loadData:async()=>copy(disk),
    saveData:async value=>{writes++;disk=copy(value);}});
  if(stored.freshPersistence===1){instance.confirmedFreshData=copy(disk);instance.freshBaseConfirmed=true;}
  return {instance,disk:()=>copy(disk),writes:()=>writes};
}

async function namedData(){
  const original=host(previous,records());
  const data=original.instance.data;
  data.connections[peer]={name:'Other',settings:previous.connectionSettings({...data.settings,
    source:'Other',inbox:'Copies',secretId:'second',downloadOnly:true,folderUrl:fixtureConfig.folderUrl.replace('100','900')})};
  data.connections.default.reviewMode={incomingOnly:true,target:'old-review'};
  data.connections[peer].future={nested:[1,2]};
  await original.instance.persist();
  return original.disk();
}

test('legacy single connection upgrades in memory and the next normal save is stable across restarts',async()=>{
  const original=records(),f=host(lib,original);
  assert.equal(f.writes(),0);
  assert.deepEqual(f.disk(),original);
  assert.equal(f.instance.data.activeConnectionId,'default');
  assert.equal(f.instance.data.connectionSchema,1);
  assert.equal(f.instance.data.settings.secretId,fixtureConfig.secretId);
  assert.equal(f.instance.data.settings.autoPublish,false);
  assert.equal(Object.hasOwn(f.instance.data.connections.default.settings,'downloadOnly'),false);
  await f.instance.persist();
  const saved=f.disk();
  for(const key of ['profiles','history','backups','mappingBackups','extra'])assert.deepEqual(saved[key],original[key]);
  assert.deepEqual(copy(lib.loadPluginData(saved)),saved);
  assert.deepEqual(copy(previous.loadPluginData(saved)),saved);
});

test('named upgrades preserve interrupted work, consent, PC settings and all peers without startup writes',async()=>{
  const stored=await namedData();
  stored.freshPersistence=1;
  stored.profiles[target].syncRecovery={schema:1,ticket:'pending',rows:[{id:'201',state:'verified'}]};
  stored.profiles[target].pages['file:Docs/한글/One.md'].pending={version:8};
  stored.history[0].reviewBookmark={scope:'previous',keys:['page:201']};
  stored.downloadSchedule={minutes:15,paused:true,scope:'previous'};
  stored.connections[peer].settings.futureOption={mode:'other'};
  const loaded=lib.loadPluginData(stored);
  assert.notEqual(loaded.connections[peer].future,stored.connections[peer].future);
  assert.notEqual(loaded.connections[peer].settings.futureOption,stored.connections[peer].settings.futureOption);
  const f=host(lib,stored);
  assert.equal(f.writes(),0);
  assert.equal(lib.freshDataProof(f.instance.data),lib.freshDataProof(stored));
  assert.deepEqual(copy(f.instance.data),stored);
  await f.instance.persist();
  assert.equal(f.writes(),1);
  assert.deepEqual(f.disk(),stored);
  assert.deepEqual(copy(previous.loadPluginData(f.disk())),stored);
});

test('switching, renaming and saving do not copy extension fields between accounts or drop them',async()=>{
  const stored=await namedData();
  stored.connections.default.settings.localOption='first';
  stored.connections[peer].settings.localOption='second';
  stored.connections[peer].settings.language='en';
  const {instance,disk}=host(lib,stored);
  for(const action of [{kind:'switch',id:peer},{kind:'rename',id:peer,name:'Renamed'},{kind:'switch',id:'default'}]){
    await lib.changeConnection(instance,action,lib.connectionContext(instance));
    const saved=disk();
    assert.equal(saved.settings.localOption,undefined);
    assert.equal(saved.settings.language,'ko');
    assert.equal(saved.settings.autoPublish,false);
    assert.equal(saved.settings.secretId,saved.activeConnectionId===peer?'second':fixtureConfig.secretId);
    assert.equal(saved.connections.default.settings.localOption,'first');
    assert.equal(saved.connections[peer].settings.localOption,'second');
    assert.deepEqual(saved.connections[peer].future,stored.connections[peer].future);
    assert.deepEqual(saved.connections.default.reviewMode,stored.connections.default.reviewMode);
    assert.deepEqual(saved.profiles,stored.profiles);
    assert.deepEqual(copy(lib.loadPluginData(saved)),saved);
  }
});

test('unrecognized containers and schema versions cannot be overwritten with empty defaults',async()=>{
  for(const invalid of [{profiles:[]},{backups:{}},{mappingBackups:'unknown'},{history:42},{freshPersistence:2},{connectionSchema:2}]){
    const data={...await namedData(),...invalid},before=copy(data);
    assert.throws(()=>lib.loadPluginData(data),/Saved sync records|Saved connections/);
    assert.deepEqual(data,before);
  }
});
