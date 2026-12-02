const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixtureConfig,memoryCloud}=require('./fixtures.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n";\nreturn {ConfluenceCloud,setupTemplate,validatedConfig,preparedNotes,publicationReview,publishSelection,authoritativeReview,publicationTarget,reviewFolderCreation,publishFolderStructure,prepareConfluenceReload,applyConfluenceReload,digest,ApiError,Publisher,loadConnections,changeConnection,connectionContext,localizedConnectionDefaults,translate,prepareSyncChanges};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function fixture(paths=[],text={}) {
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true,connectionMode:'publisher',mermaidMode:'code'}),dirs=new Set(['Docs',...paths]),bodies=new Map(Object.entries(text)),profile={pages:{},folders:{},imports:{}};
 const file=path=>bodies.has(path)?{path,name:path.split('/').at(-1),basename:path.split('/').at(-1).replace(/\.[^.]+$/,''),extension:path.split('.').at(-1),stat:{ctime:1,mtime:1,size:bodies.get(path).length}}:null;
 const folder=path=>dirs.has(path)?{path,children:[...dirs].filter(p=>p.slice(0,p.lastIndexOf('/'))===path).map(p=>folder(p)).concat([...bodies.keys()].filter(p=>p.slice(0,p.lastIndexOf('/'))===path).map(file))}:null;
 const vault={getFolderByPath:folder,getFileByPath:file,getAbstractFileByPath:path=>file(path)??folder(path),getRoot:()=>({path:'',children:[folder('Docs')].filter(Boolean)}),read:async f=>bodies.get(f.path),createFolder:async p=>{dirs.add(p);},create:async(p,t)=>{assert.ok(!bodies.has(p));bodies.set(p,t);return file(p);},process:async(f,fn)=>{bodies.set(f.path,fn(bodies.get(f.path)));}};
 const app={vault,workspace:{getLeavesOfType:()=>[]},metadataCache:{getFirstLinkpathDest:()=>null}},client=memoryCloud(config);
 client.currentPages=async ids=>new Map(ids.map(id=>[id,structuredClone(client.records.get(id))]).filter(([,v])=>v?.status==='current'));
 client.catalog=async()=>new Map([...client.records].filter(([,r])=>r.status==='current'));
 const save=async()=>{},review=async()=>lib.authoritativeReview(app,client,profile);
 return {config,dirs,bodies,profile,vault,app,client,save,review};
}
function remote(f,id,type,title,parentId,status='current',body='<p>Remote text</p>') {f.client.records.set(id,{id,type,title,parentId,status,spaceId:'300',version:{number:1},body:{storage:{value:body}}});}
function oldConnection(f,occupied=false) {
 f.profile.folders['dir:Docs/Group']={id:'201',title:'Group',parent:'100'};
 f.profile.pages['file:Docs/Group/One.md']={id:'202',title:'One',parent:'201',version:1,sourceHash:'prior',bodyHash:'prior'};
 remote(f,'201','folder','Group','100','trashed');remote(f,'202','page','One','201','trashed');
 remote(f,'301','folder','Group','100');remote(f,'302','page','One','301');
 if(occupied){f.dirs.add('Docs/Group');f.bodies.set('Docs/Group/One.md','Keep my old draft');}
}
test('empty folders-only source reviews without writes, creates the entire hierarchy and is idempotent',async()=>{
 const f=fixture(['Docs/Empty','Docs/Empty/Child']);const plan=await f.review();assert.equal(plan.rows.length,0);assert.equal(plan.folderRows.filter(r=>r.status==='New').length,2);assert.equal(f.client.stats.creates,0);
 assert.equal(await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,plan),2);assert.equal(f.client.stats.creates,2);assert.equal(f.profile.folders['dir:Docs/Empty/Child'].parent,f.profile.folders['dir:Docs/Empty'].id);assert.equal(f.bodies.size,0);
 await assert.rejects(lib.publishFolderStructure(f.app,f.client,f.profile,f.save,await f.review()),/conflicts/);assert.equal(f.client.stats.creates,2);
});
test('all-note publication includes visible empty directories; hidden and excluded branches remain untouched',async()=>{
 const f=fixture(['Docs/Empty','Docs/.hidden','Docs/Private'],{'Docs/One.md':'One'});f.config.excludedPaths='Private/';const tree=await lib.preparedNotes(f.app,f.config);assert.deepEqual(tree.folders,['Docs/Empty']);const plan=await lib.publicationReview(f.app,f.client,f.profile,tree,await f.client.catalog());
 await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/One.md']);assert.equal(f.client.stats.creates,2);assert.ok(f.profile.folders['dir:Docs/Empty']);assert.ok(!f.profile.folders['dir:Docs/.hidden']);
});
test('folder structure changes after approval reject before remote mutation',async()=>{
 const f=fixture(['Docs/Empty']);const plan=await f.review();f.dirs.add('Docs/Later');await assert.rejects(lib.publishFolderStructure(f.app,f.client,f.profile,f.save,plan),/changed/);assert.equal(f.client.stats.creates,0);
});
test('same folder names at different depths and folder/page collisions get remote-only aliases',async()=>{
 for(const f of [fixture(['Docs/A','Docs/B','Docs/A/Same','Docs/B/Same']),fixture(['Docs/One'],{'Docs/One.md':'text'})]){
  const plan=await f.review();assert.ok(plan.folderRows.every(r=>r.status==='New'));assert.ok(plan.folderRows.some(r=>r.title!==r.localName));assert.equal(f.client.stats.creates,0);
  await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,plan);const titles=[...f.client.records.values()].map(item=>item.title);assert.equal(new Set(titles.map(t=>t.toLowerCase())).size,titles.length);assert.ok(Object.values(f.profile.folders).every(e=>e.nameProof));
 }
});
test('same source after local deletion reconnects replaced page AND folder IDs, including missing root, with zero remote writes',async()=>{
 const f=fixture();oldConnection(f);f.dirs.delete('Docs');const before=JSON.stringify(f.profile);const plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(JSON.stringify(f.profile),before);assert.equal(f.bodies.size,0);assert.equal(plan.changes.length,2);
 assert.equal(await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,plan),1);assert.equal(f.profile.pages['file:Docs/Group/One.md'].id,'302');assert.equal(f.profile.folders['dir:Docs/Group'].id,'301');assert.match(f.bodies.get('Docs/Group/One.md'),/Remote text/);assert.ok(f.profile.lastReconnect.backup.path);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);
});
test('reload backs up an owned stale destination before replacement and retains unrelated old notes',async()=>{
 const f=fixture();oldConnection(f,true);f.bodies.set('Docs/Private draft.md','Unrelated');const plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(plan.rows[0].overwrite,true);
 await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,plan);assert.match(f.bodies.get('Docs/Group/One.md'),/Remote text/);assert.equal(f.bodies.get('Docs/Private draft.md'),'Unrelated');assert.ok([...f.bodies.values()].some(t=>t.includes('Keep my old draft')));assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);
});
test('reload retains unrelated occupied destinations and excludes other profiles, current moved pages and pending mutations',async()=>{
 const f=fixture(['Docs/Group'],{'Docs/Group/One.md':'Unrelated'});remote(f,'301','folder','Group','100');remote(f,'302','page','One','301');let plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(plan.rows[0].status,'Conflict');assert.equal(f.bodies.get('Docs/Group/One.md'),'Unrelated');
 for(const mutation of [f=>{f.profile.pages['file:Docs/Group/One.md'].pending={};},f=>{f.client.records.get('202').status='current';f.client.catalog=async()=>new Map([...f.client.records].filter(([id,r])=>r.status==='current'&&id!=='202'));},f=>{f.config.workingOwners=()=>[{target:'different',path:'file:Other/One.md'}];}]){const f=fixture();oldConnection(f);mutation(f);await assert.rejects(lib.prepareConfluenceReload(f.app,f.client,f.profile));assert.equal(f.client.stats.creates,0);}
});
test('reload revalidates local contents and remote state; failed mapping backup does not alter links or notes',async()=>{
 for(const mutation of [f=>f.bodies.set('Docs/Group/One.md','Changed after review'),f=>{f.client.records.get('302').version.number++;},f=>{f.vault.create=async()=>{throw Error('backup unavailable');};}]){const f=fixture();oldConnection(f,true);const plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile),before=JSON.stringify(f.profile);mutation(f);await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,plan));assert.equal(JSON.stringify(f.profile),before);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);}
});
test('interrupted reload after durable ownership but before file creation resumes without duplicate remote mutations',async()=>{
 const f=fixture();oldConnection(f);const original=f.vault.create;f.vault.create=async(p,t)=>{if(p.startsWith('Docs/'))throw Error('local write denied');return original(p,t);};await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,await lib.prepareConfluenceReload(f.app,f.client,f.profile)),/write denied/);assert.equal(f.profile.reconnect.state,'pending');assert.ok(f.profile.pages['file:Docs/Group/One.md'].workingImport);f.vault.create=original;
 assert.equal(await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,await lib.prepareConfluenceReload(f.app,f.client,f.profile)),1);assert.ok(!f.profile.reconnect);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);
});
test('conclusive unused no-ID reservation can be archived explicitly; unknown creation remains protected',async()=>{
 const f=fixture();f.profile.folders['dir:Docs/Old']={ticket:'unused'};let plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(plan.changes.length,1);await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,plan);assert.ok(!f.profile.folders['dir:Docs/Old']);f.profile.folders['dir:Docs/Unknown']={ticket:'unknown',creating:true};await assert.rejects(lib.prepareConfluenceReload(f.app,f.client,f.profile),/pending changes/);
});
test('new connections use localized backup names while legacy configured paths remain unchanged',async()=>{
 for(const [language,inbox] of [['ko','Confluence 백업'],['en','Confluence backups']]){
  const settings={...lib.localizedConnectionDefaults(language),language},plugin={language,data:{settings,connections:{default:{name:'Old',settings:{...settings,inbox:'Existing backups'}}},activeConnectionId:'default'},exclusive:f=>f(),persist:async()=>{}};
  plugin.data.settings.inbox='Existing backups';await lib.changeConnection(plugin,{kind:'create',name:'New'},lib.connectionContext(plugin));assert.equal(plugin.data.settings.inbox,inbox);assert.equal(plugin.data.connections.default.settings.inbox,'Existing backups');
  const loaded=lib.loadConnections({settings:{...settings,inbox:'Legacy Confluence inbox'}});assert.equal(loaded.settings.inbox,'Legacy Confluence inbox');
 }
});
test('read-only working review never performs publish-only namespace search',async()=>{
 const f=fixture();remote(f,'302','page','One','100');f.config.allowPublish=false;f.config.connectionMode='read-only';let searches=0;f.client.contentTitles=async()=>{searches++;throw new lib.ApiError('GET',403);};const plan=await lib.prepareSyncChanges(f.app,f.client,f.profile);assert.ok(plan.incoming.rows.some(r=>r.status==='New remote page'));assert.equal(searches,0);
});

test('publisher namespace checks remain outgoing-only when search permission is denied',async()=>{
 const f=fixture([],{'Docs/Local.md':'Local'});remote(f,'302','page','Remote','100');let searches=0;f.client.contentTitles=async()=>{searches++;const e=new lib.ApiError('GET',403);e.operation='namespaceRead';throw e;};const plan=await lib.prepareSyncChanges(f.app,f.client,f.profile);assert.ok(searches>0);assert.ok(plan.incoming.rows.some(r=>r.status==='New remote page'));assert.equal(plan.publication.rows[0].status,'Conflict');assert.match(plan.publication.rows[0].reason,/read:content-details/);assert.equal(f.client.stats.creates+f.client.stats.updates,0);
});
test('outside-root visible folder name is aliased and never adopted',async()=>{
 const f=fixture(['Docs/Reserved']);f.client.contentTitles=async titles=>titles.includes('Reserved')?[{id:'999',type:'folder',title:'Reserved',space:{id:'300'},parentId:'888'}]:[];const plan=await f.review();assert.equal(plan.folderRows[0].status,'New');assert.notEqual(plan.folderRows[0].title,'Reserved');await lib.publishFolderStructure(f.app,f.client,f.profile,f.save,plan);assert.equal(f.client.stats.creates,1);assert.notEqual(f.profile.folders['dir:Docs/Reserved'].id,'999');
});
test('interrupted reload verifies mapping backup path, hash and target before resuming any note writes',async()=>{
 for(const tamper of [f=>{f.profile.reconnect.backup.path='Incoming/Mappings/../escape.json';},f=>{const p=f.profile.reconnect.backup.path,x=JSON.parse(f.bodies.get(p));x.target='foreign-target';f.bodies.set(p,JSON.stringify(x));}]){
  const f=fixture();oldConnection(f);const create=f.vault.create;f.vault.create=async(p,t)=>{if(p.startsWith('Docs/'))throw Error('denied');return create(p,t);};await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,await lib.prepareConfluenceReload(f.app,f.client,f.profile)));f.vault.create=create;tamper(f);const before=new Map(f.bodies);await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,await lib.prepareConfluenceReload(f.app,f.client,f.profile)));assert.deepEqual(f.bodies,before);assert.ok(f.profile.reconnect);
 }
});

test('real CQL name reader escapes exact titles, paginates safely and filters foreign-space metadata',async()=>{
 const config=lib.validatedConfig({...fixtureConfig,allowPublish:true});const requests=[];
 const api=new lib.ConfluenceCloud(config,'synthetic-not-a-credential',async options=>{requests.push(options);const url=new URL(options.url);assert.equal(options.method,'GET');assert.equal(url.pathname.replace(/^\/ex\/confluence\/[a-f0-9-]+/i,''),'/wiki/rest/api/content/search');assert.equal(url.searchParams.get('expand'),'space');
  if(url.searchParams.has('cursor'))return {status:200,json:{results:[{id:'904',type:'folder',title:'Same',space:{id:'300'}}]}};
  assert.match(url.searchParams.get('cql'),/type in \(page,folder\)/);assert.ok(url.searchParams.get('cql').includes(JSON.stringify('Quoted " title')));
  return {status:200,json:{results:[{id:'901',type:'folder',title:'Same',space:{id:'foreign'}},{id:'902',type:'page',title:'Unrequested',space:{id:'300'}}],_links:{next:'/rest/api/content/search?cursor=next&expand=space'}}};});api.gateway='https://api.atlassian.com/ex/confluence/12345678-1234-1234-1234-123456789012';api.spaceId='300';
 const matches=await api.contentTitles(['Same','Quoted " title']);assert.deepEqual(matches.map(item=>item.id),['904']);assert.equal(requests.length,2);
});

test('owned unknown page creation remains recoverable only through the existing exact placeholder proof',async()=>{
 const f=fixture([],{'Docs/Recoverable.md':'Current text'}),create=f.client.create;f.client.contentTitles=async()=>[...f.client.records.values()];f.client.create=async(...args)=>{await create(...args);throw Error('lost create response');};const tree=await lib.preparedNotes(f.app,f.config);await assert.rejects(new lib.Publisher(f.client,f.app,f.profile,f.save).publish(tree,await f.client.catalog()),/lost create/);assert.ok(f.profile.pages['file:Docs/Recoverable.md'].creating);f.client.create=create;const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.equal(plan.rows[0].recovery,'create');await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/Recoverable.md']);assert.equal(f.client.stats.creates,1);assert.equal(f.client.stats.updates,1);
});
test('template-created connections use the current locale backup folder rather than another connection path',async()=>{
 for(const [language,inbox] of [['ko','Confluence 백업'],['en','Confluence backups']]){
  const settings={...lib.localizedConnectionDefaults(language),language,inbox:'Existing archive'},plugin={language,data:{settings,connections:{default:{name:'Old',settings}},activeConnectionId:'default'},exclusive:f=>f(),persist:async()=>{}};
  await lib.changeConnection(plugin,{kind:'import',name:'Imported',text:lib.setupTemplate(settings,false)},lib.connectionContext(plugin));assert.equal(plugin.data.settings.inbox,inbox);assert.equal(plugin.data.connections.default.settings.inbox,'Existing archive');
 }
});

test('R1: remote and local changes while mapping backup is saved invalidate the approved reload before any note write',async()=>{
 for(const change of [f=>{const p=f.client.records.get('302');p.version.number++;p.body.storage.value='<p>UNREVIEWED REMOTE CHANGE</p>';},f=>{f.client.records.get('302').body.storage.value='<p>Unversioned remote change</p>';},f=>{f.client.records.get('302').title='Renamed after review';},f=>{f.client.attachments=async()=>[{id:'att1',title:'new.png',fileSize:1,version:{number:1}}];},f=>{f.bodies.set('Docs/Group/One.md','Unreviewed local draft');}]){
  const f=fixture();oldConnection(f);const plan=await lib.prepareConfluenceReload(f.app,f.client,f.profile),create=f.vault.create;let mutated=false;
  f.vault.create=async(path,text)=>{const file=await create(path,text);if(path.includes('/Mappings/')){change(f);mutated=true;}return file;};
  await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,plan),/changed|reload|destination/i);assert.equal(mutated,true);assert.ok(f.profile.reconnect,'approved ownership transition remains journaled for a fresh review');assert.ok(![...f.bodies.values()].some(text=>text.includes('UNREVIEWED REMOTE CHANGE')));assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);
  if(f.bodies.has('Docs/Group/One.md'))assert.equal(f.bodies.get('Docs/Group/One.md'),'Unreviewed local draft');
 }
});
test('R1: a new explicit review can resume pending reload after remote changed during backup',async()=>{
 const f=fixture();oldConnection(f);const create=f.vault.create;let change=true;f.vault.create=async(path,text)=>{const file=await create(path,text);if(change&&path.includes('/Mappings/')){change=false;f.client.records.get('302').version.number++;f.client.records.get('302').body.storage.value='<p>Latest explicitly approved</p>';}return file;};
 await assert.rejects(lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,await lib.prepareConfluenceReload(f.app,f.client,f.profile)));assert.ok(!f.bodies.has('Docs/Group/One.md'));assert.ok(f.profile.reconnect);const fresh=await lib.prepareConfluenceReload(f.app,f.client,f.profile);assert.equal(await lib.applyConfluenceReload(f.app,f.client,f.profile,f.save,fresh),1);assert.match(f.bodies.get('Docs/Group/One.md'),/Latest explicitly approved/);assert.ok(!f.profile.reconnect);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);
});
test('R2: ordinary all-note publication binds reviewed empty folder hierarchy before any mutation',async()=>{
 for(const change of [f=>f.dirs.add('Docs/Unreviewed'),f=>f.dirs.delete('Docs/Approved empty'),f=>{f.dirs.delete('Docs/Approved empty');f.dirs.add('Docs/Renamed empty');}]){
  const f=fixture(['Docs/Approved empty'],{'Docs/One.md':'Approved'});const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());change(f);await assert.rejects(lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/One.md']),/folder.*changed/i);assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);assert.deepEqual(f.profile.pages,{});assert.deepEqual(f.profile.folders,{});
 }
});
test('R2: partial note publication remains scoped to its ancestors and does not create new unrelated empty directories',async()=>{
 const f=fixture([],{'Docs/One.md':'One','Docs/Two.md':'Two'});const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());f.dirs.add('Docs/Unselected empty');assert.equal(await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/One.md']),1);assert.equal(f.client.stats.creates,1);assert.ok(!f.profile.folders['dir:Docs/Unselected empty']);assert.ok(!f.profile.pages['file:Docs/Two.md']);
});
test('R2: fresh full review approves the added empty folder while zero-note folder-only path remains supported',async()=>{
 const f=fixture([],{'Docs/One.md':'One'});f.dirs.add('Docs/New approved empty');const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.equal(await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/One.md']),1);assert.ok(f.profile.folders['dir:Docs/New approved empty']);const empty=fixture(['Docs/Approved']);assert.equal(await lib.publishFolderStructure(empty.app,empty.client,empty.profile,empty.save,await empty.review()),1);
});

test('R2 additional: partial intent stays partial when an unselected note disappears before publication',async()=>{
 const f=fixture([],{'Docs/One.md':'Approved One','Docs/Two.md':'Unselected Two'});const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());f.bodies.delete('Docs/Two.md');f.dirs.add('Docs/Unreviewed empty');assert.equal(await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/One.md']),1);assert.equal(f.client.stats.creates,1);assert.ok(f.profile.pages['file:Docs/One.md']);assert.ok(!f.profile.folders['dir:Docs/Unreviewed empty']);assert.ok(!f.profile.pages['file:Docs/Two.md']);
});
test('R5 additional: unrelated namespace collision stays visible but does not block an owned healthy upload',async()=>{
 const f=fixture([],{'Docs/Healthy.md':'Original'});await lib.publishSelection(f.app,f.client,f.profile,f.save,await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog()),['Docs/Healthy.md']);f.bodies.set('Docs/Healthy.md','Approved edit');f.bodies.set('Docs/Occupied.md','Unlinked draft');remote(f,'999','page','Occupied','100');const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.match(plan.nameIssue,/Occupied/);assert.equal(plan.rows.find(row=>row.path==='Docs/Healthy.md').status,'Changed');assert.equal(plan.rows.find(row=>row.path==='Docs/Occupied.md').status,'Conflict');const creates=f.client.stats.creates,updates=f.client.stats.updates;assert.equal(await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/Healthy.md']),1);assert.equal(f.client.stats.creates,creates);assert.equal(f.client.stats.updates,updates+1);assert.equal(f.client.records.get('999').body.storage.value,'<p>Remote text</p>');
});
test('R5 additional: a selected batch containing a colliding note causes zero remote mutations',async()=>{
 const f=fixture([],{'Docs/Healthy.md':'Approved','Docs/Occupied.md':'Draft'});remote(f,'999','page','Occupied','100');const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.equal(plan.rows.find(row=>row.path==='Docs/Healthy.md').status,'New');await assert.rejects(lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/Healthy.md','Docs/Occupied.md']));assert.equal(f.client.stats.creates+f.client.stats.updates+f.client.stats.uploads,0);assert.deepEqual(f.profile.pages,{});
});
test('folder alias preflight preserves healthy partial-selection boundaries',async()=>{
 const f=fixture(['Docs/Healthy branch','Docs/Blocked branch'],{'Docs/Healthy branch/Healthy.md':'Allowed','Docs/Blocked branch/Blocked.md':'Blocked'});f.client.contentTitles=async titles=>titles.includes('Blocked branch')?[{id:'999',type:'folder',title:'Blocked branch',space:{id:'300'},parentId:'888'}]:[];const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.equal(plan.rows.find(row=>row.path.endsWith('/Healthy.md')).status,'New');assert.equal(plan.rows.find(row=>row.path.endsWith('/Blocked.md')).status,'New');assert.equal(plan.folderRows.find(row=>row.path==='Docs/Healthy branch').status,'New');assert.equal(plan.folderRows.find(row=>row.path==='Docs/Blocked branch').status,'New');await lib.publishSelection(f.app,f.client,f.profile,f.save,plan,['Docs/Healthy branch/Healthy.md']);assert.equal(f.client.stats.creates,2);assert.ok(!f.profile.folders['dir:Docs/Blocked branch']);
});
test('R5 additional: distinct namespace conflicts keep their own paths and diagnostics',async()=>{
 const f=fixture([],{'Docs/First.md':'First','Docs/Second.md':'Second','Docs/Healthy.md':'Healthy'});remote(f,'991','page','First','100');remote(f,'992','page','Second','100');const plan=await lib.publicationReview(f.app,f.client,f.profile,await lib.preparedNotes(f.app,f.config),await f.client.catalog());assert.match(plan.rows.find(row=>row.path==='Docs/First.md').reason,/First/);assert.match(plan.rows.find(row=>row.path==='Docs/Second.md').reason,/Second/);assert.equal(plan.rows.find(row=>row.path==='Docs/Healthy.md').status,'New');
});
