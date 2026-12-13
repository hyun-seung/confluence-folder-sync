const test=require('node:test'), assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,own,remote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n"; return {prepareSyncChanges,applySyncChanges,IMPORT_FORMAT_REVISION,REQUEST_CONCURRENCY};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function setup(count=20){const f=fixture();for(let i=0;i<count;i++){await own(f,'Docs/Note '+i+'.md',String(201+i));f.profile.pages['file:Docs/Note '+i+'.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;}return f;}
async function review(f,download=false,events=[]){return lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},event=>events.push(event),{incomingOnly:download});}
test('download review prepares only changed destinations and never offers uploads or remote ordering',async()=>{
 const f=await setup();f.client.records.get('201').version.number++;
 const fullEvents=[],downloadEvents=[];const full=await review(f,false,fullEvents),fast=await review(f,true,downloadEvents);
 assert.equal(fullEvents.find(e=>e.phase==='local').total,20);assert.equal(downloadEvents.find(e=>e.phase==='local').total,1);
 assert.equal(fast.rows.find(r=>r.id==='201').group,full.rows.find(r=>r.id==='201').group);
 assert.equal(fast.mode,'incoming');assert.deepEqual(fast.pageOrder,{plans:[]});assert.ok(!fast.rows.some(r=>r.group==='Outgoing'));
 await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,fast,'Outgoing',['page:201'],()=>{}),/full changes review/);
});
test('a new empty download skips all local publication conversion',async()=>{
 const f=fixture();remote(f,'201','page','New');const events=[],r=await review(f,true,events);
 assert.equal(events.find(e=>e.phase==='local').total,0);assert.equal(r.rows.find(r=>r.id==='201').group,'Incoming');
});
test('both-side edits and changed local assets remain conflicts in download mode',async()=>{
 const f=await setup(1);f.bodies.set('Docs/Note 0.md','My local edit\n');f.client.records.get('201').version.number++;
 assert.equal((await review(f,true)).rows.find(r=>r.id==='201').group,'Conflict');
 f.bodies.set('Docs/Note 0.md','Base\n');f.profile.pages['file:Docs/Note 0.md'].inputHash='unknown-old-input';
 assert.equal((await review(f,true)).rows.find(r=>r.id==='201').group,'Conflict');
});
test('download application rechecks changed remote state and local text before writes',async()=>{
 for(const change of ['remote','local']){const f=await setup(1);f.client.records.get('201').version.number++;const r=await review(f,true);
 if(change==='remote')f.client.records.get('201').version.number++;else f.bodies.set('Docs/Note 0.md','New local edit\n');
 await assert.rejects(lib.applySyncChanges(f.app,f.client,f.profile,f.save,r,'Incoming',['page:201'],()=>{}));
 assert.equal(f.bodies.get('Docs/Note 0.md'),change==='local'?'New local edit\n':'Base\n');assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});}
});
test('attachment prefetch is bounded and reads each inventory once within a review',async()=>{
 const f=await setup(16);let active=0,peak=0,calls=0;const attachments=f.client.attachments;
 f.client.attachments=async id=>{calls++;active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,5));try{return await attachments(id);}finally{active--;}};
 await review(f,true);assert.equal(calls,16);assert.ok(peak>1&&peak<=lib.REQUEST_CONCURRENCY);assert.equal(active,0);
});
test('attachment permission failures remain document blockers rather than disappearing',async()=>{
 const f=await setup(2),attachments=f.client.attachments;f.client.attachments=async id=>{if(id==='201')throw Error('Access unavailable');return attachments(id);};
 const r=await review(f,true);assert.equal(r.rows.find(r=>r.id==='201').group,'Conflict');assert.equal(r.rows.find(r=>r.id==='202').group,'Unchanged');
});

test('parent-page renames include unchanged descendants in download recovery input checks',async()=>{
 const f=fixture(['Docs','Parent','Docs/Parent']);await own(f,'Docs/Parent.md','301','Base\n','100','Parent');await own(f,'Docs/Parent/Child.md','201','Base\n','301','Child');
 for(const entry of Object.values(f.profile.pages))entry.importFormatRevision=lib.IMPORT_FORMAT_REVISION;
 f.profile.folders['dir:Docs/Parent']={id:'301',title:'Parent',parent:'100',remoteKind:'page'};
 f.client.records.get('301').title='Renamed';f.client.records.get('301').version.number++;
 const r=await review(f,true),child=r.rows.find(row=>row.id==='201');
 assert.equal(child.group,'Recovery');assert.equal(child.localInputState,'Unchanged');assert.equal(child.recovery.to,'Docs/Renamed/Child.md');
});

test('synthetic latency comparison reports preparation cost and request concurrency separately',async t=>{
 const f=await setup(60);f.client.records.get('201').version.number++;
 const run=async incomingOnly=>{let calls=0,active=0,peak=0;const original=f.client.attachments;f.client.attachments=async id=>{calls++;active++;peak=Math.max(peak,active);await new Promise(r=>setTimeout(r,8));try{return await original(id);}finally{active--;}};
 const events=[],start=performance.now();try{await review(f,incomingOnly,events);return{milliseconds:Math.round(performance.now()-start),attachmentRequests:calls,peakConcurrency:peak,preparedNotes:events.find(e=>e.phase==='local').total};}finally{f.client.attachments=original;}};
 const full=await run(false),download=await run(true);assert.equal(full.preparedNotes,60);assert.equal(download.preparedNotes,1);assert.equal(download.attachmentRequests,full.attachmentRequests);
 t.diagnostic(JSON.stringify({fixture:'60 notes, 1 remote edit, 8 ms synthetic attachment latency; not a real-server SLA',full,download}));
});
