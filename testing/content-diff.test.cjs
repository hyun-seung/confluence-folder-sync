const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {fixtureConfig} = require('./fixtures.cjs');
const lib = new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+
  '\nreturn {changeKind,recoveryBatchSummary,syncRecoverySummary,textDiffModel,contentDiffPlan,translate,validatedConfig,publicationTarget};')(
  ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const file='Docs/00. 전체/00. 목록.md', path='Docs/01. 서비스/개요.md';
const local='../00. 전체/00. 목록.md', origin='https://example.atlassian.net';
const remote=origin+'/wiki/pages/viewpage.action?pageId=501';
const line=(url,label='목록')=>'- ['+label+'](<'+url+'>) — 설명';
function fixture() {
  const pages={['file:'+file]:{id:'501'},'file:Docs/Other.md':{id:'502'}};
  const profile={pages}, profiles={[lib.publicationTarget(lib.validatedConfig(fixtureConfig))]:profile};
  const plugin={data:{settings:fixtureConfig,profiles},app:{vault:{getFileByPath:path=>({path})},
    metadataCache:{getFirstLinkpathDest:()=>({path:file})}}};
  return {plugin,path,pages};
}
function read(a,b,document=fixture()) {
  const model=lib.textDiffModel(a,b),copy=structuredClone(model);
  const plan=lib.contentDiffPlan(model,a,b,{document},(...args)=>lib.translate('ko',...args));
  assert.deepEqual(model,copy);
  return [...(plan?.rows.values()??[])];
}
test('same-page Markdown, encoded paths, wiki aliases and native page URLs use the saved path and ID',()=>{
  for(const url of [remote,origin+'/wiki/spaces/DOC/pages/501/Title']) {
    for (const text of [line(local),line(encodeURI(local)),'- [[00. 목록|목록]] — 설명']) {
      const [row]=read(text,line(url));
      assert.equal(row?.kind,'same',text);
      assert.equal(row.same,1);
    }
  }
  assert.equal(read(line(local)+' '+line(local),line(remote)+' '+line(remote))[0]?.same,2);
});
test('unknown, removed, pending, moved and ambiguous mappings never hide a link',()=>{
  for (const mutate of [f=>delete f.pages['file:'+file],f=>f.pages['file:'+file].pending=true,
    f=>f.pages['file:'+file].renamedFrom='old', f=>f.plugin.app.vault.getFileByPath=()=>null,
    f=>f.pages['file:Docs/Duplicate.md']={id:'501'},f=>f.plugin.data.profiles={}]) {
    const f=fixture(); mutate(f);
    assert.equal(read(line(local),line(remote),f)[0]?.targets[0].label,'unknown');
  }
});
test('fragments, hosts, unverified query strings and changed IDs are significant',()=>{
  for(const url of [remote+'#Topic',remote+'0',remote.replace('501','502')])
    assert.equal(read(line(local),line(url))[0].targets[0].label,'target');
  for (const url of [remote+'&pageId=501',remote.replace('example','other'),remote+'?a=1',remote.replace('https:','http:')])
    assert.equal(read(line(local),line(url))[0].targets[0].label,'unknown');
  assert.equal(read(line(local+'#Topic'),line(remote+'#Topic'))[0].kind,'same');
});
test('link labels and nearby words stay visible and long addresses leave word highlights',()=>{
  const [row]=read(line(local),line(remote,'다른 목록')+' 새 설명');
  assert.equal(row.kind,'text');
  assert.match(row.right.text,/다른 목록/);
  assert.ok(row.right.parts.some(part=>part.changed && part.text.includes('새')));
  assert.ok(!row.right.text.includes('https'));
  assert.equal(read(line(local)+' '+line(local),line(remote)+' '+line(remote+'0'))[0].targets[0].label,'target');
});
test('literal link examples, frontmatter, unsafe syntax and huge inputs do not fold',()=>{
  for(const wrap of [x=>'~~~\n'+x+'\n~~~',x=>'    '+x,x=>'`'+x+'`',x=>'---\n'+x+'\n---',
    x=>x.replace('[','\\['),x=>x+'x'.repeat(2600),x=>x+'x'.repeat(250000)])
    assert.ok(!read(wrap(line(local)),wrap(line(remote))).some(row=>row.kind==='same'));
});
test('table cells, literal code, whitespace, basic bold syntax and image names have independent displays',()=>{
  const table='| name | cost |\n| --- | --- |\n';
  assert.deepEqual(read(table+'| A | 10 |',table+'| A | 20 |')[0].right,[' A ',' 20 ']);
  assert.equal(read('~~~\n10\n~~~','~~~\n20\n~~~')[0].kind,'code');
  assert.equal(read('one  two','one two')[0].kind,'spacing');
  assert.equal(read('**중요**','__중요__')[0].kind,'format');
  assert.equal(read('![A](test.png)','![A](https://example.invalid/b.png)')[0].targets[0].label,'image');
});
test('new links show the document name and uncertain destinations stay visible',()=>{
  const [added]=read('Intro','Intro\n'+line(remote));
  assert.equal(added.right.text,'- [목록] → 00. 전체/00. 목록.md — 설명');
  const [removed]=read(line(remote+'0'),'');
  assert.match(removed.left.text,/페이지 5010/);
  const f=fixture();
  f.plugin.app.metadataCache.getFirstLinkpathDest=()=>({path:'Docs/Other.md'});
  assert.equal(read(line(local),line(remote),f)[0].targets[0].label,'unknown');
});
test('a connection without a usable profile cannot claim equivalence',()=>{
  const f=fixture();
  f.plugin.data.settings={...fixtureConfig,folderUrl:'https://another.atlassian.net/wiki/spaces/DOC/folder/100'};
  assert.equal(read(line(local),line(remote),f)[0].targets[0].label,'unknown');
  const model=lib.textDiffModel(line(local),line(remote));
  assert.equal(lib.contentDiffPlan(model,line(local),line(remote),{},String),null);
});
test('table comparisons preserve the column meaning and fall back for changed schemas',()=>{
  const header='key | status | owner\n--- | --- | ---\n';
  const old=header+'task | draft | ops';
  const next=old.replace('draft','open');
  assert.deepEqual(read(old,next)[0].headers,['key','status','owner']);
  assert.equal(read(old,next.replace('status','priority')).length,0);
  const escaped=header+'task | draft | a\\|b';
  assert.equal(read(escaped,escaped.replace('draft','open')).length,0);
  assert.equal(read(old,next.replace(' | ops','')).length,0);
});
test('recovery descriptions distinguish name, location, replacement and unverified ownership',()=>{
  const row={group:'Recovery',recovery:{selectable:true,mode:'same-id',from:'A/Old.md',to:'A/New.md',oldId:'42',id:'42'}};
  const summary=()=>lib.syncRecoverySummary((key,values)=>lib.translate('ko',key,values),row.recovery);
  assert.equal(lib.changeKind(row)[1],'Renamed');
  assert.match(summary(),/이전 경로  A\/Old.md\n새 경로  A\/New.md/);
  assert.equal(summary().split('42').length,2);
  row.recovery.to='B/Old.md';assert.equal(lib.changeKind(row)[1],'Moved');
  row.recovery.to='B/New.md';assert.equal(lib.changeKind(row)[1],'Moved and renamed');
  Object.assign(row.recovery,{mode:'replace-id',id:'43'});
  assert.equal(lib.changeKind(row)[1],'Replace document connection');
  assert.match(summary(),/42 → 43/);
  Object.assign(row.recovery,{mode:'unavailable',id:'42',selectable:false});
  assert.equal(lib.changeKind(row)[0],'?');
  assert.ok(!summary().includes('ID 유지'));
});
test('batch confirmation separates overlapping counts and retains both identities and all destinations',()=>{
  const rows=[
    {mode:'same-id',id:'41',oldId:'41',from:'Docs/A.md',to:'Docs/B.md',localEdits:true},
    {mode:'replace-id',id:'45',oldId:'42',from:'Docs/C.md',to:'Docs/D.md',contentReviewRequired:true},
    {mode:'same-id',kind:'folder',id:'43',oldId:'43',from:'Docs/Folder',to:'Docs/Folder'}
  ];
  const summary=lib.recoveryBatchSummary((key,values)=>lib.translate('ko',key,values),rows);
  assert.ok(summary.startsWith('선택 3개 · 경로 변경 2개 · ID 변경 1개\nPC 수정 보존 1개 · 본문 별도 검토 1개'));
  assert.match(summary,/42 → 45/);
  for (const r of rows) assert.ok(summary.includes(r.from) && summary.includes(r.to));
});

test('a missing body contributes no phantom line in either direction and real blank lines survive',()=>{
  assert.deepEqual(lib.textDiffModel('','').blocks,[]);
  for(const body of ['한 줄','First\r\nSecond','First\n','\n']) {
    const lines=body.split(/\r?\n/).map((text,i)=>({text,number:i+1}));
    const add=lib.textDiffModel('',body), remove=lib.textDiffModel(body,'');
    assert.equal(add.changes,1); assert.equal(remove.changes,1);
    assert.deepEqual(add.blocks[0].left,[]); assert.deepEqual(remove.blocks[0].right,[]);
    assert.deepEqual(add.blocks[0].right,lines); assert.deepEqual(remove.blocks[0].left,lines);
  }
});
