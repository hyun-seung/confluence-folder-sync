const {test}=require('node:test'),assert=require('node:assert/strict');
const {performanceFixture}=require('./fresh-performance-fixture.cjs');
test('an ordinary import of 58 pages in 43 folders does not poll remote names during local traversal',async()=>{
 const {measure}=require('./benchmark-download.cjs');
 const result=await measure('ordinary',58,43,0);
 assert.ok(result.total<=2595,JSON.stringify(result));
 assert.equal(result.attachments,232);
 assert.equal(result.pageBody,58);
 assert.equal(result.remoteWrites,0);
});
test('resume after all 84 folders and the first page journal without re-creating folders',async()=>{
 const f=performanceFixture({folders:84,pages:3});
 Object.assign(f.data.settings,{downloadOnly:true,allowPublish:false});
 f.data.connections.default.settings=f.lib.connectionSettings(f.data.settings);
 f.rebind();f.syncDisk();
 const reset=()=>f.plugin.exclusive(()=>f.lib.runRebuild(f.plugin,f.api,{
  check:()=>{},confirm:async()=>true,keepBackup:true
 }),{fresh:true});
 let interrupt=true,progress={};
 f.api.reviewProgress=e=>{if(e.fresh)Object.assign(progress,e.fresh);};
 f.hook=({category,route})=>{
  if(category!=='pageBody')return;
  const page=structuredClone(f.records.get(route.split('/').at(-1)));
  delete page.type;
  if(interrupt&&Object.keys(f.plugin.data.folderRebuild?.profile.pages??{}).length)page.version.number++;
  return {status:200,json:page};
 };
 await assert.rejects(reset(),/changed since preview/);
 assert.deepEqual(progress.folders,{done:84,total:84});
 assert.deepEqual(progress.documents,{done:0,total:3});
 assert.equal(f.events.length,0);
 f.plugin.data=f.lib.loadPluginData(await f.plugin.loadData());
 const stage=f.plugin.data.folderRebuild.destination,createFolder=f.vault.createFolder;
 f.vault.createFolder=async path=>{
  assert(!path.startsWith(stage));
  return createFolder(path);
 };
 interrupt=false;
 assert.equal((await reset()).count,3);
 assert.equal(progress.documents.done,3);
 assert.equal(progress.validation,'complete');
 assert.equal(f.plugin.data.folderRebuild,undefined);
 assert.equal(f.counts.remoteWrites,0);
});
// Actual no-retry HTTP attempts over the entire preview -> start/handoff -> resume/final operation.
function budget(f){
 const trails=new Map();const trail=id=>{if(trails.has(id))return trails.get(id);const row=f.records.get(id);const value=row.parentId==='100'?[row]:[...trail(row.parentId),row];trails.set(id,value);return value;};
 for(const id of f.records.keys())trail(id);
 const folderRows=[...trails.values()].filter(t=>t.at(-1).type==='folder'||[...f.records.values()].some(r=>r.parentId===t.at(-1).id));
 const pages=[...trails.values()].filter(t=>t.at(-1).type==='page'),F=[...f.records.values()].filter(r=>r.type==='folder').length,P=pages.length;
 const E=folderRows.reduce((n,t)=>n+t.filter(r=>r.type==='folder').length,0)+pages.reduce((n,t)=>n+t.slice(0,-1).filter(r=>r.type==='folder').length,0);
 const H=folderRows.reduce((n,t)=>n+t.filter(r=>r.type==='page').length,0)+pages.reduce((n,t)=>n+t.slice(0,-1).filter(r=>r.type==='page').length,0);
 const C=Math.max(1,Math.ceil(f.records.size/100)),M=Math.ceil(P/25),Q=folderRows.filter(t=>t.at(-1).type==='page').length,W=folderRows.length+P+1;
 // Five full reviews share each batch's storage body. Raw per-create root,
 // hierarchy, ancestry, page-body and attachment proofs remain independent.
 return{P,F,C,M,Q,E,H,W,GET:5*(C+2*F+M+P+Q)+2*E+H+2*P+2*W+1};
}
test('identical 58-page/43-folder fresh import uses exactly 1488 GETs (previous 1985), zero remote writes',async()=>{
 const f=performanceFixture(),{receipt,preview}=await f.run();assert.equal(receipt.outcome,'complete');assert.equal(preview.remote.pages.length,58);assert.equal(preview.remote.folders.length,43);
 assert.equal(f.counts.total,1488);assert(f.counts.total<1985);assert.equal(f.counts.remoteWrites,0);assert.equal(f.counts.total,budget(f).GET);
 assert.deepEqual(Object.fromEntries(Object.entries(f.summary().operations).map(([k,v])=>[k,v.total])),{preview:149,'start-and-handoff':298,'resume-and-complete':1041});
 assert.deepEqual(f.counts,{total:1488,catalog:10,hierarchyPermission:102,folders:529,folderProperties:426,pageMetadataBatches:15,pageBody:58,attachments:348,remoteWrites:0});
 console.log('Synthetic fresh actual GET categories: '+JSON.stringify(f.summary()));
});
for(const [shape,pages,folders] of [['flat',100,0],['flat',200,0],['flat',0,100],['flat',0,200],['deep',0,10],['deep',0,20],['page-parent',5,1]])test(`weighted proof-edge budget: ${shape}, pages ${pages}, folders ${folders}`,async()=>{
 const f=performanceFixture({shape,pages,folders});const {receipt}=await f.run();assert.equal(receipt.outcome,'complete');const expected=budget(f);
 assert(f.counts.total<=expected.GET,JSON.stringify({actual:f.counts,...expected}));if(shape==='page-parent')assert.equal(f.counts.total,126);else assert.equal(f.counts.total,expected.GET);assert.equal(f.counts.remoteWrites,0);
 console.log('Synthetic weighted budget '+JSON.stringify({shape,...expected,actual:f.counts.total}));
});
module.exports={budget};
