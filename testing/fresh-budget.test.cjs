const {test}=require('node:test'),assert=require('node:assert/strict');
const {performanceFixture}=require('./fresh-performance-fixture.cjs');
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
