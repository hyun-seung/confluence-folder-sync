const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');
const notices=[];
const cfs=new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+
  '\nreturn {reviewDiagramOutput,changeKind,rememberTeamPages,versionCaption,preparePageOrder,pageOrderIndex,setupTemplate,parseSetupTemplate,localSyntax,retainedRestoreCopies,mixedMergeText,teamPlan,runTeamPlan,teamInPath,teamRestricted,teamCheckPaths,teamCheckGlobal,teamSetTokens,teamSetKey,readTeamSets,readTeamRules,alertEditedNote,recordTeamStash,automaticCandidates,publishSelection,loadConnections};')(
  ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{constructor(message){notices.push(message);}}}),{exports:{}});
const config={source:'Docs',folderRules:[{path:'공통/',mode:'pull'},{path:'API/',mode:'manual'}]};
const plugin=()=>({data:{activeConnectionId:'default',settings:{source:'Docs',folderUrl:'test'},connections:{default:{folderRules:structuredClone(config.folderRules)}}},t:key=>key});
function selection(n=2) {
  const rows=Array.from({length:n},(_,index)=>{
    const id=String(index+101);
    return {id,key:'page:'+id,path:'Docs/File '+id+'.md',title:id,group:index%2?'Outgoing':'Incoming',
      outgoing:{fingerprint:'out'+id},incoming:{fingerprint:'in'+id}};
  });
  const p=plugin();
  const modal={review:{rows,target:'scope'},selected:new Set(),query:'',eligible:()=>true,opened:true,render(){},
    plugin:p,connectionContext:JSON.stringify(['default',0]),t:p.t,calls:[]};
  modal.applyDirection=async group=>{modal.calls.push(group);modal.review=structuredClone(modal.review);return true;};
  return modal;
}
test('scope respects segment boundaries, NFC and both ends of a move',()=>{
  const row={path:'Docs/new/X.md',outgoing:{renamedFrom:'Docs/공통/X.md'}};
  assert(cfs.teamInPath(row,'docs/공통'.normalize('NFD')));
  assert(cfs.teamInPath(row,'Docs/new'));
  assert(!cfs.teamInPath(row,'Docs/ne'));
});
test('plan honors checked items over filters across pages, holds conflicts',()=>{
  const panel=selection(2500);
  panel.review.rows.push({group:'Conflict',key:'blocked',path:'Docs/blocked.md',blocker:'both-changed'});
  const all=cfs.teamPlan(panel);
  assert.deepEqual([all.incoming.length,all.outgoing.length,all.held.length],[1250,1250,1]);
  panel.selected.add('page:2600');panel.query='File 101.md';
  assert.deepEqual(cfs.teamPlan(panel).outgoing.map(row=>row.id),['2600']);
  assert.equal(cfs.teamPlan(panel).incoming.length,0);
  panel.selected.clear();assert.equal(cfs.teamPlan(panel).incoming.length,1);
});
for(const reason of ['version','path','account','cancel','review failed','duplicate']){
  test('team push does not follow a stale or cancelled pull: '+reason,async()=>{
    const panel=selection(),apply=panel.applyDirection;
    panel.applyDirection=async group=>{
      await apply(group);
      if(reason==='version')panel.review.rows[1].outgoing.fingerprint='newer';
      if(reason==='path')panel.review.rows[1].path='Docs/Moved.md';
      if(reason==='account')panel.plugin.connectionEpoch=5;
      if(reason==='cancel')return false;
      if(reason==='review failed')panel.review=null;
      if(reason==='duplicate')panel.review.rows.push({...panel.review.rows[1]});
      return true;
    };
    await cfs.runTeamPlan(panel,panel.review,cfs.teamPlan(panel));
    assert.deepEqual(panel.calls,['Incoming']);
    assert.equal(panel.teamRunning,false);
  });
}
test('work sets match only exact content and connection, including after restart',async()=>{
  const m=selection();
  const tokens=async()=> (await cfs.teamSetTokens(m.review,m.review.rows)).map(pair=>pair[1]);
  const original=await tokens();
  assert.equal(original.length,2);
  assert(original.every(x=>/^[a-f0-9]{64}$/.test(x)));
  m.review=structuredClone(m.review);m.review.context='new session';
  assert.deepEqual(await tokens(),original);
  m.review.rows[0].incoming.fingerprint='changed';
  const current=await tokens();
  assert.notEqual(original[0],current[0]);assert.equal(original[1],current[1]);
  const key=await cfs.teamSetKey(m.plugin);
  m.plugin.data.activeConnectionId='different';
  assert.notEqual(key,await cfs.teamSetKey(m.plugin));
  assert.throws(()=>cfs.readTeamSets({loadLocalStorage:()=>[{name:'x',items:['page:101']}]},key));
});
test('protected path guards publication including moves out of a pull-only folder',async()=>{
  const profile={pages:{'file:Docs/Free.md':{renamedFrom:'Docs/공통/Old.md'}}};
  for (const path of ['Docs/공통/A.md'.normalize('NFD'),'Docs/Free.md']) {
    assert.throws(()=>cfs.teamCheckPaths(config,profile,[path]));
    await assert.rejects(cfs.publishSelection({}, {config},profile,()=>assert.fail(),{},[path]),/pull-only/);
  }
  cfs.teamCheckPaths(config,profile,['Docs/공통2/A.md','Docs/API/Manual.md']);
  assert.throws(()=>cfs.teamCheckGlobal(config));
  assert(cfs.teamRestricted(config,'Docs/api/a.md','manual'));
  assert(!cfs.teamRestricted(config,'Docs/api2/a.md','manual'));
  assert(cfs.teamRestricted(config,'Docs','manual',true));
});
test('malformed policies cannot grant uploads; old connection data remains valid',()=>{
  const p=plugin();p.data.connections.default.folderRules=[{path:'../',mode:'pull'}];
  assert.throws(()=>cfs.readTeamRules(p));
  const old=cfs.loadConnections({settings:{source:'Docs'}});
  assert.deepEqual(cfs.readTeamRules({data:old}),[]);
  old.connections.default.folderRules=config.folderRules;
  assert.deepEqual(cfs.readTeamRules({data:cfs.loadConnections(old)}),config.folderRules);
});
test('automatic publication skips manual and pull-only descendants',()=>{
  const paths=['Docs/API/A.md','Docs/공통/sub/A.md','Docs/API2/B.md'];
  const profile={pages:{}};
  const rows=paths.map((path,i)=>{
    profile.pages['file:'+path]={inputHash:'old',sourceHash:'old',bodyHash:'old'};
    return {path,status:'Changed',id:String(i+1),dependencies:[]};
  });
  const notes=paths.map(path=>({path,inputHash:'new'}));
  assert.deepEqual(cfs.automaticCandidates({rows},profile,{notes},config),[paths[2]]);
});
test('one alert per open note and observed version, no inferred deletes',()=>{
  const p=plugin(),profile={pages:{'file:Docs/Test.md':{id:'1',version:3}}};
  p.app={workspace:{getActiveFile:()=>({name:'Test.md',path:'Docs/Test.md'})}};
  for(const number of [2,3,4,4,5,5]) cfs.alertEditedNote(p,profile,new Map([['1',{id:'1',status:'current',version:{number}}]]));
  cfs.alertEditedNote(p,profile,new Map());
  assert.equal(notices.length,2);
});
test('stash keeps the original receipt and only writes a verified draft outside the source',async()=>{
  const receipt={backup:'Backups/PC.md'},files=[],records=[];
  const app={vault:{create:async(path,text)=>files.push([path,text])}};
  await cfs.recordTeamStash(app,{verifiedModel:{},version:5,draft:'combined'},receipt,item=>records.push(item),()=>{});
  assert.deepEqual(files,[['Backups/PC.md.merged.md','combined']]);
  assert.equal(records[0].backup,'Backups/PC.md');
  assert.equal(records[0].stash.version,5);
  assert(!JSON.stringify(records).includes('combined'));
  await cfs.recordTeamStash(app,{version:6,draft:'untrusted'},{backup:'Other'},()=>{},()=>{});
  assert.equal(files.length,1);
});

test('team plan holds only changed approvals and asks again for unaffected uploads',async()=>{
  const modal=selection(4),run=modal.applyDirection;
  const storage=new Map();
  modal.plugin.app={saveLocalStorage:(key,tokens)=>storage.set(key,tokens)};
  modal.applyDirection=async group=>{
    if(group==='Outgoing')assert.deepEqual([...modal.selected],['page:104']);
    await run(group);modal.review.rows[1].outgoing.fingerprint='new';
    return true;
  };
  await cfs.runTeamPlan(modal,modal.review,cfs.teamPlan(modal));
  assert.deepEqual(modal.calls,['Incoming','Outgoing']);
  assert.equal([...storage.values()][0],null);
});
test('cancelled push can restore selection digests, never contents or approval',async()=>{
  const modal=selection(4);
  const storage=new Map();
  modal.plugin.app={saveLocalStorage:(key,tokens)=>storage.set(key,tokens)};
  modal.applyDirection=async group=>group==='Incoming';
  await cfs.runTeamPlan(modal,modal.review,cfs.teamPlan(modal));
  const tokens=[...storage.values()][0];
  assert.equal(tokens.length,2);
  assert(tokens.every(token=>/^[0-9a-f]{64}$/.test(token)));
});
test('manual backup history is bounded independently per connection and survives a large download',()=>{
  const first={manual:true,connectionId:'other'};
  const manual=Array.from({length:110},(_,i)=>({manual:true,index:i,connectionId:i%2?'default':undefined}));
  const ordinary=Array.from({length:120},(_,index)=>({index}));
  const stash={stash:{},connectionId:'default'};
  const kept=cfs.retainedRestoreCopies([first,...manual,stash,...ordinary]);
  assert.deepEqual(kept,[first,...manual.slice(-100),stash,...ordinary.slice(-100)]);
});
test('restore copy churn cannot evict another connection’s stashes',()=>{
  const first={connectionId:'other',stash:{},backup:'first'};
  const entries=Array.from({length:165},(_,index)=>[{index,stash:{}},{index}]).flat();
  const kept=cfs.retainedRestoreCopies([first,...entries]);
  assert.equal(kept.length,201);
  assert.equal(kept[0],first);assert.equal(kept[1].index,65);
  assert.equal(kept.at(-1).index,164);
});
test('team template requires explicit opt-in, relative canonical paths, strict fields, no credentials',()=>{
  const settings={source:'Personal',excludedPaths:'Notes/',email:'private',secretId:'secret'};
  const team={folderRules:config.folderRules,orderAfterUpload:false,checkOnOpen:true,watchedFolders:['Hidden']};
  assert(!cfs.setupTemplate(settings).includes('Notes'));
  const text=cfs.setupTemplate(settings,false,team);
  assert(!/Personal|secret|private|Hidden|checkOnOpen/.test(text));
  assert.deepEqual(cfs.parseSetupTemplate(text).team,{folderRules:config.folderRules,excludedPaths:'Notes/',orderAfterUpload:false});
  for(const extra of [{path:'../',mode:'pull'},{path:'ok/',mode:'upload'},{path:'OK/',mode:'manual',token:'x'},config.folderRules[0]]) {
    const value=JSON.parse(text);
    value.team.folderRules.push(extra);
    assert.throws(()=>cfs.parseSetupTemplate(JSON.stringify(value)),/invalid or unsupported/);
  }
});
test('syntax reuse isolates rendering state and compares actual source even at equal size',()=>{
  const app={},value='~~~mermaid\nAAA\n~~~';
  const a=cfs.localSyntax(app,'Note',value);
  a.units[0].cfsDiagram={hash:'old'};
  const b=cfs.localSyntax(app,'Note',value);
  assert(!b.units[0].cfsDiagram);
  assert.equal(cfs.localSyntax(app,'Note',value.replace('AAA','BBB')).units[0].content,'BBB\n');
});
test('mixed merge requires a verified draft free of overlaps',()=>{
  const review={original:'local',remote:'team',draft:'mixed'};
  assert.equal(cfs.mixedMergeText(review),null);
  review.verifiedModel={segments:[{source:'both'}]};
  assert.equal(cfs.mixedMergeText(review),null);
  review.verifiedModel.segments=[{source:'local'},{source:'remote'}];
  assert.equal(cfs.mixedMergeText(review),'mixed');
});

test('numbered page preview indexes the vault once across 84 folders, preserving write-time checks',async()=>{
  const folders=Array.from({length:84},(_,i)=>'Docs/F'+i);
  const tree={notes:[]},profile={pages:{},folders:{}};
  const root={path:'Docs',children:folders.map(path=>({path,children:['01. A','02. B'].map(basename=>{
    const file={path:path+'/'+basename+'.md',extension:'md',basename};
    tree.notes.push({...file,title:basename});
    return file;
  })}))};
  let traversals=0;
  const app={vault:{getFolderByPath:()=>{traversals++;return root;}}};
  const review=await cfs.preparePageOrder(app,{config:{source:'Docs',baseUrl:'https://example.invalid',folderId:'100',folderRules:[{path:'F1/',mode:'pull'}]},directChildren:()=>assert.fail()},profile,tree,{rows:[]},new Map());
  assert.equal(traversals,1);
  assert.equal(review.plans.length,83);
  assert(!review.plans.some(plan=>plan.path==='Docs/F1'));
  assert(review.plans.some(plan=>plan.path==='Docs/F10'));
});

test('100 Korean team paths fit a bounded v2 transfer without relaxing legacy input',()=>{
  const folderRules=Array.from({length:100},(_,id)=>({path:'개발문서/공통설계자료/저장소'+id+'/',mode:'manual'}));
  const text=cfs.setupTemplate({},false,{folderRules});
  assert.ok(Buffer.byteLength(text)>8192);
  assert.deepEqual(cfs.parseSetupTemplate(text).team.folderRules,folderRules);
  assert.throws(()=>cfs.parseSetupTemplate(cfs.setupTemplate({})+' '.repeat(8192)));
  assert.throws(()=>cfs.parseSetupTemplate(text+' '.repeat(256*1024)));
  assert.throws(()=>cfs.setupTemplate({},false,{folderRules:[...folderRules,{path:'extra/',mode:'pull'}]}));
});
test('a note lookup keeps other versions with independent expiry and drops previous connections',()=>{
  const p=plugin(),page=id=>[id,{id,status:'current',version:{number:3}}];
  cfs.rememberTeamPages(p,[page('1'),page('2')]);
  const first=p.teamVersions.versions.get('1');
  first.checked-=30000;
  const stamp=first.checked;
  p.teamVersions.versions.get('2').checked-=121000;
  cfs.rememberTeamPages(p,[page('3')],true);
  assert.deepEqual([...p.teamVersions.versions.keys()],['1','3']);
  assert.equal(p.teamVersions.versions.get('1').checked,stamp);
  p.connectionEpoch=1;
  cfs.rememberTeamPages(p,[page('4')],true);
  assert.deepEqual([...p.teamVersions.versions.keys()],['4']);
  p.data.settings.source='Other';
  cfs.rememberTeamPages(p,[page('5')],true);
  assert.deepEqual([...p.teamVersions.versions.keys()],['5']);
  cfs.rememberTeamPages(p,[]);
  assert.equal(p.teamVersions.versions.size,0);
});
test('history captions show display names and never substitute private author identifiers',()=>{
  const entry={number:4,author:{displayName:' 민수 '},createdAt:'2026-01-01T00:03:00Z'};
  assert.equal(cfs.versionCaption(entry,k=>k),'v4 · 민수 · '+new Date(entry.createdAt).toLocaleString());
  assert.equal(cfs.versionCaption({number:6,authorId:'private',createdAt:'not a timestamp'},k=>k),'v6 · Editor unavailable');
});

test('different Mermaid rendering of unchanged Markdown needs explicit upload selection',()=>{
  const modal=selection(),row=modal.review.rows[1],path=row.path;
  const note={path,inputHash:'new-png',sourceHash:'same',diagrams:new Map([[0,{}]]),assets:new Map()};
  const entry={id:row.id,inputHash:'old-png',sourceHash:'same',bodyHash:'body',remoteAttachments:[
    {title:'cfs-'+'a'.repeat(24)+'-mermaid.png'}]};
  const profile={pages:{['file:'+path]:entry}};
  const output=row.outgoing={path,id:row.id,status:'Changed',dependencies:[]};
  assert.equal(cfs.reviewDiagramOutput(note,entry,output),true);
  for(const patch of [{sourceHash:'edited'},{inputHash:'new-png'},{remoteAttachments:[]},{pending:{}}])
    assert.equal(cfs.reviewDiagramOutput(note,{...entry,...patch},output),false);
  assert.equal(cfs.reviewDiagramOutput({...note,assets:new Map([['other',{}]])},entry,output),false);
  assert.equal(cfs.reviewDiagramOutput(note,entry,{...output,move:true}),false);
  output.diagramReview=true;
  assert.equal(cfs.changeKind(row)[1],'Unchanged source · Check diagram');
  assert.deepEqual(cfs.automaticCandidates({rows:[output]},profile,{notes:[note]},config),[]);
  assert.deepEqual(cfs.teamPlan(modal).held,[row]);
  assert.deepEqual(cfs.teamPlan(modal).outgoing,[]);
  modal.selected.add(row.key);
  assert.deepEqual(cfs.teamPlan(modal).outgoing,[row]);
});
