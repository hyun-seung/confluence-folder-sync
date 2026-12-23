const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,remote,own,metadata}=require('./local-paths-fixture.cjs');
const runtime=readFileSync('main.js','utf8');
const lib=new Function('require','module',runtime+'\nfromStorage = async body => body.replace(/<[^>]+>/g, "") + "\\n";\nreturn {prepareSyncRecovery,applySyncRecovery,resumeSyncRecovery,syncRecoveryLinkText,ReviewReads,digest,publicationTarget,ApiError};')(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function setup(dirs=['Docs'],texts={}){const f=fixture(dirs,texts);f.config.verifySyncRecoveryPersistence=async expected=>{assert.deepEqual(f.disk.profiles[lib.publicationTarget(f.config)],expected);return true;};const process=f.vault.process;f.vault.process=async(file,fn)=>{await process(file,fn);file.stat.size=f.bodies.get(file.path).length;};const page=f.client.page;f.client.page=async(id,...args)=>{if(!f.client.records.has(id))throw new lib.ApiError('GET',404);return page(id,...args);};return f;}
function changed(f,id,{title,parent}={}){const page=f.client.records.get(id);if(title)page.title=title;if(parent)page.parentId=parent;page.version.number++;}
async function review(f,options){return lib.prepareSyncRecovery(f.app,f.client,f.profile,options);}
async function apply(f,r,keys=r.rows.filter(row=>row.selectable).map(row=>row.key),save=f.save){return lib.applySyncRecovery(f.app,f.client,f.profile,save,r,keys);}
function noRemoteWrites(f){assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});}

test('occupied equivalent destinations and blocked ancestors stop a move during review',async()=>{
 for(const [occupied,title,folder] of [['REPORT.md','Report'],['한글.md'.normalize('NFD'),'한글'],['news','Post','News'],['News','Post','News']]){
  const f=setup(['Docs'],{['Docs/'+occupied]:'Unrelated'});await own(f,'Docs/Old.md','201');
  if(folder){remote(f,'301','folder',folder);metadata(f,'301',folder);}
  changed(f,'201',{title,parent:folder?'301':undefined});
  const r=await review(f);assert.equal(r.rows[0].selectable,false,occupied);
  assert.match(r.rows[0].reason,/already uses that name/i);
  await assert.rejects(apply(f,r,[r.rows[0].key]));
  assert.equal(f.bodies.get('Docs/'+occupied),'Unrelated');assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');
  assert.equal(f.profile.syncRecovery,undefined);assert.equal(f.events.length,0);noRemoteWrites(f);
 }
});

test('bulk moves bound parallel proof checks and convert only during the two reviews',async()=>{
 const f=setup(),calls=new Map();let conversions=0,active=0,peak=0;
 f.client.reviewTextCache={convert:async()=>{conversions++;return 'Base\n';}};
 for(let i=0;i<6;i++){const id=String(201+i);await own(f,'Docs/Old '+i+'.md',id);changed(f,id,{title:'New '+i});}
 const attachments=f.client.attachments;
 f.client.attachments=async(id,...args)=>{
  calls.set(id,(calls.get(id)??0)+1);peak=Math.max(peak,++active);
  try{await new Promise(resolve=>setImmediate(resolve));return await attachments(id,...args);}finally{active--;}
 };
 const result=await apply(f,await review(f));
 assert.equal(result.verified,true);assert.equal(result.moved,6);assert.equal(calls.size,6);
 assert.ok([...calls.values()].every(n=>n>=6+2&&n<=6+5));assert.ok(peak>1&&peak<=4);assert.equal(conversions,12);noRemoteWrites(f);
});

for(const change of ['body','mapping'])test('a late '+change+' change invalidates the entire bulk move before the first rename',async()=>{
 const f=setup();
 for(let i=0;i<5;i++){const id=String(201+i);await own(f,'Docs/Old '+i+'.md',id);changed(f,id,{title:'New '+i});}
 const r=await review(f);let changedAfterSave=false;
 const save=async()=>{
  await f.save();
  if(!changedAfterSave&&f.profile.syncRecovery?.actions.some(action=>action.state==='started')){
   changedAfterSave=true;
   if(change==='body')f.client.records.get('205').body.storage.value='<p>Later</p>';
   else f.profile.pages['file:Docs/Old 4.md'].title='Changed';
  }
 };
 await assert.rejects(apply(f,r,r.rows.map(row=>row.key),save),/changed/i);
 assert.ok(changedAfterSave);assert.equal(f.events.length,0);noRemoteWrites(f);
});

test('unchanged connections do not request individual bodies or attachments',async()=>{
 const f=setup();await own(f,'Docs/One.md','201');let pages=0,attachments=0;const page=f.client.page,attach=f.client.attachments;f.client.page=async(...args)=>{pages++;return page(...args);};f.client.attachments=async(...args)=>{attachments++;return attach(...args);};
 const r=await review(f);assert.equal(r.rows.length,0);assert.equal(pages,0);assert.equal(attachments,0);noRemoteWrites(f);
});

test('two independent PCs retain page ID and PC B edits after A remote title and parent changes',async()=>{
 const a=setup(),b=setup();await own(a,'Docs/Old.md','201');await own(b,'Docs/Old.md','201');
 // A and B retain independent profiles/disks; only their cloud is shared.
 b.client.records=a.client.records;b.client.catalog=a.client.catalog;b.client.page=a.client.page;b.client.get=a.client.get;
 remote(a,'301','folder','New');metadata(a,'301','New');b.client.folderNameProperty=a.client.folderNameProperty;
 changed(a,'201',{title:'Renamed',parent:'301'});b.bodies.set('Docs/Old.md','Base\nB unsent edits\n');const before=structuredClone(b.profile.pages['file:Docs/Old.md']);
 const r=await review(b);assert.equal(r.rows[0].mode,'same-id');assert.equal(r.rows[0].localEdits,true);assert.equal(r.rows[0].to,'Docs/New/Renamed.md');
 const result=await apply(b,r);assert.equal(result.verified,true);assert.equal(result.moved,1);assert.equal(b.bodies.get('Docs/New/Renamed.md'),'Base\nB unsent edits\n');assert.equal(a.bodies.get('Docs/Old.md'),'Base\n');
 const entry=b.profile.pages['file:Docs/New/Renamed.md'];for(const key of ['id','sourceHash','inputHash','bodyHash'])assert.equal(entry[key],before[key]);assert.equal(b.profile.folders['dir:Docs/New'].id,'301');noRemoteWrites(a);noRemoteWrites(b);
});

test('stationary incoming links and moved outgoing links preserve aliases, anchors, code and frontmatter',async()=>{
 const f=setup(['Docs','Docs/Sub']);await own(f,'Docs/Old.md','201','Base\n[other](Sub/Other.md#section)\n');f.bodies.set('Docs/Sub/Other.md','Other\n');
 f.bodies.set('Docs/Index.md','---\nnote: "[[Old]]"\n---\n[[Old#heading|Alias]] [go](Old.md#anchor)\n`[[Old]]`\n```md\n[[Old]]\n```\n');
 changed(f,'201',{title:'New'});const r=await review(f);assert.equal(r.rewrites.length,1);const result=await apply(f,r);assert.equal(result.links,1);
 const text=f.bodies.get('Docs/Index.md');assert.match(text,/\[\[Docs\/New\.md#heading\|Alias\]\]/);assert.match(text,/\[go\]\(New.md#anchor\)/);assert.match(text,/note: "\[\[Old\]\]"/);assert.match(text,/`\[\[Old\]\]`/);assert.match(text,/```md\n\[\[Old\]\]\n```/);assert.match(f.bodies.get('Docs/New.md'),/Sub\/Other.md#section/);noRemoteWrites(f);
});

test('replacement candidates require explicit identity confirmation even when unique and equal',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Base</p>');
 let r=await review(f);assert.equal(r.rows[0].mode,'ambiguous');assert.equal(r.rows[0].selectable,false);assert.equal(r.rows[0].candidates[0].bodyMatch,true);
 r=await review(f,{choices:{'file:Docs/Old.md':{id:'202',confirmed:false}}});assert.equal(r.rows[0].selectable,false);assert.equal(r.rows[0].remoteText,'Base\n');assert.equal(r.rows[0].localText,'Base\n');
 r=await review(f,{choices:{'file:Docs/Old.md':{id:'202',confirmed:true}}});assert.equal(r.rows[0].mode,'replace-id');assert.equal(r.rows[0].contentReviewRequired,false);
 const original=f.bodies.get('Docs/Old.md');const result=await apply(f,r);assert.equal(result.rebound,1);assert.equal(result.moved,0);assert.equal(f.bodies.get('Docs/Old.md'),original);assert.equal(f.profile.pages['file:Docs/Old.md'].id,'202');assert.equal(f.profile.pages['file:Docs/Old.md'].syncContentReview,undefined);noRemoteWrites(f);
});

test('replacement differing body preserves local bytes and baseline, with unavailable historical baseline explicit',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.bodies.set('Docs/Old.md','Base\nLocal addition\n');const before=structuredClone(f.profile.pages['file:Docs/Old.md']);f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Different remote</p>');
 const r=await review(f,{choices:{'file:Docs/Old.md':{id:'202',confirmed:true}}});assert.equal(r.rows[0].contentReviewRequired,true);await apply(f,r);
 const entry=f.profile.pages['file:Docs/Old.md'];assert.equal(entry.id,'202');assert.equal(entry.syncContentReview.baseText,null);assert.equal(entry.syncContentReview.oldId,'201');assert.equal(f.bodies.get('Docs/Old.md'),'Base\nLocal addition\n');for(const key of ['sourceHash','inputHash','bodyHash'])assert.equal(entry[key],before[key]);noRemoteWrites(f);
});

test('unrelated equal titles and duplicate body candidates never automatically replace a missing ID',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Unrelated</p>');remote(f,'203','page','Copy','100','<p>Base</p>');remote(f,'204','page','Another copy','100','<p>Base</p>');
 const r=await review(f);assert.equal(r.rows[0].selectable,false);assert.equal(r.rows[0].mode,'ambiguous');assert.equal(r.rows[0].candidates.length,3);await assert.rejects(apply(f,r,['file:Docs/Old.md']));assert.equal(f.profile.pages['file:Docs/Old.md'].id,'201');noRemoteWrites(f);
});

test('404 and permission failures remain unavailable and do not prevent independent eligible rows',async()=>{
 const f=setup();await own(f,'Docs/Missing.md','201');await own(f,'Docs/Good.md','202');f.client.records.delete('201');const page=f.client.page;f.client.page=async(id,...args)=>{if(id==='201')throw new lib.ApiError('GET',404);return page(id,...args);};changed(f,'202',{title:'Moved'});
 const r=await review(f);assert.equal(r.rows.find(row=>row.oldId==='201').selectable,false);assert.equal(r.rows.find(row=>row.oldId==='202').selectable,true);await apply(f,r,['file:Docs/Good.md']);assert.equal(f.profile.pages['file:Docs/Missing.md'].id,'201');assert.equal(f.profile.pages['file:Docs/Moved.md'].id,'202');noRemoteWrites(f);
});

test('a rename response loss resumes from exact physical witness without repeating the rename',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f),rename=f.vault.rename;let calls=0;f.vault.rename=async(...args)=>{calls++;await rename(...args);throw Error('lost rename response');};
 await assert.rejects(apply(f,r),/lost rename response/);assert.ok(f.profile.syncRecovery);assert.equal(f.bodies.get('Docs/New.md'),'Base\n');f.vault.rename=async(...args)=>{calls++;return rename(...args);};
 const result=await lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save);assert.equal(result.verified,true);assert.equal(calls,1);assert.equal(f.profile.syncRecovery,undefined);assert.equal(f.profile.pages['file:Docs/New.md'].id,'201');noRemoteWrites(f);
});

test('unknown final save response recognizes persisted completion and never repeats filesystem changes',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f);let lost=false;
 const save=async()=>{await f.save();if(!f.profile.syncRecovery&&f.profile.lastSyncRecovery&&!lost){lost=true;throw Error('lost final save response');}};
 await assert.rejects(apply(f,r,undefined,save),/lost final save response/);assert.ok(f.profile.syncRecovery);assert.equal(f.events.length,1);
 const result=await lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save);assert.equal(result.verified,true);assert.equal(f.events.length,1);assert.equal(f.profile.syncRecovery,undefined);noRemoteWrites(f);
});

test('local edits after an interrupted move block resume instead of overwriting',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f),rename=f.vault.rename;f.vault.rename=async(...args)=>{await rename(...args);throw Error('stop');};await assert.rejects(apply(f,r));f.bodies.set('Docs/New.md','New edits after stop\n');
 f.vault.getFileByPath('Docs/New.md').stat.size=f.bodies.get('Docs/New.md').length;await assert.rejects(lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save),/changed during recovery/);assert.equal(f.bodies.get('Docs/New.md'),'New edits after stop\n');assert.ok(f.profile.syncRecovery);noRemoteWrites(f);
});

test('case-only and Korean NFC-equivalent changes are guarded without overwriting',async()=>{
 for(const [from,to] of [['Docs/Case.md','case'],['Docs/한.md','한']]){const f=setup();await own(f,from,'201');changed(f,'201',{title:to});const r=await review(f);assert.equal(r.rows[0].selectable,false);assert.match(r.rows[0].reason,/case|Unicode/i);assert.equal(f.events.length,0);noRemoteWrites(f);}
});

test('a physical-only external move invalidates a stale Obsidian index',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const list=f.vault.adapter.list;f.vault.adapter.list=async path=>{const value=await list(path);return path==='Docs'?{...value,files:['Docs/External.md']}:value;};
 await assert.rejects(review(f),/out of date/);assert.equal(f.events.length,0);noRemoteWrites(f);
});

test('mapped parent rename requires batch descendants and retains unrelated old folder contents',async()=>{
 const f=setup(['Docs','Docs/Old'],{'Docs/Old/Unrelated.txt':'Keep me'});remote(f,'301','folder','Old');f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};await own(f,'Docs/Old/One.md','201','Base\n','301');changed(f,'301',{title:'New'});
 const r=await review(f);assert.equal(r.rows.length,2);await assert.rejects(apply(f,r,['file:Docs/Old/One.md']),/related parent/);await apply(f,r);
 assert.equal(f.bodies.get('Docs/New/One.md'),'Base\n');assert.equal(f.profile.folders['dir:Docs/New'].id,'301');assert.equal(f.profile.folders['dir:Docs/Old'],undefined);assert.equal(f.bodies.get('Docs/Old/Unrelated.txt'),'Keep me');assert.ok(f.dirs.has('Docs/Old'));noRemoteWrites(f);
});

for(const kind of ['folder','move','links'])test('remote change after '+kind+' intent blocks the next local write',async()=>{
 const f=setup(['Docs'],{'Docs/Index.md':'[[Old|link]]\n'});
 await own(f,'Docs/Old.md','201');
 remote(f,'301','folder','New');changed(f,'201',{parent:'301',title:'Renamed'});
 const r=await review(f);assert.equal(r.rewrites.length,1);let changedRemote=false;
 await assert.rejects(apply(f,r,undefined,async()=>{
   await f.save();
   if(!changedRemote&&f.profile.syncRecovery?.actions.some(action=>action.kind===kind&&action.state==='started')){
     changedRemote=true;changed(f,'301',{title:'Changed again'});
   }
 }),/changed/i);
 assert.ok(changedRemote);
 if(kind==='folder')assert.ok(!f.dirs.has('Docs/New'));
 assert.equal(f.events.length,kind==='links'?1:0);
 assert.equal(f.bodies.get('Docs/Index.md'),'[[Old|link]]\n');
 assert.ok(f.profile.syncRecovery);noRemoteWrites(f);
});

test('empty folder moved under two new parents survives restart after a lost create response',async()=>{
 const f=setup(['Docs','Docs/Old']);
 remote(f,'301','folder','Old');f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};
 remote(f,'302','folder','공통');remote(f,'303','folder','Topic','302');
 changed(f,'301',{parent:'303',title:'01. Empty'});
 const r=await review(f),created=[],create=f.vault.createFolder;
 f.vault.createFolder=async path=>{await create(path);if(path.startsWith('Docs/'))created.push(path);};
 let lost=false;
 await assert.rejects(apply(f,r,undefined,async()=>{
   await f.save();
   if(!lost&&created.length){lost=true;throw Error('lost response');}
 }),/lost response/);
 const disk=f.disk.profiles[lib.publicationTarget(f.config)];
 Object.assign(f.profile,structuredClone(disk));
 const result=await lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save);
 assert.equal(result.verified,true);
 assert.deepEqual(created,['Docs/공통','Docs/공통/Topic','Docs/공통/Topic/01. Empty']);
 for(const [path,id] of [['공통','302'],['공통/Topic','303'],['공통/Topic/01. Empty','301']]){
   assert.equal(f.profile.folders['dir:Docs/'+path].id,id);
 }
 assert.ok(f.dirs.has('Docs/Old'));assert.equal((await review(f)).rows.length,0);noRemoteWrites(f);
});

test('nested parent move and rename preserve sibling IDs, unrelated files, local edits and inbound links',async()=>{
 const old='Docs/01. Module',sub=old+'/02. Topic',next='Docs/Shared/Module/02. Topic';
 const f=setup(['Docs',old,sub],{[old+'/keep.txt']:'unrelated','Docs/Index.md':'[[01. Module/02. Topic/One|link]]\n'});
 for(const [path,id,title,parent] of [[old,'301','01. Module','100'],[sub,'302','02. Topic','301']]){
   remote(f,id,'folder',title,parent);f.profile.folders['dir:'+path]={id,title,parent,remoteKind:'folder'};
 }
 await own(f,sub+'/One.md','201','Base\n','302');await own(f,sub+'/Two.md','202','Base\n','302');
 f.bodies.set(sub+'/Two.md','Base\nUnpublished edit\n');
 remote(f,'303','folder','Shared');changed(f,'301',{parent:'303',title:'Module'});
 const r=await review(f);
 assert.equal(r.rows.length,4);assert.ok(r.rows.every(row=>row.selectable));
 await assert.rejects(apply(f,r,['dir:'+old]),/related parent/);
 const result=await apply(f,r);
 assert.equal(result.verified,true);assert.equal(result.moved,2);
 assert.equal(f.profile.folders['dir:'+next].id,'302');
 assert.equal(f.profile.folders['dir:Docs/Shared/Module'].id,'301');
 assert.equal(f.profile.folders['dir:Docs/Shared'].id,'303');
 assert.equal(f.bodies.get(next+'/Two.md'),'Base\nUnpublished edit\n');
 assert.equal(f.bodies.get(old+'/keep.txt'),'unrelated');
 assert.equal(f.bodies.get('Docs/Index.md'),'[['+next+'/One.md|link]]\n');
 assert.deepEqual(Object.keys(f.profile.pages).sort(),['file:'+next+'/One.md','file:'+next+'/Two.md']);
 assert.equal(f.profile.pages['file:'+next+'/One.md'].id,'201');assert.equal(f.profile.pages['file:'+next+'/Two.md'].id,'202');
 assert.equal((await review(f)).rows.length,0);noRemoteWrites(f);
});

test('empty mapped folder location recovery creates reviewed scaffold and keeps original directory',async()=>{
 const f=setup(['Docs','Docs/Old']);remote(f,'301','folder','Old');f.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};changed(f,'301',{title:'New'});
 const r=await review(f);assert.equal(r.rows.length,1);assert.equal(r.rows[0].kind,'folder');await apply(f,r);assert.equal(f.profile.folders['dir:Docs/New'].id,'301');assert.ok(f.dirs.has('Docs/New'));assert.ok(f.dirs.has('Docs/Old'));noRemoteWrites(f);
});

test('escaped literal links stay byte-identical and moved-note attachment references retain their targets',async()=>{
 const f=setup(['Docs','Docs/Old'],{'Docs/Old/image.png':'original asset'});await own(f,'Docs/Old/One.md','201','Base\n![image](image.png#crop)\n![[image.png|size]]\n');f.bodies.set('Docs/Index.md','\\[[Old/One]] \\[label](Old/One.md)\n[[Old/One|real]]\n');changed(f,'201',{parent:'100',title:'New'});
 const r=await review(f);await apply(f,r);assert.equal(f.bodies.get('Docs/Index.md'),'\\[[Old/One]] \\[label](Old/One.md)\n[[Docs/New.md|real]]\n');assert.match(f.bodies.get('Docs/New.md'),/!\[image\]\(Old\/image.png#crop\)/);assert.match(f.bodies.get('Docs/New.md'),/!\[\[image.png\|size\]\]/);assert.equal(f.bodies.get('Docs/Old/image.png'),'original asset');noRemoteWrites(f);
});

test('remote change or save failure before rename leaves all local documents intact and resume review pending',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f);let calls=0;
 await assert.rejects(apply(f,r,undefined,async()=>{await f.save();if(++calls===1){changed(f,'201',{title:'Changed again'});throw Error('network interruption');}}),/network interruption/);
 assert.equal(f.events.length,0);assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');await assert.rejects(lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save),/changed/);assert.ok(f.profile.syncRecovery);noRemoteWrites(f);
});

test('cross-connection remote ancestor and destination path ownership blocks recovery',async()=>{
 for(const kind of ['remote','local']){const f=setup();await own(f,'Docs/Old.md','201');remote(f,'301','folder','New');changed(f,'201',{parent:'301'});
 f.data.profiles.peer={pages:kind==='local'?{'file:Docs/New/Old.md':{id:'999'}}:{},folders:kind==='remote'?{'dir:Elsewhere/New':{id:'301'}}:{}};
 const r=await review(f);assert.equal(r.rows[0].selectable,false);assert.equal(f.events.length,0);noRemoteWrites(f);}
});

test('missing local notes and missing whole root without remote drift retain existing restore workflow',async()=>{
 for(const wholeRoot of [false,true]){const f=setup();await own(f,'Docs/Old.md','201');f.bodies.delete('Docs/Old.md');if(wholeRoot)f.dirs.delete('Docs');const r=await review(f);assert.equal(r.rows.length,0);assert.equal(f.profile.syncRecovery,undefined);noRemoteWrites(f);}
 const f=setup();await own(f,'Docs/Old.md','201');f.bodies.delete('Docs/Old.md');changed(f,'201',{title:'Moved'});const r=await review(f);assert.equal(r.rows[0].selectable,false);assert.equal(r.rows[0].mode,'ambiguous');
});

test('incomplete or interrupted publication baselines retain existing normal create and conflict review',async()=>{
 for(const key of ['sourceHash','bodyHash','inputHash','creating','syncContentReview']){const f=setup();await own(f,'Docs/Old.md','201');if(key==='creating'||key==='syncContentReview')f.profile.pages['file:Docs/Old.md'][key]={};else delete f.profile.pages['file:Docs/Old.md'][key];changed(f,'201',{title:'New'});assert.equal((await review(f)).rows.length,0);noRemoteWrites(f);}
});

test('exact moved local copy requires explicit confirmation and retains existing ID for later publication',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');await f.vault.rename(f.vault.getFileByPath('Docs/Old.md'),'Docs/Local new.md');
 let r=await review(f);assert.equal(r.rows[0].mode,'ambiguous');assert.equal(r.rows[0].localCandidates[0].inputMatch,true);r=await review(f,{localChoices:{'file:Docs/Old.md':{path:'Docs/Local new.md',confirmed:true}}});assert.equal(r.rows[0].mode,'local-move');await apply(f,r);assert.equal(f.profile.pages['file:Docs/Local new.md'].id,'201');assert.equal(f.profile.pages['file:Docs/Local new.md'].renamedFrom,'Docs/Old.md');assert.equal(f.events.length,1);noRemoteWrites(f);
});

test('only complete unchanged source and asset input baselines migrate for approved link rewrites',async()=>{
 for(const edited of [false,true]){const f=setup(['Docs','Docs/Old'],{'Docs/Old/image.png':'original asset'});await own(f,'Docs/Old/One.md','201','Base\n![image](image.png)\n');
 const entry=f.profile.pages['file:Docs/Old/One.md'],tree=await f.lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile);entry.inputHash=tree.notes.find(note=>note.path==='Docs/Old/One.md').inputHash;const old=structuredClone(entry);
 if(edited){f.bodies.set('Docs/Old/image.png','edited asset');f.vault.getFileByPath('Docs/Old/image.png').stat.size='edited asset'.length;}changed(f,'201',{parent:'100',title:'New'});const r=await review(f);await apply(f,r);const after=f.profile.pages['file:Docs/New.md'];assert.equal(after.inputHash,old.inputHash);assert.equal(after.bodyHash,old.bodyHash);
 if(edited){assert.equal(after.sourceHash,old.sourceHash);assert.equal(after.migratedInputHash,undefined);}else{assert.equal(after.sourceHash,await lib.digest(f.bodies.get('Docs/New.md')));assert.ok(after.migratedInputHash);assert.notEqual(after.migratedInputHash,old.inputHash);}noRemoteWrites(f);}
});

test('historical baseline is read on the old ID and converted to explicit Markdown for content review',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');const historical=structuredClone(f.client.records.get('201'));f.client.records.delete('201');remote(f,'202','page','Old','100','<p>New body</p>');const page=f.client.page,calls=[];
 f.client.page=async(id,version,...args)=>{calls.push([id,version]);if(id==='201'&&version===1)return historical;if(id==='201')throw new lib.ApiError('GET',404);return page(id,version,...args);};
 const r=await review(f,{choices:{'file:Docs/Old.md':{id:'202',confirmed:true}}});assert.equal(r.rows[0].nextEntry.syncContentReview.baseText,'Base\n');assert.ok(calls.some(([id,version])=>id==='201'&&version===1));assert.ok(!calls.some(([id,version])=>id==='202'&&version===1));noRemoteWrites(f);
});

test('global read failures expose unavailable rows and folder permission failure is never inferred as deletion',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.client.catalog=async()=>{throw new lib.ApiError('GET',403);};const r=await review(f);assert.equal(r.rows[0].mode,'unavailable');assert.equal(r.rows[0].selectable,false);assert.equal(f.profile.pages['file:Docs/Old.md'].id,'201');noRemoteWrites(f);
 const g=setup(['Docs','Docs/Old']);g.profile.folders['dir:Docs/Old']={id:'301',title:'Old',parent:'100',remoteKind:'folder'};const folders=await review(g);assert.equal(folders.rows[0].mode,'unavailable');assert.equal(folders.rows[0].selectable,false);noRemoteWrites(g);
});

test('committed save response loss cannot bypass cancellation when resuming',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f);let lost=false;
 await assert.rejects(apply(f,r,undefined,async()=>{await f.save();if(!f.profile.syncRecovery&&!lost){lost=true;throw Error('lost final response');}}));const pending=f.profile.syncRecovery;
 await assert.rejects(lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save,{check:()=>{throw Error('cancelled');}}),/cancelled/);assert.equal(f.profile.syncRecovery,pending);assert.equal(f.events.length,1);await lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save);noRemoteWrites(f);
});

test('persisted final commit cannot adopt mappings after an external physical rename reversal',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f);let lost=false;
 await assert.rejects(apply(f,r,undefined,async()=>{await f.save();if(!f.profile.syncRecovery&&!lost){lost=true;throw Error('lost final response');}}));await f.vault.rename(f.vault.getFileByPath('Docs/New.md'),'Docs/Old.md');
 await assert.rejects(lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save));assert.ok(f.profile.syncRecovery);assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');assert.equal(f.profile.pages['file:Docs/Old.md'].id,'201');noRemoteWrites(f);
});

test('persisted final commit cannot adopt after an approved link rewrite was externally reverted',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.bodies.set('Docs/Index.md','[[Old|target]]\n');changed(f,'201',{title:'New'});const r=await review(f);let lost=false;
 await assert.rejects(apply(f,r,undefined,async()=>{await f.save();if(!f.profile.syncRecovery&&!lost){lost=true;throw Error('lost final response');}}));f.bodies.set('Docs/Index.md','[[Old|target]]\n');f.vault.getFileByPath('Docs/Index.md').stat.size=f.bodies.get('Docs/Index.md').length;
 await assert.rejects(lib.resumeSyncRecovery(f.app,f.client,f.profile,f.save),/changed during recovery/);assert.ok(f.profile.syncRecovery);noRemoteWrites(f);
});

test('existing folder import and other pending local writers remain in the normal sync workflow',async()=>{
 for(const state of ['workingFolderImport','workingRootImport','localPathOperation']){const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});if(state==='workingFolderImport')f.profile.folders['dir:Docs/Nested']={id:'301',workingFolderImport:{}};else f.profile[state]={};const r=await review(f);assert.equal(r.rows.length,0);assert.equal(f.profile.syncRecovery,undefined);noRemoteWrites(f);}
});

test('replacement rechecks previous ID availability after journal save before committing a new identity',async()=>{
 for(const change of ['current','permission']){const f=setup();await own(f,'Docs/Old.md','201');const original=structuredClone(f.client.records.get('201'));f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Base</p>');const r=await review(f,{choices:{'file:Docs/Old.md':{id:'202',confirmed:true}}});let once=false;
 await assert.rejects(apply(f,r,undefined,async()=>{await f.save();if(!once){once=true;if(change==='current')f.client.records.set('201',original);else{const page=f.client.page;f.client.page=async(id,...args)=>{if(id==='201')throw new lib.ApiError('GET',403);return page(id,...args);};}}}));
 assert.equal(f.profile.pages['file:Docs/Old.md'].id,'201');assert.ok(f.profile.syncRecovery);assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');noRemoteWrites(f);}
});

test('shared batch absence does not suppress explicitly inspected replacement candidates',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.client.records.delete('201');remote(f,'202','page','Old','100','<p>Base</p>');const reads=new lib.ReviewReads(f.client,{includeBodies:true});await reads.preloadPages(['201','202']);
 const r=await lib.prepareSyncRecovery(f.app,reads,f.profile);assert.equal(r.rows[0].mode,'ambiguous');assert.equal(r.rows[0].candidates[0].id,'202');assert.deepEqual(r.rows[0].oldRemoteProof,{kind:'unavailable',status:404});noRemoteWrites(f);
});

test('numbered document titles keep explicit Markdown extensions in rewritten wiki targets',()=>{
 const before=new Set(['Docs/Old.md','Docs/Index.md']),after=new Set(['Docs/New/00. One.md','Docs/Index.md']);
 const project=path=>path==='Docs/Old.md'?'Docs/New/00. One.md':path;
 const result=lib.syncRecoveryLinkText('[[Old|Original label]]','Docs/Index.md',project,before,after);
 assert.equal(result.after,'[[Docs/New/00. One.md|Original label]]');
});

test('extensionless numbered Korean wiki links follow the original target across a move',()=>{
 const before=new Set(['Docs/00. 원래 문서.md','Docs/Index.md']),after=new Set(['Docs/New/01. 새 문서.md','Docs/Index.md']);
 const project=path=>path==='Docs/00. 원래 문서.md'?'Docs/New/01. 새 문서.md':path;
 const result=lib.syncRecoveryLinkText('[[00. 원래 문서#설명|문서]]','Docs/Index.md',project,before,after);
 assert.equal(result.after,'[[Docs/New/01. 새 문서.md#설명|문서]]');
});

test('same-run journal plan mutation cannot change a rename destination after backup validation',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});const r=await review(f);let changedPlan=false;
 await assert.rejects(apply(f,r,undefined,async()=>{if(f.profile.syncRecovery?.phase==='files'&&!changedPlan){changedPlan=true;f.profile.syncRecovery.plan.moves[0].to='Outside/One.md';}await f.save();}));assert.equal(f.events.length,0);assert.equal(f.bodies.get('Docs/Old.md'),'Base\n');noRemoteWrites(f);
});

test('an edited stationary inbound link invalidates recovery before any backup, journal or move',async()=>{
 const f=setup();await own(f,'Docs/Old.md','201');f.bodies.set('Docs/Index.md','[[Old|Original]]\n');changed(f,'201',{title:'New'});
 const r=await review(f),before=JSON.stringify(f.profile),paths=[...f.bodies.keys()];
 f.bodies.set('Docs/Index.md','Unapproved late edit\n[[Old|Changed label]]\n');
 await assert.rejects(apply(f,r),/Review the connection and location changes again/);
 assert.equal(JSON.stringify(f.profile),before);assert.deepEqual([...f.bodies.keys()],paths);assert.equal(f.events.length,0);
 assert.equal(f.bodies.get('Docs/Index.md'),'Unapproved late edit\n[[Old|Changed label]]\n');noRemoteWrites(f);
});

test('a late unrelated binary or empty folder also invalidates the reviewed local snapshot',async()=>{
 for(const change of ['binary','empty-folder']){
  const f=setup();await own(f,'Docs/Old.md','201');f.bodies.set('Docs/asset.bin','Original');changed(f,'201',{title:'New'});
  const r=await review(f);if(change==='binary')f.bodies.set('Docs/asset.bin','Changed');else f.dirs.add('Docs/Late folder');
  await assert.rejects(apply(f,r),/Review the connection and location changes again/);assert.equal(f.events.length,0);assert.equal(f.profile.syncRecovery,undefined);noRemoteWrites(f);
 }
});

test('partial recovery confirmation lists only link rewrites caused by the selected move',async()=>{
 const f=setup();await own(f,'Docs/One.md','201');await own(f,'Docs/Two.md','202');
 f.bodies.set('Docs/Index one.md','[[One]]\n');f.bodies.set('Docs/Index two.md','[[Two]]\n');changed(f,'201',{title:'New one'});changed(f,'202',{title:'New two'});
 const complete=await review(f);assert.equal(complete.rewrites.length,2);
 const selected=await review(f,{selectedKeys:['file:Docs/One.md']});assert.deepEqual(selected.rewrites.map(row=>row.path),['Docs/Index one.md']);
 const result=await apply(f,selected,['file:Docs/One.md']);assert.equal(result.moved,1);assert.equal(result.links,1);
 assert.equal(f.bodies.get('Docs/Index two.md'),'[[Two]]\n');assert.equal(f.profile.pages['file:Docs/Two.md'].id,'202');noRemoteWrites(f);
});

for(const related of [false,true]) test('background recovery '+(related?'stops for a working note edit':'allows editing outside the working folder')+' during move persistence',async()=>{
 const f=setup();
 await own(f,'Docs/Old.md','201');changed(f,'201',{title:'New'});
 const path=related?'Docs/Old.md':'Personal.md';
 if(!related)f.bodies.set(path,'Base\n');
 let text='Base\n',edited=false;
 const file=f.vault.getFileByPath(path);
 f.app.workspace.getLeavesOfType=type=>type==='markdown'?[{view:{file,editor:{getValue:()=>text}}}]:[];
 const plan=await review(f);
 const result=apply(f,plan,['file:Docs/Old.md'],async()=>{
   await f.save();
   if(f.profile.syncRecovery?.actions.some(a=>a.kind==='move'&&a.state==='started')){
     edited=true;text='Unsaved typing';
   }
 });
 if(related){
   await assert.rejects(result,/editor|changed/i);
   assert.equal(f.events.length,0);
   assert.ok(f.bodies.has('Docs/Old.md'));
 }else{
   await result;
   assert.equal(f.events.length,1);
   assert.ok(f.bodies.has('Docs/New.md'));
 }
 assert.ok(edited);assert.equal(text,'Unsaved typing');noRemoteWrites(f);
});
