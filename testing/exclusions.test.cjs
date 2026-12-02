const {test}=require('node:test');const assert=require('node:assert/strict');const {readFileSync}=require('node:fs');const {join}=require('node:path');
const lib=new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+
 '\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {checkedBody,exclusionSourceEntries,localSyncExclusionPreview,canonicalSyncExclusions,syncExclusionRules,isSyncExcluded,assertSyncIncluded,syncExclusionKey,remoteSyncExcluded,assertRemoteSyncIncluded,validatedConfig,preparedNotes,publicationReview,publishSelection,resolvedStorage,publicationTarget,Publisher,remotePages,downloadSnapshot,copyRemotePage,incoming,reviewWorkingFolder,applyWorkingFolder,recoverWorkingImport,prepareConflict,resolveConflict,prepareLocalReview,applyLocalReview,preparePublicationPreview,automaticCandidates,mappingInventory,prepareMappingChange,applyMappingChange,saveNoteMermaidPreference,digest};')(
 ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const {fixtureConfig,memoryCloud}=require('./fixtures.cjs');
function vault(){const entries=new Map([['',{path:'',children:[]}]]),bodies=new Map(),bytes=new Map(),stats={reads:[],binaries:[],creates:[],modifies:0};
 const value={entries,bodies,bytes,stats,getRoot:()=>entries.get(''),getAllLoadedFiles:()=>[...entries.values()],getAbstractFileByPath:path=>entries.get(path)??null,
 getFolderByPath:path=>Array.isArray(entries.get(path)?.children)?entries.get(path):null,getFileByPath:path=>entries.has(path)&&!Array.isArray(entries.get(path).children)?entries.get(path):null,
 read:async file=>{stats.reads.push(file.path);return bodies.get(file.path);},readBinary:async file=>{stats.binaries.push(file.path);return bytes.get(file.path);},
 createFolder:async path=>{if(entries.has(path))throw Error('occupied');const parent=path.includes('/')?path.slice(0,path.lastIndexOf('/')):'';assert.ok(value.getFolderByPath(parent));const folder={path,children:[]};entries.set(path,folder);entries.get(parent).children.push(folder);stats.creates.push(path);return folder;},
 create:async(path,text)=>{assert.ok(!entries.has(path));const parent=path.slice(0,path.lastIndexOf('/'));assert.ok(value.getFolderByPath(parent));const name=path.split('/').at(-1),extension=name.split('.').at(-1);const file={path,name,basename:name.slice(0,-extension.length-1),extension,stat:{size:typeof text==='string'?text.length:text.byteLength,ctime:1,mtime:1}};entries.set(path,file);bodies.set(path,text);entries.get(parent).children.push(file);stats.creates.push(path);return file;},
 createBinary:async(path,data)=>{const file=await value.create(path,data);bytes.set(path,data);return file;},process:async(file,fn)=>{bodies.set(file.path,fn(bodies.get(file.path)));stats.modifies++;}};
 value.ensure=async path=>{let prefix='';for(const part of path.split('/')){prefix=prefix?prefix+'/'+part:part;if(!value.getFolderByPath(prefix))await value.createFolder(prefix);}};return value;}
async function fixture(){const config=lib.validatedConfig({...fixtureConfig,allowPublish:true,mermaidMode:'code'}),v=vault();await v.ensure('Docs/Private');await v.ensure('Docs/Assets');await v.create('Docs/One.md','# One');await v.create('Docs/Private/Secret.md','# Secret');
 const app={vault:v,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:target=>[...v.entries.values()].find(file=>file.extension&&(file.path===target||file.path==='Docs/'+target||file.name===target||file.basename===target))}};
 const client=memoryCloud(config);client.currentPages=async ids=>new Map(ids.map(id=>[id,structuredClone(client.records.get(id))]));const profile={pages:{},folders:{},imports:{}};
 const prep=()=>lib.preparedNotes(app,config,undefined,undefined,profile);const review=async()=>lib.publicationReview(app,client,profile,await prep(),await client.catalog());
 const publish=async paths=>lib.publishSelection(app,client,profile,async()=>{},await review(),paths);v.stats.creates=[];return{config,v,app,client,profile,prep,review,publish};}
function page(id,title,parentId='100',type='page'){return{id,title,parentId,type,status:'current',spaceId:'300',version:{number:1},body:{storage:{value:'<p>'+title+'</p>'}}};}
function zeroWrites(f){assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});}

test('canonical rules preserve display case, deduplicate semantic NFC/case variants and enforce folder boundaries',()=>{
 const rules=lib.canonicalSyncExclusions('  Secret.md \r\n📁 Team/\nsecret.MD\nCafe\u0301/\nCAFÉ/\n');assert.equal(rules,'Café/\nSecret.md\n📁 Team/');
 const config={source:'Docs',excludedPaths:rules};assert.deepEqual(lib.syncExclusionRules(config),['Café/','Secret.md','📁 Team/']);
 for(const path of ['Docs/SECRET.md','docs/cafe\u0301/Note.md','DOCS/📁 TEAM/Child/N.md','Docs/📁 Team'])assert.equal(lib.isSyncExcluded(config,path),true,path);
 for(const path of ['Docs/Secret.md.bak','Docs/Secret.md/Child.md','Docs/📁 Teamwork/Child.md','Other/Secret.md','Docs2/Secret.md'])assert.equal(lib.isSyncExcluded(config,path),false,path);
 assert.equal(lib.syncExclusionKey(config),lib.syncExclusionKey({source:'Docs',excludedPaths:'CAFÉ/\nsecret.MD\n📁 team/'}));
 assert.equal(lib.isSyncExcluded({source:'Docs',excludedPaths:'Straße.md'},'Docs/STRASSE.md'),true);
});
test('invalid, wildcard, absolute, hidden and excessive rule inputs fail closed',()=>{
 for(const value of ['/absolute','C:/Drive','folder\\file','../note.md','a/../b','.hidden','a/.hidden/b','a//b','folder//','~/file','!negated','*.md','a?.md','a[1].md','a{b}.md','a\t.md','a\0.md','a\r.md','x'.repeat(513),Array.from({length:101},(_,i)=>'a'+i).join('\n'),'x'.repeat(16385),null,{}])assert.throws(()=>lib.canonicalSyncExclusions(value),String(value));
 assert.equal(lib.canonicalSyncExclusions(' \n'), '');assert.equal(lib.validatedConfig(fixtureConfig).excludedPaths,'');
});
test('publication target is unchanged when exclusions change',()=>{const config=lib.validatedConfig(fixtureConfig),target=lib.publicationTarget(config);config.excludedPaths='Private/';assert.equal(lib.publicationTarget(config),target);});

test('excluded branches are pruned before reading notes or rendering diagrams',async()=>{
 const f=await fixture();f.config.excludedPaths='Private/';const folder=f.v.getFolderByPath('Docs/Private');Object.defineProperty(folder,'children',{get:()=>{throw Error('Excluded branch was walked');}});
 const tree=await f.prep();assert.deepEqual(tree.notes.map(note=>note.path),['Docs/One.md']);assert.deepEqual(f.v.stats.reads,['Docs/One.md']);assert.equal(tree.exclusionKey,lib.syncExclusionKey(f.config));zeroWrites(f);
});
test('an exact file rule does not prune a same-named directory branch',async()=>{
 const f=await fixture();f.config.excludedPaths='Private';assert.equal(lib.isSyncExcluded(f.config,'Docs/Private/'),false);
 assert.ok((await f.prep()).notes.some(note=>note.path==='Docs/Private/Secret.md'));zeroWrites(f);
});
test('excluded attachment references conflict without reading or uploading binary data',async()=>{
 const f=await fixture();await f.v.createBinary('Docs/Assets/blocked.png',new Uint8Array([1,2]).buffer);f.v.bodies.set('Docs/One.md','![[blocked.png]]');f.config.excludedPaths='Assets/blocked.png\nPrivate/';
 const tree=await f.prep();assert.match(tree.notes[0].problem.message,/referenced file is excluded/);assert.deepEqual(f.v.stats.binaries,[]);
 await assert.rejects(new lib.Publisher(f.client,f.app,f.profile,async()=>{}).plan(tree,await f.client.catalog()),/excluded/);zeroWrites(f);
});
test('excluded linked Markdown references keep their existing remote link while unlinked references conflict',async()=>{
 for(const linked of [true,false]){const f=await fixture();f.config.excludedPaths='Private/';f.v.bodies.set('Docs/One.md','[[Secret]]');
  if(linked){f.profile.pages['file:Docs/Private/Secret.md']={id:'201'};f.client.records.set('201',page('201','Secret'));}
  const tree=await f.prep();assert.deepEqual(tree.notes[0].dependencies,[]);assert.ok(!f.v.stats.reads.includes('Docs/Private/Secret.md'));
  if(linked){assert.equal(tree.notes[0].problem,null);const text=lib.resolvedStorage(tree.notes[0],f.app,f.client,new Map([['Docs/Private/Secret.md','201']]));assert.ok(text.includes('pageId=201'));}
  else{assert.match(tree.notes[0].problem.message,/excluded/);assert.equal((await f.review()).rows[0].status,'Conflict');}zeroWrites(f);
 }
});
test('remote scope combines retained mappings with projected paths and preserves included children ancestor trails',async()=>{
 const f=await fixture();for(const item of [page('201','Parent'),page('202','Child','201'),page('301','Hidden','100','folder'),page('302','Inside','301'),page('303','New excluded'),page('304','Renamed')])f.client.records.set(item.id,item);
 f.profile.pages['file:Docs/Private/Old.md']={id:'304'};f.config.excludedPaths='Parent.md\nHidden/\nNew excluded.md\nPrivate/';let metadata;
 f.client.currentPages=async ids=>{metadata=ids;return new Map(ids.map(id=>[id,f.client.records.get(id)]));};
 const remote=await lib.remotePages(f.client,await f.client.catalog(),f.profile);assert.deepEqual([...remote.pages.keys()],['202']);assert.deepEqual(metadata,['202']);assert.equal(remote.trails.get('202')[0].id,'201');assert.deepEqual([...remote.excludedIds].sort(),['201','302','303','304']);
 f.config.exclusionMappedPaths=id=>id==='304'?['Docs/Private/Old.md']:[];assert.equal(lib.remoteSyncExcluded(f.config,'304',[page('304','Renamed')]),true);zeroWrites(f);
});
test('new remote pages and excluded retained missing notes are absent from working review without body reads',async()=>{
 const f=await fixture();f.client.records.set('201',page('201','Secret'));f.profile.pages['file:Docs/Private/Deleted.md']={id:'201',title:'Secret',version:1,parent:'100'};f.config.excludedPaths='Private/\nNew.md';f.client.records.set('202',page('202','New'));let bodies=0;f.client.page=async()=>{bodies++;throw Error('Excluded body read');};
 const result=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(result.rows.length,0);assert.equal(bodies,0);assert.deepEqual(f.v.stats.reads,[]);zeroWrites(f);
});
test('full snapshots obey page scope, never guess remote attachment names and reject direct excluded copies',async()=>{
 const f=await fixture();f.client.records.set('201',page('201','Allowed'));f.client.records.set('202',page('202','Secret'));f.config.excludedPaths='Secret.md\nPrivate/';let reads=[],downloads=0;
 f.client.page=async id=>{reads.push(id);return structuredClone(f.client.records.get(id));};f.client.attachments=async()=>[{id:'9',title:'Private/asset.png',fileSize:2,version:{number:1}}];f.client.downloadAttachment=async()=>{downloads++;return new Uint8Array([1,2]).buffer;};
 const remote=await lib.remotePages(f.client,await f.client.catalog(),f.profile);await lib.downloadSnapshot(f.v,f.client,remote,undefined,'full');assert.deepEqual(reads,['201']);assert.equal(downloads,1);
 const before=f.v.stats.creates.length;await assert.rejects(lib.copyRemotePage(f.v,f.client,page('202','Secret'),[page('202','Secret')],'<p>secret</p>','Incoming/Direct'));assert.equal(f.v.stats.creates.length,before);zeroWrites(f);
});
test('legacy incoming does not report excluded mapped pages as missing or fetch their contents',async()=>{
 const f=await fixture();f.profile.pages['file:Docs/Private/Missing.md']={id:'201',version:1,title:'Secret',parent:'100'};f.config.excludedPaths='Private/';f.client.page=async()=>{throw Error('No excluded body reads');};
 const result=await lib.incoming(f.app,f.client,new Map(),f.profile,async()=>{},false);const text=f.v.bodies.get(result.file.path);assert.ok(!text.includes('pageId=201'));assert.ok(result.summary.includes('0 unavailable'));zeroWrites(f);
});
test('excluded direct publication, preview, conflict, local review and recovery entry points cannot mutate or read source',async()=>{
 const f=await fixture();f.config.excludedPaths='Private/';const path='Docs/Private/Secret.md',entry={id:'201',title:'Secret',parent:'100',version:1,bodyHash:'body',workingImport:{target:lib.publicationTarget(f.config)}};f.profile.pages['file:'+path]=entry;
 const snapshot=JSON.stringify(f.profile);let saves=0;const review={target:lib.publicationTarget(f.config),exclusionKey:lib.syncExclusionKey(f.config),path,id:'201',baseVersion:1,version:1,original:'# Secret'};
 for(const task of [()=>lib.prepareConflict(f.app,f.client,f.profile,page('201','Secret')),()=>lib.prepareLocalReview(f.app,f.client,f.profile,page('201','Secret')),()=>lib.resolveConflict(f.app,f.client,f.profile,async()=>{saves++;},review,'text',()=>{}),()=>lib.applyLocalReview(f.app,f.client,f.profile,page('201','Secret'),review,[0],()=>{}),()=>lib.recoverWorkingImport(f.app,f.client,f.profile,async()=>{saves++;},'201'),()=>lib.preparePublicationPreview(f.app,f.client,f.profile,{...review,rows:[{path,status:'Changed',fingerprint:'x'}]},path)])await assert.rejects(task(),/excluded/);
 assert.equal(JSON.stringify(f.profile),snapshot);assert.equal(saves,0);assert.deepEqual(f.v.stats.reads,[]);assert.equal(f.v.stats.modifies,0);zeroWrites(f);
});
test('automatic candidates and mapping management honor exclusions without deleting retained mapping state',async()=>{
 const f=await fixture(),path='Docs/Private/Secret.md';f.config.excludedPaths='Private/';f.profile.pages['file:'+path]={id:'201',sourceHash:'old',inputHash:'old',bodyHash:'x'};const before=JSON.stringify(f.profile);
 assert.deepEqual(lib.automaticCandidates({rows:[{path,id:'201',status:'Changed',dependencies:[]}]},f.profile,{notes:[{path,inputHash:'new'}]},f.config),[]);
 const inventory=await lib.mappingInventory(f.app,f.client,f.profile);assert.equal(inventory.rows.find(row=>row.path===path).status,'Excluded');
 const data={profiles:{[lib.publicationTarget(f.config)]:f.profile},settings:f.config};await assert.rejects(lib.prepareMappingChange(f.app,f.client,data,{action:'recover',path}),/excluded/);await assert.rejects(lib.prepareMappingChange(f.app,f.client,data,{action:'migrate',fromTarget:'other'}),/Remove sync exclusions/);assert.equal(JSON.stringify(f.profile),before);zeroWrites(f);
});
test('changing rules during a source await aborts before binary reads or subsequent source notes',async()=>{
 const f=await fixture();f.v.bodies.set('Docs/One.md','![[asset.png]]');await f.v.createBinary('Docs/Assets/asset.png',new Uint8Array([1,2]).buffer);const original=f.v.read;
 f.v.read=async file=>{const text=await original(file);f.config.excludedPaths='Private/';return text;};await assert.rejects(f.prep(),{name:'AbortError'});assert.deepEqual(f.v.stats.binaries,[]);assert.deepEqual(f.v.stats.reads,['Docs/One.md']);zeroWrites(f);
});
test('a saved publication review becomes stale when any exclusion changes, even for another note',async()=>{
 const f=await fixture();const review=await f.review();f.config.excludedPaths='Unrelated.md';await assert.rejects(lib.publishSelection(f.app,f.client,f.profile,async()=>{},review,['Docs/One.md']),/exclusions changed/);zeroWrites(f);assert.deepEqual(f.profile.pages,{});
});
test('changing exclusions during journal persistence stops the next remote create and preserves its journal',async()=>{
 const f=await fixture();f.config.excludedPaths='Private/';const tree=await f.prep();let saved=0;
 await assert.rejects(new lib.Publisher(f.client,f.app,f.profile,async()=>{saved++;f.config.excludedPaths='Private/\nOne.md';}).publish(tree,await f.client.catalog()),/exclusions changed/);assert.equal(saved,1);assert.ok(Object.values({...f.profile.pages,...f.profile.folders}).some(entry=>entry.creating));zeroWrites(f);
});
test('changing scope during remote metadata or a stale snapshot stops without content or file reads',async()=>{
 const f=await fixture();f.client.records.set('201',page('201','Allowed'));f.client.currentPages=async ids=>{f.config.excludedPaths='Other.md';return new Map(ids.map(id=>[id,f.client.records.get(id)]));};await assert.rejects(lib.remotePages(f.client,await f.client.catalog()),/exclusions changed/);
 await assert.rejects(lib.downloadSnapshot(f.v,f.client,{pages:new Map([['201',page('201','Allowed')]]),trails:new Map([['201',[page('201','Allowed')]]]),exclusionKey:''}),/exclusions changed/);assert.deepEqual(f.v.stats.reads,[]);assert.deepEqual(f.v.stats.creates,[]);zeroWrites(f);
});

test('a rule change after the first attachment upload stops the next upload and retains its recovery intent',async()=>{
 const f=await fixture();f.config.excludedPaths='Private/';await f.publish(['Docs/One.md']);Object.assign(f.client.stats,{creates:0,updates:0,uploads:0});
 for(const name of ['a.png','b.png'])await f.v.createBinary('Docs/Assets/'+name,new Uint8Array([name.charCodeAt(0),2]).buffer);
 f.v.bodies.set('Docs/One.md','![[a.png]]\n![[b.png]]');const tree=await f.prep();const original=f.client.upload;
 f.client.upload=async(...args)=>{await original(...args);f.config.excludedPaths='Private/\nOne.md';};
 await assert.rejects(new lib.Publisher(f.client,f.app,f.profile,async()=>{}).publish(tree,await f.client.catalog()),/exclusions changed/);
 assert.equal(f.client.stats.uploads,1);assert.equal(f.client.stats.updates,0);assert.equal(f.client.stats.creates,0);assert.equal(Object.keys(f.profile.pages['file:Docs/One.md'].uploadIntents).length,1);
});
test('a rule change during working journal save leaves the durable intent but creates no source file',async()=>{
 const f=await fixture();f.client.records.set('201',page('201','New'));f.config.excludedPaths='Private/';const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);const before=f.v.stats.creates.length;
 await assert.rejects(lib.applyWorkingFolder(f.app,f.client,f.profile,async()=>{f.config.excludedPaths='Private/\nNew.md';},review,['201'],()=>{}),/exclusions changed/);
 assert.equal(f.v.stats.creates.length,before);assert.ok(f.profile.pages['file:Docs/New.md'].workingImport);assert.equal(f.v.getFileByPath('Docs/New.md'),null);zeroWrites(f);
});
test('a late exclusion after conflict backup prevents source mutation and preserves its baseline',async()=>{
 const f=await fixture();f.config.excludedPaths='Private/';await f.publish(['Docs/One.md']);Object.assign(f.client.stats,{creates:0,updates:0,uploads:0});
 const entry=f.profile.pages['file:Docs/One.md'],remote=f.client.records.get(entry.id);
 const conflict=await lib.prepareConflict(f.app,f.client,f.profile,remote),before=JSON.stringify(f.profile),text=f.v.bodies.get('Docs/One.md');
 await assert.rejects(lib.resolveConflict(f.app,f.client,f.profile,async()=>{},conflict,'Chosen text',()=>{f.config.excludedPaths='Private/\nOne.md';}),/exclusions changed/);
 assert.equal(f.v.bodies.get('Docs/One.md'),text);assert.equal(f.v.stats.modifies,0);assert.equal(JSON.stringify(f.profile),before);zeroWrites(f);
});
test('a projected excluded nested page cannot bypass scope through a direct conflict body read',async()=>{
 const f=await fixture();f.config.excludedPaths='Hidden/';f.client.records.set('301',page('301','Hidden','100','folder'));f.client.records.set('201',page('201','One','301'));
 f.profile.pages['file:Docs/One.md']={id:'201',title:'One',parent:'301',version:1,bodyHash:'known'};let bodies=0;f.client.page=async()=>{bodies++;throw Error('Should not read body');};
 await assert.rejects(lib.prepareConflict(f.app,f.client,f.profile,page('201','One','301')),/excluded/);assert.equal(bodies,0);zeroWrites(f);
});


test('bulk scoped snapshots and legacy import reuse their supplied catalog instead of fetching per page',async()=>{
 for(const mode of ['snapshot','legacy','working']){
  const f=await fixture();f.config.excludedPaths='Never/';for(let i=0;i<100;i++)f.client.records.set(String(1000+i),page(String(1000+i),'Remote '+i));
  const original=f.client.catalog;let catalogs=0;f.client.catalog=async()=>{catalogs++;return original();};
  const catalog=await f.client.catalog();
  if(mode==='snapshot'){const remote=await lib.remotePages(f.client,catalog,f.profile);await lib.downloadSnapshot(f.v,f.client,remote,undefined,'text-only');}
  else if(mode==='legacy')await lib.incoming(f.app,f.client,catalog,f.profile,async()=>{},true);
  else{catalogs=0;await lib.reviewWorkingFolder(f.app,f.client,f.profile);}
  assert.equal(catalogs,1,mode+' fetched catalog per body');zeroWrites(f);
 }
});
test('a direct forged conflict cannot read a nested page excluded by projected remote hierarchy',async()=>{
 const f=await fixture();f.config.excludedPaths='Hidden/';f.client.records.set('301',page('301','Hidden','100','folder'));f.client.records.set('201',page('201','One','301'));
 f.profile.pages['file:Docs/One.md']={id:'201',title:'One',parent:'301',version:1,bodyHash:'known'};let bodies=0;f.client.page=async()=>{bodies++;throw Error('Excluded body read');};
 const review={target:lib.publicationTarget(f.config),exclusionKey:lib.syncExclusionKey(f.config),id:'201',path:'Docs/One.md',title:'One',parent:'301',version:1,baseVersion:1,original:'# One'};
 await assert.rejects(lib.resolveConflict(f.app,f.client,f.profile,async()=>{},review,'new',()=>{}),/excluded/);assert.equal(bodies,0);assert.equal(f.v.stats.modifies,0);zeroWrites(f);
});

test('title changes between catalog and current page metadata stop before excluded body reads or snapshot writes',async()=>{
 const f=await fixture();f.config.excludedPaths='Group/Secret.md';f.client.records.set('301',page('301','Group','100','folder'));f.client.records.set('201',page('201','Allowed','301'));
 f.client.catalog=async()=>structuredClone(new Map(f.client.records));
 f.client.currentPages=async ids=>{const current=f.client.records.get('201');current.title='Secret';current.version.number=2;current.body.storage.value='<p>Excluded content</p>';return new Map(ids.map(id=>[id,structuredClone(f.client.records.get(id))]));};
 let bodies=0;const original=f.client.page;f.client.page=async(...args)=>{bodies++;return original(...args);};
 await assert.rejects(lib.remotePages(f.client,await f.client.catalog(),f.profile),/moved|changed/);
 assert.equal(bodies,0);assert.deepEqual(f.v.stats.creates,[]);zeroWrites(f);
});
test('a supplied stale trail cannot authorize a renamed nested page body, including direct snapshot calls',async()=>{
 const f=await fixture();f.config.excludedPaths='Group/Secret.md';const folder=page('301','Group','100','folder'),old=page('201','Allowed','301'),current=page('201','Secret','301');
 f.client.records.set('301',folder);f.client.records.set('201',current);let bodies=0;f.client.page=async()=>{bodies++;return structuredClone(current);};
 const trail=[folder,old];await assert.rejects(lib.checkedBody(f.client,current,undefined,trail),/changed/);assert.equal(bodies,0);
 await assert.rejects(lib.downloadSnapshot(f.v,f.client,{pages:new Map([['201',current]]),trails:new Map([['201',trail]]),exclusionKey:lib.syncExclusionKey(f.config)},undefined,'text-only'),/changed/);
 assert.equal(bodies,0);assert.deepEqual(f.v.stats.creates,[]);zeroWrites(f);
});
test('the source picker never transforms a whitespace name into a different selectable file',async()=>{
 const f=await fixture();await f.v.create('Docs/ Draft.md','# Leading');await f.v.create('Docs/Draft.md','# Plain');await f.v.create('Docs/Trailing.md ','# Trailing');
 const entries=lib.exclusionSourceEntries(f.app,'Docs');assert.equal(entries.find(item=>item.path==='Docs/ Draft.md').selectable,false);assert.equal(entries.find(item=>item.path==='Docs/Trailing.md ').selectable,false);
 const normal=entries.find(item=>item.path==='Docs/Draft.md');assert.equal(normal.selectable,true);
 for(const item of entries.filter(item=>item.selectable)){
  const config={source:'Docs',excludedPaths:lib.canonicalSyncExclusions(item.rule)};assert.equal(lib.isSyncExcluded(config,item.path+(item.directory?'/':'')),true);
 }
 assert.deepEqual(f.v.stats.reads,[]);assert.deepEqual(f.v.stats.binaries,[]);
});
test('parent-folder exclusion previews still count unselectable child filenames without reading their contents',async()=>{
 const f=await fixture();await f.v.create('Docs/Private/Trailing.md ','# Exact original name');
 const plugin={app:f.app,data:{settings:f.config,profiles:{[lib.publicationTarget(f.config)]:f.profile}}};
 const preview=lib.localSyncExclusionPreview(plugin,'Private/');
 assert.ok(preview.entries.some(item=>item.path==='Docs/Private/Trailing.md '&&!item.selectable));
 assert.equal(preview.entries.filter(item=>!item.directory).length,2);assert.deepEqual(f.v.stats.reads,[]);assert.deepEqual(f.v.stats.binaries,[]);
});
