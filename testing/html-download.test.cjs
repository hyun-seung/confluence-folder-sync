const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture,remote}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
  fromStorage=async (body,url,links,web,records)=>{
    if(body==='<p>Independent</p>') return 'Independent';
    const item=records.find(r=>body.includes(r.title)),link=links.get(item.title);
    if (link) link.used=true;
    return '[Open](<'+(link?.path??htmlReferenceUrl(url,item))+'>)\\n';
  };
  return {AutomaticSync,downloadScheduleScope,loadPluginData,freshUnknown,syncDownloadOnly,offlineHtmlGuides,openOfflineHtml,prepareLatestImport,applyLatestImport,digest,preparedNotes,Publisher};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const guide='Docs/Guide.md',html='Docs/reader.html',key='file:'+guide;
const bytes=text=>new TextEncoder().encode(text).buffer;
async function example() {
  const f=fixture(),{app,client,profile,config,vault,save}=f;
  config.downloadHtml=true;
  vault.createBinary=(path,data)=>vault.create(path,new TextDecoder().decode(data));
  const files=[];
  f.files=files;
  f.downloads=0;
  client.attachments=async()=>structuredClone(files);
  client.downloadAttachment=async(id,file)=>{
    f.downloads++;assert.equal(id,'201');assert.equal(file.id,files.at(-1).id);
    return bytes(f.content);
  };
  f.update=async text=>{
    f.content=text;
    const hash=await lib.digest(text),title='cfs-'+hash.slice(0,24)+'-reader.html';
    files.push({id:'att'+(910+files.length),title,comment:hash,fileSize:bytes(text).byteLength,version:{number:1}});
    remote(f,'201','page','Guide','100','<ri:attachment ri:filename="'+title+'" />');
    client.records.get('201').version.number=files.length;
  };
  f.plan=()=>lib.prepareLatestImport(app,client,profile);
  f.apply=plan=>lib.applyLatestImport(app,client,profile,save,plan,undefined,{backupOptions:{contentBackup:false}});
  f.pull=async()=>{
    const plan=await f.plan();
    assert.deepEqual(plan.incomingKeys,['page:201'],JSON.stringify(plan.review.rows.map(r=>[r.reason,r.group,r.incoming.status])));
    const result=await f.apply(plan);
    assert.equal(result.remaining,0,JSON.stringify(result.review.rows.map(r=>[r.reason,r.group])));
  };
  await f.update('<html>한글</html>');
  return f;
}
test('latest import downloads only referenced HTML, keeps a stable relative link and skips unchanged bytes',async()=>{
  const f=await example();
  await f.pull();
  assert.equal(f.bodies.get(html),f.content);
  assert.match(f.bodies.get(guide),/\(<reader.html>\)/);
  assert.deepEqual((await f.plan()).incomingKeys,[]);
  await f.update('<html>second</html>');
  await f.pull();
  assert.equal(f.bodies.get(html),f.content);
  assert.equal(f.bodies.size,2);
  assert.equal(f.downloads,2);
  assert.equal(f.profile.pages[key].htmlBindings[html].id,'911');
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});
test('web-only guide migrates in place when enabled, disabling keeps the downloaded file',async()=>{
  const f=await example();
  f.config.downloadHtml=false;
  await f.pull();
  assert.match(f.bodies.get(guide),/#cfs-html/);
  assert.equal(f.downloads,0);
  f.config.downloadHtml=true;
  await f.pull();
  f.config.downloadHtml=false;
  assert.equal(f.bodies.get(html),f.content);
  assert.deepEqual((await f.plan()).incomingKeys,[]);
});
test('unowned files, local edits, corrupt downloads and stale approvals cannot overwrite data',async()=>{
  for (const mode of ['occupied','edited','corrupt','offline','settings','late','metadata']) {
    const f=await example();
    if(mode==='occupied')f.bodies.set(html,'user');
    if(mode==='edited'){await f.pull();f.bodies.set(html,'user');await f.update('<html>new</html>');}
    if(mode==='metadata')f.files[0].comment=null;
    const plan=await f.plan();
    if(mode==='corrupt')f.client.downloadAttachment=async()=>bytes('no');
    if(mode==='offline')f.client.downloadAttachment=async()=>{throw Error('offline');};
    if(mode==='settings')f.config.downloadHtml=false;
    if(mode==='late')f.bodies.set(html,'user');
    const before=[...f.bodies];
    if(['occupied','edited','metadata'].includes(mode))assert.equal(plan.attention,1,mode);
    else await assert.rejects(f.apply(plan));
    assert.deepEqual([...f.bodies],before);
  }
});
test('lost binary create response resumes from durable intent without downloading again',async()=>{
  const f=await example(),create=f.vault.createBinary;
  f.vault.createBinary=async(...args)=>{await create(...args);throw Error('response lost');};
  await assert.rejects(f.pull(),/response lost/);
  f.profile.pages=structuredClone(f.disk.profiles[Object.keys(f.disk.profiles)[0]].pages);
  assert.ok(f.profile.pages[key].htmlDownload);
  await f.pull();
  assert.equal(f.downloads,1);
  assert.equal(f.profile.pages[key].htmlDownload,undefined);
});
test('two guides cannot claim the same normalized destination',async()=>{
  const f=await example();
  remote(f,'202','page','Another','100',f.client.records.get('201').body.storage.value);
  const plan=await f.plan();
  assert.deepEqual(plan.incomingKeys,[]);
  assert.equal(plan.attention,2);
  assert.ok(plan.review.rows.every(row=>row.incoming.htmlIssue==='occupied'));
  assert.equal(f.downloads,0);
});
test('lost HTML update response keeps the journal, rechecks local bytes and resumes without retransmission',async()=>{
  const f=await example();
  await f.pull();
  await f.update('<html>updated</html>');
  const process=f.vault.process;
  f.vault.process=async(file,fn)=>{
    await process(file,fn);
    if(file.path===html) throw Error('lost update');
  };
  await assert.rejects(f.pull(),/lost update/);
  f.vault.process=process;
  f.profile.pages=structuredClone(f.disk.profiles[Object.keys(f.disk.profiles)[0]].pages);
  const copy=f.bodies.get(html);
  f.bodies.set(html,'local edit');
  assert.equal((await f.plan()).attention,1);
  f.bodies.set(html,copy);
  await f.pull();
  assert.equal(f.downloads,2);
  assert.match(f.bodies.get(guide),/\(<reader.html>\)/);
});
test('a late edit to an existing HTML file survives the final write boundary',async()=>{
  const f=await example();
  await f.pull();
  await f.update('<html>next</html>');
  const process=f.vault.process;
  f.vault.process=async(file,fn)=>{
    if(file.path===html)f.bodies.set(html,'my copy');
    await process(file,fn);
  };
  await assert.rejects(f.pull(),/HTML/);
  assert.equal(f.bodies.get(html),'my copy');
  assert.equal((await f.plan()).attention,1);
});
test('reader edits the HTML, republishes once to the same page and keeps the confirmed download binding',async()=>{
  const f=await example();
  await f.pull();
  f.bodies.set(html,'<html>edited here</html>');
  f.client.upload=async(id,asset)=>{
    assert.equal(id,'201');
    f.files.push({id:'att999',title:asset.name,comment:asset.hash,fileSize:asset.data.byteLength,version:{number:1}});
  };
  const publish=async()=>{
    const tree=await lib.preparedNotes(f.app,f.config,undefined,undefined,f.profile);
    const catalog=await f.client.catalog(),publisher=new lib.Publisher(f.client,f.app,f.profile,f.save);
    await publisher.plan(tree,catalog);
    return publisher.publish(tree,catalog);
  };
  assert.equal(await publish(),1);
  assert.equal(await publish(),0);
  assert.equal(f.files.length,2);
  assert.equal(f.profile.pages[key].htmlBindings[html].id,'999');
  assert.equal(f.client.stats.creates,0);
  assert.equal(f.downloads,1);
});

test('open HTML uses the downloaded local file only on request and rejects stale guides, files or connections', async () => {
  const f = await example(), opened = [];
  f.app.workspace.openLinkText = (...args) => opened.push(args);
  assert.deepEqual(lib.offlineHtmlGuides(f.plugin), []);
  await f.pull();
  assert.deepEqual(opened, []);
  assert.deepEqual(lib.offlineHtmlGuides(f.plugin), [guide]);
  const open = (check = () => {}) => lib.openOfflineHtml(f.plugin, guide, check);
  await open();
  assert.deepEqual(opened, [[html, '', false]]);
  f.app.openWithDefaultApp = path => opened.push([path]);
  await open();
  assert.deepEqual(opened.pop(), [html]);
  const original = f.bodies.get(guide);
  f.bodies.set(guide, '[Link](https://example.com/reader.html)');
  await assert.rejects(open());
  f.bodies.set(guide, original);
  f.bodies.set(html, 'Local edit');
  await assert.rejects(open());
  assert.equal(f.bodies.get(html), 'Local edit');
  f.bodies.set(html, f.content);
  let step = 0;
  await assert.rejects(open(() => { if (++step === 2) throw Error('changed'); }), /changed/);
  f.profile.pages[key].htmlDownload = {};
  assert.deepEqual(lib.offlineHtmlGuides(f.plugin), []);
  await assert.rejects(open());
  assert.equal(opened.length, 1);
  assert.equal(f.downloads, 1);
});

test('manual open stops if the guide changes while checking the HTML file',async()=>{
  const f=await example();
  await f.pull();
  const read=f.vault.readBinary;
  let opened=false;
  f.app.openWithDefaultApp=()=>{opened=true;};
  f.vault.readBinary=async file=>{
    const bytes=await read(file);
    f.bodies.set(guide,'[Other](<other.html>)');
    return bytes;
  };
  await assert.rejects(lib.openOfflineHtml(f.plugin,guide,()=>{}),error=>error.htmlIssue==='changed');
  assert.equal(opened,false);
});

test('automatic HTML binding reuses its fresh preparation and checks the remote again after journaling',async()=>{
  const f=await example();
  const calls=[],page=f.client.page,attachments=f.client.attachments;
  for (const [name,method] of [['page',page],['attachments',attachments]]) {
    f.client[name]=async(...args)=>{
      const entry=f.profile.pages[key];
      if(entry?.htmlDownload && f.bodies.has(html))calls.push(name+(entry.htmlLinkRepair?'-final':''));
      return method(...args);
    };
  }
  await f.pull();
  assert.deepEqual(calls,['attachments','page','attachments','page-final','attachments-final']);
});

test('scheduled HTML refresh accepts verified completed bindings only and keeps local edits',async()=>{
  const f=await example();
  f.config.downloadOnly=true;
  f.client.readOnly=true;
  const plugin={app:f.app,data:{settings:f.config},recordBackup:async()=>{}};
  const pull=()=>lib.syncDownloadOnly(plugin,f,{check:()=>{},automatic:true,record:true});
  await pull();
  assert.equal(f.bodies.get(html),f.content);
  const entry=f.profile.pages[key],binding=entry.htmlBindings[html];
  for(const edit of [{unexpected:true},{version:3},{downloaded:false},{size:0},{hash:'0'.repeat(64)}]){
    entry.htmlBindings[html]={...binding,...edit};
    await assert.rejects(pull);
  }
  entry.htmlBindings[html]=binding;
  entry.unknownPending=true;
  await assert.rejects(pull);
  delete entry.unknownPending;
  await f.update('<html>Updated</html>');
  await pull();
  assert.equal(f.bodies.get(html),f.content);
  await pull();
  assert.equal(f.downloads,2);
  f.bodies.set(html,'local edits');
  await f.update('<html>Next</html>');
  await pull();
  assert.equal(f.bodies.get(html),'local edits');
  assert.deepEqual(f.client.stats,{creates:0,updates:0,uploads:0});
});

async function scheduledExample(){
  const f=await example();
  Object.assign(f.config,{downloadOnly:true,allowPublish:false});
  f.client.readOnly=true;
  const options={downloadOnly:true,downloadHtml:true,allowPublish:false};
  Object.assign(f.data.settings,options);
  Object.assign(f.data.connections.default.settings,options);
  f.data.connectionSchema=1;
  Object.assign(f.data,lib.loadPluginData(f.data));
  f.data.downloadSchedule={minutes:5,scope:lib.downloadScheduleScope(f.plugin)};
  f.app.secretStorage={getSecret:()=> 'synthetic'};
  f.plugin.recordBackup=async()=>{};
  f.plugin.t=key=>key;
  f.opened=[];
  f.app.openWithDefaultApp=f.app.workspace.openLinkText=(...args)=>f.opened.push(args);
  f.pullAuto=()=>lib.syncDownloadOnly(f.plugin,f,{check:()=>{},automatic:true,record:true});
  return f;
}

test('AutomaticSync reloads a scheduled reader, refreshes the same bookmark and skips unchanged copies',async()=>{
  const f=await scheduledExample(),target=Object.keys(f.data.profiles)[0];
  const remoteWrites=[];
  for(const method of ['create','update','upload','trash','writeFolderName']){
    f.client[method]=async()=>{remoteWrites.push(method);throw Error('read only');};
  }
  const run=async()=>{
    let result;
    f.plugin.withConnection=async(fn,options)=>{
      assert.equal(options.readOnly,true);
      result=await fn(f);
      return result;
    };
    const timers={setTimeout:()=>1,setInterval:(fn,ms)=>{assert.equal(ms,300000);return 2;},clearInterval(){},clearTimeout(){}};
    const auto=new lib.AutomaticSync(f.plugin,timers);
    auto.configure();
    assert.equal(auto.interval,2);
    await auto.run();
    auto.dispose();
    assert.equal(result?.remaining,0,f.plugin.automaticStatus);
    return result.imported;
  };
  const reload=()=>{
    const restored=lib.loadPluginData(JSON.parse(JSON.stringify(f.disk)));
    Object.assign(f.data,restored);
    f.profile=f.data.profiles[target];
  };
  assert.equal(await run(),1);
  const link=()=>f.bodies.get(guide).match(/\]\(<([^>]+)>\)/)?.[1];
  assert.equal(link(),'reader.html');
  assert.throws(()=>lib.freshUnknown(f.profile),/unknown or external/);
  reload();
  assert.equal(await run(),0);
  assert.equal(f.downloads,1);
  await f.update('<html>second</html>');
  assert.equal(await run(),1);
  assert.equal(link(),'reader.html');
  assert.equal(f.bodies.get(html),f.content);
  assert.deepEqual(Object.keys(f.profile.pages[key].htmlBindings),[html]);
  assert.equal(f.profile.pages[key].htmlBindings[html].id,'911');
  reload();
  const files=[...f.bodies];
  assert.equal(await run(),0);
  assert.deepEqual([...f.bodies],files);
  assert.equal(f.downloads,2);
  assert.deepEqual(f.opened,[]);
  assert.deepEqual(remoteWrites,[]);
});

test('scheduled HTML checks reject corrupt inventories, competing owners and unfinished records before transfers',async()=>{
  const f=await scheduledExample();
  await f.pullAuto();
  const baseline=structuredClone(f.profile.pages[key]);
  const files=[...f.bodies];
  for(const edit of [
    e=>e.htmlDownload={},e=>e.htmlLinkRepair={},e=>e.workingImport={},e=>e.pending={},
    e=>e.htmlBindings=null,e=>e.htmlBindings[html].id='888',
    e=>e.htmlBindings['Docs/other.html']=e.htmlBindings[html],
    e=>e.htmlBindings={'Docs/other.html':e.htmlBindings[html]},
    e=>e.remoteAttachments=[],e=>e.remoteAttachments[0].size++,
    e=>e.importImages[0].comment='0'.repeat(64),e=>e.importImages.push({...e.importImages[0],id:'222'}),
    e=>e.remoteAttachments.push({...e.remoteAttachments[0],title:'different'}),
    e=>e.sourceHash=null,e=>e.migratedInputHash=null
  ]){
    const entry=f.profile.pages[key]=structuredClone(baseline);
    edit(entry);
    const before=structuredClone(entry);
    await assert.rejects(f.pullAuto,String(edit));
    assert.deepEqual(entry,before);
  }
  f.profile.pages[key]=baseline;
  const owners=f.config.workingOwners;
  f.config.workingOwners=()=>[{target:'other',path:key}];
  await assert.rejects(f.pullAuto,/owns/);
  f.config.workingOwners=owners;
  f.config.localPathConnections=path=>path===html?[{id:'other'}]:[];
  await assert.rejects(f.pullAuto,/owns/);
  assert.equal(f.downloads,1);
  assert.deepEqual([...f.bodies],files);
});
test('unsaved guide edits and unexpected remote file versions hold scheduled HTML replacement',async()=>{
  for(const kind of ['editor','html-editor','version','digest']){
    const f=await scheduledExample();
    await f.pullAuto();
    const before=[...f.bodies],prior=structuredClone(f.profile.pages);
    await f.update('<html>new</html>');
    if(kind==='editor')f.app.workspace.getLeavesOfType=()=>[{view:{file:f.vault.getFileByPath(guide),editor:{getValue:()=> 'draft'}}}];
    if(kind==='html-editor')f.app.workspace.getLeavesOfType=()=>[{view:{file:f.vault.getFileByPath(html),editor:{getValue:()=> 'unsaved HTML'}}}];
    if(kind==='version')f.files.at(-1).version.number++;
    if(kind==='digest')f.files.at(-1).comment='0'.repeat(64);
    const result=await f.pullAuto();
    assert.ok(result.remaining,kind);
    assert.deepEqual([...f.bodies],before);
    assert.deepEqual(f.profile.pages,prior);
    assert.equal(f.downloads,1);
    assert.deepEqual(f.opened,[]);
  }
});

test('an excluded or edited offline guide does not prevent independent scheduled downloads',async()=>{
  for(const mode of ['excluded','edited']){
    const f=await scheduledExample();
    await f.pullAuto();
    await f.update('<html>latest</html>');
    remote(f,'202','page','Independent','100','<p>Independent</p>');
    const attachments=f.client.attachments;
    f.client.attachments=async id=>id==='202'?[]:attachments(id);
    if(mode==='excluded'){
      f.config.excludedPaths='Guide.md';
      f.data.settings.excludedPaths='Guide.md';
      f.data.downloadSchedule.scope=lib.downloadScheduleScope(f.plugin);
    }else f.bodies.set(html,'local draft');
    const before=[f.bodies.get(guide),f.bodies.get(html)];
    const result=await f.pullAuto();
    assert.equal(result.imported,1);
    assert.match(f.bodies.get('Docs/Independent.md'),/Independent/);
    assert.deepEqual([f.bodies.get(guide),f.bodies.get(html)],before);
    assert.equal(f.downloads,1);
    assert.equal(result.remaining,mode==='edited'?1:0);
  }
});
