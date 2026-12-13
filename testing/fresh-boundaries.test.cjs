const test=require('node:test'),assert=require('node:assert/strict');
const {performanceFixture}=require('./fresh-performance-fixture.cjs');
test('fresh import bounds repeated local reads while preserving the exact remote proof budget',async t=>{
 const f=performanceFixture({pages:30,folders:5,shape:'flat'});let reads=0;const read=f.vault.read;f.vault.read=async file=>{reads++;return read(file);};
 const start=performance.now(),{receipt}=await f.run();assert.equal(receipt.outcome,'complete');assert(reads<2000,String(reads));assert.equal(f.counts.total,418);assert.equal(f.counts.remoteWrites,0);
 t.diagnostic(JSON.stringify({fixture:'30 pages, 5 flat folders, synthetic HTTP without latency',milliseconds:Math.round(performance.now()-start),localReadCalls:reads,GETs:f.counts.total}));
});
for(const drift of ['archive','text','missing','stale-index','foreign','editor'])test('fresh write boundary rejects '+drift+' changes during raw remote reads',async()=>{
 const f=performanceFixture({pages:2,folders:0});let armed=false;
 f.hook=({category,u})=>{
  const path='Fresh/Document 0.md';if(armed||category!=='pageBody'||!u.pathname.endsWith('/2001')||!f.bodies.has(path))return null;armed=true;
  if(drift==='archive')f.bodies.set(f.plugin.data.freshFolderImport.archivePath,'changed');
  if(drift==='text')f.bodies.set(path,'local edit');
  if(drift==='missing')f.bodies.delete(path);
  if(drift==='stale-index'){const saved=f.vault.getFileByPath(path),get=f.vault.getFileByPath;f.bodies.delete(path);f.vault.getFileByPath=p=>p===path?saved:get(p);}
  if(drift==='foreign')f.bodies.set('Fresh/Foreign.md','unrelated');
  if(drift==='editor')f.app.workspace.getLeavesOfType=()=>[{view:{file:f.vault.getFileByPath(path),editor:{getValue:()=> 'unsaved'}}}];
  return null;
 };
 await assert.rejects(f.run());assert(armed);assert(!f.bodies.has('Fresh/Document 1.md'));assert(f.plugin.data.freshFolderImport);assert.equal(f.counts.remoteWrites,0);
});
test('post-write checks are awaited before counting progress or creating another note',async()=>{
 const f=performanceFixture({pages:2,folders:0}),create=f.vault.create;let reported=0;
 f.api.reviewProgress=event=>{reported=Math.max(reported,event.fresh?.documents?.done??0);};
 f.vault.create=async(path,text)=>{const result=await create(path,text);if(path==='Fresh/Document 0.md')f.bodies.set('Fresh/Unexpected.md','foreign');return result;};
 await assert.rejects(f.run());assert.equal(reported,0);assert(!f.bodies.has('Fresh/Document 1.md'));assert(f.plugin.data.freshFolderImport);
});
