const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixtureConfig}=require('./fixtures.cjs');
function fixture(downloadOnly=false) {
  const storage=new Map(), calls=[], notices=[];
  const lib=new Function('require','module',readFileSync('main.js','utf8')+`
    return {AutomaticSync,clockTimes,clockDue,nextClockSlot,clockStorageKey,runClockCheck,loadPluginData,translate,previousSyncChecks,
      inject:fn=>{prepareSyncChanges=fn;}};`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},
      Notice:class {constructor(text){notices.push(text);}}}),{exports:{}});
  const plugin={data:lib.loadPluginData({settings:{...fixtureConfig,downloadOnly}}),t:(k,v)=>lib.translate('en',k,v),
    app:{vault:{},secretStorage:{getSecret:()=> 'synthetic'},loadLocalStorage:key=>storage.get(key),
      saveLocalStorage:(key,value)=>storage.set(key,structuredClone(value))},
    withConnection:async(fn,opts)=>{
      calls.push(opts);opts.check();
      return fn({client:{readOnly:opts.readOnly},profile:{}});
    }};
  const timers=new Map();
  const auto=new lib.AutomaticSync(plugin,{setInterval(fn,delay){timers.set(fn,delay);return fn;},clearInterval(fn){timers.delete(fn);}});
  lib.inject(async(app,client,profile,check,stage,options)=>{
    check();assert.equal(options.incomingOnly,downloadOnly);
    return {rows:[{group:'Incoming'},{group:'Recovery'},{group:'Conflict',incoming:{status:'Local changes'}}]};
  });
  return {lib,plugin,auto,timers,calls,storage,notices};
}
const monday=new Date(2026,11,21,13,35);
test('clock times use local weekdays, skip past slots and coalesce missed checks',()=>{
  const {lib}=fixture();
  const times=lib.clockTimes('18:00, 09:00  13:30, 09:00');
  assert.deepEqual(times,['09:00','13:30','18:00']);
  for(const bad of ['', '9:00','24:00','16:61','12:00:00','x',Array.from({length:13},(_,i)=>'11:'+String(i).padStart(2,'0')).join(',')])
    assert.throws(()=>lib.clockTimes(bad));
  const config={weekdays:true,times,since:1};
  assert.equal(lib.clockDue(config,monday),'2026-12-21 13:30');
  assert.equal(lib.clockDue({...config,last:'2026-12-21 13:30'},monday),undefined);
  assert.equal(lib.clockDue({...config,since:monday.getTime()},monday),undefined);
  assert.equal(lib.clockDue(config,new Date(2026,11,20,20)),undefined);
  assert.equal(lib.clockDue(config,new Date(2026,11,22,8)),undefined);
  assert.equal(lib.clockDue(config,new Date(2026,11,22,9)),'2026-12-22 09:00');
});
for(const only of [true,false]) test('scheduled checks stay read-only across restart and connection switches, downloadOnly='+only,async()=>{
  const {lib,plugin,auto,timers,calls,storage,notices}=fixture(only);
  await auto.configureClock();
  assert.equal(timers.size,0);
  const key=await lib.clockStorageKey(plugin);
  storage.set(key,{since:1,times:['00:00'],weekdays:false});
  plugin.running=true;
  await auto.configureClock();
  assert.equal(calls.length,0);assert.equal(timers.size,1);
  plugin.running=false;
  await Promise.all([auto.configureClock(),auto.configureClock()]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].readOnly,true);assert.equal(calls[0].ephemeralProfile,true);
  assert.match(notices[0],/To import 1 .*Moves and links 1 .*Review 0/);
  const [recent]=await lib.previousSyncChecks(plugin);
  assert.equal(recent.record.Kept,1);
  assert.equal(storage.get(key).result.Kept,1);
  assert.equal(storage.get(key).failed,false);
  assert.equal(recent.mode,only?'download':'full');
  await auto.configureClock();
  assert.equal(calls.length,1);
  const old=auto.clock;
  plugin.data.settings.source='Elsewhere';
  await lib.runClockCheck(auto,old,new Date(2099,0,1));
  await auto.configureClock();
  assert.equal(calls.length,1);assert.equal(timers.size,0);
  auto.dispose();
});
test('failed reads do not repeatedly request a scheduled slot or overwrite the last successful counts',async()=>{
  const {lib,auto,storage,plugin,calls,notices}=fixture();
  lib.inject(async()=>{throw Error('private');});
  storage.set(await lib.clockStorageKey(plugin),{since:1,times:['00:00'],weekdays:false});
  await auto.configureClock();await auto.configureClock();
  assert.equal(calls.length,1);assert.deepEqual(await lib.previousSyncChecks(plugin),[]);
  assert.equal(storage.get(await lib.clockStorageKey(plugin)).failed,true);
  assert.equal(notices.length,1);assert.doesNotMatch(notices[0],/private/);
  auto.dispose();
});
test('clock waits for foreground work and rejects results after connection change',async()=>{
  const {auto,lib,plugin,calls,storage,notices}=fixture();
  const key=await lib.clockStorageKey(plugin);
  storage.set(key,{since:1,times:['00:00'],weekdays:false});
  plugin.syncTaskSessions=new Map([['changes',{busy:true}]]);
  await auto.configureClock();
  assert.equal(calls.length,0);assert.equal(storage.get(key).last,undefined);
  plugin.syncTaskSessions.clear();
  lib.inject(async()=>{ plugin.connectionEpoch=12;return {rows:[{group:'Incoming'}]}; });
  await lib.runClockCheck(auto,auto.clock);
  assert.equal(calls.length,1);assert.deepEqual(notices,[]);
  assert.equal(storage.get(key).result,null);
  auto.dispose();
});
test('next local check respects weekends, pending checks and year boundaries',()=>{
  const {lib}=fixture();
  const schedule={times:['09:00','18:00'],since:1,weekdays:true,last:'2026-12-25 18:00'};
  assert.equal(lib.nextClockSlot(schedule,new Date(2026,11,25,19)),'2026-12-28 09:00');
  assert.equal(lib.nextClockSlot(schedule,new Date(2026,11,28,11)),'2026-12-28 09:00');
  assert.equal(lib.nextClockSlot({...schedule,last:'2026-12-31 18:00'},new Date(2026,11,31,19)),'2027-01-01 09:00');
});
