// One coherent matrix through the production unified route and REAL DOM converter.
// Remote API is synthetic; native runs use only the runner's disposable vault.
module.exports = async function roundtripScenario(lib, plugin) {
  const check=(ok,message)=>{if(!ok)throw Error('Round trip: '+message);};
  const source='Docs/Roundtrip-'+plugin.language+'/📁 Exact source',inbox='Roundtrip backups-'+plugin.language;
  const app=Object.create(plugin.app),vault=app.vault;
  const ensure=async path=>{let current='';for(const part of path.split('/')){current=current?current+'/'+part:part;if(!vault.getFolderByPath(current))await vault.createFolder(current);}};
  await ensure(source+'/Nested');
  const normalize=path=>{const parts=[];for(const part of path.split('/')){if(part==='..')parts.pop();else if(part!=='.')parts.push(part);}return parts.join('/');};
  app.metadataCache={getFirstLinkpathDest:(target,from)=>{
    const clean=target.split('#')[0];
    return [clean,source+'/'+clean,from.slice(0,from.lastIndexOf('/'))+'/'+clean,source+'/'+clean+'.md'].map(path=>vault.getFileByPath(normalize(path))).find(Boolean)??null;
  }};
  const config={...plugin.data.settings,origin:'https://example.atlassian.net',folderId:'100',source,inbox,
    folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',allowPublish:true,connectionMode:'publisher',language:plugin.language,mermaidMode:'image',excludedPaths:''};
  const records=new Map(),assets=new Map(),stats={creates:0,updates:0,uploads:0,trashes:0,downloads:0};let next=9001;
  const clone=value=>structuredClone(value),newRemote=(type,title,parentId,value='')=>{
    const id=String(next++);records.set(id,{id,type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value}}});return id;
  };
  const client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',catalog:async()=>new Map([...records].map(([id,p])=>[id,clone(p)])),
    currentPages:async ids=>new Map(ids.filter(id=>records.has(id)).map(id=>[id,clone(records.get(id))])),
    page:async id=>clone(records.get(id)),get:async route=>clone(records.get(route.split('/').at(-1))),
    pageTitles:async title=>[...records.values()].filter(p=>p.type==='page'&&p.title===title).map(clone),
    pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,
    attachments:async id=>clone(assets.get(id)??[]),downloadAttachment:async()=>{stats.downloads++;throw Error('Restricted download');},
    create:async(type,title,parent,value)=>{stats.creates++;const id=newRemote(type,title,parent,value);return clone(records.get(id));},
    update:async(page,value,message,destination)=>{
      const p=records.get(page.id);check(p.version.number===page.version.number,'stale remote update');stats.updates++;
      p.version={number:p.version.number+1,message};p.body.storage.value=value;
      if(destination){p.title=destination.title;p.parentId=destination.parent;}return clone(p);
    },
    upload:async(id,asset)=>{stats.uploads++;const files=assets.get(id)??[];check(!files.some(f=>f.title===asset.name),'duplicate upload');files.push({id:'att'+String(20000+stats.uploads),title:asset.name,comment:asset.hash,fileSize:asset.data.byteLength,version:{number:1}});assets.set(id,files);},
    trash:async()=>{stats.trashes++;throw Error('Unified route must not delete');},
  };
  const profile={pages:{},folders:{},imports:{}};let durable;const save=async()=>{durable=clone(profile);};
  const restart=()=>{for(const key of Object.keys(profile))delete profile[key];Object.assign(profile,clone(durable));};
  const allFiles=folder=>(vault.getFolderByPath(folder)?.children??[]).flatMap(file=>file.children?allFiles(file.path):file.extension==='md'?[file]:[]);
  const bytes=async()=>new Map(await Promise.all(allFiles(source).map(async file=>[file.path,await vault.read(file)])));
  const same=async before=>{for(const[path,text]of before)check(await vault.read(vault.getFileByPath(path))===text,'source bytes changed during review/publish: '+path);};
  const review=async()=>{const before=await bytes(),p=JSON.stringify(profile),r=await lib.prepareSyncChanges(app,client,profile);await same(before);check(JSON.stringify(profile)===p,'review wrote mapping');return r;};
  const apply=async(direction,paths)=>{const r=await review(),rows=r.rows.filter(row=>paths.includes(row.path));check(rows.length===paths.length&&rows.every(row=>row.group===direction),'unexpected direction '+JSON.stringify(rows.map(row=>[row.path,row.group,row.reason])));const before=await bytes();const n=await lib.applySyncChanges(app,client,profile,save,r,direction,rows.map(row=>row.key),async()=>{});if(direction==='Outgoing')await same(before);return n;};
  const unchanged=async paths=>{const r=await review();for(const path of paths)check(r.rows.find(row=>row.path===path)?.group==='Unchanged','repeat not unchanged: '+path+' '+JSON.stringify(r.rows.find(row=>row.path===path)));};
  const paths={one:source+'/Nested/📄 One.md',two:source+'/Two.md',diagram:source+'/Diagram.md'};
  const original='# Entities & spacing\n\nA & B <literal> &copy;\n\n[Two](../Two.md)\n\n| Name | Value |\n| --- | --- |\n| A & B | `x < 2` |\n\n```js\nconst x = "<tag>&";\n\nconsole.log(x);\n```\n\nLast paragraph.\n';
  await vault.create(paths.one,original);await vault.create(paths.two,'# Two\n\nTarget note.\n');
  await vault.create(paths.diagram,'# Flow\n\n```mermaid\nflowchart LR\n A[Source] --> B[Stored]\n```\n');
  await apply('Outgoing',Object.values(paths));const ids=Object.fromEntries(Object.entries(paths).map(([key,path])=>[key,profile.pages['file:'+path].id]));
  check(stats.creates===4&&stats.updates===3&&stats.uploads===1,'initial publish did not create once');
  check(profile.folders['dir:'+source+'/Nested'].id===records.get(ids.one).parentId,'nested folder hierarchy lost');
  const stored=records.get(ids.one).body.storage.value;
  check(stored.includes('pageId='+ids.two),'internal link output lost: '+stored);check(stored.includes('<table>'),'table output lost');check(stored.includes('const x = "<tag>&";'),'code output lost: '+stored);
  check(stored.includes('A &amp; B')&&stored.includes('&lt;literal&gt;'),'entity escaping lost');
  const diagram=records.get(ids.diagram).body.storage.value;check(diagram.includes('ri:attachment')&&diagram.includes('flowchart LR'),'Mermaid image/source lost');
  await unchanged(Object.values(paths));const counts=JSON.stringify(stats);await review();check(JSON.stringify(stats)===counts,'repeat review performed mutation');
  // Actual server storage may normalize while the verified desired-output stays distinct.
  records.get(ids.two).body.storage.value+='\n';profile.pages['file:'+paths.two].bodyHash=await lib.digest(records.get(ids.two).body.storage.value);
  const authority=await lib.authoritativeReview(app,client,profile);check(authority.rows.find(row=>row.path===paths.two).status==='Unchanged','confirmed normalization churn');await unchanged([paths.two]);
  records.get(ids.one).version.number++;records.get(ids.one).body.storage.value=stored+'<p>Remote &amp; updated</p>';
  const folder=newRemote('folder','Remote folder','100'),parent=newRemote('page','Parent 📘',folder,'<p>Parent body</p>');
  const child=newRemote('page','Child 🧩',parent,'<h2>Imported &amp; clear</h2><p>First</p><p>Second</p><table><tbody><tr><th>Name</th><th>Value</th></tr><tr><td>A</td><td>B</td></tr></tbody></table>');
  const parentPath=source+'/Remote folder/Parent 📘.md',childPath=source+'/Remote folder/Parent 📘/Child 🧩.md';
  await apply('Incoming',[paths.one,parentPath,childPath]);
  const imported=await vault.read(vault.getFileByPath(paths.one));
  check(imported.includes('Remote &amp; updated')&&imported.includes('const x = "<tag>&";')&&imported.includes('Last paragraph.\n\nRemote'),'DOM conversion lost code/entities/spacing: '+JSON.stringify(imported));
  check(imported.includes('| Name | Value |')&&imported.includes('pageId='+ids.two),'supported table or internal link lost');
  check(profile.pages['file:'+childPath].id===child&&profile.pages['file:'+parentPath].id===parent&&profile.folders['dir:'+source+'/Remote folder/Parent 📘'].remoteKind==='page','remote folder/parent-page hierarchy lost');
  check(!vault.getFileByPath(inbox+'/Child 🧩.md'),'import ignored exact source');await unchanged([...Object.values(paths),parentPath,childPath]);
  await vault.process(vault.getFileByPath(paths.one),text=>text+'\nLocal next version.\n');await apply('Outgoing',[paths.one]);
  check(profile.pages['file:'+paths.one].id===ids.one&&records.size===7,'same-ID update duplicated page');
  check(records.get(ids.one).body.storage.value.includes('Remote &amp; updated')&&!records.get(ids.one).body.storage.value.includes('Remote &amp;amp; updated'),'entity semantics changed after re-publication');await unchanged([paths.one]);
  // Restore a missing local note from source + PNG metadata without restricted binary downloads.
  await vault.delete(vault.getFileByPath(paths.diagram));const missing=await review();check(missing.rows.find(row=>row.path===paths.diagram)?.incoming.status==='Restore missing local note','missing local restoration absent');
  await apply('Incoming',[paths.diagram]);const restored=await vault.read(vault.getFileByPath(paths.diagram));
  check(restored.includes('```mermaid')&&restored.includes('A[Source] --> B[Stored]')&&!restored.includes('![')&&stats.downloads===0,'Mermaid source restoration required image binary');await unchanged([paths.diagram]);
  // Same scenario continues into uncertain PUT and upload recovery after a restart.
  await vault.process(vault.getFileByPath(paths.two),text=>text+'\nUncertain update.\n');const update=client.update;let lost=true;
  client.update=async(...args)=>{const p=await update(...args);if(lost){lost=false;throw Error('synthetic lost PUT response');}return p;};
  try{await apply('Outgoing',[paths.two]);throw Error('lost PUT should fail');}catch(error){check(error.message.includes('lost PUT'),'unexpected failed PUT');}
  check(profile.pages['file:'+paths.two].pending,'PUT journal discarded');const afterPut=stats.updates;restart();client.update=update;await apply('Outgoing',[paths.two]);check(stats.updates===afterPut,'uncertain PUT blindly repeated');await unchanged([paths.two]);
  const assetPath=source+'/asset.png';await vault.createBinary(assetPath,new Uint8Array([1,2,3,4]).buffer);
  await vault.process(vault.getFileByPath(paths.two),text=>text+'\n![Asset](asset.png)\n');const upload=client.upload;
  client.upload=async(...args)=>{await upload(...args);throw Error('synthetic lost upload response');};
  try{await apply('Outgoing',[paths.two]);throw Error('lost upload should fail');}catch(error){check(error.message.includes('lost upload'),'unexpected upload failure');}
  check(Object.keys(profile.pages['file:'+paths.two].uploadIntents??{}).length===1,'upload journal discarded');const afterUpload=stats.uploads;restart();client.upload=upload;await apply('Outgoing',[paths.two]);check(stats.uploads===afterUpload,'uncertain upload duplicated binary');await unchanged([paths.two]);
  // A locally published HTML attachment remains an input after a remote text edit.
  const guide=source+'/Offline.md',html=source+'/read offline.html';
  const offline=value=>new TextEncoder().encode('<!doctype html><button>'+value+'</button>').buffer;
  const changeHtml=async value=>{
    const file=vault.getFileByPath(html);
    if (vault.modifyBinary) await vault.modifyBinary(file,offline(value));
    else await vault.process(file,()=>offline(value));
  };
  await vault.createBinary(html,offline('first'));
  await vault.create(guide,'[Open](<read offline.html>)\n');
  await apply('Outgoing',[guide]);
  const guideId=profile.pages['file:'+guide].id,guidePage=records.get(guideId);
  const firstHtml=assets.get(guideId)[0];
  guidePage.version.number++;
  const viewFile=name=>'<ac:structured-macro ac:name="view-file" ac:schema-version="1" ac:local-id="synthetic" ac:macro-id="synthetic"><ac:parameter ac:name="name"><ri:attachment ri:filename="'+name+'" ri:version-at-save="1" /></ac:parameter></ac:structured-macro>';
  guidePage.body.storage.value='<p local-id="synthetic">'+viewFile(firstHtml.title)+'</p><p>From team</p>';
  await apply('Incoming',[guide]);
  const downloaded=await vault.read(vault.getFileByPath(guide));
  check(downloaded.includes('From team') && /read(?:%20| )offline\.html/.test(downloaded) &&
    !downloaded.includes('viewpage.action'),'published local HTML link lost on pull: '+downloaded);
  await unchanged([guide]);
  await changeHtml('second');
  const uploadHint=(await review()).rows.find(row=>row.path===guide)?.outgoing?.htmlAssets;
  check(uploadHint?.length===1 && uploadHint[0].name==='read offline.html' && !uploadHint[0].reuse &&
    uploadHint[0].size===offline('second').byteLength,'Missing new HTML attachment preview');
  await apply('Outgoing',[guide]);
  check(profile.pages['file:'+guide].id===guideId && assets.get(guideId).length===2 &&
    assets.get(guideId)[0]===firstHtml && guidePage.body.storage.value.includes(assets.get(guideId)[1].title) &&
    !guidePage.body.storage.value.includes(firstHtml.title) && stats.downloads===0,'HTML-only update broke the existing page or required a download');
  await unchanged([guide]);
  // No local ownership on another page, even with identical filename and bytes.
  const otherGuide=source+'/Other guide.md';
  const otherId=newRemote('page','Other guide','100',guidePage.body.storage.value);
  assets.set(otherId,[{...assets.get(guideId)[1],id:'att99881'}]);
  records.get(otherId).body.storage.value='<p>'+viewFile(assets.get(otherId)[0].title)+'</p>';
  await apply('Incoming',[otherGuide]);
  const external=await vault.read(vault.getFileByPath(otherGuide));
  check(external.includes('pageId='+otherId) && !external.includes('](<read%20offline.html>)'),
    'A new remote attachment borrowed a local binding from another page');
  check(external.includes('#cfs-html-99881-'),'Missing attachment reference');
  const legacy=external.replace(/#cfs-html-\d+-[a-f0-9]{24}/g,'');
  const peerFile=vault.getFileByPath(otherGuide),peerEntry=profile.pages['file:'+otherGuide];
  await vault.process(peerFile,()=>legacy);
  peerEntry.sourceHash=await lib.digest(legacy);
  peerEntry.migratedInputHash=await lib.digest(JSON.stringify([peerEntry.sourceHash,[]]));
  await save();
  await vault.process(peerFile,text=>text+'PC edit\n');
  const oldEdited=(await review()).rows.find(row=>row.path===otherGuide);
  check(oldEdited.group==='Conflict' && oldEdited.outgoing?.blocker==='html-link','Edited legacy link should be held');
  await vault.process(peerFile,()=>legacy);
  const repair=(await review()).rows.find(row=>row.path===otherGuide);
  check(repair.incoming?.htmlRepair && repair.group==='Incoming','No reference repair: '+JSON.stringify([repair.group,repair.reason,repair.incoming?.status]));
  await apply('Incoming',[otherGuide]);
  check((await vault.read(peerFile)).includes('#cfs-html-99881-'),'Legacy link not restored');
  const restoredGuide=await vault.read(peerFile);
  await vault.process(peerFile,text=>text.replace('#cfs-html-99881-','#cfs-html-99882-'));
  const tampered=(await review()).rows.find(row=>row.path===otherGuide);
  check(tampered.group==='Conflict' && tampered.outgoing?.blocker==='html-link','Unknown attachment ID accepted');
  await vault.process(peerFile,()=>restoredGuide);
  // An editor on another PC has only the downloaded guide. A text-only
  // edit must keep its attachment even when a same-named local file exists.
  await vault.process(vault.getFileByPath(otherGuide),text=>text+'\nAnother PC edited the instructions.\n');
  const reuseHint=(await review()).rows.find(row=>row.path===otherGuide)?.outgoing?.htmlAssets;
  check(reuseHint?.length===1 && reuseHint[0].reuse,'Missing existing HTML attachment preview');
  const beforePeer=clone(stats);
  await apply('Outgoing',[otherGuide]);
  const peerBody=records.get(otherId).body.storage.value;
  check(peerBody.includes('Another PC edited') && peerBody.includes('<ri:attachment ri:filename="'+assets.get(otherId)[0].title+'"') &&
    !peerBody.includes('viewpage.action') && stats.uploads===beforePeer.uploads && stats.downloads===0,
    'Editing a web-only guide on a second PC lost the current HTML attachment');
  await unchanged([otherGuide]);
  // A later publication may point to a different attachment, keeping both versions.
  const peerAttachments=assets.get(otherId);
  peerAttachments.push({...firstHtml,id:'att99883'});
  const peerPage=records.get(otherId);
  peerPage.version.number++;
  peerPage.body.storage.value=peerBody.replace(peerAttachments[0].title,peerAttachments[1].title);
  await apply('Incoming',[otherGuide]);
  const afterSwitch=await vault.read(peerFile);
  check(afterSwitch.includes('#cfs-html-99883-') && !afterSwitch.includes('#cfs-html-99881-'),
    'The second PC kept a superseded attachment');
  await vault.process(peerFile,text=>text+'\nReview completed.\n');
  await apply('Outgoing',[otherGuide]);
  check(peerPage.body.storage.value.includes(firstHtml.title) && !peerPage.body.storage.value.includes(peerAttachments[0].title) &&
    stats.uploads===beforePeer.uploads && stats.downloads===0 && peerAttachments.length===2,
    'Second PC republished the prior version or uploaded the binary');
  await unchanged([otherGuide]);
  const latestBody=guidePage.body.storage.value;
  const localGuide=await vault.read(vault.getFileByPath(guide));
  for (const unsafe of [
    viewFile(assets.get(guideId)[1].title).replace('ri:version-at-save="1"','ri:version-at-save="9"'),
    viewFile(assets.get(guideId)[1].title).replace(' /></ac:parameter>','><ri:page ri:content-id="'+otherId+'" /></ri:attachment></ac:parameter>'),
    viewFile(assets.get(guideId)[1].title).replace('</ac:structured-macro>','<ac:parameter ac:name="name">other</ac:parameter></ac:structured-macro>'),
    latestBody.replace(' />',' ri:version-at-save="9" />'),
    latestBody.replace(' />','><ri:page ri:content-id="'+otherId+'" /></ri:attachment>'),
    latestBody.replace(assets.get(guideId)[1].title,firstHtml.title)
  ]) {
    guidePage.version.number++;
    guidePage.body.storage.value=unsafe;
    const held=(await review()).rows.find(row=>row.path===guide);
    check(held?.group==='Conflict' && held.reason.includes('HTML') &&
      await vault.read(vault.getFileByPath(guide))===localGuide,'Uncertain attachment was linked or lost without warning');
  }
  guidePage.body.storage.value=latestBody+'<p>Another team edit</p>';
  guidePage.version.number++;
  await apply('Incoming',[guide]);
  await unchanged([guide,otherGuide]);
  check(stats.downloads===0,'HTML round trip downloaded binaries');
  // A downloaded guide can bind a verified local copy through the actual modal.
  const bindGuide=source+'/Bind guide.md',bindId=newRemote('page','Bind guide','100',latestBody);
  assets.set(bindId,[{...assets.get(guideId)[1],id:'att99771'}]);
  await apply('Incoming',[bindGuide]);
  const bindStats=JSON.stringify(stats),htmlBefore=await vault.readBinary(vault.getFileByPath(html));
  const copyName='내려받은 사본 '+assets.get(bindId)[0].title,copyPath=source+'/'+copyName;
  await vault.createBinary(copyPath,htmlBefore);
  const facade=Object.create(plugin);facade.data={...plugin.data,settings:{...plugin.data.settings,...config}};
  facade.withConnection=async task=>task({client,profile,save});facade.recordBackup=async()=>{};
  const bindReview=await review();let refreshed=0;
  const htmlParent={plugin:facade,review:bindReview,load:async()=>{refreshed++;}};
  const picker=new lib.HtmlLinkModal(htmlParent,bindReview.rows.find(row=>row.id===bindId));picker.open();
  const select=picker.contentEl.querySelector('select');
  check(select && [...select.options].some(option=>option.value===copyPath),'HTML chooser did not list the connected-folder copy');
  select.value=copyPath;select.dispatchEvent(new Event('change'));
  const buttons=picker.contentEl.querySelectorAll('button');buttons[0].click();
  for(let n=0;n<100 && picker.busy;n++)await new Promise(resolve=>setTimeout(resolve,10));
  check(!buttons[1].disabled && picker.contentEl.textContent.includes(encodeURIComponent(copyName)),
    'HTML verification did not show an applicable relative link: '+picker.contentEl.textContent);
  buttons[1].click();
  for(let n=0;n<100 && picker.busy;n++)await new Promise(resolve=>setTimeout(resolve,10));
  check(refreshed===1 && !profile.pages['file:'+bindGuide].htmlLinkRepair &&
    (await vault.read(vault.getFileByPath(bindGuide))).includes('](<'+encodeURIComponent(copyName)+'>)') &&
    JSON.stringify(stats)===bindStats && await lib.digest(await vault.readBinary(vault.getFileByPath(html)))===await lib.digest(htmlBefore),
    'HTML chooser changed remote data or lost the local link');
  await unchanged([bindGuide]);

  // Verify the storage converter and publisher on an opt-in reader PC.
  config.downloadHtml=true;
  const autoTitle='cfs-'+(await lib.digest(htmlBefore)).slice(0,24)+'-reader.html';
  const autoGuide=source+'/Offline reader.md',autoId=newRemote('page','Offline reader','100','<p>'+viewFile(autoTitle)+'</p>');
  assets.set(autoId,[{...assets.get(bindId)[0],id:'att99772',title:autoTitle}]);
  client.downloadAttachment=async(id,file)=>{
    check(id===autoId && file.id==='att99772','wrong attachment selected');
    stats.downloads++;return htmlBefore;
  };
  await apply('Incoming',[autoGuide]);
  const autoEntry=profile.pages['file:'+autoGuide],autoPath=Object.keys(autoEntry.htmlBindings)[0];
  check(autoPath===source+'/reader.html' && (await vault.read(vault.getFileByPath(autoGuide))).includes('](<reader.html>)'),'missing offline guide link');
  await unchanged([autoGuide]);
  const opened=[];
  const reader=Object.create(facade);
  reader.app=Object.create(app);
  reader.app.workspace={getLeavesOfType:()=>[],openLinkText:(...args)=>opened.push(args)};
  reader.app.openWithDefaultApp=path=>opened.push([path]);
  reader.data={...facade.data,profiles:{[lib.publicationTarget(config)]:profile}};
  await lib.openOfflineHtml(reader,autoGuide,()=>{});
  check(opened.length===1 && opened[0][0]===autoPath && stats.downloads===1,'offline open resolved another file or re-downloaded it');
  const priorUploads=stats.uploads;
  await vault.process(vault.getFileByPath(autoGuide),text=>text+'\nReader edit.\n');
  await apply('Outgoing',[autoGuide]);
  check(stats.downloads===1 && stats.uploads===priorUploads && records.get(autoId).body.storage.value.includes(assets.get(autoId)[0].title),'reader re-uploaded or lost the HTML');
  config.downloadHtml=false;

  // Simultaneous local binary + independent remote body/asset changes remain blocked.
  const binary=vault.getFileByPath(assetPath);if(vault.modifyBinary)await vault.modifyBinary(binary,new Uint8Array([4,3,2,1]).buffer);else await vault.process(binary,()=>new Uint8Array([4,3,2,1]).buffer);
  const two=records.get(ids.two);two.version.number++;two.body.storage.value+='<p>Independent body</p>';
  const conflict=await review(),binaryRow=conflict.rows.find(row=>row.path===paths.two);check(binaryRow?.group==='Conflict'&&binaryRow.reason.includes('attachments'),'local binary conflict lacks actionable reason');
  assets.get(ids.two)[0].version.number++;const assetConflict=await review();check(assetConflict.rows.find(row=>row.path===paths.two).group==='Conflict','remote asset edit became eligible');
  await vault.create(source+'/Excluded.md','Excluded local bytes');newRemote('page','Excluded','100','<p>Excluded remote</p>');config.excludedPaths='Excluded.md';
  await vault.create(source+'/Unowned.md','Unowned local');const unowned=newRemote('page','Unowned','100','<p>Unowned remote</p>');
  const protectedReview=await review();check(!protectedReview.rows.some(row=>row.path===source+'/Excluded.md'),'excluded content reviewed');
  check(protectedReview.rows.find(row=>row.path===source+'/Unowned.md')?.group==='Conflict','unowned collision became publishable');
  const beforeAuthority=JSON.stringify(stats),full=await lib.authoritativeReview(app,client,profile);
  check(full.rows.find(row=>row.path===source+'/Unowned.md')?.status==='Conflict'&&!full.rows.some(row=>row.path===source+'/Excluded.md'),'authoritative ownership/exclusions bypass');
  check(JSON.stringify(stats)===beforeAuthority&&records.get(unowned).body.storage.value==='<p>Unowned remote</p>'&&stats.trashes===0&&stats.downloads===1,'review changed unowned content, downloaded or deleted');
  return {htmlLinkRoundtrip:true,htmlOwnershipGuards:true,realDomUnifiedRoundtrip:true,publishOnceSameIds:true,remoteImportExactSource:true,repeatedNoOp:true,hierarchy:true,supportedMarkdownFidelity:true,confirmedStorageBaseline:true,mermaidSourceAndImage:true,restrictedDownloadSourceRestore:true,unknownPutAndUploadRecovery:true,binaryConflicts:true,exclusionsAndUnowned:true,reviewPublishSourceBytesPreserved:true,noAutoDeletes:true};
};
