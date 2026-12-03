const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const lib=new Function('require','module',readFileSync(require('node:path').join(__dirname,'../main.js'),'utf8')+'\nreturn {mermaidRenderers,RequestQueue,ConfluenceCloud,ConfluenceFolderSync,validatedConfig,preparedNotes,publicationReview,publishSelection,authoritativeReview,publishAuthoritative,digest,loadConnections,connectionContext,prepareSyncChanges,applySyncChanges};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const {fixtureConfig}=require('./fixtures.cjs');
const {authorityFixture}=require('./authoritative-fixture.cjs');
const turn=()=>new Promise(resolve=>setImmediate(resolve));
const deferred=()=>{let resolve,reject;const promise=new Promise((done,fail)=>{resolve=done;reject=fail;});return{promise,resolve,reject};};
function clock(){let time=0,callback;return{now:()=>time,set:next=>{time=next;},setTimeout:fn=>{callback=fn;return 1;},clearTimeout:()=>{callback=null;},tick:async()=>{const fn=callback;callback=null;await fn?.();}};}
function api(request,timing){const client=new lib.ConfluenceCloud(lib.validatedConfig(fixtureConfig),'synthetic-opaque',request,timing);client.gateway='https://api.atlassian.com/ex/confluence/synthetic';return client;}
test('a pending GET times out at its budget, ignores late JSON and retains its real transport slot',async()=>{
 const timing=clock(),pending=deferred();let jsonReads=0,calls=0;
 const events=[];const client=api(async()=>{calls++;return pending.promise;},{...timing,activity:event=>events.push(event)});
 const result=client.get('/wiki/api/v2/pages/201');await turn();timing.set(120000);
 const rejected=assert.rejects(result,/waiting timed out/);await timing.tick();await rejected;
 assert.equal(client.requests.active,1);assert.equal(calls,1);
 pending.resolve({status:200,get json(){jsonReads++;return{};}});await turn();assert.equal(jsonReads,0);assert.equal(client.requests.active,0);assert.deepEqual(events,[{type:"start"}]);
});
test('cancelling pending/queued reads promptly drops queued work without releasing live network slots',async()=>{
 const timing=clock(),pending=deferred();let cancelled=false,calls=0;
 const client=api(async()=>{calls++;return pending.promise;},{...timing,check:()=>{if(cancelled){const e=Error('cancel');e.name='AbortError';throw e;}}});
 // One monitor per read is tested with real short polling, avoiding a fake single-timer scheduler.
 client.requests.setTimer=setTimeout;client.requests.clearTimer=clearTimeout;
 const results=Array.from({length:7},()=>client.get('/wiki/api/v2/pages/201'));
 const all=Promise.all(results.map(p=>assert.rejects(p,{name:'AbortError'})));await turn();assert.equal(calls,4);cancelled=true;await all;
 assert.equal(calls,4);assert.equal(client.requests.active,4);assert.equal(client.requests.queue.length,0);
 // A following client shares this budget, as actual plugin commands do.
 const second=api(async()=>{calls++;return{status:200,json:{}};},{requests:client.requests});const next=second.get('/wiki/api/v2/pages/202');await turn();assert.equal(calls,4);
 pending.resolve({status:429,headers:{'Retry-After':'120'},json:{late:true}});await next;await turn();assert.equal(calls,5);assert.equal(client.requests.active,0);assert.equal(client.requests.blockedUntil,0);
});
test('an in-flight PUT is never detached, timed out or blindly repeated by read cancellation',async()=>{
 const timing=clock(),pending=deferred();let cancelled=false,calls=0;
 const client=api(async()=>{calls++;return pending.promise;},{...timing,check:()=>{if(cancelled)throw Error('cancel');}});
 const result=client.call('PUT','/wiki/api/v2/pages/201',{json:{synthetic:true}});await turn();cancelled=true;timing.set(120000);await timing.tick();assert.equal(calls,1);assert.equal(client.requests.active,1);
 pending.resolve({status:200,json:{}});await result;assert.equal(calls,1);assert.equal(client.requests.active,0);
});
// Every combination settles before the first monitor poll or after detachment.
// Failure identity, response metadata access, telemetry and evidence are observable
// effects; these cases do not mirror the implementation's guard structure.
for (const tenant of [false,true]) for (const rejected of [false,true]) for (const detached of [false,true]) {
 test(`read settlement preserves original guard before side effects: ${tenant?'tenant':'API'} / ${rejected?'rejection':'response'} / ${detached?'detached':'before poll'}`,async()=>{
  for(const reason of ['cancel','context','deadline']) {
   const timing=clock(),pending=deferred(),activity=[],evidence=[];let invalid=false,calls=0,metadataReads=0;
   const guardError=Error('synthetic '+reason);if(reason==='cancel')guardError.name='AbortError';
   const client=api(()=>{calls++;return pending.promise;},{...timing,check(){assert.equal(this,client);if(invalid)throw guardError;},activity:event=>activity.push(event),evidence:(...event)=>evidence.push(event)});
   const result=(tenant?client.connect():client.get('/wiki/api/v2/pages/201')).catch(error=>error);
   await turn();assert.equal(calls,1);assert.deepEqual(activity,[{type:'start'}]);
   if(reason==='deadline')timing.set(60001);else invalid=true;
   // Restoration/replacement of client.check must not erase this read's guard.
   client.check=()=>{};
   if(detached){await timing.tick();const stopped=await result;assert.equal(client.requests.active,1);if(reason!=='deadline')assert.equal(stopped,guardError);}
   if(rejected)pending.reject(Error('synthetic transport detail that must not replace the guard'));
   else pending.resolve({get status(){metadataReads++;return 429;},get headers(){metadataReads++;return{'Retry-After':'120'};},get json(){metadataReads++;return{cloudId:'12345678-1234-1234-1234-123456789abc'};}});
   const error=await result;await turn();
   if(reason==='deadline'){assert.equal(error.name,'AbortError');assert.match(error.message,/waiting timed out/);}else assert.equal(error,guardError);
   assert.deepEqual(activity,[{type:'start'}]);assert.deepEqual(evidence,[]);assert.equal(metadataReads,0);assert.equal(calls,1);assert.equal(client.requests.blockedUntil,0);assert.equal(client.requests.active,0);
  }
 });
}
test('immediate cancelled settlement frees only its settled slot for a shared queued write',async()=>{
 let cancelled=false,live=0,peak=0,starts=0;const holds=Array.from({length:4},deferred);
 const first=api(async()=>{const index=starts++;live++;peak=Math.max(peak,live);try{return await holds[index].promise;}finally{live--;}},{check:()=>{if(cancelled){const error=Error('cancel');error.name='AbortError';throw error;}}});
 const reads=Array.from({length:4},()=>first.get('/wiki/api/v2/pages/201').catch(error=>error));await turn();cancelled=true;
 const second=api(async()=>{starts++;live++;peak=Math.max(peak,live);live--;return{status:200,json:{}};},{requests:first.requests});
 const write=second.call('PUT','/wiki/api/v2/pages/202',{json:{synthetic:true}});await turn();assert.equal(starts,4);
 holds[0].reject(Error('late rejected read'));await write;assert.equal(starts,5);assert.equal(peak,4);assert.equal(first.requests.active,3);
 holds.slice(1).forEach(hold=>hold.resolve({status:429,headers:{'Retry-After':'120'},json:{}}));
 for(const error of await Promise.all(reads))assert.equal(error.name,'AbortError');assert.equal(first.requests.active,0);assert.equal(first.requests.blockedUntil,0);
});
test('confirmed server normalization preserves both desired-output and stored-body baselines in authoritative review',async()=>{
 const f=await authorityFixture(lib),entry=f.profile.pages['file:Docs/One.md'],record=f.client.records.get(entry.id);
 record.body.storage.value+='\n';entry.bodyHash=await lib.digest(record.body.storage.value);assert.notEqual(entry.bodyHash,entry.outputHash);
 const before=JSON.stringify(f.profile),normal=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());
 assert.equal(normal.rows[0].status,'Unchanged');assert.equal((await f.review()).rows[0].status,'Unchanged');assert.equal(JSON.stringify(f.profile),before);
 f.edit('Docs/One.md','<p>Independent remote body</p>\n');assert.equal((await f.review()).rows[0].status,'Changed');
});
test('force republish is explicit, revalidated and writes unchanged linked content exactly once',async()=>{
 const f=await authorityFixture(lib),entry=f.profile.pages['file:Docs/One.md'],id=entry.id;
 const normal=await f.review();assert.ok(normal.rows.every(row=>row.status==='Unchanged'));await assert.rejects(f.publish(normal,['Docs/One.md']));
 const forced=await lib.authoritativeReview(f.app,f.client,f.profile,undefined,{forceRepublish:true});assert.equal(forced.rows[0].forceRepublish,true);
 const result=await f.publish(forced,['Docs/One.md']);assert.equal(result.published,1);assert.equal(f.client.stats.updates,1);assert.equal(entry.id,id);assert.equal(f.stats.sourceWrites,0);assert.equal((await f.review()).rows[0].status,'Unchanged');
 const stale=await lib.authoritativeReview(f.app,f.client,f.profile,undefined,{forceRepublish:true});f.edit('Docs/One.md','<p>changed after force review</p>');await assert.rejects(f.publish(stale,['Docs/One.md']));assert.equal(f.client.stats.updates,1);
});
test('apply progress covers revalidation, backups, uploads, updates and final checks without modifying source bytes',async()=>{
 const f=await authorityFixture(lib),events=[],path='Docs/One.md';
 f.config.mermaidMode='image';f.bodies.set(path,'```mermaid\nflowchart LR\n A-->B\n```');const data=new Uint8Array([1,2,3]).buffer,hash=await lib.digest(data);lib.mermaidRenderers.set(f.app,{render:async()=>({name:'mermaid-'+hash+'.png',hash,data})});
 f.edit(path,'<p>Remote</p>');const original=f.bodies.get(path);
 await f.publish(await f.review(),[path],[],{stage:event=>events.push(event)});
 for(const phase of ['revalidation','backups','preparingPublication','attachments','updates','finalChecks'])assert.ok(events.some(event=>event.phase===phase),phase);
 assert.equal(f.bodies.get(path),original);assert.ok(events.every(event=>event.percent===undefined));
});
test('automatic consent alone is deliberate and current-connection scoped; manual consent API is absent',async()=>{
 const plugin=Object.create(lib.ConfluenceFolderSync.prototype);plugin.data={...lib.loadConnections({settings:{...fixtureConfig,connectionMode:'read-only',allowPublish:false,autoCheck:true}}),profiles:{}};plugin.app={secretStorage:{getSecret:()=> 'synthetic'},vault:{}};plugin.t=value=>value;let saves=0,approved=false;plugin.persist=async()=>{saves++;};plugin.confirm=async()=>approved;
 assert.equal(plugin.configureManualPublication,undefined);
 assert.equal(await plugin.configureAutomaticPublication(true),false);assert.equal(saves,0);assert.equal(plugin.data.settings.allowPublish,false);
 approved=true;assert.equal(await plugin.configureAutomaticPublication(true),true);assert.equal(saves,1);assert.equal(plugin.data.settings.connectionMode,'publisher');assert.equal(plugin.data.settings.allowPublish,true);assert.equal(plugin.data.settings.autoPublish,true);
 assert.equal(await plugin.configureAutomaticPublication(false),true);assert.equal(plugin.data.settings.autoPublish,false);
 plugin.confirm=async()=>{plugin.connectionEpoch++;return true;};assert.equal(await plugin.configureAutomaticPublication(true),false);assert.equal(plugin.data.settings.autoPublish,false);assert.equal(saves,2);
});
