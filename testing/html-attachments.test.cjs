const {test}=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const {fixture}=require('./local-paths-fixture.cjs');
const lib=new Function('require','module',readFileSync('main.js','utf8')+`
 // Stub DOM rendering only. roundtrip-scenario covers real XML and Markdown conversion.
 fromStorage=async (body,url,links)=>{
   for(const [name,link] of links) link.used=body.includes('ri:filename="'+name+'"');
   return body.replace(/<[^>]+>/g,'')+'\\n';
 };
 return {prepareHtmlBinding,applyHtmlBinding,publicationInputHash,htmlReferenceUrl,loadConnections,Publisher,preparedNotes,reviewWorkingFolder,digest,attachmentInventory,publicationReview,publishedHtmlLinks};
`)(()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}});
const path='Docs/Guide.md',html='Docs/reader.html',key='file:'+path;
async function setup(writer=lib){
  const f=fixture(['Docs'],{[path]:'[Open](reader.html)\n',[html]:'<button>1</button>'});
  const {app,client,profile,save}=f;
  const publish=async()=>{
    const tree=await writer.preparedNotes(app,client.config,undefined,undefined,profile);
    const catalog=await client.catalog(),publisher=new writer.Publisher(client,app,profile,save);
    await publisher.plan(tree,catalog);
    return publisher.publish(tree,catalog);
  };
  const review=async()=> (await lib.reviewWorkingFolder(app,client,profile)).rows.find(row=>row.path===path);
  assert.equal(await publish(),1);
  const entry=profile.pages[key],page=client.records.get(entry.id),files=await client.attachments(entry.id);
  return {...f,publish,review,entry,page,files,upgrade:()=>{writer=lib;}};
}
async function second(f){
  f.bodies.set(html,'<button>2</button>');
  const upload=f.client.upload;
  f.client.upload=async(...args)=>{await upload(...args);f.files.at(-1).id='att101';};
  return f.publish();
}
test('second HTML upload stores canonical inventory even with descending attachment IDs',async()=>{
  const f=await setup();
  assert.equal(await second(f),1);
  assert.deepEqual(f.entry.remoteAttachments,lib.attachmentInventory(f.files));
  assert.equal((await f.review()).status,'Unchanged');
});
test('legacy unsorted inventory is unchanged but real attachment differences are detected',async()=>{
  const f=await setup();await second(f);
  f.entry.remoteAttachments=lib.attachmentInventory(f.files).reverse();
  const saved=structuredClone(f.entry);
  assert.equal((await f.review()).status,'Unchanged');
  assert.deepEqual(f.entry,saved);
  const original=structuredClone(f.files);
  for (const mutate of [a=>a.pop(),a=>a.push({...a[0],id:'att123',title:'other'}),a=>a[0].title+='x',
    a=>a[0].version.number++,a=>a[0].fileSize++,a=>a[0].id='att987']){
    f.files.splice(0,f.files.length,...structuredClone(original));mutate(f.files);
    const row=await f.review();
    assert.ok(row.status==='Remote changes' || row.status==='Conflict' && row.reason.includes('HTML'),row.reason);
  }
});
test('imported storage with a verified version-at-save does not need an equivalent PUT',async()=>{
  const f=await setup();
  f.page.body.storage.value=f.page.body.storage.value.replace(' />',' ri:version-at-save="1" />');
  f.entry.bodyHash=await lib.digest(f.page.body.storage.value);
  delete f.entry.outputHash;delete f.entry.inputHash;
  f.entry.workingCopy=true;
  let puts=0;
  f.client.update=async()=>{puts++;return structuredClone(f.page);};
  const tree=await lib.preparedNotes(f.app,f.client.config,undefined,undefined,f.profile);
  const review=await lib.publicationReview(f.app,f.client,f.profile,tree,await f.client.catalog());
  assert.equal(review.rows[0].status,'Unchanged');
  assert.equal(await f.publish(),0);
  assert.equal(puts,0);
  assert.equal(f.entry.pending,undefined);
});

test('lost PUT and lost attachment responses recover without duplicating versions or bytes',async()=>{
  for (const method of ['update','upload']) {
    const f=await setup(),send=f.client[method];
    f.client[method]=async(...args)=>{
      const result=await send(...args);
      if (method==='upload') f.files.at(-1).id='att101';
      throw Error('response lost');
    };
    await assert.rejects(second(f),/response lost/);
    assert.ok(f.entry.pending || f.entry.uploadIntents);
    f.client[method]=send;
    const restored=f.profile.pages[key]=structuredClone(f.entry);
    await f.publish();
    assert.equal(f.client.stats.uploads,2);
    assert.equal(f.client.stats.updates,2);
    assert.equal(restored.pending,undefined);
    assert.equal(restored.uploadIntents,undefined);
    assert.deepEqual(restored.remoteAttachments,lib.attachmentInventory(f.files));
    assert.equal((await f.review()).status,'Unchanged');
  }
});

test('unfinished upload followed by local revert merges the uploaded inventory in ID order',async()=>{
  const f=await setup();
  const update=f.client.update;
  f.client.update=async()=>{throw Error('no response');};
  await assert.rejects(second(f),/no response/);
  f.client.update=update;
  f.bodies.set(html,'<button>1</button>');
  assert.equal(await f.publish(),0);
  assert.deepEqual(f.entry.remoteAttachments,lib.attachmentInventory(f.files));
  assert.equal(f.entry.pending,undefined);
  assert.equal(f.client.stats.uploads,2);
  assert.equal(f.client.stats.updates,1);
});

test('verified no-op response needs live storage, attachment and version evidence',async()=>{
  for (const change of ['none','version','body','attachment','identity','uncertain','intent','foreign-message']){
    const f=await setup();
    f.page.body.storage.value=f.page.body.storage.value.replace(' />',' ri:version-at-save="1" />');
    f.entry.bodyHash=await lib.digest(f.page.body.storage.value);
    // The previous output was different, so this is not the post-import shortcut.
    f.entry.outputHash=await lib.digest('previous output');
    if(change==='intent')f.bodies.set(path,'[Other text](reader.html)');
    f.client.update=async()=>{
      if(change==='uncertain')throw Error('timeout');
      const result=structuredClone(f.page);
      if(change==='version')f.page.version.number++;
      if(change==='body')f.page.body.storage.value+='<p>independent edit</p>';
      if(change==='attachment')f.files[0].version.number++;
      if(change==='identity')result.id='200';
      if(change==='foreign-message'){
        f.page.version={number:f.page.version.number+1,message:'Someone else'};
        return structuredClone(f.page);
      }
      return result;
    };
    if(change==='none'){
      assert.equal(await f.publish(),0);
      assert.equal(f.entry.pending,undefined);
      assert.equal(f.entry.version,2);
      f.client.update=async()=>{throw Error('duplicate PUT');};
      assert.equal(await f.publish(),0);
    }else{
      await assert.rejects(f.publish(),/expected update|timeout|changed during this run|page changed/);
      assert.ok(f.entry.pending,change);
      assert.equal(f.entry.version,2);
    }
  }
});

test('a remote update cannot rebind changed, excluded, moved or unrelated HTML',async()=>{
  for(const change of ['edited','excluded','moved','id','hash','unknown','replacement']){
    const f=await setup();
    f.page.version.number++;
    f.page.body.storage.value+='<p>New paragraph</p>';
    if(change==='edited')f.bodies.set(html,'<button>9</button>');
    if(change==='excluded')f.client.config.excludedPaths='reader.html';
    if(change==='moved'){f.bodies.set('Docs/Other.html',f.bodies.get(html));f.bodies.delete(html);}
    if(change==='id')f.files[0].id='att987';
    if(change==='hash')f.files[0].comment='0'.repeat(64);
    if(change==='unknown')delete f.entry.inputHash;
    if(change==='replacement')f.files[0].version.number++;
    const row=await f.review();
    assert.equal(row.status,'Conflict',change);
    assert.match(row.reason,/HTML/);
    assert.equal(row.htmlIssue,{edited:'contents',excluded:'excluded',moved:'path',id:'attachment',hash:'attachment',unknown:'baseline',replacement:'attachment'}[change]);
    assert.equal(f.bodies.get(path),'[Open](reader.html)\n');
    assert.equal(f.client.stats.uploads,1);
  }
});

test('same-version drift during a post-import comparison blocks the writer',async()=>{
  const f=await setup();
  delete f.entry.outputHash;
  f.entry.bodyHash=await lib.digest('earlier storage');
  f.page.body.storage.value+='<p>Independent change</p>';
  await assert.rejects(f.publish(),/page changed/);
  assert.equal(f.client.stats.updates,1);
  assert.equal(f.entry.pending,undefined);
});

test('previous HTML writer retains ownership and can point back to an earlier attachment without re-upload',async()=>{
  const previous=process.env.CFS_UPGRADE_BASELINE ? new Function('require','module',
    readFileSync(process.env.CFS_UPGRADE_BASELINE,'utf8')+'\nreturn {Publisher,preparedNotes,loadConnections};')(
    ()=>({Plugin:class{},PluginSettingTab:class{},Modal:class{},Notice:class{}}),{exports:{}}) : lib;
  const oldState=previous.loadConnections({settings:{source:'Docs',secretId:'fixture-1',autoCheck:false,autoPublish:false,
    allowPublish:false,connectionMode:'read-only'}});
  const secondId=crypto.randomUUID();
  oldState.connections[secondId]={name:'Separate',settings:{...oldState.connections.default.settings,source:'Separate',secretId:'fixture-2'}};
  oldState.activeConnectionId=secondId;
  const savedSettings=structuredClone(oldState);
  const current=lib.loadConnections(oldState);
  assert.deepEqual(oldState,savedSettings);
  assert.equal(current.activeConnectionId,secondId);
  for(const id of ['default',secondId]) {
    const prior=oldState.connections[id],now=current.connections[id];
    assert.equal(now.name,prior.name);
    for(const field of ['source','secretId','autoCheck','autoPublish','connectionMode','allowPublish'])
      assert.equal(now.settings[field],prior.settings[field]);
  }
  const f=await setup(previous);
  const first=f.files[0].title;
  await second(f);
  f.upgrade();
  const saved=structuredClone(f.entry);
  const row=await f.review();
  assert.equal(row.status,'Unchanged');
  assert.equal(row.htmlLinks[0].localPath,html);
  assert.deepEqual(f.entry,saved);
  const before=structuredClone(f.files);
  f.bodies.set(html,'<button>1</button>');
  assert.equal(await f.publish(),1);
  assert.equal(f.client.stats.creates,1);
  assert.equal(f.client.stats.uploads,2);
  assert.deepEqual(f.files,before);
  assert.ok(f.page.body.storage.value.includes(first));
  assert.equal(await f.publish(),0);
});

test('publishing a missing or displaced HTML file cannot silently strip or guess its link',async()=>{
  for (const displaced of [false,true]) {
    const f=await setup();
    const before=structuredClone(f.page);
    if(displaced) {
      f.dirs.add('Docs/Elsewhere');
      f.bodies.set('Docs/Elsewhere/reader.html',f.bodies.get(html));
    }
    f.bodies.delete(html);
    f.bodies.set(path,'[Changed](reader.html)\n');
    await assert.rejects(f.publish,error=>error.publicationBlocker==='html-link');
    assert.deepEqual(f.page,before);
    assert.equal(f.files.length,1);
  }
});
test('copied HTML references cannot create an unrelated page even with a matching attachment ID',async()=>{
  const f=await setup();
  const item=f.entry.remoteAttachments[0];
  f.bodies.set('Docs/Copy.md','[Open](<'+f.client.pageUrl(f.entry.id)+'#cfs-html-'+item.id+'-'+item.title.slice(4,28)+'>)\n');
  const count=f.client.records.size;
  await assert.rejects(f.publish,error=>error.publicationBlocker==='html-link');
  assert.equal(f.client.records.size,count);
});

async function downloadedGuide(edited=false) {
  const f=await setup(),record=f.entry.remoteAttachments[0];
  f.web='[Open](<'+lib.htmlReferenceUrl(f.client.pageUrl(f.entry.id),record)+'>)\n';
  f.bodies.set(path,f.web);
  f.entry.sourceHash=await lib.digest(f.web);
  f.entry.migratedInputHash=await lib.publicationInputHash(f.entry.sourceHash,[],new Map());
  f.entry.workingCopy=true;f.entry.importFormatRevision=3;
  if(edited)f.bodies.set(path,f.web+'PC changes\n');
  return f;
}
test('choosing verified downloaded HTML changes only the guide link and preserves PC edits',async()=>{
  for (const edited of [false,true]) {
    const f=await downloadedGuide(edited),stats=structuredClone(f.client.stats),remote=structuredClone(f.page),bytes=f.bodies.get(html);
    const plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
    assert.match(plan.after,/\]\(<reader.html>\)/);
    assert.equal(await lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,plan,async()=>{}),1);
    assert.equal(f.bodies.get(html),bytes);
    assert.deepEqual(f.page,remote);assert.deepEqual(f.client.stats,stats);
    assert.equal(f.entry.htmlLinkRepair,undefined);
    assert.equal(f.bodies.get(path).includes('PC changes'),edited);
    const tree=await lib.preparedNotes(f.app,f.client.config,undefined,undefined,f.profile);
    assert.equal(tree.notes[0].inputHash===f.entry.migratedInputHash,!edited);
    assert.equal((await f.review()).status,edited?'Local changes':'Unchanged');
  }
});
test('HTML binding rejects wrong contents, remote changes and stale reviews without changing the note',async()=>{
  for(const change of ['contents','remote','attachment','note','exclude','selection']){
    const f=await downloadedGuide(),plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
    if(change==='contents')f.bodies.set(html,'wrong content');
    if(change==='remote')f.page.version.number++;
    if(change==='attachment')f.files[0].id='att987';
    if(change==='note')f.bodies.set(path,f.web+'New PC edit\n');
    if(change==='exclude')f.client.config.excludedPaths='reader.html';
    if(change==='selection')plan.htmlPath='Docs/Other.html';
    const before=f.bodies.get(path);
    await assert.rejects(lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,plan,async()=>{}));
    assert.equal(f.bodies.get(path),before,change);
  }
});
test('interrupted local HTML binding resumes from saved intent without repeating or losing text',async()=>{
  for(const phase of ['before-write','final-save']){
    const f=await downloadedGuide(true),plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
    const process=f.vault.process;let saves=0;
    if(phase==='before-write')f.vault.process=async()=>{throw Error('stopped');};
    const save=async()=>{saves++;if(phase==='final-save' && saves===2)throw Error('save lost');await f.save();};
    await assert.rejects(lib.applyHtmlBinding(f.app,f.client,f.profile,save,plan,async()=>{}),/stopped|save lost/);
    assert.ok(f.entry.htmlLinkRepair);
    f.vault.process=process;
    const resumed=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
    await lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,resumed,async()=>{});
    assert.equal(f.bodies.get(path),plan.after);assert.equal(f.entry.htmlLinkRepair,undefined);
    assert.equal((await f.review()).status,'Local changes');
  }
});

test('a renamed or Unicode downloaded HTML copy reuses the verified attachment instead of nesting its hash filename',async()=>{
  const f=await downloadedGuide(),copy='Docs/내려받기 '+f.files[0].title;
  f.bodies.set(copy,f.bodies.get(html));
  const plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,copy);
  await lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,plan,async()=>{});
  assert.equal((await f.review()).status,'Unchanged');
  const before=structuredClone(f.client.stats);
  assert.equal(await f.publish(),0);
  assert.deepEqual(f.client.stats,before);
  f.bodies.set(path,f.bodies.get(path)+'PC edit\n');
  assert.equal(await f.publish(),1);
  assert.equal(f.client.stats.uploads,before.uploads);
  assert.ok(f.page.body.storage.value.includes(f.files[0].title));
});

test('identical HTML bytes under historical names require a unique explicit attachment reference',async()=>{
  for (const mode of ['current','legacy','multiple','unrelated']) {
    const f=await downloadedGuide();
    const old={...f.files[0],id:'att765',title:f.files[0].title.replace('reader.html','archive.html')};
    f.files.unshift(old);
    f.entry.remoteAttachments=lib.attachmentInventory(f.files);
    const url=f.client.pageUrl(f.entry.id);
    const oldRef=lib.htmlReferenceUrl(url,f.entry.remoteAttachments.find(item=>item.id==='765'));
    if(mode==='legacy')f.bodies.set(path,'[Open](<'+url+'>)\n');
    if(mode==='multiple')f.bodies.set(path,f.web+'[Other](<'+oldRef+'>)\n');
    if(mode==='unrelated')f.bodies.set(path,'[Other](<'+oldRef+'>)\n');
    const plan=lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
    if(mode!=='current'){
      await assert.rejects(plan,error=>error.publicationBlocker==='html-link',mode);
      continue;
    }
    const selected=await plan;
    assert.equal(selected.attachmentId,f.files[1].id.slice(3));
    await lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,selected,async()=>{});
    assert.equal(f.entry.htmlBindings[html].id,selected.attachmentId);
  }
});

test('HTML repair after a lost final save does not write the already updated guide again',async()=>{
  const f=await downloadedGuide(),plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
  let writes=0,saves=0;
  const process=f.vault.process;
  f.vault.process=async(...args)=>{writes++;return process(...args);};
  await assert.rejects(lib.applyHtmlBinding(f.app,f.client,f.profile,async()=>{
    if(++saves===2)throw Error('lost save');
    await f.save();
  },plan,async()=>{}),/lost save/);
  const resumed=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
  await lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,resumed,async()=>{});
  assert.equal(writes,1);
  assert.equal(f.entry.htmlLinkRepair,undefined);
});

test('HTML repair detects a changed mapping while waiting for the final remote proof',async()=>{
  const f=await downloadedGuide(),plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
  const original=f.client.attachments;
  f.client.attachments=async id=>{
    if(f.entry.htmlLinkRepair)f.entry.version++;
    return original(id);
  };
  await assert.rejects(lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,plan,async()=>{}),error=>error.htmlIssue==='changed');
  assert.equal(f.bodies.get(path),f.web);
});

test('a guide displaying its bare attachment URL preserves the label and rewrites only the destination',async()=>{
  const f=await downloadedGuide(),url=f.web.split('<')[1].split('>')[0];
  f.bodies.set(path,'['+url+']('+url+')\n');
  const plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
  assert.equal(plan.after,'['+url+'](<reader.html>)\n');
});

test('an asset edit during the last binding check keeps the original guide and comparison baseline',async()=>{
  const f=await downloadedGuide(),image='Docs/image.png';
  f.bodies.set(image,'before');
  f.bodies.set(path,f.web+'![image](image.png)\n');
  const original=f.bodies.get(path),baseline=f.entry.sourceHash;
  const plan=await lib.prepareHtmlBinding(f.app,f.client,f.profile,path,html);
  const attachments=f.client.attachments;
  f.client.attachments=async id=>{
    if (f.entry.htmlLinkRepair) f.bodies.set(image,'after');
    return attachments(id);
  };
  await assert.rejects(lib.applyHtmlBinding(f.app,f.client,f.profile,f.save,plan,async()=>{}),error=>error.htmlIssue==='changed');
  assert.equal(f.bodies.get(path),original);
  assert.equal(f.entry.sourceHash,baseline);
});
