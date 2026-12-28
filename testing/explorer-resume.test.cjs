const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
return {downloadBookmark,reviewExplorer,explorerMarks,dirtyExplorer,syncReadBoundary,syncDocumentBoundary,cancelSyncTask,
  reviewActiveNote,lastPathReview,showPathReview,canReviewPath,connectionContext,showStatusSelection,statusSelection,
  setOpener:opener=>{openSyncChanges=opener;},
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
function reviewedFolder(){
  const plugin=instance(),file={path:'Docs/Team',children:[]},note={path:'Docs/Team/One.md',extension:'md'};
  const review={rows:[{path:note.path,key:'page:1',group:'Incoming'}]};
  const panel={opened:true,review,connectionContext:lib.connectionContext(plugin),selected:new Set(['page:1']),
    collapsedFolders:new Set([file.path]),rowsEl:{focus(){}},showGroup(group){this.group=group;},
    load(){throw Error('An explorer shortcut must not reload the connection');}};
  plugin.syncTaskSessions=new Map([['changes',panel]]);
  plugin.app={workspace:{getActiveFile:()=>note},vault:{getAbstractFileByPath:path=>path===file.path?file:note}};
  lib.reviewExplorer(plugin,review.rows);
  return {plugin,file,panel,note};
}
test('an explorer shortcut keeps the selection and ignores unrelated edits, but rejects a stale subtree',async()=>{
  const {plugin,file,panel,note}=reviewedFolder();
  lib.setOpener(async()=>panel);
  assert.equal(lib.canReviewPath(plugin,{path:'Docs',children:[]}),true);
  lib.dirtyExplorer(plugin,{path:'Docs/Other/One.md'});
  assert.equal(lib.reviewActiveNote(plugin,true),true);
  panel.kindFilter='Added';
  await lib.showPathReview(plugin,file,'changes');
  assert.equal(panel.kindFilter,'');
  assert.equal(panel.group,'Changes');
  assert.equal(panel.query,'path:Docs/Team');
  assert.deepEqual([...panel.selected],['page:1']);
  assert.equal(panel.collapsedFolders.size,0);
  lib.dirtyExplorer(plugin,note);
  assert.equal(lib.reviewActiveNote(plugin,true),false);
  panel.query='keep';
  panel.kindFilter='Renamed';
  await lib.showPathReview(plugin,file);
  assert.equal(panel.query,'keep');
  assert.equal(panel.kindFilter,'Renamed');
  plugin.data.settings.excludedPaths='Team/';
  assert.equal(lib.lastPathReview(plugin),null);
  assert.equal(lib.canReviewPath(plugin,file),false);
});
test('file replacement, new review, move and connection switches during reveal invalidate a shortcut',async()=>{
  for(const change of [
    ({plugin})=>plugin.connectionEpoch=2,
    ({file})=>file.path='Docs/Else',
    ({plugin})=>plugin.app.vault.getAbstractFileByPath=()=>({path:'Docs/Team',children:[]}),
    ({panel})=>panel.review=structuredClone(panel.review),
    ({panel})=>panel.busy=true,
    ({plugin})=>plugin.unloaded=true,
    ({plugin})=>plugin.data.settings.excludedPaths='Team/',
  ]){
    const fixture=reviewedFolder(),{plugin,file,panel}=fixture;
    lib.setOpener(async()=>{change(fixture);return panel;});
    await lib.showPathReview(plugin,file);
    assert.equal(panel.query,undefined);
    assert.equal(panel.group,undefined);
  }
});
test('selection status respects pending tasks, background confirmation and the exact review',async()=>{
  const {plugin,panel}=reviewedFolder();
  lib.setOpener(async()=>panel);
  await lib.showStatusSelection(plugin);
  assert.equal(panel.group,'Selected');
  panel.group='Incoming';
  plugin.syncTaskSessions.set('setup',{pendingTaskConfirmation:{}});
  assert.equal(lib.statusSelection(plugin),null);
  plugin.syncTaskSessions.delete('setup');
  lib.setOpener(async()=>{panel.review=structuredClone(panel.review);return panel;});
  await lib.showStatusSelection(plugin);
  assert.equal(panel.group,'Incoming');
  panel.selected.clear();
  assert.equal(lib.statusSelection(plugin),null);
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

test('clean folders never mask changed descendants and local activity retires clean marks',()=>{
 const plugin=instance(),state=plugin.explorerHints;
 lib.reviewExplorer(plugin,[{group:'Unchanged',path:'Docs/Team/One.md'},{group:'Conflict',path:'Docs/Two.md'}]);
 const marks=lib.explorerMarks(state.entries,'Docs',state.checkedFolders);
 assert.equal(marks.get('Docs/Team').mark,'=');
 assert.equal(marks.get('Docs').mark,'!');
 lib.dirtyExplorer(plugin,{path:'Docs/Team/Two.md'});
 assert.ok(!state.checkedFolders);
 assert.equal(lib.explorerMarks(state.entries,'Docs',state.checkedFolders).get('Docs/Team').mark,'·');
});
test('a focused download retry retains the prior scope and skips incomplete scope records',async()=>{
 const p=instance(),hint=lib.downloadBookmark(p,{review:{reviewPath:'Docs/A'},incomingKeys:['page:1'],documents:[],deferred:[],keys:[]});
 hint.scope=await lib.bookmarkScope(p);
 p.data.history=[{connectionId:p.data.activeConnectionId,status:'Cancelled',reviewBookmark:hint}];
 assert.equal(lib.interruptedReview(p).reviewPath,'Docs/A');
 hint.reviewPath='';
 assert.equal(lib.interruptedReview(p),undefined);
});
