const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,own,remote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
  fromStorage=async body=>body.replace(/<[^>]+>/g,"")+"\\n";
  return {prepareSyncChanges,applySyncChanges,duplicateNotes,suggestedPageTitle,savePageTitles,sourcePageTitle,
    rekeySource,changeKind,attentionStep,freshUnknown,transferProfile,publicationNameError};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const folders=['Docs/01. Alpha','Docs/02. Beta','Docs/03. Gamma'];
const paths=folders.map(folder=>folder+'/00. 개요.md');
async function setup(){
  const f=fixture(['Docs',...folders],Object.fromEntries(paths.map((path,i)=>[path,'Text '+i+'\n'])));
  const check=()=>lib.prepareSyncChanges(f.app,f.client,f.profile);
  const review=await check(), row=review.rows.find(row=>row.path===paths[0]);
  const info=lib.duplicateNotes.get(row);
  assert.equal(info?.peers.length,3,JSON.stringify(review.rows.map(x=>[x.path,x.group,x.reason])));
  const values=new Map(info.peers.map(({path})=>[path,lib.suggestedPageTitle(path,info.title,'Docs',info.names)]));
  const save=()=>lib.savePageTitles(f.plugin,review,row,values,()=>{});
  return {...f,check,review,row,info,values,saveTitles:save};
}
test('same filenames use distinct Confluence titles and retain their paths through publish, edit and download',async()=>{
  const f=await setup();
  assert.equal(lib.changeKind(f.row)[1],'Duplicate document title');
  assert.equal(f.values.get(paths[0]),'00. Alpha 개요');
  const before=[...f.bodies];
  await f.saveTitles();
  assert.deepEqual([...f.bodies],before);
  assert.equal(f.client.stats.creates,0);
  lib.freshUnknown(f.profile);
  const ready=await f.check();
  const uploads=ready.rows.filter(row=>row.group==='Outgoing');
  assert.equal(uploads.length,3,JSON.stringify(ready.rows.map(row=>[row.path,row.group,row.reason])));
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,ready,'Outgoing',uploads.map(row=>row.key),()=>{});
  assert.deepEqual([...f.bodies],before);
  assert.equal(f.profile.pageTitles,undefined);
  const ids=new Set();
  for (const path of paths) {
    const entry=f.profile.pages['file:'+path];
    assert.equal(entry.localName,'00. 개요');
    assert.equal(f.client.records.get(entry.id).title,f.values.get(path));
    ids.add(entry.id);
  }
  assert.equal(ids.size,3);
  const page=f.client.records.get([...ids][0]);
  page.version.number++;page.body.storage.value='<p>Team edit</p>';
  const pull=await f.check(), incoming=pull.rows.find(row=>row.id===page.id);
  assert.equal(incoming.group,'Incoming',JSON.stringify(pull.rows.map(r=>[r.path,r.group,r.reason])));
  await lib.applySyncChanges(f.app,f.client,f.profile,f.save,pull,'Incoming',[incoming.key],()=>{});
  assert.equal(f.bodies.get(paths[0]),'Team edit\n');
  assert.deepEqual([...f.bodies.keys()].filter(p=>p.startsWith('Docs/')),paths);
  assert.equal([...f.bodies.keys()].filter(p=>p.includes('/Backups/')).length,1);
  assert.equal(f.profile.pages['file:'+paths[0]].id,page.id);
  assert.equal((await f.check()).rows.filter(r=>r.group==='Conflict').length,0);
});
test('a connected page keeps its ID and only unlinked siblings get publishing titles',async()=>{
  const f=await setup();
  remote(f,'400','folder','01. Alpha');
  f.profile.folders['dir:'+folders[0]]={id:'400',title:'01. Alpha',parent:'100',remoteKind:'folder'};
  await own(f,paths[0],'401','Base\n','400');
  const review=await f.check(), row=review.rows.find(row=>row.path===paths[1]);
  const info=lib.duplicateNotes.get(row);
  assert.equal(info.peers.find(p=>p.path===paths[0]).locked,true);
  await lib.savePageTitles(f.plugin,review,row,f.values,()=>{});
  assert.deepEqual(Object.keys(f.profile.pageTitles).sort(),paths.slice(1).map(p=>'file:'+p));
  assert.equal(f.profile.pages['file:'+paths[0]].id,'401');
  assert.equal(f.client.records.get('401').title,'00. 개요');
  assert.equal((await f.check()).rows.filter(r=>r.group==='Outgoing' && paths.slice(1).includes(r.path)).length,2);
});
test('pending titles follow parent folder moves and collision checks happen before mutations',async()=>{
  const f=await setup();
  await f.saveTitles();
  const before=structuredClone(f.profile);
  assert.throws(()=>lib.rekeySource(f.profile,folders[0],folders[1]));
  assert.deepEqual(f.profile,before);
  lib.rekeySource(f.profile,folders[0],'Docs/Other');
  assert.equal(f.profile.pageTitles['file:Docs/Other/00. 개요.md'],'00. Alpha 개요');
  const moved=lib.transferProfile(f.profile,'Docs','Team');
  assert.equal(moved.pageTitles['file:Team/Other/00. 개요.md'],'00. Alpha 개요');
});
test('suggestion uses the next parent when the immediate module is already reserved',()=>{
  const title=lib.suggestedPageTitle('Docs/02. Team/01. Alpha/00. Overview.md','00. Overview','Docs',new Set(['00. alpha overview']));
  assert.equal(title,'00. Team Alpha Overview');
});
for(const drift of ['edit','removed','owner','duplicate','unsafe','offline','auto','other connection','review changed','settings changed'])test('title choice stops on '+drift,async()=>{
  const f=await setup();
  if(drift==='review changed') f.review.rows=f.review.rows.filter(row=>row.path!==paths[1]);
  if(drift==='settings changed') {
    const read=f.vault.read;
    f.vault.read=async file=>{f.data.settings.allowPublish=!f.data.settings.allowPublish;return read(file);};
  }
  if(drift==='edit') f.bodies.set(paths[1],'PC draft');
  if(drift==='removed') f.bodies.delete(paths[1]);
  if(drift==='owner') f.profile.pages['file:'+paths[1]]={id:'900'};
  if(drift==='duplicate') f.values.set(paths[1],f.values.get(paths[0]).toLowerCase());
  if(drift==='unsafe') f.values.set(paths[0],'../title');
  if(drift==='offline') f.plugin.persist=async()=>{throw Error('disk failure');};
  if(drift==='auto') f.data.settings.autoPublish=true;
  if(drift==='other connection') f.data.profiles.other={pages:{['file:'+paths[0]]:{id:'991'}}};
  await assert.rejects(f.saveTitles());
  assert.equal(f.profile.pageTitles,undefined);
  assert.equal(f.client.stats.creates,0);assert.equal(f.events.length,0);
});

test('a space-wide name collision alone offers a title, never a connection or an upload',async()=>{
  const f=fixture(['Docs',folders[0]],{[paths[0]]:'Draft'});
  const old={id:'888',type:'page',title:'00. 개요'};
  f.client.contentTitles=async titles=>titles.includes(old.title)?[old]:[];
  const check=()=>lib.prepareSyncChanges(f.app,f.client,f.profile);
  const review=await check(),row=review.rows.find(r=>r.path===paths[0]);
  assert.equal(row.outgoing.blocker,'reserved-title');
  assert.equal(lib.attentionStep(row)[0],'Publishing title already in use');
  assert.equal(lib.duplicateNotes.get(row).peers.length,1);
  const values=new Map([[paths[0],'00. Alpha 개요']]);
  await lib.savePageTitles(f.plugin,review,row,values,()=>{});
  assert.equal((await check()).rows.find(r=>r.path===paths[0]).group,'Outgoing');
  assert.deepEqual(f.profile.pages,{});
  assert.equal(f.client.stats.creates,0);
  old.title='00. Alpha 개요';
  const collision=(await check()).rows.find(r=>r.path===paths[0]);
  assert.equal(lib.attentionStep(collision)[0],'Publishing title already in use');
  f.client.contentTitles=async()=>{throw Error('Offline');};
  const failed=(await check()).rows.find(r=>r.path===paths[0]);
  assert.equal(failed.group,'Conflict');
  assert.equal(lib.duplicateNotes.has(failed),false);
});
test('a page at the same path needs a mapping review, not a publishing title',async()=>{
  const f=fixture(['Docs'],{'Docs/Intro.md':'Local'});
  remote(f,'123','page','Intro');
  const review=await lib.prepareSyncChanges(f.app,f.client,f.profile);
  const row=review.rows.find(r=>r.path==='Docs/Intro.md');
  assert.equal(row.group,'Conflict');
  assert.equal(lib.duplicateNotes.has(row),false);
  assert.equal(row.blocker,'occupied-local-path');
  assert.equal(lib.attentionStep(row)[2],'mapping');
  assert.deepEqual(f.profile.pages,{});
});
test('batch validates across groups and never saves half of a stale review',async()=>{
  const f=await setup(), extra=folders.slice(0,2).map(dir=>dir+'/01. Guide.md');
  for (const path of extra) f.bodies.set(path,'Fresh');
  const review=await f.check(),row=review.rows.find(r=>r.path===paths[0]);
  const values=new Map([...f.values,[extra[0],'01. Alpha Guide'],[extra[1],'00. Alpha 개요']]);
  const save=()=>lib.savePageTitles(f.plugin,review,row,values,()=>{},true);
  await assert.rejects(save(),error=>error.titlePath===extra[1]);
  assert.equal(f.profile.pageTitles,undefined);
  values.set(extra[1],'01. Beta Guide');
  f.bodies.set(extra[1],'Unsynced');
  await assert.rejects(save(),/changed/);
  assert.equal(f.profile.pageTitles,undefined);
  f.bodies.set(extra[1],'Fresh');
  await save();
  assert.equal(Object.keys(f.profile.pageTitles).length,5);
  assert.equal((await f.check()).rows.filter(r=>r.group==='Outgoing').length,5);
  assert.equal(f.client.stats.creates,0);
});
test('download-only siblings cannot be changed by the group button',async()=>{
  const f=await setup();
  const rules=[{mode:'pull',path:'02. Beta/'}];
  f.config.folderRules=rules;
  f.data.connections.default.folderRules=rules;
  const review=await f.check(),row=review.rows.find(r=>r.path===paths[0]);
  const locked=review.rows.find(r=>r.path===paths[1]);
  assert.equal(lib.attentionStep(locked)[2],'rules');
  assert.equal(lib.duplicateNotes.has(locked),false);
  await lib.savePageTitles(f.plugin,review,row,f.values,()=>{});
  assert.equal(f.profile.pageTitles['file:'+paths[1]],undefined);
  assert.equal(Object.keys(f.profile.pageTitles).length,2);
});
test('scoped title review reserves out-of-scope siblings and cannot modify them',async()=>{
  const f=await setup();
  const review=await lib.prepareSyncChanges(f.app,f.client,f.profile,()=>{},undefined,{reviewPath:folders[0]});
  const row=review.rows.find(r=>r.path===paths[0]);
  const group=lib.duplicateNotes.get(row);
  assert.equal(group.peers.filter(p=>p.locked).length,2);
  await lib.savePageTitles(f.plugin,review,row,f.values,()=>{});
  assert.deepEqual(f.profile.pageTitles,{['file:'+paths[0]]:f.values.get(paths[0])});
});
test('a large title check indexes remote names once and finds a late Unicode collision',()=>{
  let reads=0;
  const notes=Array.from({length:500},(_,i)=>({path:'Docs/'+i+'.md',title:'개요 '+i}));
  const catalog=new Map(notes.map((note,i)=>[String(i+1),{id:String(i+1),type:'page',
    get title(){reads++;return i===499?note.title.normalize('NFD'):'Other '+i;}}]));
  const error=lib.publicationNameError({folders:[],notes},catalog);
  assert.deepEqual(error.namespaceIssues.map(issue=>issue.paths),[[notes[499].path]]);
  assert.ok(reads<=catalog.size*2,'Unexpected remote title scans: '+reads);
});

test('local-only notes stay out of a duplicate title batch and explain why',async()=>{
  const f=await setup();
  f.bodies.set(paths[1],'---\nconfluence-sync-publish: false\n---\nDraft');
  const review=await f.check(), held=review.rows.find(r=>r.path===paths[1]);
  const row=review.rows.find(r=>r.path===paths[0]);
  assert.equal(lib.duplicateNotes.has(held),false);
  assert.equal(lib.changeKind(held)[1],'Local only');
  assert.equal(lib.attentionStep(held)[2],'local');
  assert.equal(lib.duplicateNotes.get(row).peers.find(p=>p.path===paths[1]).lockReason,'Local only');
  await lib.savePageTitles(f.plugin,review,row,f.values,()=>{},true);
  assert.equal(f.profile.pageTitles['file:'+paths[1]],undefined);
  assert.equal((await f.check()).rows.filter(r=>r.group==='Outgoing').length,2);
  assert.equal(f.client.stats.creates,0);
});
test('a local edit during the last batch read invalidates earlier verified notes',async()=>{
  const f=await setup(), read=f.vault.read;
  f.vault.read=async file=>{
    if (file.path===paths[2]) f.bodies.set(paths[0],'Draft changed during review');
    return read(file);
  };
  await assert.rejects(f.saveTitles(),/changed/);
  assert.equal(f.profile.pageTitles,undefined);
  assert.equal(f.client.stats.creates,0);
});
