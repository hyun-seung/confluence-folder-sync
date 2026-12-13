const {test} = require('node:test'), assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {freshFixture} = require('./fresh-folder-fixture.cjs');
const lib = new Function('require','module',readFileSync('main.js','utf8')+
  '\nreturn {rememberSyncReviewMode,savedSyncReviewMode,syncReviewMode,syncReviewModeKey,loadPluginData};')(
  ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
test('review preference survives restart, skips identical writes and stays tied to connection and target',async()=>{
  const f=freshFixture();let writes=0;const save=f.plugin.saveData;f.plugin.saveData=async data=>{writes++;await save(data);};
  await lib.rememberSyncReviewMode(f.plugin,true);assert.equal(writes,1);
  const restarted={data:lib.loadPluginData(f.disk)};assert.equal(lib.syncReviewMode(restarted),true);
  await lib.rememberSyncReviewMode(f.plugin,true);assert.equal(writes,1);
  await lib.rememberSyncReviewMode(f.plugin,false);assert.equal(writes,2);assert.equal(lib.savedSyncReviewMode(f.plugin),false);
  for(const field of ['folderUrl','source']) {const old=restarted.data.settings[field];restarted.data.settings[field]='changed';assert.equal(lib.syncReviewMode(restarted),false);restarted.data.settings[field]=old;}
  restarted.data.activeConnectionId='another';assert.equal(lib.syncReviewMode(restarted),false);
});
test('malformed optional review preferences cannot enable a mode or break connection loading',()=>{
  const f=freshFixture();for(const preference of [null,[],{incomingOnly:'true',target:lib.syncReviewModeKey(f.plugin)},{incomingOnly:true,target:'x'.repeat(8193)}]) {
    const disk=f.disk;disk.connections.default.reviewMode=preference;const plugin={data:lib.loadPluginData(disk)};
    assert.equal(lib.syncReviewMode(plugin),false);
  }
});
test('review preference saving preserves peers and distinguishes lost response, unapplied and uncertain saves',async()=>{
  for(const mode of ['after','before','unreadable','divergent']) {
    const f=freshFixture();f.data.connections.default.peerMetadata={keep:true};
    f.data.connections.default.settings.futureSetting={retain:'active'};
    const peerId='11111111-1111-4111-8111-111111111111';
    const peer={name:'Peer connection',settings:{...f.data.connections.default.settings,source:'Other',futureSetting:{retain:'peer'}},extension:{keep:true}};
    f.data.connections[peerId]=structuredClone(peer);f.syncDisk();const save=f.plugin.saveData,load=f.plugin.loadData;
    f.plugin.saveData=async data=>{
      if(mode!=='before')await save(data);
      if(mode==='unreadable')f.plugin.loadData=async()=>{throw Error('unavailable');};
      if(mode==='divergent'){const disk=f.disk;disk.peerMetadata='newer';f.disk=disk;}
      throw Error('save response lost');
    };
    if(mode==='after'){await lib.rememberSyncReviewMode(f.plugin,true);assert.equal(lib.savedSyncReviewMode(f.plugin),true);}
    else {await assert.rejects(lib.rememberSyncReviewMode(f.plugin,true));
      if(mode==='before'){assert.equal(lib.savedSyncReviewMode(f.plugin),undefined);assert.equal(f.disk.connections.default.reviewMode,undefined);}
      else {assert.ok(f.plugin.persistenceHold);assert.throws(()=>f.plugin.persist());}
    }
    assert.deepEqual(f.disk.connections.default.peerMetadata,{keep:true});
    assert.deepEqual(f.disk.connections.default.settings.futureSetting,{retain:'active'});
    assert.deepEqual(f.disk.connections[peerId],peer);f.plugin.loadData=load;
  }
});
test('external storage changes and cancellation prevent a preference save',async()=>{
  for(const external of [true,false]) {
    const f=freshFixture();let writes=0;f.plugin.saveData=async()=>{writes++;};
    if(external){const disk=f.disk;disk.peerMetadata='external';f.disk=disk;}
    await assert.rejects(lib.rememberSyncReviewMode(f.plugin,true,()=>{if(!external)throw Error('cancelled');}));
    assert.equal(writes,0);if(external)assert.equal(f.disk.peerMetadata,'external');
  }
});
