const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
return {saveNoteBackup,compareNoteBackup,restoreNoteBackup,connectionBackups,reviewExclusionRules,
  exclusionPreviewMatcher,isSyncExcluded};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});

const path='Docs/One.md';
async function localHistory(){
  const f=fixture(['Docs'],{[path]:'After'});
  const receipt=await lib.saveNoteBackup(f.app,f.config,path,'Before','After');
  return {...f,receipt};
}

test('local history covers older matches, exact path and connection only, newest first',()=>{
  const backups=Array.from({length:45},(_,i)=>({path:i%2?'Docs/Other.md':path,i}));
  backups.push({path,i:45,connectionId:'another'});
  const plugin={data:{backups}};
  assert.equal(lib.connectionBackups(plugin).length,45);
  const matches=lib.connectionBackups(plugin,path);
  assert.equal(matches[0].i,44);
  assert.equal(matches.at(-1).i,0);
  assert.equal(backups[0].i,0);
  plugin.data.activeConnectionId='another';
  assert.deepEqual(lib.connectionBackups(plugin,path),[backups.at(-1)]);
});

test('preview reads only the requested pair and preserves later edits without authorizing restore',async()=>{
  const {app,config,receipt,bodies}=await localHistory();
  bodies.set(path,'More recent');
  const before=[...bodies],reads=[],read=app.vault.read;
  app.vault.read=async file=>{reads.push(file.path);return read(file);};
  const diff=await lib.compareNoteBackup(app,config,receipt);
  assert.deepEqual(reads,[path,receipt.backup]);
  assert.equal(diff.canRestore,false);
  assert.equal(diff.original,'More recent');
  assert.equal(diff.text,'Before');
  await assert.rejects(lib.restoreNoteBackup(app,config,receipt),/note changed/);
  assert.deepEqual([...bodies],before);
});

test('cross-connection receipts, edited backup editors and interrupted comparisons fail closed',async()=>{
  const {app,config,receipt,bodies}=await localHistory();
  let reads=0;
  const read=app.vault.read;
  app.vault.read=async file=>{reads++;return read(file);};
  await assert.rejects(lib.compareNoteBackup(app,config,{...receipt,connectionId:'other'}),/another source/);
  assert.equal(reads,0);
  await assert.rejects(lib.compareNoteBackup(app,config,receipt,()=>{if(reads)throw Error('interrupted');}),/interrupted/);
  assert.equal(reads,1);
  app.workspace.getLeavesOfType=()=>[{view:{file:{path:receipt.backup},editor:{getValue:()=> 'unsaved'}}}];
  await assert.rejects(lib.restoreNoteBackup(app,config,receipt),/backup contents changed/);
  assert.equal(bodies.get(path),'After');
});

test('a preview never authorizes later restoration across edits or a connection change',async()=>{
  const {app,config,receipt,bodies}=await localHistory();
  assert.equal((await lib.compareNoteBackup(app,config,receipt)).canRestore,true);
  let changed=false;
  await assert.rejects(lib.restoreNoteBackup(app,config,receipt,async()=>{changed=true;},{},()=>{
    if(changed)throw Error('changed connection');
  }),/changed connection/);
  assert.equal(bodies.get(path),'After');
  bodies.set(receipt.backup,'Other');
  await assert.rejects(lib.restoreNoteBackup(app,config,receipt),/backup contents changed/);
});

test('a backup edited while recording the safety copy cannot be restored',async()=>{
  const {app,config,receipt,bodies}=await localHistory();
  await assert.rejects(lib.restoreNoteBackup(app,config,receipt,async()=>{
    bodies.set(receipt.backup,'Modified during restore');
  }),/backup contents changed/);
  assert.equal(bodies.get(path),'After');
});

test('review exclusions produce one exact relative rule each and never guess between move paths',()=>{
  const source='Docs',file={path:'Docs/한글/Team/A.md'};
  const rules=row=>lib.reviewExclusionRules(source,row);
  assert.deepEqual(rules(file),['한글/Team/A.md','한글/Team/','한글/']);
  assert.deepEqual(rules({kind:'folder',path:'Docs/Team'}),['Team/']);
  for (const row of [{...file,group:'Recovery'},{...file,outgoing:{renamedFrom:'Another'}},
    {...file,incoming:{proposedPath:'New'}},{path:'Else/One.md'},{path:'Docs/A.md\nB.md'},
    {path:'Docs/.other/A.md'},{path:'Docs/../Other.md'},{path:'Docs'}])
    assert.deepEqual(rules(row),[]);
});

test('compiled preview and actual exclusion checks agree for Windows case and decomposed names',()=>{
  const config={source:'Docs',excludedPaths:'한글/\nAlpha.md\nDir/Child/'};
  const matches=lib.exclusionPreviewMatcher(config.source,config.excludedPaths);
  for(const value of ['Docs/한글/A.md'.normalize('NFD'),'docs/한글','Docs/한글X/A.md','Docs/ALPHA.md',
    'Docs/Alpha.md/','Docs/Dir/Child/','Docs/Dir/Child','Docs/Dir/Child/A.md','Docs/Dir/Child2','Other/Alpha.md'])
    assert.equal(matches(value),lib.isSyncExcluded(config,value),value);
});
