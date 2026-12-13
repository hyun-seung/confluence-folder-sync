// Shared real DOM/native fixture. All source, remote data and credentials are synthetic.
module.exports = async function authoritativeScenario(lib, plugin, options = {}) {
  const check = (value,message) => { if(!value)throw new Error(message); }, app=plugin.app;
  const source='Docs/Authoritative-'+plugin.language, inbox='Authoritative backups-'+plugin.language;
  if(!app.vault.getFolderByPath(source))await app.vault.createFolder(source);
  const names=['Overview','Architecture','Diagram','Removed'];
  for(const name of names)await app.vault.create(source+'/'+name+'.md','Original '+name);
  const config={...plugin.data.settings,origin:'https://example.atlassian.net',folderId:'100',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',source,inbox,allowPublish:true,connectionMode:'publisher',mermaidMode:'code',language:plugin.language,excludedPaths:''};
  const records=new Map(),files=new Map();let next=801,writes=0,trashes=0,downloads=0,accepted=false;
  const client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',catalog:async()=>new Map([...records].map(([id,p])=>[id,structuredClone(p)])),page:async id=>structuredClone(records.get(id)),
    get:async route=>structuredClone(records.get(route.split('/').at(-1))),pageTitles:async title=>[...records.values()].filter(p=>p.title===title),pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,
    attachments:async id=>structuredClone(files.get(id)??[]),downloadAttachment:async()=>{downloads++;throw new Error('No binary archive required');},
    create:async(type,title,parentId,value)=>{writes++;const id=String(next++),p={id,type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value}}};records.set(id,p);return structuredClone(p);},
    update:async(page,value,message)=>{writes++;const p=records.get(page.id);check(p.version.number===page.version.number,'stale synthetic update');p.version={number:p.version.number+1,message};p.body.storage.value=value;return structuredClone(p);},
    upload:async(id,asset)=>{writes++;const inventory=files.get(id)??[];inventory.push({id:'att'+String(1000+inventory.length),title:asset.name,comment:asset.hash,fileSize:asset.data.byteLength,version:{number:1}});files.set(id,inventory);},
    trash:async()=>{trashes++;const error=new lib.ApiError('DELETE',401);error.operation='pageTrash';throw error;},
  };
  const profile={pages:{},folders:{},imports:{}};let saves=0,durable;const save=async()=>{saves++;durable=structuredClone(profile);};
  const tree=await lib.preparedNotes(app,config,undefined,undefined,profile),normal=await lib.publicationReview(app,client,profile,tree,await client.catalog());
  await lib.publishSelection(app,client,profile,save,normal,normal.rows.map(row=>row.path));
  for(const name of names.slice(0,3)){const p=records.get(profile.pages['file:'+source+'/'+name+'.md'].id);p.version.number++;p.body.storage.value='<p>Synthetic remote edit '+name+'</p>';}
  await app.vault.createFolder(source+'/Sub');await app.vault.create(source+'/Sub/New.md','New local document');await app.vault.delete(app.vault.getFileByPath(source+'/Removed.md'));
  await app.vault.process(app.vault.getFileByPath(source+'/Diagram.md'),()=> '```mermaid\nflowchart LR\n A[Review] --> B[Backup] --> C[Publish]\n```');config.mermaidMode='image';
  const originals=new Map();for(const name of ['Overview','Architecture','Diagram','Sub/New'])originals.set(source+'/'+name+'.md',await app.vault.read(app.vault.getFileByPath(source+'/'+name+'.md')));
  writes=saves=0;
  const ui=Object.create(plugin);ui.data={...plugin.data,settings:config,profiles:{[lib.publicationTarget(config)]:profile}};
  ui.withConnection=async task=>task({client,profile,save});ui.operation=async(_title,task)=>task({client,profile,save});ui.confirm=async()=>accepted;
  const panel=new lib.AuthoritativeModal(ui);panel.open();await panel.load();
  check(panel.review&&panel.selected.size===4&&!panel.cleanupEnabled&&panel.cleanupSelected.size===0,'Whole-folder review or default-off cleanup failed: '+panel.status+' '+JSON.stringify({selected:panel.selected.size,rows:panel.review?.rows.map(row=>({path:row.path,status:row.status,reason:row.reason})),cleanup:panel.cleanupEnabled}));
  check(panel.review.cleanup.length===1&&panel.review.cleanup[0].path===source+'/Removed.md','Removed note not separately reviewed');
  check(writes===0&&saves===0,'Read-only preview wrote mappings or remote');
  const rowToggle=[...panel.rowsEl.querySelectorAll('[aria-label]')].find(node=>node.getAttribute('aria-label')===source+'/Architecture.md');
  check(rowToggle&&rowToggle.tabIndex>=0,'Whole-folder row toggle is not in keyboard tab order: '+rowToggle?.outerHTML);rowToggle.focus();
  const focusBefore=rowToggle.ownerDocument.activeElement;
  check(rowToggle===focusBefore||rowToggle.contains(focusBefore),'Whole-folder toggle is not keyboard focusable: '+JSON.stringify({control:rowToggle.outerHTML,active:focusBefore?.outerHTML}));
  const scrollBody=panel.contentEl.querySelector('.cfs-advanced-body'),scroll=scrollBody.scrollTop;
  rowToggle.setAttribute('data-cfs-keyboard-toggle','true');const selectedBefore=panel.selected.has(source+'/Architecture.md');
  if(window.__cfsKeyboardToggle)await window.__cfsKeyboardToggle();else rowToggle.click();
  check(panel.selected.has(source+'/Architecture.md')!==selectedBefore,'Keyboard activation did not change selection');
  check((rowToggle.ownerDocument.activeElement===rowToggle||rowToggle.contains(rowToggle.ownerDocument.activeElement))&&rowToggle.isConnected&&scrollBody.scrollTop===scroll,'Row selection lost keyboard focus or scroll: '+JSON.stringify({control:rowToggle.outerHTML,focusBefore:focusBefore?.outerHTML,active:rowToggle.ownerDocument.activeElement?.outerHTML,connected:rowToggle.isConnected,before:scroll,after:scrollBody.scrollTop}));
  if(window.__cfsKeyboardToggle)await window.__cfsKeyboardToggle();else rowToggle.click();rowToggle.removeAttribute('data-cfs-keyboard-toggle');
  const search=panel.contentEl.querySelector('[aria-label="'+plugin.t('Search documents')+'"]');
  search.value='Architecture';search.dispatchEvent(new Event('input',{bubbles:true}));check(panel.visibleRows().length===1,'Whole-folder search omitted exact match');
  search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));
  const folder=panel.contentEl.querySelector('[aria-label="'+plugin.t('Filter by folder')+'"]');
  folder.value=source+'/Sub';folder.dispatchEvent(new Event('change',{bubbles:true}));check(panel.visibleRows().length===1,'Whole-folder folder filter failed');
  const clickLabel=label=>{const button=[...panel.contentEl.querySelectorAll('button')].find(node=>node.textContent===plugin.t(label));check(button&&!button.disabled,'Missing whole-folder bulk control');button.click();};
  clickLabel('Clear visible selection');check(panel.selected.size===3&&!panel.selected.has(source+'/Sub/New.md'),'Clear visible removed hidden selections');
  clickLabel('Select visible changes');check(panel.selected.size===4&&panel.selectionEl.textContent===plugin.t('Visible {visible}/{total} · Selected {selected}',{visible:1,total:4,selected:4}),'Visible/selected counts are misleading');
  folder.value='';folder.dispatchEvent(new Event('change',{bubbles:true}));
  await options.onLoaded?.(panel.contentEl);
  const before=JSON.stringify(profile);await panel.publish();check(JSON.stringify(profile)===before&&writes===0,'Declined confirmation changed remote/mappings');
  accepted=true;panel.cleanupEnabled=true;panel.cleanupSelected.add('file:'+source+'/Removed.md');panel.render();await panel.publish();
  check(panel.result?.published===4&&panel.result.trashed===0&&panel.result.remaining.length===1&&trashes===1,'Partial trash failure lost publication result: '+panel.status);
  const diagram=records.get(profile.pages['file:'+source+'/Diagram.md'].id).body.storage.value;
  check(diagram.includes('ri:attachment')&&diagram.includes('flowchart LR'),'Whole-folder publication lost Mermaid image/source');
  for(const[path,text]of originals)check(await app.vault.read(app.vault.getFileByPath(path))===text,'Original source note modified by whole-folder publish');
  check(downloads===0,'Body replacement required restricted binary downloads');
  panel.close();
  const forcePanel=new lib.AuthoritativeModal(ui);forcePanel.open();await forcePanel.load();
  const forceToggle=[...forcePanel.contentEl.querySelectorAll('[aria-label]')].find(node=>node.getAttribute('aria-label')===plugin.t('Force republish unchanged documents'));
  check(forceToggle,'Explicit force control missing');const forceWrites=writes;forceToggle.click();
  for(let turn=0;forcePanel.busy&&turn<400;turn++)await new Promise(resolve=>setTimeout(resolve,10));
  check(forcePanel.review?.forceRepublish&&forcePanel.review.rows.every(row=>row.forceRepublish)&&writes===forceWrites,'Force option did not require a fresh read-only review');
  await options.onForce?.(forcePanel.contentEl);accepted=false;await forcePanel.publish();check(writes===forceWrites,'Declined force option wrote remotely');accepted=true;forcePanel.close();
  // R1: both recoveries run through the actual new UI button after a simulated
  // restart from the last durable mapping. Recovery itself never writes remotely.
  const restart=()=>{const snapshot=structuredClone(durable);for(const key of Object.keys(profile))delete profile[key];Object.assign(profile,snapshot);};
  const checkPrevious=async(panel,path,capture=false)=>{
    await panel.load();const row=panel.review.rows.find(row=>row.path===path);
    check(row?.status==='Conflict'&&row.previousPublication,'Changed source did not expose interrupted publication recovery');
    if(capture){panel.contentEl.querySelector('.cfs-authority-interrupted')?.scrollIntoView({block:'nearest'});await options.onRecovery?.(panel.contentEl);}
    const beforeWrites=writes,beforeTrashes=trashes,original=await app.vault.read(app.vault.getFileByPath(path));
    const button=[...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===plugin.t('Check previous publication'));
    check(button&&!button.disabled,'Previous-publication action missing');button.click();
    for(let turn=0;panel.busy&&turn<400;turn++)await new Promise(resolve=>setTimeout(resolve,10));
    check(!panel.busy&&!panel.review&&profile.pages['file:'+path].authoritative?.readyForReview,'UI read-only publication recovery failed: '+panel.status);
    check(writes===beforeWrites&&trashes===beforeTrashes,'Recovery sent a remote mutation');
    check(await app.vault.read(app.vault.getFileByPath(path))===original,'Recovery changed current source');
    const normal=await lib.publicationReview(app,client,profile,await lib.preparedNotes(app,config,undefined,undefined,profile),await client.catalog());
    check(normal.rows.find(row=>row.path===path).status==='Conflict','Recovery bypassed normal-publication authorization');
    await panel.load();check(panel.selected.has(path),'Current source was not eligible for new approval');
    await panel.publish();check(panel.result?.published===1&&!profile.pages['file:'+path].authoritative,'Fresh current-source approval failed: '+panel.status);
    check(await app.vault.read(app.vault.getFileByPath(path))===original,'Fresh publication rewrote source');panel.close();
  };
  const cancelledPath=source+'/Overview.md';
  records.get(profile.pages['file:'+cancelledPath].id).version.number++;
  records.get(profile.pages['file:'+cancelledPath].id).body.storage.value='<p>Remote before cancelled authority</p>';
  await lib.publishAuthoritative(app,client,profile,save,await lib.authoritativeReview(app,client,profile),[cancelledPath],[],{check:()=>{if(profile.pages['file:'+cancelledPath]?.authoritative){const error=new Error('synthetic cancellation after durable authority');error.name='AbortError';throw error;}}});
  restart();await app.vault.process(app.vault.getFileByPath(cancelledPath),()=> 'Edited after cancelled publication');
  const cancelledPanel=new lib.AuthoritativeModal(ui);cancelledPanel.open();await checkPrevious(cancelledPanel,cancelledPath,true);
  const completedPath=source+'/Diagram.md',completedId=profile.pages['file:'+completedPath].id;
  records.get(completedId).version.number++;records.get(completedId).body.storage.value='<p>Remote before lost save</p>';
  const writesBeforeLost=writes,imagesBefore=[...files.values()].reduce((n,items)=>n+items.length,0),pagesBefore=records.size;
  const saveLost=async()=>{const e=profile.pages['file:'+completedPath];if(writes>writesBeforeLost&&!e.authoritative&&!e.pending)throw new Error('synthetic final mapping save failure');await save();};
  await lib.publishAuthoritative(app,client,profile,saveLost,await lib.authoritativeReview(app,client,profile),[completedPath]);
  check(durable.pages['file:'+completedPath].pending&&durable.pages['file:'+completedPath].authoritative,'Lost-save durable journal missing');
  restart();await app.vault.process(app.vault.getFileByPath(completedPath),text=>'Current edit after restart\n'+text);
  const completedPanel=new lib.AuthoritativeModal(ui);completedPanel.open();await checkPrevious(completedPanel,completedPath);
  check(records.size===pagesBefore&&[...files.values()].reduce((n,items)=>n+items.length,0)===imagesBefore,'Recovery/fresh approval duplicated pages or Mermaid attachments');
  // Render the same generic diagram with independently fresh renderer caches.
  const generic='flowchart TB\n'+Array.from({length:18},(_,i)=>' N'+i+'[Stage '+i+'] --> N'+(i+1)).join('\n');
  const firstRenderer=new lib.LocalMermaid(),secondRenderer=new lib.LocalMermaid();
  try {const a=await firstRenderer.render(generic),cached=await firstRenderer.render(generic),b=await secondRenderer.render(generic);check(a.hash===cached.hash&&a.hash===b.hash,'Generic fresh-renderer image variation reproduced');}finally{firstRenderer.dispose();secondRenderer.dispose();}
  return{reviewReadOnly:true,cancelSafe:true,sourceUnchanged:true,partialTrash401:true,mermaidImageAndSource:true,freshGenericRendererStable:true,changedSourceStagedRecovery:true,changedSourceCompletedRecovery:true,recoveryReadOnly:true,freshApprovalRequired:true,noDuplicateRecoveryImages:true};
};
