const {test}=require('node:test'),assert=require('node:assert/strict'),{readFileSync}=require('node:fs');
const {fixtureConfig,memoryCloud}=require('./fixtures.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n"; return {prepareConflict,resolveConflict,prepareLocalReview,applyLocalReview,incoming,prepareConfluenceReload,applyConfluenceReload,validatedConfig,publicationTarget,preparedNotes,publicationReview,authoritativeReview,publishFolderStructure,publishSelection,prepareLocalLinkRepair,applyLocalLinkRepair,reviewWorkingFolder,applyWorkingFolder,downloadSnapshot,remotePages,ConfluenceCloud,accessOperation,folderNamingPlan,readFolderName,FOLDER_NAME_KEY,digest};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function fixture(paths=[],texts={}) {
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true,connectionMode:'publisher',mermaidMode:'code'}),dirs=new Set(['Docs',...paths]),bodies=new Map(Object.entries(texts)),profile={pages:{},folders:{},imports:{}};
 const file=p=>bodies.has(p)?{path:p,name:p.split('/').at(-1),basename:p.split('/').at(-1).slice(0,-3),extension:p.split('.').at(-1),stat:{ctime:1,mtime:1,size:bodies.get(p).length}}:null;
 const folder=p=>dirs.has(p)?{path:p,children:[...dirs].filter(q=>q.slice(0,q.lastIndexOf('/'))===p).map(folder).concat([...bodies.keys()].filter(q=>q.slice(0,q.lastIndexOf('/'))===p).map(file))}:null;
 const vault={getFolderByPath:folder,getFileByPath:file,getAbstractFileByPath:p=>file(p)??folder(p),getRoot:()=>({path:'',children:[folder('Docs')].filter(Boolean)}),read:async f=>bodies.get(f.path),createFolder:async p=>{dirs.add(p);},create:async(p,t)=>{assert.ok(!bodies.has(p));bodies.set(p,t);return file(p);},process:async(f,fn)=>bodies.set(f.path,fn(bodies.get(f.path)))};
 const app={vault,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:()=>null}},client=memoryCloud(config);
 client.currentPages=async ids=>new Map(ids.filter(id=>client.records.has(id)).map(id=>[id,structuredClone(client.records.get(id))]));
 return {config,dirs,bodies,profile,vault,app,client,save:async()=>{},review:()=>lib.authoritativeReview(app,client,profile)};
}
function remote(f,id,type,title,parentId){f.client.records.set(id,{id,type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value:'<p>Remote content</p>'}}});}
function metadata(f,id,name) {const item=f.client.records.get(id);f.client.properties.set(id,{id:String(70000+Number(id)),key:lib.FOLDER_NAME_KEY,version:{number:1},value:{schema:'confluence-folder-sync/folder-name/v1',rootId:'100',folderId:id,spaceId:'300',parentId:item.parentId,remoteTitle:item.title,localName:name}});}
function oldLinks(f){remote(f,'201','folder','Old remote title','100');remote(f,'202','page','One','201');f.profile.folders['dir:Docs/Old local']={id:'201',title:'Old remote title',parent:'100'};f.profile.pages['file:Docs/Old local/One.md']={id:'202',title:'One',parent:'201',version:1,sourceHash:'preserved-local-baseline',inputHash:'preserved-input',bodyHash:'preserved-remote-baseline',remoteAttachments:[]};}
test('duplicate folders publish unique stable aliases and second-PC working import restores original names',async()=>{
 const f=fixture(['Docs/A','Docs/B','Docs/A/Same','Docs/B/Same'],{'Docs/A/Same/One.md':'Local One','Docs/B/Same/Two.md':'Local Two'}),before=new Map(f.bodies);
 const plan=await f.review();assert.equal(plan.folderRows.filter(r=>r.title!==r.localName).length,2);await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,plan);
 assert.deepEqual(f.bodies,before);assert.equal(f.client.stats.updates,0);const first=Object.fromEntries(Object.entries(f.profile.folders).map(([k,v])=>[k,v.id]));
 const after=await f.review();assert.ok(after.folderRows.every(r=>r.status==='Unchanged'));assert.deepEqual(Object.fromEntries(Object.entries(f.profile.folders).map(([k,v])=>[k,v.id])),first);
 remote(f,'901','page','One',f.profile.folders['dir:Docs/A/Same'].id);remote(f,'902','page','Two',f.profile.folders['dir:Docs/B/Same'].id);
 const other=fixture();other.client.records=f.client.records;other.client.catalog=f.client.catalog;other.client.page=f.client.page;other.client.get=f.client.get;other.client.attachments=f.client.attachments;other.client.currentPages=f.client.currentPages;other.client.folderNameProperty=f.client.folderNameProperty;
 const review=await lib.reviewWorkingFolder(other.app,other.client,other.profile);assert.deepEqual(review.rows.map(r=>r.path).sort(),['Docs/A/Same/One.md','Docs/B/Same/Two.md']);await lib.applyWorkingFolder(other.app,other.client,other.profile,other.save,review,['901','902']);assert.ok(other.bodies.has('Docs/A/Same/One.md'));assert.ok(other.bodies.has('Docs/B/Same/Two.md'));
});
test('owned immutable titles get metadata without recreating folders or uploading pages',async()=>{
 const f=fixture(['Docs/New local'],{'Docs/New local/One.md':'Changed local'});oldLinks(f);const before=structuredClone(f.profile.pages),plan=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile);assert.equal(plan.blocked.length,0);assert.equal(plan.changes.length,2);assert.equal(f.bodies.size,1);
 const result=await lib.applyLocalLinkRepair(f.app,f.client,f.profile,f.save,plan);assert.ok(f.bodies.has(result.backup));const entry=f.profile.pages['file:Docs/New local/One.md'];for(const [key,value]of Object.entries(before['file:Docs/Old local/One.md']))assert.deepEqual(entry[key],value);assert.equal(f.bodies.get('Docs/New local/One.md'),'Changed local');
 const review=await f.review();assert.equal(review.folderRows[0].title,'Old remote title');assert.equal(review.folderRows[0].status,'Metadata update');await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,review);assert.equal(f.client.stats.creates+f.client.stats.updates,0);assert.equal(f.client.properties.get('201').value.localName,'New local');
});
test('repair backs up then rejects a local change during backup; baseline and IDs stay untouched',async()=>{
 const f=fixture(['Docs/New'],{'Docs/New/One.md':'Draft'});oldLinks(f);const plan=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile),before=JSON.stringify(f.profile),create=f.vault.create;
 f.vault.create=async(p,t)=>{const r=await create(p,t);if(p.includes('/Mappings/'))f.bodies.set('Docs/New/One.md','New edit');return r;};await assert.rejects(lib.applyLocalLinkRepair(f.app,f.client,f.profile,f.save,plan),/Preview local link repair/);assert.equal(JSON.stringify(f.profile),before);assert.equal(f.client.stats.creates+f.client.stats.updates,0);
});
test('repair rejects ambiguous title anchors and ownership held by another profile',async()=>{
 const f=fixture(['Docs/A','Docs/B'],{'Docs/A/One.md':'A','Docs/B/One.md':'B'});oldLinks(f);assert.ok((await lib.prepareLocalLinkRepair(f.app,f.client,f.profile)).blocked.length);
 f.bodies.delete('Docs/B/One.md');f.config.workingOwners=()=>[{target:'foreign',path:'file:Else/One.md'}];assert.ok((await lib.prepareLocalLinkRepair(f.app,f.client,f.profile)).blocked.length);
});
test('metadata uncertain response resumes the known folder ID without duplicate create',async()=>{
 const f=fixture(['Docs/Empty']);const write=f.client.writeFolderName;let fail=true;f.client.writeFolderName=async(...args)=>{const r=await write(...args);if(fail){fail=false;throw Error('lost response');}return r;};await assert.rejects(lib.publishFolderStructure(f.app,f.client,f.profile,f.save,await f.review()),/lost response/);assert.equal(f.client.stats.creates,1);assert.ok(f.profile.folders['dir:Docs/Empty'].nameIntent);await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,await f.review());assert.equal(f.client.stats.creates,1);assert.ok(!f.profile.folders['dir:Docs/Empty'].nameIntent);
});
test('invalid logical metadata never creates a local file and valid logical exclusions block bodies',async()=>{
 const f=fixture();remote(f,'201','folder','Remote alias','100');remote(f,'202','page','One','201');metadata(f,'201','../escape');let bodies=0;const page=f.client.page;f.client.page=async(...args)=>{if(args[2])bodies++;return page(...args);};const plan=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(plan.rows[0].status,'Conflict');assert.equal(bodies,0);assert.equal(f.bodies.size,0);
 metadata(f,'201','Private');f.config.excludedPaths='Private/';const excluded=await lib.reviewWorkingFolder(f.app,f.client,f.profile);assert.equal(excluded.rows.length,0);assert.equal(bodies,0);
});
test('metadata edit after review and during local-folder creation stops before document write',async()=>{
 const f=fixture();remote(f,'201','folder','Remote alias','100');remote(f,'202','page','One','201');metadata(f,'201','Original');const plan=await lib.reviewWorkingFolder(f.app,f.client,f.profile),create=f.vault.createFolder;f.vault.createFolder=async p=>{await create(p);if(p==='Docs/Original')metadata(f,'201','Changed');};await assert.rejects(lib.applyWorkingFolder(f.app,f.client,f.profile,f.save,plan,['202']),/Folder names/);assert.equal([...f.bodies].filter(([p])=>p.endsWith('.md')).length,0);
});
test('snapshot pins original name proof across body await and rejects logical/legacy sibling collision',async()=>{
 const f=fixture();remote(f,'201','folder','Alias','100');remote(f,'202','page','One','201');metadata(f,'201','Original');const remotePlan=await lib.remotePages(f.client,await f.client.catalog());const page=f.client.page;f.client.page=async(...args)=>{if(args[2])metadata(f,'201','Changed');return page(...args);};await assert.rejects(lib.downloadSnapshot(f.vault,f.client,remotePlan,undefined,'text-only'),/Folder names/);assert.equal(f.bodies.size,0);
 f.client.page=page;metadata(f,'201','Original');remote(f,'301','folder','Original','100');remote(f,'302','page','Two','301');await assert.rejects(lib.downloadSnapshot(f.vault,f.client,await lib.remotePages(f.client,await f.client.catalog()),undefined,'text-only'),/Folder names/);assert.equal(f.bodies.size,0);
});
test('official property adapter reads detail when list omits value and uses folder scopes on mutations',async()=>{
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true}),calls=[];
 const api=new lib.ConfluenceCloud(config,'synthetic',async options=>{calls.push(options);const u=new URL(options.url);if(options.method!=='GET')return {status:200,json:{}};if(u.pathname.endsWith('/properties')){assert.equal(u.searchParams.get('key'),lib.FOLDER_NAME_KEY);return {status:200,json:{results:[{id:'900',key:lib.FOLDER_NAME_KEY}]}};}return {status:200,json:{id:'900',key:lib.FOLDER_NAME_KEY,value:{test:true},version:{number:1}}};});api.gateway='https://api.atlassian.com/ex/confluence/12345678-1234-1234-1234-123456789012';api.spaceId='300';assert.equal((await api.folderNameProperty('201')).value.test,true);await api.writeFolderName('201',{id:'900',version:1},{example:true});assert.equal(JSON.parse(calls.at(-1).body).version.number,2);assert.equal(lib.accessOperation('PUT','/wiki/api/v2/folders/201/properties/900'),'folderNameWrite');assert.equal(lib.accessOperation('GET','/wiki/api/v2/folders/201/properties'),'folderRead');
});
test('manual changed-filename repair preserves baseline and makes later remote rename explicit',async()=>{
 const f=fixture(['Docs/New'],{'Docs/New/Specific One.md':'Changed draft'});oldLinks(f);const first=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile);assert.ok(first.blocked.length);assert.equal(first.choices.length,1);const manual={'Docs/Old local/One.md':'Docs/New/Specific One.md'},plan=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile,manual);assert.equal(plan.blocked.length,0);await lib.applyLocalLinkRepair(f.app,f.client,f.profile,f.save,plan);const e=f.profile.pages['file:Docs/New/Specific One.md'];assert.equal(e.title,'One');assert.equal(e.renamedFrom,'Docs/Old local/One.md');assert.equal(e.sourceHash,'preserved-local-baseline');assert.equal(f.client.stats.creates+f.client.stats.updates,0);
});
test('legacy folder identities are verified and inert reservations are archived; unknown creates stay blocked',async()=>{
 const f=fixture(['Docs/New'],{'Docs/New/One.md':'Draft'});oldLinks(f);f.client.records.get('201').title='Old local';delete f.profile.folders['dir:Docs/Old local'].title;delete f.profile.folders['dir:Docs/Old local'].parent;const reservation={ticket:crypto.randomUUID()};f.profile.folders['dir:Docs/New']=reservation;const plan=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile);assert.equal(plan.blocked.length,0);assert.deepEqual(plan.reservations[0].entry,reservation);await lib.applyLocalLinkRepair(f.app,f.client,f.profile,f.save,plan);assert.equal(f.profile.folders['dir:Docs/New'].id,'201');assert.equal(f.profile.folders['dir:Docs/New'].title,'Old local');assert.deepEqual(f.profile.lastLinkRepair.reservations[0].entry,reservation);
 const pending=fixture(['Docs/New'],{'Docs/New/One.md':'Draft'});oldLinks(pending);pending.profile.folders['dir:Docs/New']={ticket:crypto.randomUUID(),creating:true};assert.ok((await lib.prepareLocalLinkRepair(pending.app,pending.client,pending.profile)).blocked.length);
});
test('repair uncertain commit keeps prepared journal and resumes exact backed-up plan',async()=>{
 const f=fixture(['Docs/New'],{'Docs/New/One.md':'Draft'});oldLinks(f);const plan=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile);let calls=0;await assert.rejects(lib.applyLocalLinkRepair(f.app,f.client,f.profile,async()=>{if(++calls===2)throw Error('save response lost');},plan),/save response lost/);assert.equal(f.profile.linkRepair.state,'prepared');assert.ok(f.profile.pages['file:Docs/Old local/One.md']);const next=await lib.prepareLocalLinkRepair(f.app,f.client,f.profile);await lib.applyLocalLinkRepair(f.app,f.client,f.profile,f.save,next);assert.ok(!f.profile.linkRepair);assert.equal(f.profile.pages['file:Docs/New/One.md'].id,'202');assert.equal([...f.bodies.keys()].filter(p=>p.includes('/Mappings/')).length,1);
});
test('explicit reload rekeys missing old owned paths to verified logical names while normal import blocks old-path recreation',async()=>{
 const f=fixture();oldLinks(f);metadata(f,'201','Original local');
 const before=structuredClone(f.profile),ordinary=await lib.reviewWorkingFolder(f.app,f.client,f.profile),row=ordinary.rows[0];
 assert.equal(row.status,'Conflict');assert.equal(row.blocker,'remote-structure');assert.equal(row.id,'202');
 assert.equal(row.path,'Docs/Old local/One.md');assert.equal(row.proposedPath,'Docs/Original local/One.md');
 assert.match(row.reason,/Review connection and location changes/);assert.doesNotMatch(row.reason,/reload current folder/i);
 assert.deepEqual(f.profile,before);assert.ok(!f.bodies.has(row.path));assert.ok(!f.bodies.has(row.proposedPath));
 const review=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(review.changes.filter(c=>c.kind.endsWith('-path')).length,2);assert.deepEqual(f.profile,before);await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,review);assert.equal(f.profile.pages['file:Docs/Original local/One.md'].id,'202');assert.equal(f.profile.folders['dir:Docs/Original local'].id,'201');assert.ok(f.bodies.has('Docs/Original local/One.md'));assert.ok(!f.bodies.has('Docs/Old local/One.md'));assert.equal(f.client.stats.creates+f.client.stats.updates,0);
 const occupied=fixture(['Docs/Old local'],{'Docs/Old local/One.md':'Keep original draft'});oldLinks(occupied);metadata(occupied,'201','Original local');await assert.rejects(lib.prepareConfluenceReload(occupied.app,occupied.client,occupied.profile),/Keep existing local/);assert.equal(occupied.bodies.get('Docs/Old local/One.md'),'Keep original draft');
});
test('logical folder names cannot coalesce with snapshot support directories or index files',async()=>{
 for(const name of ['Attachments','Snapshot index.md']){
  const f=fixture();remote(f,'201','folder','Alias','100');remote(f,'202','page','One','201');remote(f,'203','page','Root note','100');metadata(f,'201',name);const plan=await lib.remotePages(f.client,await f.client.catalog());await assert.rejects(lib.downloadSnapshot(f.vault,f.client,plan,undefined,'text-only'),/snapshot support files/);assert.equal(f.bodies.size,0);assert.equal(f.dirs.size,1);
 }
});
function editableAliasFixture() {
 const f=fixture(['Docs/Original'],{'Docs/Original/One.md':'Old\n'});remote(f,'201','folder','Alias','100');remote(f,'202','page','One','201');metadata(f,'201','Original');f.config.excludedPaths='Private/';
 f.profile.folders['dir:Docs/Original']={id:'201',title:'Alias',parent:'100'};f.profile.pages['file:Docs/Original/One.md']={id:'202',title:'One',parent:'201',version:1,bodyHash:'old',sourceHash:'old',remoteAttachments:[]};
 f.client.records.get('202').version.number=2;f.client.records.get('202').body.storage.value='<p>New</p>';const raw=f.client.page;f.client.page=async(id,version)=>{const p=await raw(id);if(version===1){p.version.number=1;p.body.storage.value='<p>Old</p>';}return p;};return f;
}
test('R1 direct and selective text writers pin logical proofs across preview and backup waits',async()=>{
 for(const mode of ['direct','selective'])for(const timing of ['preview','backup']){
  const f=editableAliasFixture(),page=await f.client.page('202');const review=mode==='direct'?await lib.prepareConflict(f.app,f.client,f.profile,page):await lib.prepareLocalReview(f.app,f.client,f.profile,page);assert.equal(review.nameProofs[0].localName,'Original');assert.ok(review.exclusionTrail.length);
  if(timing==='preview')metadata(f,'201','Private');else{const create=f.vault.create;f.vault.create=async(...args)=>{const r=await create(...args);if(args[0].includes('/Backups/'))metadata(f,'201','Private');return r;};}
  const apply=mode==='direct'?()=>lib.resolveConflict(f.app,f.client,f.profile,f.save,review,review.remote):()=>lib.applyLocalReview(f.app,f.client,f.profile,page,review,[0]);await assert.rejects(apply,/Folder names|excluded/);assert.equal(f.bodies.get('Docs/Original/One.md'),'Old\n');assert.equal(f.profile.pages['file:Docs/Original/One.md'].sourceHash,'old');
 }
});
test('R1 invalid metadata is rejected before either text-review body read and prepared repair blocks selective writes',async()=>{
 for(const prepare of [lib.prepareConflict,lib.prepareLocalReview]){
  const f=editableAliasFixture();metadata(f,'201','../escape');let bodyReads=0;const page=f.client.page;f.client.page=async(...args)=>{if(args[2])bodyReads++;return page(...args);};await assert.rejects(prepare(f.app,f.client,f.profile,await f.client.page('202')));assert.equal(bodyReads,0);assert.equal(f.bodies.size,1);
 }
 const f=editableAliasFixture(),page=await f.client.page('202'),review=await lib.prepareLocalReview(f.app,f.client,f.profile,page);f.profile.linkRepair={state:'prepared'};await assert.rejects(lib.applyLocalReview(f.app,f.client,f.profile,page,review,[0]),/local link repair/);assert.equal(f.bodies.get('Docs/Original/One.md'),'Old\n');
});
test('R2 failed pending namespace cannot block actual partial publication in an established sibling',async()=>{
 const f=fixture(['Docs/Existing','Docs/New'],{'Docs/Existing/Healthy.md':'Local edit','Docs/New/Other.md':'Unselected draft'});remote(f,'201','folder','Existing','100');remote(f,'202','page','Healthy','201');f.profile.folders['dir:Docs/Existing']={id:'201',title:'Existing',parent:'100'};f.profile.pages['file:Docs/Existing/Healthy.md']={id:'202',title:'Healthy',parent:'201',version:1,bodyHash:await lib.digest('<p>Remote content</p>'),outputHash:'old',sourceHash:'old',remoteAttachments:[]};
 f.client.contentTitles=async titles=>{if(titles.includes('New'))throw Error('namespace unavailable');return[];};const tree=await lib.preparedNotes(f.app,f.config),plan=await lib.publicationReview(f.app,f.client,f.profile,tree,await f.client.catalog());assert.deepEqual(tree.hierarchy,['Docs/Existing','Docs/New']);assert.equal(plan.rows.find(r=>r.path==='Docs/Existing/Healthy.md').status,'Changed');assert.equal(plan.rows.find(r=>r.path==='Docs/New/Other.md').status,'Conflict');await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/Existing/Healthy.md']);assert.equal(f.client.stats.creates,0);assert.equal(f.client.stats.updates,1);assert.equal(f.profile.pages['file:Docs/Existing/Healthy.md'].id,'202');assert.equal(f.profile.folders['dir:Docs/Existing'].id,'201');assert.ok(!f.profile.pages['file:Docs/New/Other.md']);assert.ok(!f.profile.folders['dir:Docs/New']);
});
test('R3 selected snapshots ignore unrelated reserved or invalid logical branches; whole snapshots retain guards',async()=>{
 for(const name of ['Attachments','../escape']){
  const f=fixture();remote(f,'201','folder','Alias','100');remote(f,'202','page','One','201');remote(f,'203','page','Healthy root','100');metadata(f,'201',name);const review=await lib.remotePages(f.client,await f.client.catalog());await lib.downloadSnapshot(f.vault,f.client,review,'203','text-only');assert.equal([...f.bodies.keys()].filter(p=>p.endsWith('/Healthy root.md')).length,1);assert.ok(![...f.bodies.keys()].some(p=>p.endsWith('/One.md')));await assert.rejects(lib.downloadSnapshot(f.vault,f.client,review,undefined,'text-only'));assert.equal(f.client.stats.creates+f.client.stats.updates,0);
 }
});
test('R4 legacy tracked attachment prefetch excludes invalid metadata before any attachment read',async()=>{
 const f=editableAliasFixture();metadata(f,'201','../escape');let reads=0;f.client.attachments=async()=>{reads++;return[];};await assert.rejects(lib.incoming(f.app,f.client,await f.client.catalog(),f.profile,f.save,false));assert.equal(reads,0);assert.equal(f.bodies.get('Docs/Original/One.md'),'Old\n');
});
