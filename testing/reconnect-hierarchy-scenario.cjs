// Shared browser/native scenario. Real local Vault + DOM, synthetic remote only.
module.exports = async function reconnectHierarchyScenario(lib, plugin, options = {}) {
  const check=(value,message)=>{if(!value)throw Error('Reload/hierarchy: '+message);},app=plugin.app;
  const source='Docs/Reload-'+plugin.language,inbox='Reload backups-'+plugin.language;
  const ensure=async path=>{let p='';for(const name of path.split('/')){p=p?p+'/'+name:name;if(!app.vault.getFolderByPath(p))await app.vault.createFolder(p);}};
  await ensure(source);
  const config={...plugin.data.settings,source,inbox,origin:'https://example.atlassian.net',folderId:'100',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',allowPublish:true,connectionMode:'publisher',mermaidMode:'code',language:plugin.language,excludedPaths:''};
  const records=new Map([['801',{id:'801',type:'folder',title:'01. Group',parentId:'100',spaceId:'300',status:'current'}],['802',{id:'802',type:'page',title:'Current note',parentId:'801',spaceId:'300',status:'current',version:{number:1},body:{storage:{value:'<h1>Current Confluence</h1><p>Fresh content</p>'}}}]]);
  const profile={folders:{['dir:'+source+'/01. Group']:{id:'701',title:'01. Group',parent:'100'}},pages:{['file:'+source+'/01. Group/Current note.md']:{id:'702',title:'Current note',parent:'701',version:1}},imports:{}};
  let remoteWrites=0,accepted=false,next=900;
  const clone=x=>structuredClone(x),client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',catalog:async()=>new Map([...records].map(([id,item])=>[id,clone(item)])),get:async route=>clone(records.get(route.split('/').at(-1))),page:async id=>clone(records.get(id)),currentPages:async ids=>new Map(ids.filter(id=>records.has(id)).map(id=>[id,clone(records.get(id))])),attachments:async()=>[],pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,pageTitles:async title=>[...records.values()].filter(item=>item.type==='page'&&item.title===title).map(clone),create:async(type,title,parentId,value)=>{remoteWrites++;const item={id:String(next++),type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value}}};records.set(item.id,item);return clone(item);},update:async()=>{remoteWrites++;throw Error('Unexpected remote update');},upload:async()=>{throw Error('Unexpected upload');}};
  const ui=Object.create(plugin);ui.data={...plugin.data,settings:config,profiles:{[lib.publicationTarget(config)]:profile}};ui.withConnection=async task=>task({client,profile,save:async()=>{}});ui.operation=async(_label,task)=>task({client,profile,save:async()=>{}});ui.confirm=async()=>accepted;ui.recordBackup=async()=>{};
  const dashboard=new lib.SyncDashboard(ui);dashboard.open();
  check(dashboard.contentEl.querySelector('[aria-label="'+ui.t('Active connection')+'"]'),'Prominent connection selector absent');
  check([...dashboard.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Add or manage connections')),'Prominent connection management absent');
  const reloadButton=()=>[...dashboard.contentEl.querySelectorAll('button')].find(b=>b.textContent===ui.t('Review reload'));
  const actions=label=>[...dashboard.contentEl.querySelectorAll('button')].filter(b=>b.textContent===ui.t(label));
  check(actions('Manage Confluence items').length===1&&actions('Manage Confluence items')[0].closest('.cfs-advanced'),'Routine remote management competes with working-folder sync');
  check(actions('Manage connections')[0]?.closest('.setting-item')?.textContent.includes(ui.t('Connections and recovery')),'Link repair was mislabeled as saved account management');
  profile.remoteTrash={state:'pending'};dashboard.render();
  check(actions('Check interrupted Confluence cleanup').length===1&&!actions('Check interrupted Confluence cleanup')[0].closest('details'),'Pending cleanup is duplicated or hidden');
  delete profile.remoteTrash;
  Object.assign(dashboard,{pages:[{id:'old'}],pageId:'old',versions:[{number:2}],filter:'Old path',difference:{text:'Old diff'},
    review:{hunks:[]},backup:'Old backup',status:'Old status',contentBackup:false,noCopyAcknowledged:true,advancedOpen:true});
  dashboard.connectionChanged();
  check(!dashboard.pages.length&&!dashboard.versions.length&&!dashboard.pageId&&!dashboard.filter&&!dashboard.difference&&!dashboard.review&&
    !dashboard.status&&!dashboard.backup&&dashboard.contentBackup&&!dashboard.noCopyAcknowledged&&!dashboard.advancedOpen,'A different connection inherited page choices, text or consent');
  check(reloadButton()?.closest('details')&&!dashboard.contentEl.querySelector('.cfs-advanced').open,'quiescent reload not tucked into advanced tools');
  profile.reconnect={state:'pending'};dashboard.render();
  check([...dashboard.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Continue folder reload')&&!b.closest('details')),'pending reload hidden in advanced tools');delete profile.reconnect;
  profile.localPathOperation={kind:'root'};dashboard.render();
  check([...dashboard.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Continue interrupted folder change')&&!b.closest('details')),'pending folder recovery hidden');delete profile.localPathOperation;dashboard.render();
  await options.onConnections?.(dashboard);dashboard.close();
  const heldCatalog=()=>{const previous=client.catalog;let release,enter;const gate=new Promise(r=>release=r),started=new Promise(r=>enter=r);client.catalog=async()=>{enter();await gate;return previous();};return {started,release:()=>{client.catalog=previous;release();}};};
  const reload=new lib.ReloadConfluenceModal(ui);reload.open();const waitReview=heldCatalog(),pendingReview=reload.load();await waitReview.started;try{check(reload.busy&&reload.contentEl.querySelector('.cfs-scan-indicator'),'Pending reload review invisible');check(!app.vault.getFileByPath(source+'/01. Group/Current note.md'),'Pending review wrote a note');}finally{waitReview.release();}await pendingReview;check(!reload.scanTimer&&!reload.scanProgress,'Reload review timer leaked');
  check(reload.review?.changes.length===2&&reload.review.rows.some(row=>row.status==='New remote page'),'Replacement IDs not previewed: '+reload.status);
  check(remoteWrites===0&&!app.vault.getFileByPath(source+'/01. Group/Current note.md'),'Read-only reload preview wrote files');await options.onReload?.(reload);
  const before=JSON.stringify(profile);await reload.apply();check(before===JSON.stringify(profile)&&remoteWrites===0,'Declined reload changed state');
  accepted=true;const waitApply=heldCatalog(),pendingApply=reload.apply();await waitApply.started;try{check(reload.busy&&reload.contentEl.querySelector('.cfs-scan-indicator'),'Pending reload apply invisible');check(!app.vault.getFileByPath(source+'/01. Group/Current note.md'),'Pending revalidation wrote a note');}finally{waitApply.release();}await pendingApply;check(!reload.scanTimer&&!reload.scanProgress,'Reload apply timer leaked');check(!reload.review&&profile.pages['file:'+source+'/01. Group/Current note.md']?.id==='802','Reload UI failed: '+reload.status);check((await app.vault.read(app.vault.getFileByPath(source+'/01. Group/Current note.md'))).includes('Fresh content'),'Real converter did not import current body');check(remoteWrites===0,'Reload mutated Confluence');reload.close();
  await ensure(source+'/04. Empty/04-01. Child');
  const panel=new lib.AuthoritativeModal(ui);panel.open();await panel.load();check(panel.review?.folderRows.filter(row=>row.status==='New').length===2,'Empty directories not included: '+panel.status);
  const create=[...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Apply folder structure only'));check(create&&!create.disabled,'Folder-only action disabled with unchanged notes');await options.onFolders?.(panel);
  await panel.createFolders();check(remoteWrites===2&&!panel.review,'Folder-only creation failed: '+panel.status);check(profile.pages['file:'+source+'/01. Group/Current note.md'].version===1,'Folder-only creation changed note baseline');panel.close();
  await ensure(source+'/05. First/Same');await ensure(source+'/06. Second/Same');
  const duplicate=new lib.AuthoritativeModal(ui);duplicate.open();await duplicate.load();check(duplicate.review?.folderRows.filter(row=>row.localName==='Same').every(row=>row.title!==row.localName&&row.status==='New'),'Remote-only folder aliases absent');check(remoteWrites===2,'Duplicate review mutated remote');const aliases=duplicate.contentEl.querySelector('.cfs-folder-aliases');check(aliases,'Folder-name details absent');aliases.open=true;await options.onDuplicate?.(duplicate);duplicate.close();
  await ensure(source+'/07. Repaired');
  const oldPath=source+'/Old local/Repair note.md',newPath=source+'/07. Repaired/Specific repair note.md';
  await app.vault.create(newPath,'Keep my edited draft');
  records.set('951',{id:'951',type:'folder',title:'Old remote folder',parentId:'100',spaceId:'300',status:'current'});
  records.set('952',{id:'952',type:'page',title:'Repair note',parentId:'951',spaceId:'300',status:'current',version:{number:1}});
  profile.folders['dir:'+source+'/Old local']={id:'951',title:'Old remote folder',parent:'100'};
  profile.pages['file:'+oldPath]={id:'952',title:'Repair note',parent:'951',version:1,sourceHash:'preserved-baseline',bodyHash:'preserved-body'};
  const repair=new lib.LocalLinkRepairModal(ui);repair.open();await repair.load();
  check(repair.review?.choices.length===1&&repair.review.blocked.length>0,'Changed filename did not require an explicit local choice');
  const choice=repair.contentEl.querySelector('select[aria-label="'+oldPath+'"]');check(choice,'Manual missing-note choice absent');choice.value=newPath;choice.dispatchEvent(new Event('change',{bubbles:true}));await repair.load();
  check(repair.review?.changes.length===2&&!repair.review.blocked.length,'Repair pair preview failed: '+repair.status);await options.onRepair?.(repair);
  await repair.apply();check(profile.pages['file:'+newPath]?.id==='952'&&profile.pages['file:'+newPath]?.sourceHash==='preserved-baseline','Repair lost ID or baseline');check(await app.vault.read(app.vault.getFileByPath(newPath))==='Keep my edited draft','Repair changed note text');check(remoteWrites===2,'Repair mutated remote content');repair.close();
  return {sameFolderReload:true,oldIdsRebound:true,reloadNoRemoteWrites:true,emptyFolderUI:true,remoteFolderAliases:true,localLinkRepair:true,prominentConnections:true};
};
