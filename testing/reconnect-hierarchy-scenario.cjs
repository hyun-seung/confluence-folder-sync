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
  const clone=x=>structuredClone(x),client={config,spaceId:'300',catalog:async()=>new Map([...records].map(([id,item])=>[id,clone(item)])),get:async route=>clone(records.get(route.split('/').at(-1))),page:async id=>clone(records.get(id)),currentPages:async ids=>new Map(ids.filter(id=>records.has(id)).map(id=>[id,clone(records.get(id))])),attachments:async()=>[],pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,pageTitles:async title=>[...records.values()].filter(item=>item.type==='page'&&item.title===title).map(clone),create:async(type,title,parentId,value)=>{remoteWrites++;const item={id:String(next++),type,title,parentId,status:'current',spaceId:'300',version:{number:1},body:{storage:{value}}};records.set(item.id,item);return clone(item);},update:async()=>{remoteWrites++;throw Error('Unexpected remote update');},upload:async()=>{throw Error('Unexpected upload');}};
  const ui=Object.create(plugin);ui.data={...plugin.data,settings:config,profiles:{[lib.publicationTarget(config)]:profile}};ui.withConnection=async task=>task({client,profile,save:async()=>{}});ui.operation=async(_label,task)=>task({client,profile,save:async()=>{}});ui.confirm=async()=>accepted;ui.recordBackup=async()=>{};
  const dashboard=new lib.SyncDashboard(ui);dashboard.open();
  check(dashboard.contentEl.querySelector('[aria-label="'+ui.t('Active connection')+'"]'),'Prominent connection selector absent');
  check([...dashboard.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Add or manage connections')),'Prominent connection management absent');
  await options.onConnections?.(dashboard);dashboard.close();
  const reload=new lib.ReloadConfluenceModal(ui);reload.open();await reload.load();
  check(reload.review?.changes.length===2&&reload.review.rows.some(row=>row.status==='New remote page'),'Replacement IDs not previewed: '+reload.status);
  check(remoteWrites===0&&!app.vault.getFileByPath(source+'/01. Group/Current note.md'),'Read-only reload preview wrote files');await options.onReload?.(reload);
  const before=JSON.stringify(profile);await reload.apply();check(before===JSON.stringify(profile)&&remoteWrites===0,'Declined reload changed state');
  accepted=true;await reload.apply();check(!reload.review&&profile.pages['file:'+source+'/01. Group/Current note.md']?.id==='802','Reload UI failed: '+reload.status);check((await app.vault.read(app.vault.getFileByPath(source+'/01. Group/Current note.md'))).includes('Fresh content'),'Real converter did not import current body');check(remoteWrites===0,'Reload mutated Confluence');reload.close();
  await ensure(source+'/04. Empty/04-01. Child');
  const panel=new lib.AuthoritativeModal(ui);panel.open();await panel.load();check(panel.review?.folderRows.filter(row=>row.status==='New').length===2,'Empty directories not included: '+panel.status);
  const create=[...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Create folder structure only'));check(create&&!create.disabled,'Folder-only action disabled with unchanged notes');await options.onFolders?.(panel);
  await panel.createFolders();check(remoteWrites===2&&!panel.review,'Folder-only creation failed: '+panel.status);check(profile.pages['file:'+source+'/01. Group/Current note.md'].version===1,'Folder-only creation changed note baseline');panel.close();
  await ensure(source+'/05. First/Same');await ensure(source+'/06. Second/Same');
  const duplicate=new lib.AuthoritativeModal(ui);duplicate.open();await duplicate.load();check(duplicate.review?.folderRows.some(row=>row.reason?.includes('02-01')),'Actionable duplicate guidance absent');check(remoteWrites===2,'Duplicate review mutated remote');await options.onDuplicate?.(duplicate);duplicate.close();
  return {sameFolderReload:true,oldIdsRebound:true,reloadNoRemoteWrites:true,emptyFolderUI:true,duplicateAlert:true,prominentConnections:true};
};
