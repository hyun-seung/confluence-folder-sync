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
