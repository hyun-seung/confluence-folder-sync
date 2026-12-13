const {test} = require('node:test'), assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const {fixture,remote,own} = require('./local-paths-fixture.cjs');
const lib = new Function('require','module',readFileSync('main.js','utf8')+
  '\nfromStorage=async body=>body.replace(/<[^>]+>/g, "")+"\\n";return {reviewWorkingFolder,reviewMappingOwners,freshClient};')(
  ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
function indexed(f) {
  f.vault.getAllLoadedFiles=()=>[...f.dirs].map(path=>f.vault.getFolderByPath(path));
  f.config.workingOwners.reviewSnapshot=()=>lib.reviewMappingOwners(()=>f.data.profiles,f.config);
  return f;
}
test('one review indexes all page owners and visible folders with bounded complete scans',async()=>{
  const f=indexed(fixture(['Docs','Docs/Folder']));remote(f,'301','folder','Folder');
  for(let i=0;i<300;i++)await own(f,`Docs/Folder/Page ${i}.md`,String(1000+i),'Base\n','301');
  let pages=0,folders=0;f.profile.pages=new Proxy(f.profile.pages,{ownKeys(target){pages++;return Reflect.ownKeys(target);}});
  const list=f.vault.getAllLoadedFiles;f.vault.getAllLoadedFiles=()=>{folders++;return list();};
  const phases=new Set();f.client.reviewProgress=event=>phases.add(event.phase);
  const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
  assert.equal(review.rows.length,300);assert.ok(review.rows.every(row=>row.status==='Unchanged'));
  assert.equal(folders,2);assert.ok(pages<=10,`complete mapping scans: ${pages}`);
  for(const phase of ['localRead','pageContent','attachmentMetadata','conversion'])assert.ok(phases.has(phase),phase);
});
test('duplicate owners and folded folder collisions remain conflicts',async()=>{
  for(const kind of ['owner','case','unicode']) {
    const name=kind==='unicode'?'é':'Folder';const f=indexed(fixture(['Docs',`Docs/${name}`]));
    remote(f,'301','folder',name);await own(f,`Docs/${name}/Page.md`,'501','Base\n','301');
    if(kind==='owner')f.profile.pages['file:Docs/Other.md']={...f.profile.pages[`file:Docs/${name}/Page.md`]};
    else f.dirs.add('Docs/'+(kind==='case'?'folder':'e\u0301'));
    const review=await lib.reviewWorkingFolder(f.app,f.client,f.profile);
    assert.equal(review.rows[0].status,'Conflict',kind);
  }
});
test('ownership or baseline changes during a review invalidate the entire snapshot',async()=>{
  for(const kind of ['own','peer','baseline']) {
    const f=indexed(fixture());await own(f,'Docs/Page.md','501');const attachments=f.client.attachments;
    f.client.attachments=async id=>{
      if(kind==='own')f.profile.pages['file:Docs/Late.md']={id:'501'};
      if(kind==='peer')f.data.profiles[JSON.stringify([f.config.origin,'999','Other'])]={pages:{'file:Other/Page.md':{id:'501'}}};
      if(kind==='baseline')f.profile.pages['file:Docs/Page.md'].sourceHash='changed';
      return attachments(id);
    };
    await assert.rejects(lib.reviewWorkingFolder(f.app,f.client,f.profile),/changed during review/);
  }
});
test('folder changes during the final awaited folder review invalidate the result',async()=>{
  const f=indexed(fixture(['Docs','Docs/Folder']));remote(f,'301','folder','Folder');await own(f,'Docs/Folder/Page.md','501','Base\n','301');
  let finishedPages=false;f.client.reviewProgress=event=>{if(event.phase==='incoming'&&event.done===1)finishedPages=true;};
  const owners=f.config.folderOwners;f.config.folderOwners=id=>{if(finishedPages)f.dirs.add('Docs/Late');return owners(id);};
  await assert.rejects(lib.reviewWorkingFolder(f.app,f.client,f.profile),/changed during review/);
  assert.ok(f.dirs.has('Docs/Late'));
});
test('projected fresh clients do not inherit the original ownership snapshot',()=>{
  const f=indexed(fixture());f.profile.pages['file:Docs/Page.md']={id:'501'};
  const projected=lib.freshClient(f.client,'Fresh',{},'old');
  assert.equal(projected.config.workingOwners.reviewSnapshot,undefined);
  assert.deepEqual(projected.config.workingOwners('501'),[]);
});
