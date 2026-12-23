const test = require('node:test'), assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const lib = new Function('require','module',readFileSync('main.js','utf8')+'\nreturn {syncReviewPage,SyncChangesModal,syncReviewModeKey};')(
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
