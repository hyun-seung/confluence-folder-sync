const test = require('node:test'), assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const lib = new Function('require','module',readFileSync('main.js','utf8')+'\nreturn {explorerScope,initialSyncGroup,bulkSyncEligible,mergeSyncReviews,restrictToDownloads,downloadReport,syncReviewPage,SyncChangesModal,syncReviewModeKey,syncSummaryCounts,syncDisplayGroup,remainingSelections,verifiedSelections,ReviewProgress,reviewDiffModel,contentDiffPlan};')(
  () => ({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const review = count => ({rows:Array.from({length:count},(_,i)=>({key:'page:'+i,title:'Document '+i,path:'Docs/'+i+'.md',group:'Incoming'}))});
test('review pages cover empty and boundary sizes without skipping or duplicating rows',()=>{
  for(const count of [0,50,51,100,101,1000]) {
    const data=review(count), collected=[];
    for(let page=0;page<Math.max(1,Math.ceil(count/50));page++) {
      const part=lib.syncReviewPage(data,'All','',page);
      assert.ok(part.rows.length<=50); collected.push(...part.rows);
    }
    assert.deepEqual(collected,data.rows);
    assert.ok(lib.syncReviewPage(data,'All','',999).index<=Math.max(0,Math.ceil(count/50)-1));
  }
});
test('filtering precedes paging and applying selections includes other pages',()=>{
  const data=review(101); data.rows[100].title='찾을 문서';
  assert.deepEqual(lib.syncReviewPage(data,'Incoming','찾을',2).rows,[data.rows[100]]);
  const panel={review:data,group:'Incoming',query:'',rowPage:1,selected:new Set(['page:0','page:100']),eligible:()=>true};
  assert.equal(lib.SyncChangesModal.prototype.visibleRows.call(panel).length,50);
  assert.deepEqual(lib.SyncChangesModal.prototype.selectedRows.call(panel,'Incoming'),[data.rows[0],data.rows[100]]);
});

test('review mode belongs to the connection and its actual remote/local target',()=>{
 const plugin={data:{activeConnectionId:'default',settings:{folderUrl:'https://example.test/wiki/folder/100',source:'Docs'}},syncReviewModes:new Map()};
 const key=lib.syncReviewModeKey(plugin);plugin.syncReviewModes.set(key,true);
 plugin.data.settings.source='Other';assert.equal(plugin.syncReviewModes.get(lib.syncReviewModeKey(plugin)),undefined);
 plugin.data.settings.source='Docs';plugin.data.settings.folderUrl='https://example.test/wiki/folder/200';assert.equal(plugin.syncReviewModes.get(lib.syncReviewModeKey(plugin)),undefined);
 plugin.data.settings.folderUrl='https://example.test/wiki/folder/100';assert.equal(plugin.syncReviewModes.get(lib.syncReviewModeKey(plugin)),true);
 plugin.data.activeConnectionId='another';assert.equal(plugin.syncReviewModes.get(lib.syncReviewModeKey(plugin)),undefined);
});

test('search matches reviewed old and new IDs and unambiguous links on the connected site only',()=>{
  const data=review(2), origin='https://example.atlassian.net';
  data.target=JSON.stringify([origin,'100','Docs']);
  const [moved,other]=data.rows;
  Object.assign(moved,{id:'601',group:'Recovery',recovery:{oldId:'501',id:'601',from:'Docs/old.md',to:'Docs/new.md'}});
  Object.assign(other,{id:'1501',title:'Document 501'});
  const find=query=>lib.syncReviewPage(data,'All',query).rows;
  for(const query of ['id:501','ID: 601','old.md','new.md',origin+'/wiki/pages/viewpage.action?pageId=601#A',
    origin+'/wiki/spaces/DOC/pages/501/Title',origin+'/wiki/spaces/DOC/folder/601'])
    assert.deepEqual(find(query),[moved],query);
  assert.deepEqual(find('501'),data.rows);
  for(const query of ['https://another.atlassian.net/wiki/spaces/DOC/pages/601',
    'https://user@example.atlassian.net/wiki/spaces/DOC/pages/601',origin+'/wiki/pages/viewpage.action?pageId=601&pageId=601',
    origin+'/wiki/spaces/DOC/pages/601?pageId=501',origin+'/unrelated/601','https://?pageId=601'])
    assert.deepEqual(find(query),[],query);
});

test('filtered group totals follow normalized current and proposed paths without stale matches',()=>{
  const data=review(4), selected=new Set(['page:2']);
  data.rows[0].path='Docs/한글/a.md'.normalize('NFD');
  data.rows[1].incoming={proposedPath:'Docs/한글/b.md'};
  Object.assign(data.rows[2],{group:'Outgoing',outgoing:{renamedFrom:'Docs/한글2/b.md'}});
  Object.assign(data.rows[3],{group:'Unchanged',path:'Docs/한글/c.md'});
  const page=lib.syncReviewPage(data,'Changes','path:docs/한글',0,selected);
  assert.deepEqual(page.rows,data.rows.slice(0,2));
  assert.deepEqual(page.counts,{Incoming:2,Recovery:0,Outgoing:0,Unchanged:1,Conflict:0,Changes:2,All:3,Selected:1});
  const find=()=>lib.syncReviewPage(data,'All','한글/').rows;
  assert.deepEqual(find(),[data.rows[0],data.rows[1],data.rows[3]]);
  data.rows[0].path='Docs/new/a.md';
  data.rows[1].incoming.proposedPath='Docs/new/b.md';
  assert.deepEqual(find(),[data.rows[3]]);
});

test('protected PC edits are distinct from conflicts and failed reads, never made eligible',()=>{
  const kept={key:'pc',group:'Conflict',incoming:{status:'Local changes'}};
  const rows=[kept,{...kept,key:'both',blocker:'both-changed'},{...kept,key:'failed',blocker:'unavailable'},
    {...kept,key:'move',outgoing:{status:'Conflict'}},{...kept,key:'held',incoming:{...kept.incoming,interrupted:true}}];
  assert.deepEqual(rows.map(lib.syncDisplayGroup),['Kept','Both','Unavailable','Conflict','Conflict']);
  assert.equal(lib.syncSummaryCounts({rows}).Conflict,4);
  assert.deepEqual(lib.syncReviewPage({rows},'Kept','').rows,[kept]);
  assert.equal(lib.syncReviewPage({rows},'Conflict','').rows.length,2);
  assert.ok(rows.every(row=>!lib.SyncChangesModal.prototype.eligible(row) && row.group==='Conflict'));
});

test('a PC edit cannot hide ambiguous links or a remote change during review',()=>{
  const input={id:'1',path:'Docs/A.md',title:'A',version:5,parent:'10',status:'Local changes'};
  for (const [patch,reason] of [[{id:'2'},/ambiguous/],[{path:'Docs/B.md'},/ambiguous/],
    [{version:6},/changed during review/],[{parent:'11'},/changed during review/]]) {
    const output={...input,status:'Changed',move:true,...patch};
    const review=lib.mergeSyncReviews({rows:[input]},{rows:[output]});
    const [row]=review.rows;
    assert.equal(lib.syncDisplayGroup(row),'Conflict');
    assert.match(row.reason,reason);
    assert.equal(lib.syncSummaryCounts(review).Conflict,1);
    assert.equal(lib.SyncChangesModal.prototype.eligible(row),false);
    lib.restrictToDownloads(review);
    const report=lib.downloadReport({data:{settings:{}}},{pending:review.rows},{pageUrl:()=>null});
    assert.equal(report.items[0].category,'Conflict');
    assert.match(report.items[0].reason,reason);
    assert.equal(report.kept,0);
  }
});

test('filtered moves and edits retain independent scope across paging',()=>{
  const data=review(104);
  data.rows.forEach((row,i)=>{if (i%2) Object.assign(row,{group:'Outgoing',outgoing:{renamedFrom:'Docs/old-'+i+'.md'}});});
  const last=lib.syncReviewPage(data,'Changes','',1,new Set(),'Renamed');
  assert.deepEqual(last.rows,[data.rows[101],data.rows[103]]);
  assert.equal(last.counts.Incoming,0);assert.equal(last.counts.Outgoing,52);
  assert.equal(lib.syncReviewPage(data,'Incoming','',0,new Set(),'Modified').matching.length,52);
});

test('only unchanged opposite-direction selections survive a completed transfer in the same scope',()=>{
  const data={target:'a',context:'one',settingsProof:'s',exclusionKey:'k',rows:[
    {key:'out',id:'1',path:'Docs/out.md',group:'Outgoing',outgoing:{fingerprint:'f1'},incoming:{fingerprint:'b1'}},
    {key:'in',id:'2',path:'Docs/in.md',group:'Incoming',incoming:{fingerprint:'f2'}},
    {key:'unknown',group:'Outgoing',outgoing:{}},{key:'move',group:'Recovery',recovery:{selectable:true}}]};
  const selected=new Set(data.rows.map(row=>row.key));
  const saved=lib.remainingSelections(data,selected,'Incoming');
  assert.deepEqual(lib.verifiedSelections(lib.remainingSelections(data,selected,null),data),['out','in']);
  assert.deepEqual(lib.verifiedSelections(null,data),[]);
  const duplicate={...data,rows:[...data.rows,{...data.rows[0],group:'Conflict'}]};
  assert.deepEqual(lib.verifiedSelections(lib.remainingSelections(duplicate,selected,'Incoming'),data),[]);
  assert.deepEqual(lib.verifiedSelections(saved,structuredClone(data)),['out']);
  assert.deepEqual(lib.verifiedSelections(lib.remainingSelections(data,selected,'Outgoing'),data),['in']);
  for (const patch of [{target:'b'},{context:'two'},{settingsProof:'new'},{mode:'incoming'},{exclusionKey:'other'},
    {pageOrder:{pending:true}},{rows:[]},{rows:[...data.rows,data.rows[0]]}])
    assert.deepEqual(lib.verifiedSelections(saved,{...data,...patch}),[]);
  for (const patch of [{id:'3'},{path:'elsewhere'},{group:'Incoming'},{outgoing:{fingerprint:'other'}},{incoming:{fingerprint:'other'}}])
    assert.deepEqual(lib.verifiedSelections(saved,{...data,rows:[{...data.rows[0],...patch}]}),[]);
});

test('step estimates require meaningful progress and vanish for retries, resets and stalls',()=>{
  let now=0; const tracker=new lib.ReviewProgress(()=>now);
  tracker.report({phase:'imports',done:0,total:20});now=3000;tracker.report({done:3});
  assert.equal(tracker.estimate(),null);
  now=6000;tracker.report({done:5});
  assert.deepEqual(tracker.estimate(),{rate:'50.0',seconds:18});
  tracker.network({type:'retry',milliseconds:2000});assert.equal(tracker.estimate(),null);
  now=30000;assert.equal(tracker.estimate(),null);
  tracker.report({phase:'finalChecks',done:0,total:5});assert.equal(tracker.estimate(),null);
  tracker.report({done:5});assert.equal(tracker.estimate(),null);
});

test('diff reuse is bounded to the reviewed texts and never interprets code or HTML as markup',()=>{
  const options={review:{},view:{},document:{path:'Docs/one.md'}};
  const a='## Title\n\n~~~\n## Code\n~~~\n\n- **Safe**\n\n<img src="https://example.test/a">';
  const b=a.replace('Title','Another').replace('Code','More').replace('Safe','Also safe');
  const entry=lib.reviewDiffModel(a,b,options);
  const plan=lib.contentDiffPlan(entry.model,a,b,options,text=>text,entry);
  assert.equal(plan.syntax.left.get(1).style.heading,2);
  assert.equal(plan.syntax.left.get(4).style,undefined);
  assert.equal(plan.syntax.left.get(7).style.emphasis.length,1);
  assert.equal(plan.syntax.left.get(9)?.style,undefined);
  assert.equal(lib.reviewDiffModel(a,b,options),entry);
  assert.notEqual(lib.reviewDiffModel(a,b,{...options,review:{}}),entry);
  for(let i=0;i<8;i++)lib.reviewDiffModel(a,b,{...options,document:{path:String(i)}});
  assert.notEqual(lib.reviewDiffModel(a,b,options),entry);
  assert.notEqual(lib.reviewDiffModel(b,a,options).model,entry.model);
});

test('diagram reviews stay visible without entering ordinary counts or implicit page selections',()=>{
  const data=review(53),modal={eligible:()=>true};
  for (const row of data.rows) Object.assign(row,{group:'Outgoing',outgoing:{diagramReview:row!==data.rows[0]}});
  const page=group=>lib.syncReviewPage(data,group,'',0,new Set([data.rows[2].key]));
  assert.deepEqual(page('Changes').rows,[data.rows[0]]);
  assert.deepEqual(page('Outgoing').rows,[data.rows[0]]);
  assert.deepEqual(page('Selected').rows,[data.rows[2]]);
  assert.equal(page('Diagrams').matching.length,52);
  assert.equal(page('Diagrams').counts.Diagrams,52);
  assert.equal(page('All').matching.length,53);
  assert.deepEqual(page('All').matching.filter(row=>lib.bulkSyncEligible(modal,row)),[data.rows[0]]);
  assert.equal(lib.initialSyncGroup(data),'Outgoing');
  data.rows.shift();
  assert.equal(lib.initialSyncGroup(data),'Diagrams');
  data.rows[0].group='Conflict';
  assert.equal(page('Conflict').rows.length,1);
  assert.equal(page('Diagrams').counts.Changes,1);
  data.recheckKeys=new Set(data.rows.map(row=>row.key));
  assert.equal(page('Recheck').counts.Recheck,52);
  assert.equal(lib.syncReviewPage(data,'Recheck','',1).rows.length,2);
});

test('selection retries are scoped, read-only and cannot be triggered by obsolete buttons',()=>{
  const plugin={data:{activeConnectionId:'first',settings:{source:'Docs',folderUrl:'https://example.test/wiki/folder/100'}}};
  const scope=lib.explorerScope(plugin),calls=[];
  const retry={scope,path:'Docs/Team',incoming:false,full:true,transfer:{other:2}};
  const panel=Object.assign(Object.create(lib.SyncChangesModal.prototype),{
    plugin,opened:true,retrySelection:retry,load:(...args)=>calls.push(args),
  });
  panel.retryCheck({...retry});
  plugin.data.activeConnectionId='second';panel.retryCheck(retry);
  plugin.data.activeConnectionId='first';plugin.data.settings.excludedPaths='Team/';
  panel.retryCheck(retry);delete plugin.data.settings.excludedPaths;
  panel.busy=true;panel.retryCheck(retry);panel.busy=false;
  panel.review={rows:[]};panel.retryCheck(retry);panel.review=null;
  assert.equal(calls.length,0);
  panel.retryCheck(retry);
  assert.deepEqual(calls,[[false,true,null,null,retry.transfer,'Docs/Team']]);
  panel.retrySelection=null;panel.retryCheck(retry);
  assert.equal(calls.length,1);
});
