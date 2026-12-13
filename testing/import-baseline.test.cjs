const test=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs');
const {fixture,own}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
 fromStorage=async body=>body.replace(/<[^>]+>/g,'')+'\\n';
 const scopes=[],prepare=preparedNotes;
 preparedNotes=(...args)=>{scopes.push(args[3]?[...args[3]]:null);return prepare(...args);};
 return {reviewWorkingFolder,applyWorkingFolder,scopes,IMPORT_FORMAT_REVISION};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
test('import establishes only the changed document baseline without converting other local notes',async()=>{
 const f=fixture();for(let i=0;i<60;i++){await own(f,'Docs/Note '+i+'.md',String(201+i));f.profile.pages['file:Docs/Note '+i+'.md'].importFormatRevision=lib.IMPORT_FORMAT_REVISION;}
 const untouched=structuredClone(f.profile.pages['file:Docs/Note 1.md']);
 f.client.records.get('201').body.storage.value='<p>Changed</p>';f.client.records.get('201').version.number++;
 const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
 await lib.applyWorkingFolder(f.app,f.client,f.profile,f.save,review,['201'],()=>{},()=>{},()=>{},{contentBackup:false});
 assert.deepEqual(lib.scopes,[['Docs/Note 0.md']]);assert.deepEqual(f.profile.pages['file:Docs/Note 1.md'],untouched);assert.equal(f.bodies.get('Docs/Note 0.md'),'Changed\n');
});
