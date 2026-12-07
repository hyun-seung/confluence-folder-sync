const {test}=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs');
const {fixture,own}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n"; return {prepareConflict,resolveConflict,digest};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
async function setup(){
 const f=fixture();await own(f,'Docs/One.md','201');const entry=f.profile.pages['file:Docs/One.md'];
 entry.version=5;entry.syncContentReview={schema:1,oldId:'101',newId:'201',baseText:null,reason:'replacement-content'};
 const page=f.client.records.get('201');page.version.number=5;page.body.storage.value='<p>Current remote</p>';
 const requests=[],read=f.client.page;f.client.page=async(id,version,...rest)=>{requests.push({id,version});return read(id,version,...rest);};
 const process=f.vault.process;f.vault.process=async(file,update)=>{await process(file,update);file.stat.size=f.bodies.get(file.path).length;};
 return {...f,entry,page,requests};
}
test('replacement comparison never requests an original-page historical version on the new ID',async()=>{
 const f=await setup(),review=await lib.prepareConflict(f.app,f.client,f.profile,f.page);
 assert.equal(review.baseAvailable,false);assert.equal(review.base,'');assert.equal(review.local,'Base\n');assert.equal(review.remote,'Current remote\n');
 assert(f.requests.every(request=>request.version===undefined));assert(f.entry.syncContentReview);assert.equal(f.client.stats.updates,0);
});
test('a verified retained original baseline is used for replacement comparison without historical requests',async()=>{
 const f=await setup();f.entry.syncContentReview.baseText='Retained old-page baseline\n';
 const review=await lib.prepareConflict(f.app,f.client,f.profile,f.page);assert.equal(review.baseAvailable,true);assert.equal(review.base,'Retained old-page baseline\n');assert(f.requests.every(request=>request.version===undefined));
});
test('explicit content resolution clears replacement gate and preserves a backup without modifying Confluence',async()=>{
 const f=await setup(),review=await lib.prepareConflict(f.app,f.client,f.profile,f.page);
 const result=await lib.resolveConflict(f.app,f.client,f.profile,f.save,review,'Base\nApproved merge\n',()=>{});
 assert.equal(f.bodies.get('Docs/One.md'),'Base\nApproved merge\n');assert(!f.entry.syncContentReview);assert.equal(f.entry.version,5);assert.equal(f.entry.sourceHash,await lib.digest('Current remote\n'));assert(result.backup);assert.equal(f.client.stats.updates,0);
});
test('a changed replacement identity invalidates an already prepared text resolution',async()=>{
 const f=await setup(),review=await lib.prepareConflict(f.app,f.client,f.profile,f.page);f.entry.syncContentReview.newId='999';
 await assert.rejects(lib.resolveConflict(f.app,f.client,f.profile,f.save,review,'Overwrite',()=>{}),/document connection changed/);assert.equal(f.bodies.get('Docs/One.md'),'Base\n');assert(f.entry.syncContentReview);
});
