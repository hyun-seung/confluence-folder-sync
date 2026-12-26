// Two independent PC profiles, one synthetic Confluence; the host Vault may be
// a browser fixture or the disposable real Obsidian Vault used by native.cjs.
module.exports = async function syncRecoveryScenario(lib, plugin, options = {}) {
  const check=(ok,message)=>{if(!ok)throw Error('Multi-PC recovery: '+message);}, clone=value=>structuredClone(value);
  const app=plugin.app, suffix=plugin.language+'-'+(options.width??innerWidth), sourceA='Sync PC A-'+suffix, sourceB='Sync PC B-'+suffix;
  const ensure=async path=>{let part='';for(const name of path.split('/')){part=part?part+'/'+name:name;if(!app.vault.getFolderByPath(part))await app.vault.createFolder(part);}};
  await ensure(sourceA);await ensure(sourceB);
  const settings={...plugin.data.settings,origin:'https://example.atlassian.net',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',folderId:'100',email:'fixture@example.com',secretId:'synthetic',allowPublish:true,connectionMode:'publisher',autoCheck:false,autoPublish:false,mermaidMode:'code',excludedPaths:'',language:plugin.language};
  const records=new Map([
    ['701',{id:'701',type:'folder',title:'Old',parentId:'100',spaceId:'300',status:'current'}],
    ['702',{id:'702',type:'page',title:'One',parentId:'701',spaceId:'300',status:'current',version:{number:1},body:{storage:{value:'<p>Original one</p>'}}}],
    ['703',{id:'703',type:'page',title:'Two',parentId:'100',spaceId:'300',status:'current',version:{number:1},body:{storage:{value:'<p>Original two</p>'}}}],
  ]);
  const history=new Map([...records].filter(([,row])=>row.type==='page').map(([id,row])=>[id+':1',clone(row)]));const properties=new Map();let nextId=800,creates=0,updates=0,downloads=0;
  const makeClient=config=>({config,spaceId:'300',check:async()=>{},catalog:async()=>new Map([...records].map(([id,row])=>[id,clone(row)])),
    page:async(id,version)=>{const row=version?history.get(id+':'+version):records.get(id);if(!row)throw new lib.ApiError('GET',404);return clone(row);},
    get:async path=>{const row=records.get(path.split('/').at(-1));if(!row)throw new lib.ApiError('GET',404);return clone(row);},
    currentPages:async ids=>new Map(ids.map(id=>[id,records.has(id)?clone(records.get(id)):{error:new lib.ApiError('GET',404)}])),
    attachments:async()=>[],pageUrl:id=>config.origin+'/wiki/pages/viewpage.action?pageId='+id,
    pageTitles:async title=>[...records.values()].filter(row=>row.type==='page'&&row.title===title).map(clone),
    contentTitles:async titles=>[...records.values()].filter(row=>titles.includes(row.title)).map(clone),folderNameProperty:async id=>clone(properties.get(id)??null),
    writeFolderName:async(id,proof,value)=>{const old=properties.get(id);check((old?.version.number??null)===(proof?.version??null),'Folder property version drift');const next={id:String(90000+Number(id)),key:'confluence-folder-sync.logical-folder-name',value:clone(value),version:{number:(old?.version.number??0)+1}};properties.set(id,next);return clone(next);},
    create:async(kind,title,parent,body='')=>{creates++;const row={id:String(++nextId),type:kind,title,parentId:String(parent),spaceId:'300',status:'current',...(kind==='page'?{version:{number:1},body:{storage:{value:body}}}:{})};records.set(row.id,row);return clone(row);},
    update:async(page,body,_message,relocation)=>{updates++;const row=records.get(page.id);row.title=relocation?.title??page.title;row.parentId=String(relocation?.parent??page.parentId);row.version={number:row.version.number+1,message:_message};row.body.storage.value=body;history.set(row.id+':'+row.version.number,clone(row));return clone(row);},
    downloadAttachment:async()=>{downloads++;throw Error('No attachment bytes should be downloaded');},upload:async()=>{throw Error('No attachment bytes should be published');},
  });
  const configA={...settings,source:sourceA,inbox:'Sync backups A-'+suffix},configB={...settings,source:sourceB,inbox:'Sync backups B-'+suffix};
  const clientA=makeClient(configA),clientB=makeClient(configB),profileA={pages:{},folders:{},imports:{}},profileB={pages:{},folders:{},imports:{}};
  let disk=null;const saveA=async()=>{},saveB=async()=>{disk=clone(profileB);};
  configB.verifySyncRecoveryPersistence=async expected=>JSON.stringify(disk)===JSON.stringify(expected);
  for(const [client,profile,save] of [[clientA,profileA,saveA],[clientB,profileB,saveB]])await lib.applyWorkingFolder(app,client,profile,save,await lib.reviewWorkingFolder(app,client,profile),['702','703'],()=>{});
  const oldB=sourceB+'/Old/One.md',newB=sourceB+'/New/00. One.md',twoB=sourceB+'/Two.md';
  await app.vault.process(app.vault.getFileByPath(oldB),text=>text+'\nUnpublished PC B edit\n');
  await app.vault.process(app.vault.getFileByPath(twoB),text=>text+'\n[[Old/One|One]]\n');
  const localBefore=await app.vault.read(app.vault.getFileByPath(oldB)),baselineBefore=clone(profileB.pages['file:'+oldB]);
  await ensure(sourceA+'/New');await app.vault.rename(app.vault.getFileByPath(sourceA+'/Old/One.md'),sourceA+'/New/00. One.md');lib.rekeySource(profileA,sourceA+'/Old/One.md',sourceA+'/New/00. One.md');
  const sender=await lib.prepareSyncPublication(app,clientA,profileA,await lib.preparedNotes(app,configA),await clientA.catalog());
  await lib.publishSelection(app,clientA,profileA,saveA,sender,[sourceA+'/New/00. One.md'],{structure:true});
  check(records.get('702').title==='00. One'&&records.get('702').parentId!=='701','PC A did not move the original page ID');
  check([...records.values()].filter(row=>row.type==='page').length===2,'PC A created a duplicate page');
  let writesBefore=creates+updates;
  const ui=Object.create(plugin);ui.app=Object.create(app);Object.defineProperty(ui.app,'secretStorage',{value:{getSecret:()=> 'synthetic-multi-pc-only'}});ui.connectionEpoch=0;ui.data={...plugin.data,settings:configB,activeConnectionId:'default',connections:{default:{name:'Synthetic PC B',settings:lib.connectionSettings(configB)}},profiles:{[lib.publicationTarget(configB)]:profileB}};
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  ui.rememberSyncReviewMode=async (_mode,check)=>check();
  ui.withConnection=async task=>task({client:clientB,config:configB,profile:profileB,save:saveB});ui.operation=async(_label,task)=>ui.withConnection(task);ui.confirm=async()=>true;ui.recordBackup=async()=>{};
  let panel=new lib.SyncChangesModal(ui);panel.open();await panel.load();
  check(panel.group==='Recovery'&&panel.review?.recovery.rows.some(row=>row.oldId==='702'&&row.selectable),'Normal check changes did not expose same-ID recovery: '+panel.status);
  check(!panel.contentEl.querySelector('.cfs-name-alert'),'A structural move was presented as a generic rename error');
  check(panel.contentEl.textContent.includes(ui.t('Unpublished local edits are kept.')),'Preservation is absent from review');
  await options.capture?.('same-id',panel);
  const rows=panel.review.rows.filter(row=>row.group==='Recovery'&&row.recovery.selectable);for(const row of rows)panel.selected.add(row.key);panel.updateActions();
  const rename=app.vault.rename;let interrupted=false;
  app.vault.rename=async function(file,to){const result=await rename.call(this,file,to);if(!interrupted&&to===newB){interrupted=true;throw Error('Synthetic rename response lost');}return result;};
  try{await panel.applyRecovery();}finally{app.vault.rename=rename;}
  check(profileB.syncRecovery&&interrupted,'Interrupted move did not retain its saved work');
  check(panel.contentEl.textContent.includes(ui.t('Result uncertain; will verify before retry')),'Partial recovery does not distinguish uncertain actions');
  await options.capture?.('interrupted',panel);panel.close();panel=new lib.SyncChangesModal(ui);panel.open();await panel.resumeRecovery();
  check(!profileB.syncRecovery&&app.vault.getFileByPath(newB)&&!app.vault.getFileByPath(oldB),'Same-ID recovery did not move the existing note: '+panel.status);
  check(await app.vault.read(app.vault.getFileByPath(newB))===localBefore,'PC B local edit was overwritten');
  check(profileB.pages['file:'+newB].id==='702'&&profileB.pages['file:'+newB].sourceHash===baselineBefore.sourceHash,'Original comparison baseline was lost');
  let twoAfter=await app.vault.read(app.vault.getFileByPath(twoB));check(twoAfter.includes('New/00. One')&&twoAfter.includes('|One'),'Internal link did not follow the reviewed move');
  check(creates+updates===writesBefore,'Recovery mutated Confluence');
  check(panel.review&&!panel.review.rows.some(row=>row.group==='Recovery'&&row.id==='702'),'Completed same-ID change remains pending');
  await options.capture?.('same-id-complete',panel);
  // Move the folder itself on A and review just the incoming side on B.
  const relative='Shared/01. Module',newA=sourceA+'/'+relative,nestedB=sourceB+'/'+relative+'/00. One.md';
  await ensure(sourceA+'/Shared');
  await app.vault.rename(app.vault.getFolderByPath(sourceA+'/New'),newA);
  lib.rekeySource(profileA,sourceA+'/New',newA);
  const moved=await lib.prepareSyncPublication(app,clientA,profileA,await lib.preparedNotes(app,configA),await clientA.catalog());
  await lib.publishSelection(app,clientA,profileA,saveA,moved,[newA+'/00. One.md'],{structure:true});
  check(records.get('702').parentId===profileA.folders['dir:'+newA]?.id,'Moved folder did not retain the original child page');
  check([...records.values()].filter(item=>item.type==='page').length===2,'Folder move duplicated a page');
  writesBefore=creates+updates;
  await panel.load(true);
  const nestedRows=panel.review?.rows.filter(row=>row.group==='Recovery'&&row.recovery.selectable)??[];
  check(nestedRows.some(row=>row.recovery.to===nestedB),'Incoming review missed a directory move: '+panel.status);
  panel.selected.clear();for(const item of nestedRows)panel.selected.add(item.key);panel.updateActions();
  await panel.applyRecovery();
  check(profileB.pages['file:'+nestedB]?.id==='702'&&!app.vault.getFileByPath(newB),'PC B did not finish the folder move: '+panel.status);
  check(profileB.pages['file:'+nestedB].sourceHash===baselineBefore.sourceHash&&await app.vault.read(app.vault.getFileByPath(nestedB))===localBefore,'Directory move lost a local edit or baseline');
  check(profileB.folders['dir:'+sourceB+'/'+relative]?.id===records.get('702').parentId,'PC B mapped the wrong parent folder');
  twoAfter=await app.vault.read(app.vault.getFileByPath(twoB));
  check(twoAfter.includes(relative+'/00. One')&&twoAfter.includes('|One'),'Incoming link did not follow folder move');
  check(!profileB.syncRecovery&&creates+updates===writesBefore,'Folder recovery left a pending job or changed Confluence');
  await panel.load(false);
  check(!panel.review?.rows.some(row=>row.group==='Recovery'&&row.recovery.id==='702'),'Repeated check reported the completed move');
  // Rebuild Two under a new page ID. A matching independent copy must remain a
  // candidate, never an automatic identity decision.
  const previous=clone(records.get('703'));records.delete('703');records.set('901',{...clone(previous),id:'901'});records.set('902',{...clone(previous),id:'902',title:'Unrelated copy'});
  await panel.load();const key='file:'+twoB;let row=panel.review?.recovery.rows.find(row=>row.key===key);
  check(row?.mode==='ambiguous'&&!row.selectable&&row.candidates.length===2,'Copies were silently connected or hidden');
  [...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===ui.t('Review connection changes'))?.click();
  panel.rowsEl.querySelector('.cfs-inspect-button').click();
  const inspected=panel.inspectedKey;
  const dropdown=panel.inspector.querySelector('select[aria-label="'+ui.t('Replacement candidate for {path}',{path:twoB})+'"]');check(dropdown,'Replacement candidate selector missing');
  dropdown.value='901';dropdown.dispatchEvent(new Event('change',{bubbles:true}));
  for(let tries=0;tries<300&&(panel.busy||panel.recoveryChoices[key]?.id!=='901');tries++)await new Promise(resolve=>setTimeout(resolve,10));
  check(!panel.review.recovery.rows.find(row=>row.key===key).selectable,'Unconfirmed selection became applicable');
  check(panel.inspectedKey===inspected&&panel.inspector.classList.contains('cfs-detail-open'),'Candidate refresh closed the inspected document');
  check([...panel.contentEl.querySelectorAll('summary')].some(summary=>summary.textContent===ui.t('Compare local and candidate text')),'Candidate text is hidden until after identity confirmation');
  const identity=panel.contentEl.querySelector('[aria-label="'+ui.t('Confirm replacement identity for {path}',{path:twoB})+'"]');check(identity,'Explicit identity confirmation missing');identity.click();
  for(let tries=0;tries<300&&(panel.busy||!panel.recoveryChoices[key]?.confirmed);tries++)await new Promise(resolve=>setTimeout(resolve,10));
  row=panel.review.recovery.rows.find(row=>row.key===key);check(row.selectable&&row.contentReviewRequired,'Differing local content lacks a separate text review');
  await options.capture?.('replacement',panel);panel.selected.add('recovery:'+key);await panel.applyRecovery();
  check(profileB.pages[key].id==='901'&&profileB.pages[key].syncContentReview,'Replacement connection or content-review marker was not saved: '+panel.status);
  check(await app.vault.read(app.vault.getFileByPath(twoB))===twoAfter,'Replacement overwrote a local modification');
  check(panel.review?.rows.some(row=>row.path===twoB&&row.group==='Conflict'),'Content differences disappeared after connection repair');
  check(creates+updates===writesBefore&&downloads===0,'Recovery wrote remote content or downloaded binaries');
  await options.capture?.('replacement-complete',panel);panel.close();
  records.get('701').title='Renamed';
  panel=new lib.SyncChangesModal(ui);panel.open();await panel.load();
  panel.showGroup('Recovery');
  const align=[...panel.rowsEl.querySelectorAll('button')].find(b=>b.textContent===ui.t('Review locations only'));
  check(align && !align.disabled,'Missing location action for empty folder '+panel.status);
  align.click();
  for(let tries=0;tries<500 && panel.busy;tries++)await new Promise(resolve=>setTimeout(resolve,10));
  check(profileB.folders['dir:'+sourceB+'/Renamed']?.id==='701' && app.vault.getFolderByPath(sourceB+'/Old') &&
    panel.contentEl.textContent.includes(ui.t('Review empty folders')),'Previous location missing from separate cleanup review '+panel.status);
  check(creates+updates===writesBefore && await app.vault.read(app.vault.getFileByPath(twoB))===twoAfter,'Location action touched text or Confluence');
  panel.close();
  return {twoPCProfiles:true,senderPageIdPreserved:true,normalCheckChanges:true,batchLocalMove:true,nestedFolderMove:true,reopenedUnknownOutcomeResume:true,localEditsAndBaselinesPreserved:true,internalLinksUpdated:true,copiesNeverAutoConnected:true,explicitReplacementReview:true,contentResolutionSeparate:true,noRecoveryRemoteWrites:true};
};
