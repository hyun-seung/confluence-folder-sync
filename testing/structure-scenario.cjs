// Shared browser/native scenario: actual DOM and Vault APIs; synthetic remote only.
module.exports = async function structureScenario(lib, plugin, options = {}) {
 const check=(value,message)=>{if(!value)throw Error(message);},app=plugin.app;
 const source='Docs/Structure-'+plugin.language,old=source+'/01. Before',destination=source+'/02. Design ⚙️';
 for(const path of [source,old,old+'/Parent branch',old+'/Nested'])if(!app.vault.getFolderByPath(path))await app.vault.createFolder(path);
 const originals=new Map([[old+'/Parent.md','Parent overview'],[old+'/Parent branch/Child.md','Child content'],[old+'/Nested/Overview.md','Service overview']]);
 for(const[path,text]of originals)await app.vault.create(path,text);
 const config={...plugin.data.settings,origin:'https://example.atlassian.net',folderId:'100',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',source,inbox:'Structure backups-'+plugin.language,allowPublish:true,connectionMode:'publisher',mermaidMode:'code',language:plugin.language,excludedPaths:''};
 let writes=0,accepted=false,next=3001,saves=0;const records=new Map(),profile={pages:{},folders:{},imports:{}};
 const client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config,spaceId:'300',catalog:async()=>new Map([...records].map(([id,item])=>[id,structuredClone(item)])),get:async route=>structuredClone(records.get(route.split('/').at(-1))),page:async id=>structuredClone(records.get(id)),pageTitles:async title=>[...records.values()].filter(page=>page.type==='page'&&page.title===title),pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,attachments:async()=>[],
  create:async(type,title,parentId,value)=>{writes++;const item={id:String(next++),type,title,parentId,spaceId:'300',status:'current',version:{number:1},body:{storage:{value}}};records.set(item.id,item);return structuredClone(item);},
  update:async(page,value,message,target)=>{writes++;const item=records.get(page.id);check(item.version.number===page.version.number,'stale fixture update');item.version={number:item.version.number+1,message};item.body.storage.value=value;if(target){item.title=target.title;item.parentId=target.parent;}return structuredClone(item);},
  trash:async(kind,id)=>{check(kind==='folder','Structure cleanup tried to trash a page');check(![...records.values()].some(item=>String(item.parentId)===id),'Nonempty folder delete');writes++;records.delete(id);},
  upload:async()=>{throw Error('No fixture assets expected');}};
 const save=async()=>{saves++;};
 const initial=await lib.publicationReview(app,client,profile,await lib.preparedNotes(app,config),await client.catalog());await lib.publishSelection(app,client,profile,save,initial,initial.rows.map(row=>row.path));
 const parent=profile.pages['file:'+old+'/Parent.md'].id,child=profile.pages['file:'+old+'/Parent branch/Child.md'].id;
 await app.vault.rename(app.vault.getFolderByPath(old+'/Parent branch'),old+'/Parent');profile.pages['file:'+old+'/Parent/Child.md']=profile.pages['file:'+old+'/Parent branch/Child.md'];delete profile.pages['file:'+old+'/Parent branch/Child.md'];originals.set(old+'/Parent/Child.md',originals.get(old+'/Parent branch/Child.md'));originals.delete(old+'/Parent branch/Child.md');
 records.delete(profile.folders['dir:'+old+'/Parent branch'].id);delete profile.folders['dir:'+old+'/Parent branch'];records.get(child).parentId=parent;profile.pages['file:'+old+'/Parent/Child.md'].parent=parent;
 profile.folders['dir:'+old+'/Parent']={id:parent,title:'Parent',parent:profile.folders['dir:'+old].id,remoteKind:'page'};
 await app.vault.rename(app.vault.getFolderByPath(old+'/Nested'),old+'/New Nested');lib.rekeySource(profile,old+'/Nested',old+'/New Nested');originals.set(old+'/New Nested/Overview.md',originals.get(old+'/Nested/Overview.md'));originals.delete(old+'/Nested/Overview.md');
 // Use the same real Vault subtree rename as the user flow; no file-only removal of folders.
 const oldFolder=app.vault.getFolderByPath(old);check(oldFolder&&!app.vault.getAbstractFileByPath(destination),'Synthetic move destination is occupied');
 await app.vault.rename(oldFolder,destination);lib.rekeySource(profile,old,destination);
 check(!app.vault.getAbstractFileByPath(old)&&app.vault.getFolderByPath(destination),'Synthetic folder rename did not preserve the moved subtree');
 writes=saves=0;const ui=Object.create(plugin);ui.data={...plugin.data,settings:config,profiles:{[lib.publicationTarget(config)]:profile}};
 ui.withConnection=async task=>task({client,profile,save});ui.operation=async(_name,task)=>task({client,profile,save});ui.confirm=async()=>accepted;
 const panel=new lib.StructureModal(ui);panel.open();check(writes===0&&saves===0&&!panel.review,'Opening structure tool performed work');await options.onIdle?.(panel);
 await panel.load();check(panel.review&&panel.selected.size===3&&!panel.cleanupMode,'Structure preview failed: '+panel.status);check(writes===0&&saves===0,'Structure preview wrote remotely');
 check(panel.contentEl.textContent.includes(old)&&panel.contentEl.textContent.includes(destination),'Old/new path preview missing');
 const toggle=panel.contentEl.querySelector('[aria-label="'+destination+'/Parent.md"]');check(toggle&&toggle.tabIndex>=0,'Structure selection inaccessible');toggle.focus();const body=panel.contentEl.querySelector('.cfs-advanced-body'),scroll=body.scrollTop;toggle.click();check(!panel.selected.has(destination+'/Parent.md')&&toggle.isConnected&&body.scrollTop===scroll,'Structure selection lost state/scroll');toggle.click();
 await options.onMoves?.(panel);
 const before=JSON.stringify(profile);await panel.apply();check(writes===0&&JSON.stringify(profile)===before,'Declined structure confirmation wrote');
 accepted=true;await panel.apply();check(panel.result?.published===3&&!panel.result.publicationError,'Structure apply failed: '+panel.status);check(profile.pages['file:'+destination+'/Parent.md'].id===parent&&records.get(child).parentId===parent,'Structural parent identity changed');
 await options.onApplied?.(panel);
 check([...panel.contentEl.querySelectorAll('button')].some(button=>button.textContent===ui.t('Review old empty folders')),'Cleanup next step missing after apply');
 await panel.load(true);check(panel.cleanupMode&&panel.cleanupSelected.size===0&&panel.applyButton,'Cleanup was selected automatically');
 const empty=panel.review.cleanup.find(row=>row.status==='Trash');check(empty,'No verified empty retired folder offered');
 await options.onCleanup?.(panel);
 const cleanupToggle=panel.contentEl.querySelector('[aria-label="'+empty.path+'"]');cleanupToggle.click();check(panel.cleanupSelected.size===1,'Folder selection did not work');
 await panel.apply();check(panel.result?.trashed===1,'Reviewed old empty folder was not trashed: '+panel.status);
 await panel.load(false);check(!panel.cleanupMode&&panel.activeRows().length===0,'Reopening document review after cleanup found repeated changes');
 for(const[path,text]of originals)check(await app.vault.read(app.vault.getFileByPath(destination+path.slice(old.length)))===text,'Applying structure changed local original');
 panel.close();return { previewReadOnly:true,declinedNoWrites:true,stableParentIds:true,cleanupSeparateAndUnselected:true,originalsUnchanged:true,repeatedReviewStable:true };
};
