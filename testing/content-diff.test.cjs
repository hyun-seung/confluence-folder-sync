const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const {fixtureConfig} = require('./fixtures.cjs');
const lib = new Function('require','module',readFileSync(join(__dirname,'../main.js'),'utf8')+
  '\nreturn {textDiffModel,contentDiffPlan,translate,validatedConfig,publicationTarget};')(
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
