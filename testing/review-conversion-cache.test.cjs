const test=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs');
const {fixture,own}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {ReviewTextCache,prepareSyncChanges,IMPORT_FORMAT_REVISION};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
test('exact conversion inputs reuse results, while body, URL and image changes do not',async()=>{
 const c=new lib.ReviewTextCache();let calls=0;const convert=async()=>String(++calls);
 assert.equal(await c.convert('body','url',[],convert),'1');assert.equal(await c.convert('body','url',[],convert),'1');
 for(const args of [['other','url',[]],['body','other',[]],['body','url',[{id:'1'}]]])await c.convert(...args,convert);
 assert.equal(calls,4);assert.equal(c.values.size,4);assert(c.bytes>0);
});
test('failed, oversized and expired pending conversions are never retained',async()=>{
 const c=new lib.ReviewTextCache();await assert.rejects(c.convert('b','u',[],async()=>{throw Error('failed');}));assert.equal(c.values.size,0);
 await c.convert('b'.repeat(4*1024*1024),'u',[],async()=> 'output');assert.equal(c.values.size,0);
 let finish;const pending=c.convert('b','u',[],()=>new Promise(resolve=>{finish=resolve;}));c.clear();finish('output');await pending;assert.equal(c.values.size,0);assert.equal(c.bytes,0);
});
test('conversion memory remains bounded by count and bytes',async()=>{
 const c=new lib.ReviewTextCache();for(let i=0;i<300;i++)await c.convert(String(i),'url',[],async()=> 'output');assert.equal(c.values.size,128);assert(c.bytes<=8*1024*1024);
 for(let i=0;i<10;i++)await c.convert(String(i),'url',[],async()=> 'x'.repeat(600000));assert(c.bytes<=8*1024*1024);
});
test('reusing conversions across reviews never reuses remote bodies, inventories or local authority',async()=>{
 const f=fixture();await own(f,'Docs/One.md','201');f.profile.pages['file:Docs/One.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;f.client.reviewTextCache=new lib.ReviewTextCache();
 let attachments=0;const original=f.client.attachments;f.client.attachments=async id=>{attachments++;return original(id);};
 const review=()=>lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},undefined,{incomingOnly:true});await review();await review();assert.equal(attachments,2);
 f.client.records.get('201').body.storage.value='<p>Same-version changed</p>';assert.equal((await review()).rows.find(r=>r.id==='201').group,'Incoming');
 f.bodies.set('Docs/One.md','My local change\n');assert.equal((await review()).rows.find(r=>r.id==='201').group,'Conflict');assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
