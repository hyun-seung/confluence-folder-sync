// Offline timings for the same tree and simulated HTTP delay across all download paths.
const assert = require('node:assert/strict');
const {setTimeout: wait} = require('node:timers/promises');
const {performanceFixture} = require('./fresh-performance-fixture.cjs');

async function measure(mode, pages, folders, delayMs) {
  const f = performanceFixture({pages, folders});
  let peak=0, active=0, reads=0;
  const read=f.vault.read;
  f.vault.read=async file=>{reads++;return read(file);};
  f.hook=async()=>{
    peak=Math.max(peak,++active);
    try { if(delayMs)await wait(delayMs); } finally { active--; }
  };
  const start=performance.now();
  if(mode==='fresh'){
    assert.equal((await f.run()).receipt.outcome,'complete');
  }else if(mode==='reset'){
    Object.assign(f.data.settings,{downloadOnly:true,allowPublish:false});
    f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
    f.rebind();
    f.syncDisk();
    const result=await f.plugin.exclusive(()=>f.lib.runRebuild(f.plugin,f.api,{
      check:()=>{},confirm:async()=>true,keepBackup:true,
    }),{fresh:true});
    assert.equal(result.count,pages);
  }else{
    const review=await f.lib.reviewWorkingFolder(f.app,f.api,f.profile,false,{prefetchAttachments:true});
    const keys=[...review.rows.map(row=>row.id),...review.folderRows.map(row=>row.key)];
    await f.lib.applyWorkingFolder(f.app,f.api,f.profile,f.save,review,keys,()=>{});
    const after=await f.lib.reviewWorkingFolder(f.app,f.api,f.profile,false,{prefetchAttachments:true});
    assert.ok([...after.rows,...after.folderRows].every(row=>row.status==='Unchanged'));
  }
  const elapsedMs=Math.round(performance.now()-start);
  assert.equal([...f.bodies.keys()].filter(path=>path.endsWith('.md')).length,pages);
  assert.equal(f.counts.remoteWrites,0);
  assert.ok(peak<=4);
  return {mode,pages,folderCount:folders,delayMs,elapsedMs,peak,reads,...f.counts};
}
module.exports={measure};
if(require.main===module)(async()=>{
  const delayMs=Number(process.argv[2]??8);
  if(!Number.isSafeInteger(delayMs)||delayMs<0||delayMs>100)throw Error('Use 0–100 ms simulated delay.');
  if(process.argv[3]==='large'){
    console.log(JSON.stringify(await measure('ordinary',58,43,delayMs)));
  }else{
    for(const mode of ['ordinary','fresh','reset'])console.log(JSON.stringify(await measure(mode,12,10,delayMs)));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
