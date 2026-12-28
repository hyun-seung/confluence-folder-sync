// Shared synthetic remote + real DOM/Vault. Never consults a user vault or credential.
module.exports=async function freshFolderScenario(lib,plugin,options={}) {
 const check=(v,m)=>{if(!v)throw Error('Fresh folder: '+m);},app=plugin.app,language=plugin.language,width=options.width??innerWidth,clone=v=>structuredClone(v);
 const from='Fresh old-'+language+'-'+width,inbox='Fresh records-'+language+'-'+width;let to='Fresh new-'+language+'-'+width;
 if(!app.vault.getFolderByPath(from))await app.vault.createFolder(from);
 const original='An independent previous local draft\n';await app.vault.create(from+'/Previous.md',original);
 const records=new Map([['801',{id:'801',type:'folder',title:'Empty folder',parentId:'100',spaceId:'300',status:'current'}],['802',{id:'802',type:'page',title:'Current document',parentId:'100',spaceId:'300',status:'current',version:{number:1},body:{storage:{value:'<p>Current editable document</p><ac:structured-macro ac:name="code"><ac:parameter ac:name="language">mermaid</ac:parameter><ac:plain-text-body><![CDATA[flowchart LR\n A[Source] --> B[Stored]]]></ac:plain-text-body></ac:structured-macro><p><a href="https://example.atlassian.net/wiki/pages/viewpage.action?pageId=802">Source</a></p>'}}}]]);
 let writes=0,accepted=false,disk;
 const settings={...plugin.data.settings,source:from,inbox,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',email:'fixture@example.com',secretId:'synthetic-fresh',connectionMode:'read-only',allowPublish:false,autoCheck:false,autoPublish:false,mermaidMode:'code',excludedPaths:'',language};
 const ui=Object.create(plugin);ui.data={settings,activeConnectionId:'default',connectionSchema:1,connections:{default:{name:'Synthetic fresh',settings:lib.connectionSettings(settings)}},profiles:{[lib.publicationTarget(lib.validatedConfig(settings))]:{pages:{},folders:{},imports:{}}},history:[],backups:[],mappingBackups:[]};ui.connectionEpoch=0;ui.saving=Promise.resolve();ui.renameEvents=[];ui.expectedPathRenames=[];ui.confirmedFreshData=null;ui.persistenceHold=null;ui.running=false;
 ui.app=Object.create(app);Object.defineProperty(ui.app,'secretStorage',{value:{getSecret:()=> 'synthetic-fresh-not-a-credential'}});ui.automatic={clearTimers(){},configure(){}};
 ui.saveData=async value=>{disk=clone(value);};ui.loadData=async()=>clone(disk);disk=clone(ui.data);ui.persist=lib.ConfluenceFolderSync.prototype.persist;ui.exclusive=lib.ConfluenceFolderSync.prototype.exclusive;ui.applyRenames=lib.ConfluenceFolderSync.prototype.applyRenames;ui.previewFreshFolder=lib.ConfluenceFolderSync.prototype.previewFreshFolder;ui.downloadFreshFolder=lib.ConfluenceFolderSync.prototype.downloadFreshFolder;ui.endFreshFolder=lib.ConfluenceFolderSync.prototype.endFreshFolder;ui.confirm=async()=>accepted;ui.recordBackup=async()=>{};
 const client={spaceId:'300',check:async()=>{},catalog:async()=>new Map([...records].map(([id,r])=>[id,clone(r)])),get:async (route,params={})=>route.endsWith('/folders/100')?{id:'100',type:'folder',title:'Root',parentId:'99',spaceId:'300',status:'current'}:route.endsWith('/folders/100/descendants')?{results:clone([...records.values()].slice(0,params.limit??100))}:clone(records.get(route.split('/').at(-1))),page:async(id,version)=>{const page=clone(records.get(id));if(typeof version==='number')page.version.number=version;return page;},currentPages:async ids=>new Map(ids.map(id=>[id,clone(records.get(id))])),attachments:async()=>[],folderNameProperty:async()=>null,contentTitles:async()=>[],pageTitles:async()=>[],pageUrl:id=>'https://example.atlassian.net/wiki/pages/viewpage.action?pageId='+id,create:async()=>{writes++;throw Error('Forbidden remote write');},update:async()=>{writes++;throw Error('Forbidden remote write');}};
 ui.withConnection=(task,opts={})=>ui.exclusive(async()=>{
  if(ui.data.freshFolderImport&&!opts.fresh)throw Error('Fresh pending');opts.check?.();
  const config={...lib.validatedConfig(ui.data.settings),language,connectionId:'default',connectionContext:lib.connectionContext(ui)};client.config=config;
  config.checkLocalPathWrite=()=>opts.check?.();config.workingOwners=id=>Object.entries(ui.data.profiles).flatMap(([target,p])=>Object.entries(p.pages??{}).filter(([,e])=>e.id===id).map(([path])=>({target,path})));
  config.folderOwners=id=>Object.entries(ui.data.profiles).flatMap(([target,p])=>['folders','retiredFolders'].flatMap(group=>
    Object.entries(p[group]??{}).filter(([,e])=>e.id===id).map(([path])=>({target,path,retired:group==='retiredFolders'}))));
  config.folderNameOwner=id=>{
    const owners=config.folderOwners(id),owner=owners[0];
    return owner&&{...owner,unique:owners.length===1,entry:ui.data.profiles[owner.target][owner.retired?'retiredFolders':'folders'][owner.path]};
  };
  config.localPathOwners=(path,kind)=>lib.physicalPathOwners(ui.data.profiles,path,kind);config.localPathConnections=()=>[];
  const profile=ui.data.profiles[lib.publicationTarget(config)]??{pages:{},folders:{},imports:{}};
  client.readOnly=opts.readOnly===true;
  if(profile.syncRecovery&&!opts.syncRecovery&&!(opts.rebuild&&opts.fresh&&opts.readOnly&&opts.ephemeralProfile))throw Error('Recovery pending');
  config.verifySyncRecoveryPersistence=async expected=>JSON.stringify(disk.profiles[lib.publicationTarget(config)])===JSON.stringify(expected);
  return task({client,profile,config,save:()=>ui.persist()});
 });ui.operation=(_action,task,opts)=>ui.withConnection(task,opts);

 const sameSource=from+" current empty";await app.vault.createFolder(sameSource);
 const sameUI=Object.create(ui);sameUI.data=clone(ui.data);sameUI.data.settings.source=sameSource;sameUI.data.connections.default.settings=lib.connectionSettings(sameUI.data.settings);
 let sameConnects=0,idleOpened=0,idleModal;
 sameUI.withConnection=()=>{sameConnects++;throw Error("No network for same-source preview");};
 const same=new lib.FreshFolderModal(sameUI);same.open();same.destination=sameSource;same.render();
 // Select the existing current folder through the actual picker as reported on Windows.
 let samePicker;const originalPickerOpen=lib.VaultFolderPicker.prototype.onOpen;
 lib.VaultFolderPicker.prototype.onOpen=function(){samePicker=this;return originalPickerOpen.call(this);};
 try{[...same.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Browse or create folder')).click();}finally{lib.VaultFolderPicker.prototype.onOpen=originalPickerOpen;}
 samePicker.selected=sameSource;samePicker.render();await samePicker.use();check(!samePicker.opened,'same empty source picker failed');
 const previewButton=[...same.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Preview download'));previewButton.click();
 for(let wait=0;wait<100&&same.busy;wait++)await new Promise(r=>setTimeout(r,1));
 check(same.opened&&same.review?.sameSource&&sameConnects===0,'same-source Preview connected or navigated');
 const originalSyncOpen=lib.SyncChangesModal.prototype.onOpen;
 lib.SyncChangesModal.prototype.onOpen=function(){idleModal=this;idleOpened++;originalSyncOpen.call(this);check(!this.review&&!this.busy,'same-source navigation auto-checked');};
 try{[...same.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Check changes in current folder')).click();}finally{lib.SyncChangesModal.prototype.onOpen=originalSyncOpen;}
 check(!same.opened&&idleOpened===1&&sameConnects===0,'same-source explicit idle navigation failed');
 idleModal.close();
 let modal=new lib.FreshFolderModal(ui);modal.open();
 const dashboard=new lib.SyncDashboard(ui);dashboard.open();check([...dashboard.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Download to a new folder')),'dashboard main entry absent');dashboard.close();
 const occupied='Picker parent-'+language+'-'+width;await app.vault.createFolder(occupied);
 const hiddenText='Synthetic folder metadata, keep unchanged';
 if(app.vault.adapter.write)await app.vault.adapter.write(occupied+'/.space',hiddenText);else await app.vault.create(occupied+'/.space',hiddenText);
 const initialSettings=JSON.stringify(ui.data.settings),openPicker=lib.VaultFolderPicker.prototype.onOpen;let picker;
 lib.VaultFolderPicker.prototype.onOpen=function(){picker=this;return openPicker.call(this);};
 try{[...modal.contentEl.querySelectorAll('button')].find(b=>b.textContent===ui.t('Browse or create folder')).click();}finally{lib.VaultFolderPicker.prototype.onOpen=openPicker;}
 check(picker?.opened&&!picker.selectOnly,'fresh entry cannot create a folder');picker.selected=occupied;picker.render();await picker.use();
 check(picker.opened&&picker.status.includes('.space')&&picker.contentEl.querySelector('[role=status]'),'hidden occupied folder not explained');
 check(picker.contentEl.querySelector('[aria-label="'+ui.t('New folder name')+'"]'),'missing folder-name accessible input');await options.capture?.('fresh-picker-blocked',picker);
 picker.name='Confluence documents';await picker.create();check(!picker.status.includes('.space')&&app.vault.getFolderByPath(picker.selected),'could not create child from occupied parent: '+picker.status);await options.capture?.('fresh-picker-created',picker);
 to=picker.selected;await picker.use();check(!picker.opened&&modal.destination===to&&JSON.stringify(ui.data.settings)===initialSettings&&!ui.data.freshFolderImport,'choosing folder silently changed connection');
 const readHidden=()=>app.vault.adapter.read?app.vault.adapter.read(occupied+'/.space'):app.vault.read(app.vault.getFileByPath(occupied+'/.space'));check(await readHidden()===hiddenText,'hidden metadata modified');
 modal.render();
 const catalog=client.catalog;let release,entered;const enteredP=new Promise(r=>entered=r),gate=new Promise(r=>release=r);client.catalog=async()=>{entered();await gate;return catalog();};
 const pending=modal.load();await enteredP;check(modal.scanProgress&&modal.busy,'live progress absent');modal.scanProgress.network({type:'start'});modal.scanProgress.now=()=>modal.scanProgress.started+31000;lib.updateReviewProgress(modal);await options.capture?.('fresh-progress',modal);release();client.catalog=catalog;await pending;
 check(modal.review&&modal.review.remote.pages.length===1&&modal.review.remote.folders.length===1,'preview failed: '+modal.status);check(ui.data.settings.source===from&&!(await app.vault.adapter.list(to)).files.length&&!(await app.vault.adapter.list(to)).folders.length,'preview wrote destination');await options.capture?.('fresh-preview',modal);
 await modal.download();check(ui.data.settings.source===from&&!ui.data.freshFolderImport,'declined confirmation wrote state');accepted=true;
 const peerId='22222222-2222-2222-2222-222222222222',peerTarget=JSON.stringify(['https://example.atlassian.net','999','Independent peer-'+language+'-'+width]);
 disk.connections[peerId]={name:'Independent saved peer',settings:{...lib.connectionSettings(settings),source:'Independent peer-'+language+'-'+width,inbox:'Independent records-'+language+'-'+width}};
 disk.profiles[peerTarget]={pages:{['file:Independent peer-'+language+'-'+width+'/Keep.md']:{id:'899'}},folders:{},imports:{}};
 const peerConnection=clone(disk.connections[peerId]),peerProfile=clone(disk.profiles[peerTarget]);
 await modal.download();check(ui.persistenceHold&&!ui.data.freshFolderImport&&!app.vault.getFileByPath(to+'/Current document.md'),'external disk divergence was overwritten');await options.capture?.('fresh-disk-refresh',modal);modal.close();
 modal=new lib.FreshFolderModal(ui);modal.open();modal.destination=to;await modal.load();check(modal.review&&!ui.persistenceHold,'reopen did not reconcile untouched disk: '+modal.status);check(JSON.stringify(disk.connections[peerId])===JSON.stringify(peerConnection),'reopen lost peer connection');

 const create=app.vault.create;let fail=true;
 app.vault.create=async function(path,text){const file=await create.call(this,path,text);if(fail&&path===to+'/Current document.md'){fail=false;throw Error('Synthetic create response lost');}return file;};
 try{await modal.download();}finally{app.vault.create=create;}
 check(ui.data.freshFolderImport&&app.vault.getFileByPath(to+'/Current document.md'),'partial write lost intent: '+modal.status);check(!modal.scanTimer,'partial failure timer leaked');await options.capture?.('fresh-resumed',modal);modal.close();
 records.get('802').version.number=2;
 let resumed=new lib.FreshFolderModal(ui);resumed.open();await resumed.download();check(ui.data.freshFolderImport&&resumed.status,'changed remote should stop');
 const status=resumed.contentEl.querySelector('[role=status]'),body=resumed.contentEl.querySelector('.cfs-advanced-body');check(status&&status.compareDocumentPosition(body)&Node.DOCUMENT_POSITION_FOLLOWING,'error is below fields');await options.capture?.('fresh-blocked',resumed);
 resumed.close();const locked=new lib.FreshFolderModal(ui);locked.open();locked.contentEl.empty();const settingsTab=new lib.SyncSettings(ui);settingsTab.containerEl=locked.contentEl;settingsTab.display();
 check(!locked.contentEl.querySelector('select[aria-label=\"Manual sync access\"]'),'removed manual access control remains');check([...locked.contentEl.querySelectorAll('select')].every(el=>el.disabled),'pending connection/source selector enabled: '+JSON.stringify([...locked.contentEl.querySelectorAll('select')].map(el=>[el.getAttribute('aria-label'),el.value,el.disabled])));check([...locked.contentEl.querySelectorAll('button')].some(b=>b.textContent===ui.t('Resume fresh download')&&!b.disabled),'pending settings has no recovery entry');
 const pinned=JSON.stringify(disk);check(await lib.ConfluenceFolderSync.prototype.configureAutomaticPublication.call(ui,true)===false,'pending mode change succeeded');check(JSON.stringify(disk)===pinned,'pending mode change persisted');await options.capture?.('fresh-settings-locked',locked);locked.close();const priorStatus=resumed.status;resumed=new lib.FreshFolderModal(ui);resumed.status=priorStatus;resumed.open();

 const beforeProfile=clone(ui.data.profiles[lib.publicationTarget(client.config)]),beforeText=await app.vault.read(app.vault.getFileByPath(to+'/Current document.md'));check(beforeText.includes('```mermaid')&&beforeText.includes('A[Source] --> B[Stored]')&&beforeText.includes('https://example.atlassian.net/wiki/pages/viewpage.action?pageId=802'),'fresh Markdown/Mermaid/link conversion changed');
 await resumed.finish();check(!ui.data.freshFolderImport&&ui.data.freshFolderReceipts.at(-1).outcome==='finished-partial','finish did not clear orchestration');check(JSON.stringify(ui.data.profiles[lib.publicationTarget(client.config)])===JSON.stringify(beforeProfile),'finish changed item journals');check(await app.vault.read(app.vault.getFileByPath(to+'/Current document.md'))===beforeText,'finish changed bytes');await options.capture?.('fresh-finished-partial',resumed);resumed.close();
 // Serialized reload, then execute the existing ordinary recovery routine and UI review.
 ui.data=clone(disk);ui.confirmedFreshData=clone(disk);ui.saving=Promise.resolve();const ordinary=new lib.SyncChangesModal(ui);ordinary.open();await ordinary.load();check(ordinary.review,'ordinary sync unavailable after finish: '+ordinary.status);ordinary.close();
 await ui.withConnection(({client,profile,save})=>lib.recoverWorkingImport(app,client,profile,save,'802'));
 check(!ui.data.profiles[lib.publicationTarget(client.config)].pages['file:'+to+'/Current document.md'].workingImport,'ordinary import recovery did not run');
 // A second fresh import is now clean and completes through the same entry.
 const complete=new lib.FreshFolderModal(ui);complete.open();complete.destination=to+' again';await complete.load();check(complete.review,'second preview failed: '+complete.status);
 const saveForCounts=ui.saveData,catalogForCounts=client.catalog,getForCounts=client.get;
 let savedRelease,savedEntered,finalRelease,finalEntered,failFinal=true;
 const savedGate=new Promise(r=>savedRelease=r),savedReady=new Promise(r=>savedEntered=r),finalGate=new Promise(r=>finalRelease=r),finalReady=new Promise(r=>finalEntered=r);let savedStopped=false;
 ui.saveData=async value=>{const intent=value.freshFolderImport,p=intent&&value.profiles[intent.newTarget];
   if(!savedStopped&&p&&Object.values(p.pages).some(e=>e.workingImport)){savedStopped=true;savedEntered();await savedGate;}
   return saveForCounts(value);
 };
 client.catalog=async()=>{if(complete.scanProgress?.fresh?.validation==='running'){finalEntered();await finalGate;}return catalogForCounts();};
 client.get=async (...args)=>{if(failFinal&&complete.scanProgress?.fresh?.validation==='running'&&args[0].endsWith('/folders/100')){failFinal=false;throw Error('Synthetic final root permission denied');}return getForCounts(...args);};
 const downloading=complete.download();await savedReady;
 check(complete.scanProgress.fresh.documents.done===0&&complete.scanProgress.fresh.folders.done===1,'journal counted as a saved document or root counted as a folder');
 await options.capture?.('fresh-saved-partial',complete);
 complete.scanProgress.network({type:'retry',milliseconds:15000});lib.updateReviewProgress(complete);await options.capture?.('fresh-saved-waiting',complete);complete.scanProgress.retryUntil=0;
 savedRelease();await finalReady;
 check(complete.scanProgress.fresh.documents.done===1&&complete.scanProgress.fresh.folders.done===1&&complete.scanProgress.fresh.validation==='running','all saved final validation state absent');
 check(!complete.contentEl.querySelector('progress').hasAttribute('value'),'all saved displayed completed bar before final validation');await options.capture?.('fresh-final-pending',complete);
 finalRelease();await downloading;ui.saveData=saveForCounts;client.catalog=catalogForCounts;client.get=getForCounts;
 check(!complete.completed&&ui.data.freshFolderImport&&complete.lastFreshProgress.fresh.documents.done===1,'failed final validation lost saved counters');await options.capture?.('fresh-final-failed',complete);complete.close();
 const completed=new lib.FreshFolderModal(ui);completed.open();
 client.catalog=async()=>{if(completed.scanProgress?.fresh?.validation==='running'){check(completed.scanProgress.fresh.documents.done===1&&completed.scanProgress.fresh.folders.done===1,'resumed counts not initialized from verified rows');await options.capture?.('fresh-counts-resumed',completed);}return catalogForCounts();};
 await completed.download();client.catalog=catalogForCounts;check(completed.completed&&!ui.data.freshFolderImport,'second download failed: '+completed.status);await options.capture?.('fresh-complete',completed);completed.close();
 // Persist a no-file page intent, then acknowledge its exact local-only archival on the next fresh run.
 const absentRoot=to+' missing',absent=new lib.FreshFolderModal(ui);absent.open();absent.destination=absentRoot;await absent.load();
 app.vault.create=async function(path,text){if(path===absentRoot+'/Current document.md')throw Error('Synthetic permission denied');return create.call(this,path,text);};
 try{await absent.download();}finally{app.vault.create=create;}
 check(ui.data.freshFolderImport&&!app.vault.getFileByPath(absentRoot+'/Current document.md'),'no-file intent fixture failed');await absent.finish();absent.close();records.get('802').version.number++;
 const retire=new lib.FreshFolderModal(ui);retire.open();retire.destination=to+' refreshed';await retire.load();check(retire.review?.retained,'local-only acknowledgement absent: '+retire.status);
 const download=()=>[...retire.contentEl.querySelectorAll('button')].find(b=>b.textContent===ui.t('Download'));check(download()?.disabled,'local journals silently retired');
 const toggle=retire.contentEl.querySelector('input[type=checkbox],.checkbox-container');check(toggle,'acknowledgement control absent');toggle.click();check(retire.acknowledged&&!download()?.disabled,'acknowledgement did not enable download');await options.capture?.('fresh-local-only-retirement',retire);
 await retire.download();check(retire.completed&&!ui.data.freshFolderImport,'acknowledged fresh failed: '+retire.status);retire.close();
 // Exercise the two actions with the same synthetic remote. On desktop
 // this uses the real test vault and Obsidian's local trash.
 ui.data.settings.downloadOnly=true;
 await ui.persist();
 let only=new lib.SyncChangesModal(ui);only.open();
 const action=key=>[...only.contentEl.querySelectorAll('button')].find(b=>b.textContent===ui.t(key));
 const backupControl=()=>only.contentEl.querySelector('input[type=checkbox],.checkbox-container');
 check(action('Sync latest changes')&&action('Reset and download again'),'download actions missing');
 check(!action('Review uploads')&&!action('Review whole folder')&&!action('Manage Confluence items')&&!action('Review folder names'),
   'Download-only workspace offers publication or remote cleanup');
 check(action('Page versions and snapshots') && action('Review reload') && action('Sync exclusions'),
   'Download-only workspace lost safe backup, repair or exclusion tools');
 const disclosure=only.contentEl.querySelector('.cfs-reader-reset');
 check(disclosure&&!disclosure.open&&disclosure.contains(action('Reset and download again'))&&!disclosure.contains(action('Sync latest changes')),'reader recovery is not separate from normal sync');
 disclosure.querySelector('summary').click();
 check(disclosure.open,'reader recovery did not expand');
 check(backupControl()&&!backupControl().checked&&!backupControl().classList.contains('is-enabled')&&!only.keepFolderBackup,'folder backup should default off');
 backupControl().click();check(only.keepFolderBackup,'backup switch ignored');
 backupControl().click();check(!only.keepFolderBackup,'backup switch did not turn off');
 const waitIdle=async()=>{for(let i=0;i<1000&&only.busy;i++)await new Promise(r=>setTimeout(r,10));check(!only.busy,'download UI did not settle');};
 action('Sync latest changes').click();await waitIdle();
 check(only.status===ui.t('Locations updated {locations} · Imported {imported} · Remaining {remaining}',{locations:0,imported:0,remaining:0}),'incremental review: '+only.status);
 check(only.contentEl.querySelector('.cfs-download-result')&&disk.connections.default.lastDownload?.time,'download summary or timestamp missing');
 const s=ui.data.settings;
 ui.data.downloadSchedule={minutes:15,scope:JSON.stringify([ui.data.activeConnectionId,s.folderUrl,s.source,s.inbox,s.email,s.secretId,s.excludedPaths,s.mermaidMode])};
 await ui.persist();only.render();
 const prefs=new lib.FolderRulesModal(only);prefs.open();
 const fast=prefs.contentEl.querySelector('input[type=checkbox],.checkbox-container');
 check(fast,'missing reader settings');
 fast.click();
 const saveRules=[...prefs.contentEl.querySelectorAll('button')].find(b=>b.textContent===ui.t('Save folder rules'));
 saveRules.click();
 for(let i=0;i<200&&prefs.opened;i++)await new Promise(r=>setTimeout(r,10));
 check(!prefs.opened&&disk.connections.default.quickChecks&&disk.downloadSchedule?.minutes===15,'reader preference lost automatic schedule: '+prefs.contentEl.textContent);
 for(const paused of [true,false]){
   action(paused?'Pause automatic downloads':'Resume automatic downloads').click();
   for(let i=0;i<200&&disk.downloadSchedule?.paused!==paused;i++)await new Promise(r=>setTimeout(r,10));
   check(disk.downloadSchedule?.paused===paused&&disk.downloadSchedule.minutes===15,'automatic pause state lost');
 }
 delete ui.data.downloadSchedule;await ui.persist();only.render();
 const batch=client.currentPages;
 client.currentPages=async()=>new Map();
 try {
   action('Sync latest changes').click();await waitIdle();
   check(action('Retry remaining downloads')&&only.downloadRemaining?.length===1,'missing scoped retry: '+only.status);
   const retryList=[...only.contentEl.querySelectorAll('summary')].find(item=>item.textContent===ui.t('Can retry · {count}',{count:1}));
   check(retryList,'missing retry group');retryList.click();
   for(let i=0;i<100&&!action('Open current connection');i++)await new Promise(r=>setTimeout(r,10));
   check(action('Open current connection'),'missing direct connection link');
 } finally {client.currentPages=batch;}
 action('Retry remaining downloads').click();await waitIdle();
 check(!action('Retry remaining downloads')&&only.status===ui.t('Locations updated {locations} · Imported {imported} · Remaining {remaining}',{locations:0,imported:0,remaining:0}),'retry should not write an unchanged page: '+only.status);
 const originalConfirm=ui.confirm;let approved=false;
 const editFile=app.vault.getFileByPath(ui.data.settings.source+'/Current document.md');
 await app.vault.process(editFile,text=>text+'\nTemporary draft\n');
 ui.confirm=async()=>false;
 action('Sync latest changes').click();await waitIdle();
 check(!action('Retry remaining downloads'),'edited note incorrectly offered retry');
 const needsReview=[...only.contentEl.querySelectorAll('summary')].find(node=>node.textContent===ui.t('PC edits kept ({count})',{count:1}));
 check(needsReview,'missing protected edits group: '+only.status);
 needsReview.click();
 for(let i=0;i<100&&!action('Open local document');i++)await new Promise(r=>setTimeout(r,10));
 check(action('Open local document'),'missing local document action');
 const openVersions=lib.SyncDashboard.prototype.onOpen;
 let history;
 try {
   client.pageVersions=async()=>[{number:1,author:{displayName:'Test Editor'},createdAt:'2024-02-01T00:00:00Z'}];
   lib.SyncDashboard.prototype.onOpen=function(){history=this;return openVersions.call(this);};
   check(action('View edit history'),'missing history shortcut');
   action('View edit history').click();
   for(let i=0;i<250&&history?.busy;i++)await new Promise(r=>setTimeout(r,10));
   const compare=history?.contentEl.querySelector('.cfs-version-list button');
   check(compare&&history.contentEl.textContent.includes('Test Editor')&&client.readOnly,'history unavailable: '+history?.status);
   compare.click();
   for(let i=0;i<250&&history.busy;i++)await new Promise(r=>setTimeout(r,10));
   check(history.difference&&client.readOnly&&history.before===1,'history comparison failed: '+history.status);
 } finally { history?.close();lib.SyncDashboard.prototype.onOpen=openVersions;delete client.pageVersions; }
 const differences=[...only.contentEl.querySelectorAll('summary')].find(node=>node.textContent===ui.t('Version differences'));
 check(differences,'missing differences action');differences.click();
 for(let i=0;i<250&&!only.contentEl.querySelector('.cfs-text-diff');i++)await new Promise(r=>setTimeout(r,10));
 check(only.contentEl.querySelector('.cfs-text-diff')&&(await app.vault.read(editFile)).includes('Temporary draft'),'comparison failed or modified local draft: '+differences.parentElement.textContent);
 const open=lib.ConflictModal.prototype.onOpen;
 let editor;
 try {
   lib.ConflictModal.prototype.onOpen=function(){editor=this;return open.call(this);};
   check(action('Compare and merge') && action('Take Confluence version') && !action('Upload my PC version'),'Kept note has no safe follow-up action');
   action('Compare and merge').click();await waitIdle();
   editor.chooseWhole('remote');
   check(editor?.opened && editor.text===editor.review.remote && !editor.reviewUploadButton,'Kept note editor failed: '+only.contentEl.querySelector('.cfs-resolution-options')?.textContent);
   await editor.apply(true);
   check(editor.opened && !editor.savedResult,'Download-only allowed an upload handoff');
   await editor.apply();
   check(editor.opened && (await app.vault.read(editFile)).includes('Temporary draft'),'Cancel lost the PC draft');
   ui.confirm=async()=>true;
   await editor.apply();
   check(!editor.opened && only.opened && !ui.downloadReport.kept && !only.downloadRemaining.length &&
     await app.vault.read(editFile)===editor.review.remote,'Kept note did not resolve in place: '+editor.status);
 } finally { editor?.close();lib.ConflictModal.prototype.onOpen=open; }
 check(await lib.digest(await app.vault.read(editFile))===ui.data.profiles[lib.publicationTarget(client.config)].pages['file:'+editFile.path].sourceHash,'Restored text does not match its saved baseline');
 ui.confirm=async(_title,summary)=>{approved=summary.includes(ui.t('Send verified old copies to the vault trash after replacement.'));return approved;};
 // The page endpoint can omit type even though the hierarchy identifies a page.
 // A real change at the first write must still stop and keep the reset resumable.
 const pageDetail=client.page;
 let changeOnce=true;
 client.page=async(...args)=>{
   const page=await pageDetail(...args);
   delete page.type;
   if(changeOnce&&Object.values(ui.data.folderRebuild?.profile.pages??{}).some(entry=>entry.workingImport)){
     page.version.number++;changeOnce=false;
   }
   return page;
 };
 try{
   action('Reset and download again').click();await waitIdle();
   check(!changeOnce&&action('Resume reset')&&action('Reset and download again')&&only.status.includes(ui.t('Reset and download again')),'missing reset recovery guidance: '+only.status);
   check(only.lastFreshProgress?.fresh?.documents.done===0&&only.lastFreshProgress.fresh.folders.done===1,'incorrect interrupted reset counts');
   only.close();only=new lib.SyncChangesModal(ui);only.open();
   if(language==='ko'){
     const stopped=disk.folderRebuild.ticket,accept=ui.confirm;
     ui.confirm=async()=>false;
     action('Reset and download again').click();await waitIdle();
     check(disk.folderRebuild.ticket===stopped,'declining restart changed the saved reset');
     ui.confirm=async(title,summary,button)=>button===ui.t('Start a new preview')||accept(title,summary,button);
     action('Reset and download again').click();await waitIdle();
   }else {action('Resume reset').click();await waitIdle();}
 }finally{client.page=pageDetail;}
 const done=ui.t('Folder replaced · {count} documents verified',{count:1});
 check(approved&&only.status.startsWith(done)&&!ui.data.folderRebuild,'reset: '+only.status);
 if(app.vault.adapter.getBasePath)check(only.status===done,'desktop cleanup: '+only.status);
 check(!only.keepFolderBackup,'backup persisted');
 // Stop just after a saved location plan, close the panel, and reopen it.
 // Change the remote again so continuing the old plan cannot solve this.
 const target=lib.publicationTarget(client.config), originalSave=ui.saveData;
 records.get('802').title='Temporary remote name';
 records.get('802').version.number++;
 ui.saveData=async data=>{
   await originalSave(data);
   if(data.profiles[target]?.syncRecovery) only.cancelled=true;
 };
 try{action('Sync latest changes').click();await waitIdle();}finally{ui.saveData=originalSave;}
 check(disk.profiles[target].syncRecovery,'cancelled move was not saved: '+only.status);
 const pendingTicket=disk.profiles[target].syncRecovery.ticket;
 only.close();only=new lib.SyncChangesModal(ui);only.open();
 check(action('Verify and continue saved changes')&&action('Reset and download again')&&!action('Sync latest changes'),'reset missing on interrupted location screen');
 check(!only.keepFolderBackup,'recovery screen opted into a full backup');
 for(const name of ['Reset and download again','Verify and continue saved changes']){
   const button=action(name);
   button.scrollIntoView({block:'nearest'});
   const box=button.getBoundingClientRect(),pane=only.contentEl.getBoundingClientRect();
   check(box.width>0&&box.height>0&&box.left>=pane.left-1&&box.right<=pane.right+1&&box.top>=pane.top-1&&box.bottom<=pane.bottom+1,'unreachable recovery action '+name);
 }
 records.get('802').title='Current document';
 records.get('802').version.number++;
 let asked=false;
 ui.confirm=async(_title,summary)=>{asked=summary.includes(ui.t('This ends the interrupted location change after replacement. The saved plan is archived. Nothing is uploaded.'));return false;};
 action('Reset and download again').click();await waitIdle();
 check(asked&&disk.profiles[target].syncRecovery?.ticket===pendingTicket&&!disk.folderRebuild,'cancelled reset lost recovery: '+only.status);
 ui.confirm=async()=>true;
 action('Reset and download again').click();await waitIdle();
 check(only.status.startsWith(done)&&!disk.profiles[target].syncRecovery&&!disk.folderRebuild&&action('Sync latest changes'),'interrupted reset did not finish: '+only.status);
 only.close();ui.confirm=originalConfirm;
 ui.data.settings.downloadOnly=false;await ui.persist();
 // Normal connections can reset without changing modes or reusing a stale upload review.
 only=new lib.SyncChangesModal(ui);only.open();
 const reset=action('Reset and download again'),standardSettings=clone(ui.data.settings);
 check(reset&&!reset.closest('details')&&action('Check changes')&&action('Check downloads')&&action('Review latest download'),'standard download or reset missing on the main screen');
 check([...only.contentEl.querySelectorAll('button')].filter(b=>b.textContent===ui.t('Review latest download')).length===1,'duplicate download actions');
 const rect=reset.getBoundingClientRect(),view=only.contentEl.getBoundingClientRect();
 check(rect.width>0&&rect.height>0&&rect.left>=view.left-1&&rect.right<=view.right+1&&rect.bottom<=view.bottom+1,'standard reset is clipped');
 action('Review latest download').click();await waitIdle();
 check(only.review&&only.status===ui.t('No changes to apply.')&&ui.syncSummary?.text===only.status,'unexpected initial download review: '+only.status);
 records.get('802').version.number++;
 ui.confirm=async()=>true;
 action('Review latest download').click();await waitIdle();
 check(only.latestResult?.remaining===0&&only.contentEl.querySelector('.cfs-download-result')&&client.readOnly,'standard approval result missing: '+only.status);
 await only.load(false);
 const standardReview=only.review;
 check(standardReview&&action('Reset and download again'),'standard reset missing after review: '+only.status);
 let standardApproval=false;
 ui.confirm=async(_title,summary)=>{
   standardApproval=summary.includes(ui.t('Nothing is uploaded during this reset. Your connection settings stay the same.'));
   return false;
 };
 action('Reset and download again').click();await waitIdle();
 check(standardApproval&&only.review===standardReview&&!disk.folderRebuild,'declined standard reset disturbed the review');
 only.contentEl.querySelector('.cfs-reset-controls input[type=checkbox],.cfs-reset-controls .checkbox-container').click();
 check(only.keepFolderBackup,'standard backup control failed');
 ui.confirm=async()=>true;
 action('Reset and download again').click();await waitIdle();
 check(only.status.startsWith(done)&&!only.review&&!only.selected.size&&!only.keepFolderBackup&&action('Check changes'),'standard reset failed: '+only.status);
 check(client.readOnly&&JSON.stringify(disk.settings)===JSON.stringify(standardSettings),'standard reset changed connection settings or used a writable client');
 // Old work must not hide the reset action, or require finishing a remote write.
 for(const key of ['folderNameOperation','remoteLinkReleasePending','localFolderCleanup','remoteTrash']){
   ui.data.profiles[target][key]={};only.render();
   check(action('Reset and download again')&&!action('Sync latest changes'),'reset missing for '+key);
   delete ui.data.profiles[target][key];
 }
 ui.data.profiles[target].renameConflicts=[];
 ui.data.profiles[target].remoteTrash={rows:[{id:'802',state:'unknown'}]};
 await ui.persist();only.render();
 let archived=false;
 ui.confirm=async(_title,summary)=>{
   archived=summary.includes(ui.t('Archive previous tasks after replacement. No uploads or deletions will be retried. Automatic uploads will be off.'));
   return archived;
 };
 action('Reset and download again').click();await waitIdle();
 check(archived&&client.readOnly&&only.status.startsWith(done)&&!disk.profiles[target].remoteTrash&&
   !disk.profiles[target].renameConflicts&&!disk.settings.autoPublish,'stale work blocked reset: '+only.status);
 const missingPath=ui.data.settings.source, savedTree=missingPath+'-outside';
 await app.vault.rename(app.vault.getFolderByPath(missingPath),savedTree);
 const nameProperty={id:'910',key:'confluence-folder-sync.logical-folder-name',version:{number:1},
   value:{schema:'confluence-folder-sync/folder-name/v1',rootId:'999',folderId:'801',spaceId:'300',parentId:'100',remoteTitle:'Old folder',localName:'Old folder'}};
 client.folderNameProperty=async id=>id==='801'?clone(nameProperty):null;
 let aliasPreview=false;
 ui.confirm=async(_title,summary)=>{
   aliasPreview=summary.includes(missingPath+'/Empty folder [801]')&&summary.includes(ui.t('Different root folder'))&&
     !summary.includes('CFS-stage-')&&!summary.includes('Old folder');
   return false;
 };
 action('Reset and download again').click();await waitIdle();
 check(aliasPreview&&
   !disk.folderRebuild&&!app.vault.getFolderByPath(missingPath),'missing folder diagnostic: '+only.status);
 nameProperty.value.rootId='100';
 let createApproved=false;
 ui.confirm=async(_title,summary)=>{
   createApproved=summary.includes(ui.t('Create {path} with {count} verified Confluence documents. No previous folder exists.',{path:missingPath,count:1})) &&
     summary.includes(ui.t('Use the current Confluence structure for {count} renamed or moved folders.\n{paths}',{count:1,paths:missingPath+'/Empty folder'})) &&
     !summary.includes('CFS-stage-') &&
     !summary.includes(ui.t('Send verified old copies to the vault trash after replacement.'));
   return createApproved;
 };
 action('Reset and download again').click();await waitIdle();
 check(createApproved&&only.status===ui.t('Folder created · {count} documents verified',{count:1})&&
   disk.profiles[target].folders['dir:'+missingPath+'/Empty folder']?.recoveredName?.ticket &&
   app.vault.getFileByPath(savedTree+'/Current document.md')&&app.vault.getFileByPath(missingPath+'/Current document.md'),
   'missing folder not recreated: '+only.status);
 // Exercise a real Vault rename and the ordinary review after a name recovery.
 const beforeMove=missingPath+'/Empty folder', afterMove=missingPath+'/New folder';
 records.set('807',{...clone(records.get('802')),id:'807',title:'Moved note',parentId:'801',
   body:{storage:{value:'<p>Original</p>'}}});
 await ui.withConnection(async({client,profile,save})=>{
   const incoming=await lib.reviewWorkingFolder(app,client,profile);
   await lib.applyWorkingFolder(app,client,profile,save,incoming,['807'],()=>{});
 });
 const renameFolder=async(oldPath,newPath)=>{
   await app.vault.rename(app.vault.getFolderByPath(oldPath),newPath);
   ui.renameEvents.push({oldPath,newPath});await ui.applyRenames();
 };
 await renameFolder(beforeMove,afterMove);
 await only.load(false);
 const moveRow=only.review?.rows.find(row=>row.id==='807');
 check(moveRow?.group==='Outgoing','folder move not offered: '+[only.status,only.group,moveRow?.reason,moveRow?.outgoing?.reason,moveRow?.incoming?.reason]);
 only.tabButtons.get('Outgoing').click();
 const selectMove=action('Select these moves');
 check(selectMove,'missing group action: '+only.group);
 selectMove.click();
 check(only.selectedRows('Outgoing').length===1,'move selection missing');
 let checkedMove=false;
 ui.confirm=async(_title,summary)=>{
   checkedMove=summary.includes(beforeMove+' → '+afterMove)&&summary.includes(ui.t('Keep page IDs and move the selected documents. Previous folders stay in Confluence.'));
   return false;
 };
 await only.applyDirection('Outgoing');
 check(checkedMove&&!writes,'move confirmation missing or cancellation wrote remotely: '+only.status);
 await renameFolder(afterMove,beforeMove);
 await only.load(false);
 check(only.review?.rows.find(row=>row.id==='807')?.group==='Unchanged','undo did not restore the mapping: '+only.status);
 records.delete('807');
 nameProperty.value.rootId='999';
 let approvedCurrentNames=false;
 ui.confirm=async(_title,summary,button)=>{
   approvedCurrentNames=button===ui.t('Use current names and download')&&summary.includes(missingPath+'/Empty folder [801]')&&
     summary.includes(ui.t('Different root folder'))&&!summary.includes('Old folder');
   return approvedCurrentNames;
 };
 action('Reset and download again').click();await waitIdle();
 const recovered=disk.profiles[target].folders['dir:'+missingPath+'/Empty folder'];
 check(approvedCurrentNames&&only.status.startsWith(done)&&recovered?.nameProof?.ignored==='root'&&
   recovered.recoveredName?.ticket&&!disk.settings.autoPublish&&app.vault.getFileByPath(missingPath+'/Current document.md'),
   'current-name recovery failed: '+only.status);
 const aliasAction='Confirm folder links on this PC';
 check(action('Check changes')&&!action('Check changes').disabled,'ordinary review blocked by a saved alias');
 action('Check changes').click();await waitIdle();
 check(action(aliasAction)&&only.review.aliasLinks.rows[0].mode==='verify','missing local link action: '+only.status);
 let aliasPrompt=false;
 ui.confirm=async(_title,summary,button)=>{
   aliasPrompt=button===ui.t(aliasAction)&&summary.includes(beforeMove+' [801]')&&!summary.includes('Old folder');
   return false;
 };
 action(aliasAction).click();await waitIdle();
 check(aliasPrompt&&!disk.profiles[target].folders['dir:'+beforeMove].recoveredName.confirmed,'link cancellation failed');
 ui.confirm=async()=>true;
 action(aliasAction).click();await waitIdle();
 check(disk.profiles[target].folders['dir:'+beforeMove].recoveredName.confirmed&&
   only.review?.aliasLinks?.rows[0].mode==='confirmed'&&!action(aliasAction)&&!writes,'local confirmation failed: '+only.status);
 only.close();ui.confirm=originalConfirm;
 // Actual synthetic Vault rename, production queue dispatch, then the ordinary Import/Upload review.
 const renamedFrom=ui.data.settings.source+'/Current document.md',renamedTo=ui.data.settings.source+'/Renamed document.md';
 const retired=Object.entries(ui.data.profiles).filter(([,p])=>p.freshArchive).map(([key,p])=>[key,JSON.stringify(p)]);
 await app.vault.rename(app.vault.getFileByPath(renamedFrom),renamedTo);ui.renameEvents.push({oldPath:renamedFrom,newPath:renamedTo});await ui.applyRenames();
 for(const[key,text]of retired)check(JSON.stringify(ui.data.profiles[key])===text,'rename changed historical retirement evidence');
 const renamedReview=new lib.SyncChangesModal(ui);renamedReview.open();await renamedReview.load();check(renamedReview.review&&!/Cannot convert/.test(renamedReview.status??''),'fresh rename ordinary review failed: '+renamedReview.status);await options.capture?.('fresh-rename-review',renamedReview);renamedReview.close();

 check(await app.vault.read(app.vault.getFileByPath(from+'/Previous.md'))===original,'original bytes changed');check(writes===0,'remote mutation');check(JSON.stringify(disk.connections[peerId])===JSON.stringify(peerConnection)&&JSON.stringify(disk.profiles[peerTarget])===JSON.stringify(peerProfile),'peer metadata changed');
 check(await readHidden()===hiddenText,'hidden metadata changed after downloading');
 return {cancelledLocationReset:true,downloadOnlyActions:true,folderBackupDefaultOff:true,sameFolderReset:true,occupiedHiddenExplained:true,createAndChooseChild:true,hiddenMetadataKept:true,diskRefreshPreservesPeers:true,pendingSettingsBlocked:true,mainEntry:true,readOnly:true,previewNoWrites:true,explicitConfirmation:true,liveProgress:true,partialResume:true,finishKeepsJournals:true,ordinaryRecovery:true,secondFreshComplete:true,durableCounts:true,finalValidationCounts:true,finalFailureCounts:true,renameOrdinaryReview:true,localOnlyAcknowledgement:true,originalBytesKept:true,noRemoteWrites:true};
};
