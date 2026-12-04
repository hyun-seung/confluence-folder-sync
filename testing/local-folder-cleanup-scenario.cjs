// Native-only synthetic producer: actual Vault, metadata storage, nonrecursive
// syscall and DOM; all Confluence responses are fixture data, never network.
module.exports = async function localFolderCleanupScenario(lib, plugin, options = {}) {
  const check=(value,message)=>{if(!value)throw Error('Empty-folder scenario: '+message);};
  const app=plugin.app,language=options.language??plugin.language,width=options.width??1280;
  const source='Cleanup '+language+' '+width, inbox='Cleanup records '+language+' '+width;
  const ui=Object.create(plugin), clone=value=>structuredClone(value);
  ui.data=lib.loadPluginData({settings:{...plugin.data.settings,language,source,inbox,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',email:'fixture@example.com',secretId:'synthetic-cleanup',connectionMode:'publisher',allowPublish:true,autoCheck:false,autoPublish:false,mermaidMode:'code',excludedPaths:''}});
  ui.data.connections.default.name='Synthetic connection';ui.data.connections.default.settings=lib.connectionSettings(ui.data.settings);ui.data.profiles={};ui.data.freshPersistence=1;
  ui.connectionEpoch=0;ui.saving=Promise.resolve();ui.renameEvents=[];ui.expectedPathRenames=[];ui.persistenceHold=null;ui.running=false;ui.automatic={clearTimers(){},configure(){}};
  ui.app=Object.create(app);Object.defineProperty(ui.app,'secretStorage',{value:{getSecret:()=> 'synthetic-not-a-credential'}});
  const statePath=app.vault.configDir+'/plugins/confluence-folder-sync/cleanup-'+language+'-'+width+'.json';
  ui.saveData=async value=>app.vault.adapter.write(statePath,JSON.stringify(value));ui.loadData=async()=>JSON.parse(await app.vault.adapter.read(statePath));
  ui.persist=lib.ConfluenceFolderSync.prototype.persist;ui.exclusive=lib.ConfluenceFolderSync.prototype.exclusive;ui.applyRenames=lib.ConfluenceFolderSync.prototype.applyRenames;ui.recordOperation=lib.ConfluenceFolderSync.prototype.recordOperation;ui.recordBackup=lib.ConfluenceFolderSync.prototype.recordBackup;ui.previewFreshFolder=lib.ConfluenceFolderSync.prototype.previewFreshFolder;
  ui.t=(key,values)=>lib.translate(language,key,values);
  const oldTitle='Old empty folder with a long descriptive name',records=new Map(),page=(id,type,title,parentId='100')=>({id,type,title,parentId,spaceId:'300',status:'current',...(type==='page'?{version:{number:1},body:{storage:{value:'<p>Base</p>'}}}:{})});
  for(const row of [['601','folder',oldTitle],['602','folder','Files stay'],['603','folder','Parent empty'],['604','folder','Child empty','603'],['701','page','Current']])records.set(row[0],page(...row));
  let catalogs=0,gets=0,cloudWrites=0;
  const client={spaceId:'300',check:async()=>{},catalog:async()=>{catalogs++;return new Map([...records].map(([id,value])=>[id,clone(value)]));},get:async route=>{gets++;if(route.endsWith('/folders/100'))return{id:'100',type:'folder',spaceId:'300',status:'current'};const row=records.get(route.split('/').at(-1));if(!row)throw new lib.ApiError('synthetic folder read',404);return clone(row);},page:async id=>clone(records.get(id)),currentPages:async ids=>new Map(ids.filter(id=>records.has(id)).map(id=>[id,clone(records.get(id))])),attachments:async()=>[],folderNameProperty:async()=>null,contentTitles:async()=>[],pageTitles:async()=>[],pageUrl:id=>'https://example.atlassian.net/wiki/pages/viewpage.action?pageId='+id,create:async()=>{cloudWrites++;throw Error('No cloud writes');},update:async()=>{cloudWrites++;throw Error('No cloud writes');}};
  ui.withConnection=(task,opts={})=>ui.exclusive(async()=>{
    opts.check?.();const config={...lib.validatedConfig(ui.data.settings),connectionId:'default',connectionContext:lib.connectionContext(ui),language};client.config=config;client.check=async()=>opts.check?.();client.reviewProgress=opts.onProgress;
    const target=lib.publicationTarget(config),profile=ui.data.profiles[target]??={pages:{},folders:{},imports:{}};
    config.checkLocalPathWrite=()=>opts.check?.();config.workingOwners=id=>Object.entries(profile.pages).filter(([,entry])=>entry.id===id).map(([path])=>({target,path}));config.folderOwners=id=>Object.entries(profile.folders).filter(([,entry])=>entry.id===id).map(([path])=>({target,path}));config.localPathOwners=(path,kind)=>lib.physicalPathOwners(ui.data.profiles,path,kind);config.localPathConnections=()=>[];
    config.prepareCleanupPersistence=()=>{check(ui.freshBaseConfirmed&&ui.freshSavingScopes>0,'unconfirmed native storage');ui.data.freshPersistence=1;};
    return task({client,profile,config,save:()=>ui.persist()});
  },{fresh:Boolean(opts.fresh)});
  ui.operation=(action,task,opts)=>ui.withConnection(context=>ui.recordOperation(action,()=>task(context)),opts);
  await app.vault.createFolder(source);await ui.saveData(ui.data);ui.confirmedFreshData=clone(ui.data);ui.freshBaseConfirmed=true;
  // Create ownership through the actual reviewed importer, including empty folders.
  await ui.withConnection(async({client,profile,save})=>{const review=await lib.reviewWorkingFolder(app,client,profile);await lib.applyWorkingFolder(app,client,profile,save,review,[...review.rows.map(row=>row.id),...review.folderRows.filter(row=>["New remote folder","Resume folder import"].includes(row.status)).map(row=>row.key)],r=>ui.recordBackup(r));},{fresh:true});
  const target=lib.publicationTarget(client.config),profile=ui.data.profiles[target];check(profile.folders['dir:'+source+'/'+oldTitle]?.id==='601','importer did not create folder owner');
  const beforeText=await app.vault.read(app.vault.getFileByPath(source+'/Current.md'));
  await app.vault.adapter.write(source+'/Files stay/.space','synthetic hidden metadata must remain');
  for(const id of ['601','602','603','604'])records.delete(id);
  const cleanup=new lib.LocalFolderCleanupModal(ui);cleanup.open();
  const catalogBeforeProgress=client.catalog;let releaseProgress,enteredProgress;const progressGate=new Promise(resolve=>releaseProgress=resolve),progressEntered=new Promise(resolve=>enteredProgress=resolve);let pause=true;
  client.catalog=async()=>{if(pause){pause=false;enteredProgress();await progressGate;}return catalogBeforeProgress();};
  const reviewing=cleanup.run('review');await progressEntered;check(cleanup.busy&&cleanup.scanProgress,'live cleanup progress absent');await options.capture?.('cleanup-progress',cleanup);releaseProgress();await reviewing;client.catalog=catalogBeforeProgress;
  check(cleanup.review?.rows.length===4,'cleanup review failed: '+cleanup.status);check(cleanup.selected.size===0,'automatically selected cleanup');check(cleanup.review.rows.find(row=>row.id==='602')?.eligible===false,'hidden file not protected');
  await options.capture?.('cleanup-unproven',cleanup);
  const old=cleanup.review.rows.find(row=>row.id==='601');
  let region=[...cleanup.contentEl.querySelectorAll('.cfs-cleanup-row')].find(row=>row.querySelector('.cfs-cleanup-path')?.textContent===old.path);
  check(region,'folder row missing');const firstToggle=region.querySelector('.checkbox-container')??region.querySelector('input[type=checkbox]');check(firstToggle,'acknowledgement toggle missing');firstToggle.click();
  check(cleanup.attestations.has(old.key),'actual acknowledgement control failed');
  region=[...cleanup.contentEl.querySelectorAll('.cfs-cleanup-row')].find(row=>row.querySelector('.cfs-cleanup-path')?.textContent===old.path);
  const toggles=region.querySelectorAll('.checkbox-container, input[type=checkbox]');toggles[toggles.length-1].click();check(cleanup.selected.has(old.key),'actual selection control failed');await options.capture?.('cleanup-attested',cleanup);
  let confirmations=0;
  ui.confirm=async(title,summary,label)=>{confirmations++;check(summary.includes(old.path),'final exact path absent');let resolve;const pending=new Promise(r=>resolve=r),modal=new lib.Confirmation(app,title,summary,label,ui.t('Cancel'),resolve);modal.open();await options.capture?.('cleanup-confirm',modal);modal.contentEl.querySelector('.mod-cta').click();return pending;};
  await cleanup.run('apply');check(!profile.localFolderCleanup&&!await app.vault.adapter.stat(old.path),'full native cleanup did not finish: '+cleanup.status);check(profile.lastLocalFolderCleanup.rows[0].origin==='user-attested-local-cleanup','404 origin relabeled');check(confirmations===1,'confirmation bypassed');check((await ui.loadData()).profiles[target].lastLocalFolderCleanup,'native disk receipt absent');await options.capture?.('cleanup-complete',cleanup);cleanup.close();
  // Invoke the production writer with a real file injection at the OS boundary.
  const racePath=source+'/Parent empty/Child empty',review=await ui.withConnection(({client,profile})=>lib.prepareLocalFolderCleanup(app,client,profile),{fresh:true,localCleanup:true});
  const race=review.rows.find(row=>row.path===racePath),fs=options.nativeFs;
  check(fs&&race?.eligible,'native boundary fixture absent');const originalRmdir=fs.rmdir;let crossed=false,rejected=false;
  fs.rmdir=async function(absolute,...args){check(args.length===0,'recursive/options used');crossed=true;await app.vault.adapter.write(racePath+'/.arrived','keep boundary sentinel');return originalRmdir.call(this,absolute);};
  try{await ui.operation('Synthetic boundary arrival',({client,profile,save})=>lib.applyLocalFolderCleanup(app,client,profile,save,review,[race.key],[race.key]),{fresh:true,localCleanup:true});}catch{rejected=true;}finally{fs.rmdir=originalRmdir;}
  check(crossed&&rejected&&await app.vault.adapter.read(racePath+'/.arrived')==='keep boundary sentinel','actual boundary file lost');check(profile.folders[race.key]&&profile.localFolderCleanup,'boundary lost mapping or journal');
  const serialized=await ui.loadData();ui.data=lib.loadPluginData(serialized);ui.confirmedFreshData=clone(serialized);ui.saving=Promise.resolve();const pendingProfile=ui.data.profiles[target];
  let resumedBlocked=false;try{await ui.operation('Synthetic present restart',({client,profile,save})=>lib.resumeLocalFolderCleanup(app,client,profile,save),{fresh:true,localCleanup:true});}catch{resumedBlocked=true;}
  check(resumedBlocked&&await app.vault.adapter.read(racePath+'/.arrived')==='keep boundary sentinel','restart removed a present folder');
  await ui.operation('Synthetic end review',({client,profile,save})=>lib.endLocalFolderCleanup(app,client,profile,save),{fresh:true,localCleanup:true});
  // A local same-source preview stays in this modal and has zero connection calls.
  const fresh=new lib.FreshFolderModal(ui);fresh.open();fresh.destination=source;let connectionCalls=0;const connection=ui.withConnection;ui.withConnection=()=>{connectionCalls++;throw Error('Unexpected connection');};await fresh.load();check(fresh.review?.sameSource&&connectionCalls===0&&fresh.opened,'native same-source preview changed context');await options.capture?.('same-folder',fresh);fresh.close();ui.withConnection=connection;
  // Ordinary import OFF: actual controls, concise final warning, real text write,
  // no backup path/history receipt. The confirmed policy remains immutable.
  records.get('701').version.number=2;records.get('701').body.storage.value='<p>Remote changed text</p>';
  const sync=new lib.SyncChangesModal(ui);sync.open();await sync.load();check(sync.review,'native normal review failed: '+sync.status);await options.capture?.('sync-normal',sync);
  const incoming=sync.review.rows.find(row=>row.id==='701'&&row.group==='Incoming');check(incoming,'normal incoming row unavailable');sync.selected.add(incoming.key);sync.render();
  const choice=[...sync.contentEl.querySelectorAll('.setting-item')].find(row=>row.textContent.includes(ui.t('Keep a restore copy before replacing PC text')));check(choice,'default ON choice missing');check(sync.contentBackup!==false,'default not ON');(choice.querySelector('.checkbox-container')??choice.querySelector('input')).click();
  check(sync.contentBackup===false&&!sync.noCopyAcknowledged,'OFF silently acknowledged');const ack=[...sync.contentEl.querySelectorAll('.setting-item')].find(row=>row.textContent.includes(ui.t('I accept replacing PC text without a restore copy')));(ack.querySelector('.checkbox-container')??ack.querySelector('input')).click();check(sync.noCopyAcknowledged,'OFF acknowledgement not applied');await options.capture?.('backup-off',sync);
  ui.confirm=async(title,summary,label)=>{check(summary.includes(ui.t('PC text will be replaced without a restore copy.')),'OFF final warning missing');let resolve;const pending=new Promise(r=>resolve=r),modal=new lib.Confirmation(app,title,summary,label,ui.t('Cancel'),resolve);modal.open();await options.capture?.('backup-off-confirm',modal);sync.contentBackup=true;modal.contentEl.querySelector('.mod-cta').click();return pending;};
  await sync.applyDirection('Incoming');check((await app.vault.read(app.vault.getFileByPath(source+'/Current.md'))).includes('Remote changed text'),'OFF import failed: '+sync.status);check(ui.data.backups.length===0&&!await app.vault.adapter.stat(inbox+'/Backups'),'OFF created fake backup');check(beforeText.includes('Base'),'baseline fixture changed');
  const history=new lib.HistoryModal(ui);history.open();check(![...history.contentEl.querySelectorAll('button')].some(button=>button.textContent===ui.t('Restore backup')),'fake restore entry');await options.capture?.('history-no-copy',history);history.close();
  // Reuse the actual same modal: the next operation starts ON/unacknowledged,
  // even if an older operation left OFF fields in memory. Confirmed policy from
  // the first import above still controlled that first write throughout.
  records.get('701').version.number=3;records.get('701').body.storage.value='<p>Second reviewed text</p>';
  sync.contentBackup=false;sync.noCopyAcknowledged=true;await sync.load();
  check(sync.review&&sync.contentBackup===true&&sync.noCopyAcknowledged===false,'next same-instance review inherited OFF/ack');
  await options.capture?.('backup-next-default',sync);
  const nextRow=sync.review.rows.find(row=>row.id==='701'&&row.group==='Incoming');check(nextRow,'next incoming review unavailable');sync.selected.add(nextRow.key);sync.render();
  ui.confirm=async(title,summary,label)=>{check(summary.includes(ui.t('A restore copy of replaced PC text will be saved.')),'next defaultON warning absent');return true;};
  await sync.applyDirection('Incoming');check((await app.vault.read(app.vault.getFileByPath(source+'/Current.md'))).includes('Second reviewed text'),'next defaultON import failed');
  check(ui.data.backups.length===1&&await app.vault.adapter.stat(ui.data.backups[0].backup),'next operation did not create real copy');
  check((await app.vault.read(app.vault.getFileByPath(ui.data.backups[0].backup))).includes('Remote changed text'),'next restore copy had wrong bytes');sync.close();
  check(await app.vault.adapter.read(source+'/Files stay/.space')==='synthetic hidden metadata must remain','protected hidden file changed');check(cloudWrites===0,'cloud mutated');
  return {nativeEmptyRemoved:true,boundarySentinelPreserved:true,serializedPresentRestartBlocked:true,defaultOnAndAcknowledgedOff:true,noFakeBackup:true,sameSourceNoConnection:true,sameInstanceNextReviewDefaultOn:true,realNextCopy:true,cloudWrites,catalogs,metadataGets:gets};
};
