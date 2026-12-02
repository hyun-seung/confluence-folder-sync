// Runs unchanged in the real browser and native synthetic vault; source text is private to this fixture.
module.exports = async function exclusionsScenario(lib, plugin, options = {}) {
  const check=(value,message)=>{if(!value)throw new Error(message);};
  const t=(key,values)=>plugin.t(key,values), source='ExclusionsUI-'+plugin.language;
  await plugin.app.vault.createFolder(source);await plugin.app.vault.createFolder(source+'/Personal');
  const keep=await plugin.app.vault.create(source+'/Keep.md','# Keep');
  const draft=await plugin.app.vault.create(source+'/Draft.md','# Draft');
  await plugin.app.vault.create(source+'/Personal/Secret.md','# Synthetic private note');
  await plugin.app.vault.createBinary(source+'/Personal/image.png',new Uint8Array([1,2]).buffer);
  const ui=Object.create(plugin);ui.connectionEpoch=300;ui.app=Object.create(plugin.app);
  let sourceReads=0,binaryReads=0,saves=0,failNext=false,remoteFail=false,remoteReads=0;
  ui.app.vault=new Proxy(plugin.app.vault,{get(target,key){if(key==='read')return()=>{sourceReads++;throw new Error('Exclusion UI must not read notes');};if(key==='readBinary')return()=>{binaryReads++;throw new Error('Exclusion UI must not read binaries');};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
  Object.defineProperty(ui.app,'secretStorage',{value:{getSecret:id=>id==='synthetic'?'synthetic-exclusion-token':null}});
  const settings={...plugin.data.settings,source,inbox:'Exclusion backups',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',
    email:'fixture@example.com',secretId:'synthetic',excludedPaths:'',autoCheck:false,autoPublish:true,allowPublish:true,connectionMode:'publisher'};
  ui.data={...lib.loadConnections({settings}),profiles:{},history:[],backups:[],mappingBackups:[]};
  const config=lib.validatedConfig(ui.data.settings), target=lib.publicationTarget(config);
  ui.data.profiles[target]={pages:{['file:'+source+'/Draft.md']:{id:'901',version:1,title:'Draft',parent:'100'}},folders:{},imports:{}};
  const profiles=JSON.stringify(ui.data.profiles),baseSettings=JSON.stringify(ui.data.settings);
  ui.saving=Promise.resolve();ui.running=false;ui.applyRenames=async()=>{};ui.automatic={configure:()=>{}};
  ui.exclusive=task=>lib.ConfluenceFolderSync.prototype.exclusive.call(ui,task);
  ui.persist=()=>lib.ConfluenceFolderSync.prototype.persist.call(ui);
  ui.saveData=async snapshot=>{saves++;if(failNext){failNext=false;throw new Error('Synthetic persistence failure');}ui.disk=structuredClone(snapshot);};
  const client={
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
config:{...config,source},check:async()=>{},catalog:async()=>{remoteReads++;if(remoteFail)throw new Error('Synthetic remote unavailable');return new Map([
    ['901',{id:'901',title:'Draft',parentId:'100',type:'page',status:'current',version:{number:1}}],
    ['905',{id:'905',title:'Personal',parentId:'100',type:'folder'}],
    ['902',{id:'902',title:'Remote',parentId:'905',type:'page',status:'current',version:{number:1}}],
  ]);}};
  ui.withConnection=async task=>task({client,profile:ui.data.profiles[target]});
  ui.previewSyncExclusions=(...args)=>lib.ConfluenceFolderSync.prototype.previewSyncExclusions.call(ui,...args);
  const button=(panel,key)=>[...panel.contentEl.querySelectorAll('button')].find(node=>node.textContent===t(key));
  let callback=0;
  let panel=new lib.SyncExclusionsModal(ui,()=>{callback++;});panel.open();
  check(!panel.draft.size&&button(panel,'Save exclusion rules').disabled,'Empty default exclusions or Save guard failed');
  const search=panel.contentEl.querySelector('[aria-label="'+t('Find a file or folder')+'"]');search.value='Personal';search.dispatchEvent(new Event('input',{bubbles:true}));
  const picker=panel.contentEl.querySelector('[aria-label="'+t('Source files and folders')+'"]');
  check([...picker.options].some(option=>option.value==='Personal/'),'Existing source folder is unavailable in picker');
  picker.value='Personal/';picker.dispatchEvent(new Event('change',{bubbles:true}));button(panel,'Add exclusion').click();
  check(panel.draft.has('Personal/')&&!panel.preview,'Picker failed to add a draft-only folder rule');
  panel.add('Draft.md');check(saves===0&&JSON.stringify(ui.data.settings)===baseSettings,'Draft selection saved without review');
  panel.query='';panel.render();await panel.loadPreview();
  check(panel.preview.entries.filter(item=>!item.directory).length===3&&panel.preview.remote.length===2,'Local and remote exclusion counts are incorrect: '+JSON.stringify({rules:panel.rulesText(),local:panel.preview.entries,remote:panel.preview.remote,error:panel.preview.remoteError}));
  check(!button(panel,'Save exclusion rules').disabled&&sourceReads===0&&binaryReads===0,'Metadata-only preview read note content or cannot be saved');
  await options.onLoaded?.(panel.contentEl);
  panel.close();check(saves===0&&JSON.stringify(ui.data.settings)===baseSettings,'Closing a draft changed saved rules');

  panel=new lib.SyncExclusionsModal(ui,()=>{callback++;});panel.open();panel.add('Personal/');panel.add('Draft.md');await panel.loadPreview();
  await panel.save();
  check(!panel.opened&&callback===1&&lib.isSyncExcluded({source,excludedPaths:ui.data.settings.excludedPaths},draft.path)&&!ui.data.settings.autoPublish,'Reviewed save did not apply rules and turn off automatic uploads');
  check(ui.data.connections[ui.data.activeConnectionId].settings.excludedPaths===ui.data.settings.excludedPaths,'Saved connection did not retain its rules');
  check(JSON.stringify(ui.data.profiles)===profiles&&sourceReads===0&&binaryReads===0,'Rule save changed mappings or read documents');
  check(!lib.setupTemplate(ui.data.settings).includes('Personal')&&!lib.setupTemplate(ui.data.settings).includes('Draft'),'Private rule paths leaked into templates');

  const old=ui.data.settings.excludedPaths;
  panel=new lib.SyncExclusionsModal(ui);panel.open();
  const manual=panel.contentEl.querySelector('.cfs-exclusion-manual');manual.open=true;
  const pathInput=manual.querySelector('textarea');pathInput.value='Future';pathInput.dispatchEvent(new Event('input',{bubbles:true}));
  [...manual.querySelectorAll('button')].find(node=>node.textContent===t('Add exclusion')).click();
  check(panel.draft.has('Future/'),'Manual relative folder entry did not create a draft rule');
  remoteFail=true;await panel.loadPreview();
  check(panel.preview.remoteError&&!button(panel,'Save exclusion rules').disabled,'Unavailable remote list blocked offline local rule review');
  failNext=true;await panel.save();
  check(panel.opened&&panel.status&&ui.data.settings.excludedPaths===old&&!ui.data.settings.autoPublish&&!panel.preview,'Failed save lost old rules or left stale review ready');panel.close();

  panel=new lib.SyncExclusionsModal(ui);panel.open();panel.add('Keep.md');await panel.loadPreview();
  await plugin.app.vault.create(source+'/Personal/Late.md','# Late');await panel.save();
  check(panel.opened&&ui.data.settings.excludedPaths===old&&panel.status,'A changed exclusion list saved without a fresh preview');panel.close();

  panel=new lib.SyncExclusionsModal(ui);panel.open();panel.add('Keep.md');await panel.loadPreview();ui.connectionEpoch++;await panel.save();
  check(ui.data.settings.excludedPaths===old&&panel.opened&&panel.status,'A stale connection applied exclusions');panel.close();

  let release,reached;const pending=new Promise(resolve=>{reached=resolve;});
  ui.previewSyncExclusions=()=>{reached();return new Promise(resolve=>{release=resolve;});};
  panel=new lib.SyncExclusionsModal(ui);panel.open();panel.add('Keep.md');const loading=panel.loadPreview();await pending;panel.close();release([]);await loading;
  check(!panel.preview&&ui.data.settings.excludedPaths===old,'Closing preparation left a later exclusion review or saved a rule');

  // Explain bulk selection for an import-only view without silently enabling uploads.
  ui.data.settings.allowPublish=false;ui.data.settings.autoPublish=false;
  const sync=new lib.SyncChangesModal(ui);sync.open();sync.review={rows:[
    {key:'out',group:'Outgoing',title:'Synthetic upload',path:keep.path,outgoing:{status:'Changed'}},
    {key:'conflict',group:'Conflict',title:'Synthetic conflict',path:draft.path},
    {key:'same',group:'Unchanged',title:'Synthetic unchanged',path:source+'/Same.md'},
  ]};sync.group='Outgoing';sync.render();
  const select=button(sync,'Select visible changes');
  check(select.disabled&&sync.eligibilityEl.textContent.includes('1')&&sync.eligibilityEl.textContent.includes(t('Available in this list: {count}',{count:0})),'Disabled upload candidates were not explained in bulk selection');
  ui.data.settings.allowPublish=true;sync.render();button(sync,'Select visible changes').click();
  check(sync.selected.size===1&&sync.selected.has('out'),'Eligible bulk selection picked conflicts or failed to include the upload candidate');
  const marker=sync.connectionContext;
  button(sync,'Sync exclusions').click();check(sync.exclusionsPanel?.opened,'Main sync exclusion entrypoint is missing');sync.exclusionsPanel.close();sync.close();
  check(JSON.stringify(ui.data.profiles)===profiles&&sourceReads===0&&binaryReads===0,'Exclusion controls changed source data');
  return {sourcePicker:true,draftOnly:true,reviewBeforeSave:true,metadataOnly:true,remotePreview:true,offlineFallback:true,
    perConnection:true,privateTemplates:true,rollback:true,stalePreview:true,staleConnection:true,autoUploadOff:true,bulkEligibilityExplained:true,mainEntrypoint:true};
};
