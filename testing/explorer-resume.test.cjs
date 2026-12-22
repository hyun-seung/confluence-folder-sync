const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
return {reviewExplorer,explorerMarks,dirtyExplorer,syncReadBoundary,syncDocumentBoundary,cancelSyncTask,
  toggleSyncPause,stopReviewProgress,reviewBookmark,bookmarkScope,interruptedReview,restoreReviewSelection,
  loadPluginData,ConfluenceFolderSync};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function instance(){
  const plugin={data:lib.loadPluginData({settings:{source:'Docs',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',
    connectionMode:'publisher',excludedPaths:'Private/',email:'fixture@example.com',secretId:'synthetic'}}),t:key=>key};
  plugin.explorerHints={owner:plugin,ready:true,schedule(){}};
  return plugin;
}
test('explorer only knows last reviewed directions, excludes private branches and drops stale connection state',()=>{
  const plugin=instance(),state=plugin.explorerHints;
  lib.reviewExplorer(plugin,[
    {path:'Docs/Team/In.md',group:'Incoming',incoming:{remote:'private content'}},
    {path:'Docs/Team/Out.md',group:'Outgoing'},{path:'Docs/Team/Same.md',group:'Unchanged'},
    {path:'Docs/Old.md',group:'Recovery',recovery:{from:'Docs/Here.md',selectable:true}},
    {path:'Docs/Private/X.md',group:'Conflict'},{path:'Docs/.meta/Y.md',group:'Outgoing'},
    {path:'DocsOther/A.md',group:'Incoming'}]);
  const marks=lib.explorerMarks(state.entries,'Docs');
  assert.equal(state.entries.size,3);
  assert.deepEqual(marks.get('Docs/Team'),{mark:'•',count:2});
  assert.equal(marks.get('Docs/Here.md').mark,'R');
  assert.equal(marks.get('Docs/Team/Out.md').mark,'↑');
  assert.equal(marks.get('Docs/Team/In.md').mark,'↓');
  assert.equal(JSON.stringify(plugin.data).includes('Team'),false);
  lib.dirtyExplorer(plugin,{path:'Docs/Team/In.md'});
  assert.equal(state.entries.get('Docs/Team/In.md'),'·');
  plugin.connectionEpoch=2;
  lib.dirtyExplorer(plugin,{path:'Docs/New.md'});
  assert.deepEqual([...state.entries],[['Docs/New.md','·']]);
});
function task(){
  return {opened:true,busy:true,taskOwned:true,plugin:instance(),render(){},t:key=>key,
    guard(){if(this.cancelled||this.plugin.unloaded)throw Object.assign(Error('stop'),{name:'AbortError'});}};
}
test('a paused import only waits at a document boundary and wakes on cancel',async()=>{
  const modal=task();
  await lib.syncDocumentBoundary(modal,0,3);
  lib.toggleSyncPause(modal);
  assert.equal(modal.syncPause.waiting,false);
  const waiting=lib.syncDocumentBoundary(modal,1,3);
  assert.equal(modal.syncPause.waiting,true);
  lib.cancelSyncTask(modal);
  await assert.rejects(waiting,{name:'AbortError'});
  assert.equal(modal.syncPause,null);
  lib.stopReviewProgress(modal);assert.equal(modal.pausable,false);
});
test('resuming rechecks the active task and never transfers a pause to another job',async()=>{
  const modal=task();modal.pausable=true;
  lib.toggleSyncPause(modal);
  const waiting=lib.syncReadBoundary(modal);
  modal.plugin.unloaded=true;
  lib.stopReviewProgress(modal);
  await assert.rejects(waiting,{name:'AbortError'});
  assert.equal(modal.syncPause,null);
  assert.equal(modal.pausable,false);
});
test('restart hints survive interrupted history saves, contain no content or account data, and match only their own connection',async()=>{
  const plugin=instance(),history=[];
  plugin.persist=async()=>history.push(structuredClone(plugin.data));
  const bookmark=lib.reviewBookmark(plugin,'Incoming',[{key:'page:1',proof:'reviewed-hash'}]);
  const record=lib.ConfluenceFolderSync.prototype.recordOperation.bind(plugin);
  await assert.rejects(record('Import selected changes',async()=>{throw Error('network');},bookmark));
  const restarted={data:lib.loadPluginData(history[0])};
  const hint=lib.interruptedReview(restarted);
  assert.deepEqual(hint,bookmark);
  assert.doesNotMatch(JSON.stringify(hint),/fixture@|synthetic/);
  restarted.data.settings.secretId='other';
  assert.notEqual(await lib.bookmarkScope(restarted),hint.scope);
  restarted.data.settings.source='Different';
  assert.equal(lib.interruptedReview(restarted),undefined);
  restarted.data.settings.source='Docs';restarted.data.settings.excludedPaths='Team/';
  assert.equal(lib.interruptedReview(restarted),undefined);
  const modal={selected:new Set(['stale']),t:key=>key,review:{rows:[
    {group:'Incoming',key:'page:1',incoming:{fingerprint:'new-hash'}},
    {group:'Incoming',key:'page:2',incoming:{fingerprint:'reviewed-hash'}}]}};
  lib.restoreReviewSelection(modal,hint);
  assert.equal(modal.selected.size,0);
  await record('Import selected changes',async()=>1,structuredClone(bookmark));
  assert.equal(lib.interruptedReview(plugin),undefined);
});
