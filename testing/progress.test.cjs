const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const lib = new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+'\nreturn {reviewTimingReport,ReviewProgress,ConfluenceCloud,validatedConfig,preparedNotes,publicationReview,publishSelection,prepareSyncChanges,authoritativeReview,stopReviewProgress,modalProgressTask,modalProgressOptions};')(
  ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const {fixtureConfig} = require('./fixtures.cjs');
const {authorityFixture} = require('./authoritative-fixture.cjs');

test('elapsed ticks never invent completed documents or server responses; real late responses clear waiting',()=>{
  let now=0;const p=new lib.ReviewProgress(()=>now);
  p.report({phase:'incoming',done:1,total:85,current:'Docs/📄.md'});p.network({type:'start'});now=32000;
  let s=p.snapshot();assert.equal(s.done,1);assert.equal(s.responses,0);assert.equal(s.elapsed,32);assert.equal(s.waiting,true);assert.equal(s.slow,true);
  p.network({type:'response'});s=p.snapshot();assert.equal(s.responses,1);assert.equal(s.responseAge,0);assert.equal(s.waiting,false);assert.equal(s.pending,0);
  now+=5000;assert.equal(p.snapshot().responseAge,5);
});
test('phase totals are local to a step and a repeated heartbeat is not progress',()=>{
  let now=0;const p=new lib.ReviewProgress(()=>now);p.report({phase:'local',done:5,total:5,current:'old.md',detail:'Reading Markdown'});
  now=1000;p.report({phase:'catalog',total:null});assert.equal(p.current,'');assert.equal(p.done,0);assert.equal(p.total,null);
  now=32000;p.report({phase:'catalog',total:null});assert.equal(p.snapshot().slow,true);
  p.report({phase:'local',done:0,total:2,current:'diagram.md',detail:'Rendering a Mermaid diagram'});assert.equal(p.snapshot().slow,false);
});
test('HTTP failures do not fabricate a response and Retry-After has an honest countdown',()=>{
  let now=0;const p=new lib.ReviewProgress(()=>now);p.network({type:'start'});p.network({type:'error'});
  assert.equal(p.snapshot().responses,0);assert.equal(p.snapshot().responseAge,null);assert.equal(p.snapshot().pending,0);
  p.network({type:'retry',milliseconds:5000});now=2100;assert.equal(p.snapshot().retry,3);now=6000;assert.equal(p.snapshot().retry,0);
});
test('network observers receive only actual GET lifecycle events, never credentials, URLs or response contents',async()=>{
  const events=[],config=lib.validatedConfig(fixtureConfig);
  const client=new lib.ConfluenceCloud(config,'private-token',async()=>({status:200,json:{secret:'private-body'}}),{activity:event=>events.push(event)});
  client.gateway='https://api.atlassian.com/ex/confluence/test';
  await client.get('/wiki/api/v2/pages/201');assert.deepEqual(events,[{type:'start'},{type:'response'}]);
  events.length=0;await client.call('PUT','/wiki/api/v2/pages/201',{json:{private:'body'}});assert.deepEqual(events,[]);
  client.activity=()=>{throw Error('broken observer');};await client.get('/wiki/api/v2/pages/201');
  client.activity=event=>events.push(event);client.request=async()=>{throw Error('private transport error');};
  await assert.rejects(client.get('/wiki/api/v2/pages/201'));assert.deepEqual(events,[{type:'start'},{type:'error'}]);
});
test('review progress preserves exact comparison results, profiles and original files, including missing-root review',async()=>{
  const f=await authorityFixture(lib),events=[],before=JSON.stringify(f.profile),bodies=[...f.bodies];
  f.client.currentPages=async ids=>new Map(await Promise.all(ids.map(async id=>[id,await f.client.page(id)])));
  const plain=await lib.prepareSyncChanges(f.app,f.client,f.profile);
  const prior=()=>{};f.client.reviewProgress=prior;
  const observed=await lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},event=>events.push(event));
  assert.deepEqual(observed,plain);assert.equal(f.client.reviewProgress,prior);
  for(const phase of ['catalog','metadata','incoming','local','folders','outgoing','merging'])assert.ok(events.some(event=>event.phase===phase),phase);
  assert.ok(events.some(event=>event.phase==='local'&&event.done===2&&event.total===2));
  assert.equal(JSON.stringify(f.profile),before);assert.deepEqual([...f.bodies],bodies);assert.equal(f.stats.sourceWrites,0);assert.equal(f.client.stats.updates,0);
  f.folders.delete('Docs');f.bodies.clear();await lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},()=>{});
  assert.equal(f.client.reviewProgress,prior);
});
test('cancelled scans restore observers and guards without extra reads or writes',async()=>{
  const f=await authorityFixture(lib),check=()=>{},progress=()=>{};f.client.check=check;f.client.reviewProgress=progress;
  let cancelled=false,reads=0;f.client.catalog=async()=>{reads++;cancelled=true;return new Map();};
  await assert.rejects(lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{if(cancelled){const e=Error('cancelled');e.name='AbortError';throw e;}},()=>{}),{name:'AbortError'});
  assert.equal(reads,1);assert.equal(f.client.check,check);assert.equal(f.client.reviewProgress,progress);assert.equal(f.client.stats.updates,0);
});
test('whole-folder review exposes real preparation and comparison phases without changing its result',async()=>{
  const f=await authorityFixture(lib),events=[],plain=await f.review();
  const observed=await lib.authoritativeReview(f.app,f.client,f.profile,event=>events.push(event));
  assert.deepEqual(observed,plain);for(const phase of ['local','catalog','incoming','outgoing','cleanup'])assert.ok(events.some(e=>e.phase===phase),phase);
  assert.equal(f.client.stats.creates,0);assert.equal(f.client.stats.updates,0);assert.equal(f.stats.backups,0);
});
test('finishing or closing a scan clears its timer and element references',()=>{
  const panel={scanTimer:setInterval(()=>{},1000),scanProgress:{},scanElements:{}};
  lib.stopReviewProgress(panel);assert.equal(panel.scanTimer,undefined);assert.equal(panel.scanProgress,null);assert.equal(panel.scanElements,null);
});

test('modal task progress preserves return values, existing observers and guarded context across success and failure',async()=>{
  for(const fails of [false,true]){
    const previousEvents=[],events=[],old=event=>previousEvents.push(event),client={reviewProgress:old},context={client,profile:{original:true},save:()=>{}};
    const modal={scanProgress:{report:event=>events.push(event)}};
    const run=lib.modalProgressTask(modal,async received=>{assert.equal(received,context);client.reviewProgress({phase:'folders',done:1,total:2});await Promise.resolve();if(fails)throw Error('read unavailable');return 27;});
    if(fails)await assert.rejects(run(context),/read unavailable/);else assert.equal(await run(context),27);
    assert.equal(client.reviewProgress,old);assert.deepEqual(events,previousEvents);assert.deepEqual(context.profile,{original:true});
  }
});
test('modal options preserve checks, write modes and real network events without saving progress in settings',()=>{
  const seen=[],reports=[],guard=()=>{},settings={original:true},modal={plugin:{data:{settings}},scanProgress:{network:e=>seen.push(e),report:e=>reports.push(e)}};
  const prior=[],options=lib.modalProgressOptions(modal,{localPaths:true,ephemeralProfile:true,check:guard,onActivity:e=>prior.push(e)});
  assert.equal(options.check,guard);assert.equal(options.localPaths,true);assert.equal(options.ephemeralProfile,true);
  const event={type:'response'};options.onActivity(event);options.onProgress({phase:'pathMetadata',done:1,total:3});
  assert.deepEqual(seen,[event]);assert.deepEqual(prior,[event]);assert.deepEqual(reports,[{phase:'pathMetadata',done:1,total:3}]);assert.deepEqual(settings,{original:true});
  modal.scanProgress=null;options.onActivity({type:'error'});options.onProgress({phase:'folders'});assert.equal(seen.length,1);
});
test('fresh durable counters survive phase changes without completing final validation; old operation observers stay detached',()=>{
 const p=new lib.ReviewProgress(()=>0);p.report({fresh:{documents:{done:1,total:2},folders:{done:3,total:3},validation:'pending'}});p.report({phase:'catalog',done:0,total:null});p.report({fresh:{validation:'running'}});
 assert.deepEqual(p.snapshot().fresh,{documents:{done:1,total:2},folders:{done:3,total:3},validation:'running'});
 const events=[],old={report:e=>events.push(e),network:e=>events.push(e)},modal={opened:true,scanProgress:old};const options=lib.modalProgressOptions(modal);modal.scanProgress={report:()=>{throw Error('late report reached replacement');},network:()=>{throw Error('late response reached replacement');}};options.onProgress({fresh:{validation:'complete'}});options.onActivity({type:'response'});assert.deepEqual(events,[]);
});

test('timings count parallel reads once and partition retry overlap without duplicating elapsed time',()=>{
 let now=0;const p=new lib.ReviewProgress(()=>now);
 p.report({phase:'catalog'});p.network({type:'start'});p.network({type:'start'});
 now=1000;p.network({type:'response'});p.network({type:'retry',milliseconds:3000});
 now=2000;p.report({phase:'local'});now=5000;p.network({type:'response'});
 now=6000;const summary=p.timingSummary();
 assert.deepEqual(summary.activity,{readWait:2000,retryWait:3000,other:1000});
 assert.equal(summary.elapsedMilliseconds,6000);assert.deepEqual(summary.phases,{connection:0,catalog:2000,local:4000});
 assert.equal(Object.values(summary.activity).reduce((a,b)=>a+b,0),6000);
 assert.equal(Object.values(summary.phases).reduce((a,b)=>a+b,0),6000);
 assert.deepEqual(p.timingSummary(),summary);
});

test('finished timing summaries retain only counters and known phase keys, never document details',()=>{
 let now=0;const p=new lib.ReviewProgress(()=>now);
 p.report({phase:'private-unknown-stage',current:'Private/Note.md',detail:'private content'});now=500;
 const modal={scanProgress:p};lib.stopReviewProgress(modal);
 assert.deepEqual(modal.lastTimingSummary,{elapsedMilliseconds:500,responses:0,phases:{connection:0,other:500},activity:{readWait:0,retryWait:0,other:500}});
 now=1000;assert.equal(modal.lastTimingSummary.elapsedMilliseconds,500);
 assert.ok(!JSON.stringify(modal.lastTimingSummary).includes('private'));
});
test('copied timing reports allow only finite counters and known stage names',()=>{
 const text=lib.reviewTimingReport({elapsedMilliseconds:1250.4,responses:7,current:'Private/Note.md',url:'https://private.example',secret:'token',
  phases:{localRead:250,conversion:1000,'Private/Note.md':99,other:Infinity},activity:{readWait:10,retryWait:NaN,other:-1,private:700}});
 assert.deepEqual(JSON.parse(text),{schema:'confluence-folder-sync/timing',version:1,elapsedMilliseconds:1250,readResponses:7,
  phases:{localRead:250,conversion:1000},activity:{readWait:10,retryWait:0,other:0}});
 assert.ok(!/Private|private|token|https/.test(text));
});

test('only explicit sequential saves contribute to folder time and paths stay out of copied reports',()=>{
 const p=new lib.ReviewProgress();
 p.report({phase:'localRead',current:'Unrelated/Note.md'});
 for (const [savedFolder,duration] of [['A',10],['B',11],['A',8]]) p.report({savedFolder:'Private/'+savedFolder,duration});
 assert.deepEqual(p.slowest,{path:'Private/A',ms:18});
 assert.doesNotMatch(lib.reviewTimingReport(p.timingSummary()),/Private|Unrelated/);
});
