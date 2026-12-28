// Transient authority exists only during one fresh apply. Never stored in settings or reused on resume.
const FRESH_WRITES = new WeakMap();
async function freshRootProof(client) {
  const root = await client.get(API + '/folders/' + client.config.folderId);
  if (!plainRecord(root) || String(root.id) !== client.config.folderId || root.type !== 'folder' ||
      root.status !== 'current' || String(root.spaceId) !== client.spaceId) throw new SyncError(FRESH_CHANGED);
}
// GET /pages/{id} can omit type. Only the page endpoint gets this exception.
// The catalog supplied the kind and confirmParent still binds the exact page.
async function freshPageDetail(client, id, readBody = false) {
  const page = await client.page(id, undefined, readBody);
  if (!plainRecord(page) || Object.hasOwn(page, 'type') && page.type !== 'page') throw new SyncError(FRESH_CHANGED);
  return page;
}
async function freshHierarchyProof(client) {
  // Direct folder metadata does not prove that hierarchy access is still permitted.
  const hierarchy = await client.get(API + '/folders/' + client.config.folderId + '/descendants', { limit: 1, depth: 1 });
  if (!plainRecord(hierarchy) || !Array.isArray(hierarchy.results) || hierarchy.results.length > 1 ||
      hierarchy.results.some(item => !plainRecord(item) || !/^\d+$/.test(item.id) || typeof item.type !== 'string' || typeof item.title !== 'string')) throw new SyncError(FRESH_CHANGED);
}
async function freshWriteFence(client, row) {
  // Drain every in-flight read before returning on failure. Only proceed to
  // descendants once both root and hierarchy access have been confirmed.
  await mapConcurrent([freshRootProof, freshHierarchyProof], verify => verify(client));
  const ancestors = row.kind === 'folder' ? row.ancestors : row.folders.map(({ mapping }) => mapping);
  await mapConcurrent(ancestors, async ancestor => {
    const remote = ancestor.remoteKind === 'page' ? await freshPageDetail(client, ancestor.id) : await client.get(API + '/folders/' + ancestor.id);
    if (ancestor.remoteKind !== 'page' && (ancestor.remoteKind !== 'folder' || remote?.type !== 'folder')) throw new SyncError(FRESH_CHANGED);
    confirmParent(ancestor.remoteKind, remote, { id: ancestor.id }, ancestor.parent, ancestor.title, client.spaceId);
    if (ancestor.remoteKind === 'folder') {
      const name = await readFolderName(client, remote), approved = row.nameProofs.find(p => p.id === ancestor.id);
      if (!approved || !freshEqual(name, { localName: approved.localName, proof: approved.proof })) throw new SyncError(FRESH_CHANGED);
    }
  });
  if (row.kind !== 'folder') {
    const [page, attachments] = await mapConcurrent([
      () => freshPageDetail(client, row.id, true),
      () => client.attachments(row.id),
    ], read => read());
    confirmParent('page', page, { id: row.id }, row.parent, row.title, client.spaceId);
    const body = page.body?.storage?.value;
    if (page.version?.number !== row.version || typeof body !== 'string' || await digest(body) !== row.bodyHash) throw new SyncError(FRESH_CHANGED);
    if (!freshEqual(attachmentInventory(attachments), row.inventory) || !freshEqual(conversionImageRecords(attachments), row.imageRecords)) throw new SyncError(FRESH_CHANGED);
  }
}
const FRESH_PENDING = 'Finish or resume the download to a new folder before changing this connection.';
const FRESH_HOLD = 'Saved download state could not be confirmed. Reopen this window to reconcile storage before continuing.';
const FRESH_REFRESH = 'Saved connections changed. Reopen this window and preview again. No download was started.';
const FRESH_CHANGED = 'Confluence changed since preview. Keep downloaded files and finish, then review sync again.';
function freshEqual(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function freshPending(data) { return Object.hasOwn(data, 'freshFolderImport') || Object.hasOwn(data, 'folderRebuild'); }
function freshConnectionWriteReason(plugin) { return plugin.persistenceHold ? FRESH_HOLD : plugin.data.folderRebuild ? REBUILD_PENDING : freshPending(plugin.data) ? FRESH_PENDING : cleanupPending(plugin.data) ? CLEANUP_PENDING : null; }
function assertFreshConnectionWrite(plugin) { const reason=freshConnectionWriteReason(plugin); if(reason) throw new SyncError(reason); }
function freshActive(plugin) { return Boolean(plugin.data.freshFolderImport && plugin.data.freshFolderImport.connectionId === plugin.data.activeConnectionId); }
function freshAssertReady(plugin) { if (plugin.persistenceHold) throw new SyncError(FRESH_HOLD); }
// Compare only the explicit startup/default normalization; retain unknown fields and all peers.
function freshDataProof(value) {
  const sort=value=>Array.isArray(value)?value.map(sort):plainRecord(value)?Object.fromEntries(Object.keys(value).sort().map(key=>[key,sort(value[key])])):value;
  return JSON.stringify(sort(loadPluginData(value ?? {})));
}
function freshInstallConfirmed(plugin,disk) {
  plugin.storageEpoch=(plugin.storageEpoch??0)+1;
  replacePathRecord(plugin.data,loadPluginData(disk ?? {}));
  plugin.confirmedFreshData=structuredClone(disk);
  plugin.freshBaseConfirmed=true;
}
function freshRefreshUnwritten(plugin,disk) {
  // No save was attempted. The read disk is the known untouched authority, not a guessed rollback.
  freshInstallConfirmed(plugin,disk);
  plugin.connectionEpoch=(plugin.connectionEpoch??0)+1;
  plugin.automatic?.clearTimers();
  plugin.persistenceHold={before:structuredClone(disk),after:structuredClone(disk)};
  throw new SyncError(FRESH_REFRESH);
}
async function freshValidateBase(plugin) {
  freshAssertReady(plugin);
  let disk;try{disk=await plugin.loadData();}catch{plugin.persistenceHold={before:plugin.confirmedFreshData,after:null};throw new SyncError(FRESH_HOLD);}
  let equal;try{equal=freshDataProof(disk)===freshDataProof(plugin.data);}catch{plugin.persistenceHold={before:plugin.confirmedFreshData,after:null};throw new SyncError(FRESH_HOLD);}
  if(!equal){
    if(!freshPending(plugin.data)&&!freshPending(disk??{}))freshRefreshUnwritten(plugin,disk);
    plugin.persistenceHold={before:plugin.confirmedFreshData,after:null};throw new SyncError(FRESH_HOLD);
  }
  plugin.confirmedFreshData=structuredClone(disk);plugin.freshBaseConfirmed=true;
}
// All data is compared, including peers. Never merge a guessed rollback after an unknown save.
async function freshReconcile(plugin) {
  if (!plugin.persistenceHold) return;
  const held = plugin.persistenceHold;
  let disk; try { disk = await plugin.loadData(); } catch { throw new SyncError(FRESH_HOLD); }
  if (!freshEqual(disk, held.before) && !freshEqual(disk, held.after)) throw new SyncError(FRESH_HOLD);
  if (freshEqual(disk,held.after) && (!freshEqual(held.before?.settings,held.after?.settings) || held.before?.activeConnectionId!==held.after?.activeConnectionId)) plugin.connectionEpoch=(plugin.connectionEpoch??0)+1;
  freshInstallConfirmed(plugin,disk);
  if (held.rebuildRenames && freshEqual(disk,held.after)) retireRebuildRenames(plugin,held.rebuildRenames);
  plugin.persistenceHold = null;
}
async function freshPersist(plugin, snapshot) {
  freshAssertReady(plugin);
  let before;
  try { before = await plugin.loadData(); } catch { plugin.persistenceHold = { before: plugin.confirmedFreshData, after: snapshot }; throw new SyncError(FRESH_HOLD); }
  if (!plugin.freshBaseConfirmed && plugin.confirmedFreshData === undefined) { plugin.persistenceHold={before:null,after:snapshot};throw new SyncError(FRESH_HOLD); }
  if (!freshEqual(before, plugin.confirmedFreshData)) {
    if((plugin.freshSavingScopes || snapshot.freshFolderImport?.phase==='prepared') && !freshPending(plugin.confirmedFreshData??{}) && !freshPending(before??{})){
      try{loadPluginData(before??{});}catch{plugin.persistenceHold={before:plugin.confirmedFreshData,after:snapshot};throw new SyncError(FRESH_HOLD);}
      freshRefreshUnwritten(plugin,before);
    }
    plugin.persistenceHold = { before: plugin.confirmedFreshData, after: snapshot }; throw new SyncError(FRESH_HOLD);
  }
  let failure; try { await plugin.saveData(snapshot); } catch (error) { failure = error; }
  let disk;
  try { disk = await plugin.loadData(); } catch { plugin.persistenceHold = { before, after: snapshot }; throw new SyncError(FRESH_HOLD); }
  if (freshEqual(disk, snapshot)) { plugin.confirmedFreshData = structuredClone(disk); return; }
  if (freshEqual(disk, before)) {
    freshInstallConfirmed(plugin,before);
    throw failure ?? new SyncError('The download state was not saved. Resume the same download.');
  }
  plugin.persistenceHold = { before, after: snapshot }; throw new SyncError(FRESH_HOLD);
}
function freshOverlap(a, b) { a = syncPathFold(a); b = syncPathFold(b); return pathIn(a,b) || pathIn(b,a); }
function freshOwnerProfiles(profiles, oldTarget) { return Object.fromEntries(Object.entries(profiles).filter(([key,p]) => key !== oldTarget)); }
function freshClient(client, source, profiles, oldTarget) {
  const projected = Object.create(client), config = { ...client.config, source };
  projected.config = config;
  config.workingOwners = id => mappingOwners(profiles, config, id);
  config.folderOwners = id => mappedFolderOwners(profiles,config,id);
  config.localPathOwners = (path,kind) => physicalPathOwners(profiles,path,kind);
  config.folderNameOwner = id => folderNameOwnerFor(profiles,config,id);
  // Selected old profile alone is projected out; all physical/connection peers remain.
  return projected;
}
function freshRemoteProof(review) {
  return {
    pages: review.rows.map(r => [r.id,r.path,r.title,r.parent,r.version,r.bodyHash,r.inventory,r.imageRecords,r.nameProofs]).sort(([a],[b])=>a.localeCompare(b)),
    folders: review.folderRows.filter(r=>r.key!=='folder:root').map(r=>[r.key,r.path,r.mapping,r.ancestors,r.nameProofs]).sort(([a],[b])=>a.localeCompare(b)),
  };
}
async function freshEmpty(app, path) {
  workingDestination(app.vault,path,true);
  const stat=await app.vault.adapter.stat(path);
  if (!stat) { if (app.vault.getAbstractFileByPath(path)) throw new SyncError(LOCAL_PATH_STALE); return 'absent'; }
  if (stat.type!=='folder') throw new SyncError('A file already uses this path: {path}. Choose a different folder name.', {path});
  if (!app.vault.getFolderByPath(path)) throw new SyncError('This folder is not available in Obsidian yet: {path}. Wait for it to appear in the file list, then choose it again.', {path});
  const list=await app.vault.adapter.list(path);
  const items=[...list.files.map(p=>p.split('/').at(-1)),...list.folders.map(p=>p.split('/').at(-1)+'/')].sort();
  if(items.length) throw new SyncError('Folder is not empty: {path}\nFound {count} items: {items}\nChoose an empty folder or create a subfolder. Existing files are kept.', {path,count:items.length,items:items.slice(0,5).join(', ')+(items.length>5?' …':'')});
  return 'empty';
}
function freshRetirementView(profile) {
  const fail=()=>{throw new SyncError('Resolve unknown or external pending operations before a new download.');};
  const keys=(value,allowed)=>plainRecord(value)&&Object.keys(value).every(key=>allowed.includes(key));
  const uuid=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
  const receipt=value=>keys(value,['path','hash'])&&typeof value.path==='string'&&/^[a-f0-9]{64}$/.test(value.hash);
  const history=profile.remoteTrashHistory??{},releases=profile.remoteLinkReleases??{};
  if(!plainRecord(history)||!plainRecord(releases))fail();
  for(const [id,job] of Object.entries(history)) {
    if(!keys(job,['schema','id','target','settingsProof','exclusionKey','createdAt','state','rows','finishedAt'])||job.schema!==1||job.id!==id||!uuid(id)||!mappingProfileKey(job.target)||
       !['complete','finished-partial'].includes(job.state)||!Array.isArray(job.rows)||!job.rows.length||job.rows.length>500||job.rows.some(row=>!plainRecord(row))||
       new Set(job.rows.map(row=>row.id)).size!==job.rows.length)fail();
    for(const row of job.rows) {
      if(!keys(row,['id','kind','title','path','parent','children','selectable','reason','localPaths','remote','names','mappingHash','ancestry','depth','fingerprint','snapshot','state','backup','evidence','completedAt'])||!/^\d+$/.test(row.id)||!['page','folder'].includes(row.kind)||row.snapshot?.id!==row.id||
         row.snapshot?.kind!==row.kind||!receipt(row.backup)||!['planned','denied','confirmed'].includes(row.state)||
         job.state==='complete'&&row.state!=='confirmed')fail();
      if(row.state==='confirmed'&&(!['delete-success','explicit-trashed-read'].includes(row.evidence)||typeof row.completedAt!=='string'))fail();
    }
  }
  for(const [id,record] of Object.entries(releases)) {
    if(!keys(record,['schema','id','mode','archiveExisted','target','context','exclusionKey','settingsProof','preparedAt','entries','backup','state'])||record.schema!==1||record.id!==id||!uuid(id)||!mappingProfileKey(record.target)||
       !['release','restore'].includes(record.mode)||!['released','cancelled'].includes(record.state)||!receipt(record.backup)||
       !Array.isArray(record.entries)||!record.entries.length||record.entries.length>500)fail();
    for(const entry of record.entries)if(!keys(entry,['group','key','entry','restoredHash'])||!['pages','folders'].includes(entry.group)||
      typeof entry.key!=='string'||!entry.key.startsWith(entry.group==='pages'?'file:':'dir:')||!/^\d+$/.test(entry.entry?.id))fail();
  }
  const order=profile.lastPageOrder;
  if(order!==undefined) {
    if (!keys(order,['version','ticket','scope','parents','result']) || order.version!==1 || !uuid(order.ticket) ||
        !mappingProfileKey(order.scope?.target) || !Array.isArray(order.parents) || !order.parents.length ||
        order.parents.some(parent=>!keys(parent,['plan','moves','completed','inFlight','done']) ||
          parent.done!==true || parent.inFlight!==null || !Array.isArray(parent.moves) || !parent.moves.length ||
          parent.completed!==parent.moves.length || !plainRecord(parent.plan) || !Array.isArray(parent.plan.notes) ||
          !pageOrderEqual(pageOrderTarget(parent.plan.before,parent.plan.notes),parent.plan.target) ||
          !pageOrderEqual(pageOrderMoves(parent.plan.before,parent.plan.target,parent.plan.notes.map(note=>note.id)),parent.moves)) ||
        !freshEqual(order.result,pageOrderResult(order))) fail();
  }
  const recovery=profile.lastSyncRecovery;
  if(recovery!==undefined&&(!keys(recovery,['schema','ticket','target','backup','updated','moved','rebound','links','completedAt','previousPaths'])||
    recovery.schema!==1||!uuid(recovery.ticket)||!mappingProfileKey(recovery.target)||!receipt(recovery.backup)||typeof recovery.completedAt!=='string'||
    ['updated','moved','rebound','links'].some(key=>!Number.isSafeInteger(recovery[key])||recovery[key]<0)||
    !Array.isArray(recovery.previousPaths)||recovery.previousPaths.some(row=>!keys(row,['kind','from','to','id'])||
      !['page','folder'].includes(row.kind)||typeof row.from!=='string'||typeof row.to!=='string'||!/^\d+$/.test(row.id))))fail();
  // This is classification only: the real profile, receipts and backups remain
  // intact in the existing verified retirement archive. Active intents are not
  // removed from this view and still fail the strict allowlist below.
  const view={...profile,pages:{...profile.pages},folders:{...profile.folders}};
  delete view.remoteTrashHistory;delete view.remoteLinkReleases;delete view.lastSyncRecovery;delete view.lastPageOrder;
  for(const group of ['pages','folders'])for(const [key,entry] of Object.entries(view[group]))if(entry.remoteRemoved) {
    const marker=entry.remoteRemoved,row=history[marker.job]?.rows?.find(row=>row.id===entry.id);
    if(!keys(marker,['id','job','evidence','time','backup'])||!uuid(marker.job)||marker.id!==entry.id||row?.state!=='confirmed'||row.kind!==(group==='pages'?'page':'folder')||
       marker.evidence!==row.evidence||marker.time!==row.completedAt||!freshEqual(marker.backup,row.backup))fail();
    view[group][key]={...entry};delete view[group][key].remoteRemoved;
  }
  return view;
}
function freshImportRecord(id,value) {
  return /^\d+$/.test(id) && plainRecord(value) &&
    Object.keys(value).every(key=>['path','version','title','parent','remoteAttachments'].includes(key));
}
function freshUnknown(profile) {
  profile=freshRetirementView(profile);
  const fail=()=>{throw new SyncError('Resolve unknown or external pending operations before a new download.');};
  const keys=(value,allowed)=>plainRecord(value)&&Object.keys(value).every(k=>allowed.includes(k));
  const ticket=value=>typeof value==='string'&&/^[a-f0-9-]{36}$/.test(value);
  const top=['pageTitles','pages','folders','imports','retiredFolders','localPathOperation','workingRootImport','lastLocalPathOperation','lastReconnect','lastLinkRepair','lastFolderNameOperation','structureRuns','trashed','localFolderCleanup','lastLocalFolderCleanup'];
  if(profile.localFolderCleanup)cleanupValidateJournal(profile.localFolderCleanup);
  if(profile.lastLocalFolderCleanup)cleanupValidateJournal(profile.lastLocalFolderCleanup,true);
  if(!keys(profile,top))fail();
  if (profile.pageTitles!==undefined && (!plainRecord(profile.pageTitles) || Object.entries(profile.pageTitles)
    .some(([key,value])=>!key.startsWith('file:') || !/\.md$/i.test(key) || vaultPath(key.slice(5))!==key.slice(5) || typeof value!=='string' || checkedPageTitle(value)!==value))) fail();
  const receipts={lastLocalPathOperation:['ticket','kind','backup','completedAt'],lastReconnect:['ticket','target','backup','completedAt','count'],lastLinkRepair:['state','ticket','backup','before','changes','reservations','after'],lastFolderNameOperation:['ticket','backup','result','completed','total','completedAt']};
  for(const [name,allowed] of Object.entries(receipts))if(profile[name]){
    const value=profile[name];if(!keys(value,allowed)||!ticket(value.ticket))fail();
    if(name==='lastLocalPathOperation'&&!['root','structure'].includes(value.kind)||name==='lastLinkRepair'&&value.state!=='complete'||name==='lastFolderNameOperation'&&!['ended','completed'].includes(value.result))fail();
  }
  if(profile.structureRuns!==undefined&&(!Array.isArray(profile.structureRuns)||profile.structureRuns.some(run=>!keys(run,['id','target','paths','cleanup','backups','state'])||run.state!=='complete'||!ticket(run.id))))fail();
  for(const [id,value] of Object.entries(profile.imports??{}))if(!freshImportRecord(id,value))fail();
  for(const [group,entries] of [['pages',profile.pages],['folders',profile.folders],['retiredFolders',profile.retiredFolders],['trashed',profile.trashed]]) {
    const ids=new Set();
    for(const [key,e] of Object.entries(entries??{})) {
      const allowed=['id','title','parent','version','bodyHash','outputHash','sourceHash','inputHash','migratedInputHash','remoteAttachments','importImages','importFormatRevision','formatRevision','workingCopy','requiresReview','ticket','remoteKind','localName','nameProof','workingImport','workingFolderImport','lastLocalRestore','mermaidMode','creatingParent','creatingTitle','repairedFrom','recoveredName'];
      if(group==='retiredFolders'||group==='trashed'){
        allowed.push('movedTo');
        if(e.movedTo!==undefined&&(typeof e.movedTo!=='string'||!e.movedTo||vaultPath(e.movedTo)!==e.movedTo))fail();
      }
      if(group==='trashed')allowed.push('trashPending');
      if(!(group==='pages'?key.startsWith('file:'):group==='trashed'?/^(?:file:|dir:)/.test(key):key.startsWith('dir:'))||!e.id||!keys(e,allowed)||ids.has(e.id))fail();ids.add(e.id);
      if(e.recoveredName&&!keys(e.recoveredName,['propertyHash','identityHash','localName','ticket','confirmed']))fail();
      if(group==='trashed'&&(!keys(e.trashPending,['backup','remote','state'])||e.trashPending.state!=='confirmed'))fail();
    }
  }
}
async function freshJournalObservation(plugin, profile, target) {
  let retained=false; const observations=[];
  for(const [key,e] of Object.entries(profile.pages??{})) if(e.workingImport) {
    retained=true; const i=e.workingImport,path=key.slice(5);
    const allowed=['ticket','target','id','path','version','bodyHash','sourceHash','inventory','imageRecords','importFormatRevision','restoreMissing','previous'];
    if(i.id!==undefined&&i.id!==e.id || i.path!==undefined&&i.path!==path || Object.keys(i).some(k=>!allowed.includes(k)) || !/^[a-f0-9-]{36}$/.test(i.ticket) || i.target!==target || !/^[a-f0-9]{64}$/.test(i.sourceHash) || !Array.isArray(i.inventory)) throw new SyncError('An unknown local download journal cannot be retired.');
    const indexed=plugin.app.vault.getAbstractFileByPath(path),stat=await plugin.app.vault.adapter.stat(path);
    if(!indexed && !stat) { if(plugin.app.workspace.getLeavesOfType('markdown').some(({view})=>view.file?.path===path)) throw new SyncError('Save the open editor before publication.'); observations.push([path,null]); }
    else {
      const file=plugin.app.vault.getFileByPath(path),text=file && await plugin.app.vault.read(file);
      if(!file || stat?.type!=='file' || !text.startsWith('---\nconfluence-sync-import: '+i.ticket+'\n---\n\n') || !editorMatches(plugin.app,path,text)) throw new SyncError('The interrupted note ownership ticket or editor cannot be verified.');
      observations.push([path,await digest(text)]);
    }
  }
  for(const [key,e] of [...Object.entries(profile.folders??{}),...(profile.workingRootImport?[['root',{workingFolderImport:profile.workingRootImport}]]:[])]) if(e.workingFolderImport) {
    retained=true; const i=e.workingFolderImport;
    const root=key==='root',parts=mappingProfileKey(target);
    if(!parts || i.path!==(root?parts[2]:key.slice(4)) || i.id!==(root?parts[1]:e.id) || !Array.isArray(i.identity) || !Array.isArray(i.nameProofs) || typeof i.reuse!=='boolean' || Object.keys(i).some(k=>!['ticket','target','path','id','identity','nameProofs','reuse','phase'].includes(k)) || !/^[a-f0-9-]{36}$/.test(i.ticket) || i.target!==target || !['prepared','creating'].includes(i.phase)) throw new SyncError('An unknown local download journal cannot be retired.');
    const stat=await plugin.app.vault.adapter.stat(i.path);
    if(stat && (stat.type!=='folder' || !plugin.app.vault.getFolderByPath(i.path))) throw new SyncError(LOCAL_PATH_STALE);
    if(stat) {
      const inspect=async directory=>{const list=await plugin.app.vault.adapter.list(directory);
        for(const path of list.files)if(!profile.pages?.['file:'+path])throw new SyncError('An unexplained file or folder prevents retiring this local download.');
        for(const path of list.folders){if(!profile.folders?.['dir:'+path])throw new SyncError('An unexplained file or folder prevents retiring this local download.');await inspect(path);}
      };await inspect(i.path);
    }
    observations.push([key,stat?'folder':null]);
  }
  return {retained,observations};
}
function checkFreshConnection(plugin,config,target) {
  if(!freshEqual(plugin.data.connections?.[plugin.data.activeConnectionId]?.settings,connectionSettings(plugin.data.settings)))throw new SyncError(LOCAL_PATH_STALE);
  for(const [id,c] of Object.entries(plugin.data.connections??{})) if(id!==plugin.data.activeConnectionId) {
    let peer; try {peer=publicationTarget(validatedConfig(c.settings));} catch {continue;}
    if(peer===target || freshOverlap(c.settings.source,config.source)) throw new SyncError('Another connection owns the previous source folder.');
  }
}
async function freshAdmission(plugin, client, recoveryTicket) {
  const config=client.config,target=publicationTarget(config),current=plugin.data.profiles[target]??{pages:{},folders:{},imports:{}};
  const profile=recoveryTicket ? await verifiedRebuildBase(plugin,client,current,recoveryTicket) : current;
  freshUnknown(profile);
  if (profile.lastPageOrder && profile.lastPageOrder.scope.target!==target) throw new SyncError(LOCAL_PATH_STALE);
  if(profile.localFolderCleanup)throw new SyncError(CLEANUP_PENDING);
  checkFreshConnection(plugin,config,target);
  for(const [group,prefix] of [['pages','file:'],['folders','dir:'],['retiredFolders','dir:']])for(const key of Object.keys(profile[group]??{}))if(!visibleSourcePath(key.slice(prefix.length),config.source))throw new SyncError(LOCAL_PATH_STALE);
  const job=profile.localPathOperation;
  if(job) {
    if(Object.keys(job).some(k=>!['schema','ticket','kind','target','settingsProof','phase','backup','plan','unexpectedRenames'].includes(k)) || job.schema!==1 || !['root','structure'].includes(job.kind) || !['prepared','files','committing'].includes(job.phase) || !/^[a-f0-9-]{36}$/.test(job.ticket) || job.unexpectedRenames?.length || job.target!==target || job.kind!==job.plan?.kind || job.settingsProof!==pathSettingsProof(config)) throw new SyncError(LOCAL_PATH_STALE);
    const plan=structuredClone(job.plan),fingerprint=plan.fingerprint; delete plan.fingerprint;
    if(await digest(JSON.stringify(plan))!==fingerprint || await digest(job.plan.beforeState)!==job.plan.beforeHash || !freshEqual(JSON.parse(job.plan.beforeState),localPathBase(profile))) {
      // Only established baseline/import fields can differ; identity, keys and original backup stay exact.
      if(await digest(JSON.stringify(plan))!==fingerprint || await digest(job.plan.beforeState)!==job.plan.beforeHash) throw new SyncError(LOCAL_PATH_STALE);
      const original=JSON.parse(job.plan.beforeState),current=localPathBase(profile); freshUnknown(original);
      for(const group of ['pages','folders']) {
        if(!freshEqual(Object.keys(original[group]??{}).sort(),Object.keys(current[group]??{}).sort())) throw new SyncError(LOCAL_PATH_STALE);
        for(const [key,e] of Object.entries(original[group]??{})) for(const field of ['id','title','parent','remoteKind','localName','nameProof']) if(!freshEqual(e[field],current[group][key][field])) throw new SyncError(LOCAL_PATH_STALE);
      }
    }
    await verifyPathBackup(plugin.app,config,job);
  }
  const journals=await freshJournalObservation(plugin,profile,target);
  return {target,profile,journals,endpoints:[config.source,...(job?[job.plan.fromSource,job.plan.toSource]:[])].filter(Boolean)};
}
async function freshDestination(plugin, config, admission, destination) {
  if(vaultPath(destination)!==destination || destination.split('/').some(p=>workingComponent(p)!==p)) throw new SyncError('Choose an empty or absent destination folder.');
  const job=admission.profile.localPathOperation,exception=job?.kind==='root' && destination===job.plan.toSource && !freshOverlap(destination,config.source) && !freshOverlap(destination,job.plan.fromSource);
  for(const endpoint of admission.endpoints) if(freshOverlap(destination,endpoint) && !(exception && endpoint===destination)) throw new SyncError('The destination overlaps a protected previous folder.');
  if(freshOverlap(destination,config.inbox)) throw new SyncError('The destination overlaps recovery records.');
  for(const [id,c] of Object.entries(plugin.data.connections??{})) if(id!==plugin.data.activeConnectionId) for(const p of [c.settings.source,c.settings.inbox]) if(freshOverlap(destination,p)) throw new SyncError('Another connection owns this destination.');
  for(const [target,p] of Object.entries(plugin.data.profiles)) {
    if(physicalPathOwners({[target]:p},destination,'folder').length || mappingProfileKey(target)?.[2] && !p.freshArchive && freshOverlap(mappingProfileKey(target)[2],destination)) throw new SyncError('Another connection owns this destination.');
    const j=p.localPathOperation;
    if(target!==admission.target && j && [j.plan?.fromSource,j.plan?.toSource].filter(Boolean).some(path=>freshOverlap(destination,path))) throw new SyncError('Another folder change owns this destination.');
  }
  return freshEmpty(plugin.app,destination);
}
// A reset stages a clean profile. Carry only unambiguous, previously published
// filenames, never pending titles, paths, or ownership from the old profile.
const resetPageNames=new WeakMap();
function rememberPageNames(config,profile) {
  const names=new Map();
  for (const [id,owners] of syncMappingsById(profile?.pages)) {
    if (owners.length!==1) continue;
    const [key,entry]=owners[0];
    if (entry.localName && key.startsWith('file:') && key.split('/').at(-1)===entry.localName+'.md')
      names.set(id,{id,title:entry.title,localName:entry.localName});
  }
  if (names.size) resetPageNames.set(config,names);
}

async function prepareFreshFolder(plugin, client, destination, recoveryTicket, reset = false) {
  client = client instanceof ReviewReads ? client.client : client;
  if(freshPending(plugin.data)) throw new SyncError(FRESH_PENDING);
  await freshValidateBase(plugin);
  const admission=reset ? rebuildAdmission(plugin,client) : await freshAdmission(plugin,client,recoveryTicket);
  const state=JSON.stringify(plugin.data),destinationState=await freshDestination(plugin,client.config,admission,destination);
  const profiles=freshOwnerProfiles(plugin.data.profiles,admission.target),projected=freshClient(client,destination,profiles,admission.target),profile={pages:{},folders:{},imports:{}};
  if (reset) {
    REBUILD_NAME_READS.add(projected.config);
    rememberPageNames(projected.config,plugin.data.profiles[admission.target]);
  }
  const review=await reviewWorkingFolder(plugin.app,projected,profile,true,{prefetchAttachments:true});
  const blockers=[...review.folderRows,...review.rows].filter(r=>r.status==='Conflict');
  if (blockers.length) {
    if (reset) throw rebuildPreviewError(blockers, client.config.language, destination);
    throw new SyncError(blockers.map(r=>r.reason).join('\n'));
  }
  if (reset && review.folderRows.some(row=>row.mapping?.nameProof?.ignored)) await freshRootProof(projected);
  await client.check?.();
  if(state!==JSON.stringify(plugin.data) || destinationState!==await freshDestination(plugin,client.config,admission,destination)) throw new SyncError(LOCAL_PATH_STALE);
  return {schema:1,destination,destinationState,stateHash:await digest(state),oldTarget:admission.target,newTarget:publicationTarget(projected.config),remote:freshRemoteProof(review),retained:admission.journals.retained,journalObservation:admission.journals.observations,review};
}
// Cache only a pure string-to-hash calculation within one resume invocation.
// Every caller still rereads files, folders, editors and current intent fields.
function freshProofHasher(hash = digest) {
  const values = new Map(), maxBytes = 16 * 1024 * 1024;
  let bytes = 0, disposed = false;
  const calculate = async text => {
    if (disposed || typeof text !== 'string' || text.length * 2 > maxBytes) return hash(text);
    if (values.has(text)) {
      const value = values.get(text); values.delete(text); values.set(text, value);
      return value;
    }
    while (values.size >= 256 || bytes + text.length * 2 > maxBytes) {
      const oldest = values.keys().next().value;
      values.delete(oldest); bytes -= oldest.length * 2;
    }
    const value = Promise.resolve().then(() => hash(text));
    values.set(text, value); bytes += text.length * 2;
    try { return await value; }
    catch (error) {
      if (values.get(text) === value) { values.delete(text); bytes -= text.length * 2; }
      throw error;
    }
  };
  calculate.dispose = () => { disposed = true; values.clear(); bytes = 0; };
  return calculate;
}

async function freshArchiveProof(plugin, intent, hash = digest) {
  if(await hash(intent.archiveText)!==intent.archiveHash) throw new SyncError(LOCAL_PATH_STALE);
  const file=plugin.app.vault.getFileByPath(intent.archivePath);
  if(!file || await plugin.app.vault.read(file)!==intent.archiveText) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
}
async function freshVerifyIntent(plugin, intent, hash = digest, readArchive = true) {
  if(plugin.data.freshPersistence!==1 || !intent || intent.schema!==1 || !['prepared','importing'].includes(intent.phase) || !/^[a-f0-9-]{36}$/.test(intent.ticket) || intent.connectionId!==plugin.data.activeConnectionId || intent!==plugin.data.freshFolderImport || await hash(intent.archiveText)!==intent.archiveHash) throw new SyncError(LOCAL_PATH_STALE);
  let archive;try{archive=JSON.parse(intent.archiveText);}catch{throw new SyncError(LOCAL_PATH_STALE);}
  const oldConfig=validatedConfig(intent.settings),newConfig={...oldConfig,source:intent.destination};
  if(archive.destination!==intent.destination || archive.newTarget!==intent.newTarget || archive.remoteHash!==await hash(JSON.stringify(intent.remote)) || !freshEqual(archive.ancestors,intent.ancestors) || archive.schema!=='confluence-fresh-folder/v1'||archive.ticket!==intent.ticket||archive.target!==intent.oldTarget||archive.connectionId!==intent.connectionId||!freshEqual(archive.settings,intent.settings)||!freshEqual(archive.connection,intent.connection)||await hash(JSON.stringify(archive.profile))!==intent.profileHash||publicationTarget(oldConfig)!==intent.oldTarget||publicationTarget(newConfig)!==intent.newTarget||intent.archivePath!==oldConfig.inbox+'/Mappings/fresh-'+intent.ticket+'.json'||!freshEqual(intent.endpoints,[oldConfig.source,...(archive.profile.localPathOperation?[archive.profile.localPathOperation.plan.fromSource,archive.profile.localPathOperation.plan.toSource]:[])].filter(Boolean)))throw new SyncError(LOCAL_PATH_STALE);
  if(intent.phase==='prepared') {
    if(await hash(JSON.stringify(plugin.data.profiles[intent.oldTarget]??{pages:{},folders:{},imports:{}}))!==intent.profileHash || !freshEqual(plugin.data.connections[intent.connectionId],intent.connection) || !freshEqual(plugin.data.settings,intent.settings)) throw new SyncError(LOCAL_PATH_STALE);
  } else {
    const tomb=plugin.data.profiles[intent.oldTarget];
    if(tomb?.freshArchive?.ticket!==intent.ticket || tomb.movedTo!==intent.newTarget || publicationTarget(validatedConfig(plugin.data.settings))!==intent.newTarget || !freshEqual(plugin.data.connections[intent.connectionId],intent.nextConnection) || !freshEqual(plugin.data.settings,intent.nextSettings)) throw new SyncError(LOCAL_PATH_STALE);
    if (readArchive) await freshArchiveProof(plugin,intent,hash);
  }
}
async function freshOutputProof(plugin,intent,hash = digest,profile = plugin.data.profiles[intent.newTarget],checked = null) {
  for(const path of intent.ancestors??[]) {
    const stat=await plugin.app.vault.adapter.stat(path); if(!stat) continue;
    if(stat.type!=='folder'||!plugin.app.vault.getFolderByPath(path)) throw new SyncError(LOCAL_PATH_STALE);
    const list=await plugin.app.vault.adapter.list(path);
    if(list.files.length || list.folders.some(child=>child!==intent.destination && !(intent.ancestors??[]).includes(child))) throw new SyncError('An unexplained file or folder appeared in the download destination.');
  }
  const allowedFiles=new Map(),allowedDirs=new Set([intent.destination]),seenFiles=new Set();
  for(const row of intent.remote.pages) { const path=row[1]; let p=parentPath(path); while(pathIn(p,intent.destination)) {allowedDirs.add(p); if(p===intent.destination) break; p=parentPath(p);} }
  for(const row of intent.remote.folders) allowedDirs.add(row[1]);
  for(const [key,e] of Object.entries(profile?.pages??{})) allowedFiles.set(key.slice(5),e.workingImport?.sourceHash??e.sourceHash);
  const visit=async path=>{
    const stat=await plugin.app.vault.adapter.stat(path); if(!stat) return;
    if(stat.type!=='folder' || !allowedDirs.has(path) || !plugin.app.vault.getFolderByPath(path) || (path===intent.destination ? !intent.rootReady && !profile?.workingRootImport : !profile?.folders?.['dir:'+path])) throw new SyncError('An unexplained file or folder appeared in the download destination.');
    const list=await plugin.app.vault.adapter.list(path);
    await mapConcurrent(list.files,async filePath=>{
      const file=plugin.app.vault.getFileByPath(filePath);
      const last=checked?.get(filePath);
      const stamp=JSON.stringify(file?.stat);
      if (last && file && last.file===file && file.stat?.mtime && last.stamp===stamp &&
          last.hash===allowedFiles.get(filePath) &&
          !plugin.app.workspace.getLeavesOfType('markdown').some(({view})=>view.file?.path===filePath)) {
        seenFiles.add(filePath); return;
      }
      const text=file&&await plugin.app.vault.read(file);
      if(!allowedFiles.has(filePath) || !file || await hash(text)!==allowedFiles.get(filePath) || !editorMatches(plugin.app,filePath,text)) throw new SyncError('A downloaded file changed. Keep downloaded files and finish before reviewing sync.');
      if (checked) checked.set(filePath,{file,stamp,hash:allowedFiles.get(filePath)});
      seenFiles.add(filePath);
    });
    for(const folder of list.folders) await visit(folder);
  };
  await visit(intent.destination);
  for (const [key, entry] of Object.entries(profile?.pages ?? {})) if (!entry.workingImport &&
      !seenFiles.has(key.slice(5)))
    throw new SyncError('A downloaded file changed. Keep downloaded files and finish before reviewing sync.');
  for(const [id,c] of Object.entries(plugin.data.connections??{})) if(id!==intent.connectionId && [c.settings.source,c.settings.inbox].some(p=>freshOverlap(p,intent.destination))) throw new SyncError('Another connection owns this destination.');
}
async function startFreshFolder(plugin, client, preview, acknowledge=false, check=()=>{}) {
  client = client instanceof ReviewReads ? client.client : client;
  const current=await prepareFreshFolder(plugin,client,preview.destination);
  if(!freshEqual({...current,review:null},{...preview,review:null}) || current.retained && !acknowledge) throw new SyncError('Review and acknowledge the previous local download records before downloading.');
  await check();
  const ticket=crypto.randomUUID(),admission=await freshAdmission(plugin,client),settings=structuredClone(plugin.data.settings),connection=structuredClone(plugin.data.connections[plugin.data.activeConnectionId]);
  const ancestors=[]; let parent=parentPath(preview.destination); while(parent && !plugin.app.vault.getFolderByPath(parent)){ancestors.unshift(parent);parent=parentPath(parent);}
  const archive={schema:'confluence-fresh-folder/v1',ticket,target:admission.target,connectionId:plugin.data.activeConnectionId,destination:preview.destination,newTarget:preview.newTarget,remoteHash:await digest(JSON.stringify(preview.remote)),ancestors,connection,settings,profile:structuredClone(admission.profile),originalBackup:admission.profile.localPathOperation?.backup??null,journalObservation:admission.journals.observations};
  const archiveText=JSON.stringify(archive,null,2)+'\n',archivePath=client.config.inbox+'/Mappings/fresh-'+ticket+'.json';
  plugin.data.freshPersistence=1;
  plugin.data.freshFolderImport={schema:1,ticket,phase:'prepared',connectionId:plugin.data.activeConnectionId,oldTarget:preview.oldTarget,newTarget:preview.newTarget,destination:preview.destination,remote:preview.remote,endpoints:admission.endpoints,settings,connection,profileHash:await digest(JSON.stringify(admission.profile)),archivePath,archiveText,archiveHash:await digest(archiveText),retained:current.retained,journalObservation:current.journalObservation,ancestors,rootReady:preview.destinationState==='empty'};
  plugin.automatic?.clearTimers();
  await plugin.persist();
  return resumeFreshFolder(plugin,client,check);
}
async function resumeFreshFolder(plugin, client, check=()=>{}) {
  client = client instanceof ReviewReads ? client.client : client;
  const hash = freshProofHasher();
  try {
  const intent=plugin.data.freshFolderImport; await freshVerifyIntent(plugin,intent,hash); await check();
  if(intent.phase==='prepared') {
    const admission=await freshAdmission(plugin,client);
    if(!freshEqual(admission.journals.observations,intent.journalObservation)) throw new SyncError(LOCAL_PATH_STALE);
    await freshDestination(plugin,client.config,admission,intent.destination);
    const projected=freshClient(client,intent.destination,freshOwnerProfiles(plugin.data.profiles,intent.oldTarget),intent.oldTarget),review=await reviewWorkingFolder(plugin.app,projected,{pages:{},folders:{},imports:{}},true);
    if(!freshEqual(freshRemoteProof(review),intent.remote) || [...review.rows,...review.folderRows].some(r=>r.status==='Conflict')) throw new SyncError(FRESH_CHANGED);
    reportReview(client,{phase:'pathBackup',total:null});
    await makeVaultFolders(plugin.app.vault,parentPath(intent.archivePath),client.config.inbox,async()=>{await check();await client.check?.();await freshVerifyIntent(plugin,intent,hash);assertLocalPathOwnership(client.config,intent.archivePath,'folder');});
    let file=plugin.app.vault.getAbstractFileByPath(intent.archivePath);
    if(!file) {await check(); await plugin.app.vault.create(intent.archivePath,intent.archiveText);}
    await freshArchiveProof(plugin,intent,hash); intent.archiveVerified=true; await plugin.persist();
    await check(); await client.check?.(); await freshVerifyIntent(plugin,intent,hash);
    if(!freshEqual((await freshJournalObservation(plugin,admission.profile,intent.oldTarget)).observations,intent.journalObservation)) throw new SyncError(LOCAL_PATH_STALE);
    await freshDestination(plugin,client.config,admission,intent.destination);
    const nextSettings={...intent.settings,source:intent.destination,autoCheck:false,autoPublish:false};
    const nextConnection={...intent.connection,settings:connectionSettings(nextSettings)};
    Object.assign(intent,{phase:'importing',nextSettings:structuredClone(nextSettings),nextConnection:structuredClone(nextConnection)});
    plugin.data.profiles[intent.oldTarget]={movedTo:intent.newTarget,freshArchive:{ticket:intent.ticket,path:intent.archivePath,hash:intent.archiveHash}};
    plugin.data.profiles[intent.newTarget]={pages:{},folders:{},imports:{}};
    plugin.data.settings=nextSettings;plugin.data.connections[intent.connectionId]=nextConnection;
    await plugin.persist(); plugin.connectionEpoch=(plugin.connectionEpoch??0)+1;
    // A new authenticated connection binds the new source and epoch. Never reuse old write guards.
    return {handoff:true};
  }
  const profile=plugin.data.profiles[intent.newTarget];
  client.config.freshRootComplete=()=>{intent.rootReady=true;};
  await freshOutputProof(plugin,intent,hash);
  const previous=client.check;
  const guard=async()=>{await check();await freshVerifyIntent(plugin,intent,hash);await freshOutputProof(plugin,intent,hash);};
  // Transport/queue polling must not recursively scan every saved file. This
  // checks live intent values, never cached authority. Disk proofs stay at the
  // write fences, row commits and completion boundaries below.
  client.check=async()=>{
    await previous?.(); await check(); await freshVerifyIntent(plugin,intent,hash,false);
    for(const [id,c] of Object.entries(plugin.data.connections??{})) if(id!==intent.connectionId &&
      [c.settings.source,c.settings.inbox].some(p=>freshOverlap(p,intent.destination)))
      throw new SyncError('Another connection owns this destination.');
  };
  const local = () => {
    freshAssertReady(plugin); client.config.checkLocalPathWrite?.();
    if (plugin.data.freshFolderImport !== intent || intent.phase !== 'importing' ||
        plugin.data.profiles[intent.newTarget] !== profile || publicationTarget(client.config) !== intent.newTarget ||
        !freshEqual(plugin.data.settings,intent.nextSettings) || !freshEqual(plugin.data.connections[intent.connectionId],intent.nextConnection)) throw new SyncError(LOCAL_PATH_STALE);
  };
  try {
    return await writeFreshCopy(plugin,client,profile,intent,{check,guard,local,
      confirmed:()=>plugin.confirmedFreshData?.profiles?.[intent.newTarget],
      complete:verify=>finishFreshFolder(plugin,'complete',verify)});
  } finally { client.check=previous; }
  } finally { hash.dispose(); }
}

// New destinations and same-path rebuilds use the same guarded document writer.
// Their connection handoffs and durable completion records are deliberately separate.
async function writeFreshCopy(plugin,client,profile,intent,{check,guard,local,confirmed,complete,readIndex=()=>indexedPathState(plugin.app)}) {
  let writeState,writeIndex,importReview;
  FRESH_WRITES.set(client, { readIndex, local:()=>{local();if(JSON.stringify(plugin.data)!==writeState||readIndex()!==writeIndex)throw new SyncError(LOCAL_PATH_STALE);}, reviewed: candidate => {
    if (!importReview) return null;
    const approved=importReview; importReview=null;
    local();
    if(candidate!==approved.value || JSON.stringify(candidate)!==approved.proof || JSON.stringify(plugin.data)!==approved.state ||
       readIndex()!==approved.index || candidate.target!==publicationTarget(client.config) ||
       candidate.context!==(client.config.connectionContext??null) || candidate.exclusionKey!==syncExclusionKey(client.config)) throw new SyncError(LOCAL_PATH_STALE);
    // Reuse only this invocation's exact reviewed input. Every creation still
    // crosses the uncached remote fence, and completion gets a new full review.
    return candidate;
  }, fence: async row => {
    await guard(); const state=JSON.stringify(plugin.data), indexed=readIndex();
    await freshWriteFence(client,row); await guard();
    if (state!==JSON.stringify(plugin.data) || indexed!==readIndex()) throw new SyncError(LOCAL_PATH_STALE);
    local(); writeState=JSON.stringify(plugin.data);writeIndex=readIndex();
  } });
  try {
    const review=await reviewWorkingFolder(plugin.app,client,profile,true,{prefetchAttachments:true});
    if(!freshEqual(freshRemoteProof(review),intent.remote)) throw new SyncError(FRESH_CHANGED);
    const bad=[...review.rows,...review.folderRows].find(r=>!['New remote page','Resume download','Unchanged','New remote folder','Resume folder import'].includes(r.status));
    if(bad) throw new SyncError(bad.reason??FRESH_CHANGED);
    const selected=[...review.rows.filter(r=>r.status!=='Unchanged').map(r=>r.id),...review.folderRows.filter(r=>r.status!=='Unchanged').map(r=>r.key)];
    // Only unchanged, physically verified rows seed resumed progress. Journals and placeholders never count.
    const confirmedProfile=confirmed();
    const verifiedPages=new Set(review.rows.filter(r=>r.status==='Unchanged' && freshEqual(confirmedProfile?.pages?.['file:'+r.path],profile.pages['file:'+r.path])).map(r=>r.id));
    const verifiedFolders=new Set(review.folderRows.filter(r=>r.key!=='folder:root' && r.status==='Unchanged' && freshEqual(confirmedProfile?.folders?.['dir:'+r.path],profile.folders['dir:'+r.path])).map(r=>r.key));
    const confirmedPages=new Set(verifiedPages),confirmedFolders=new Set(verifiedFolders);
    const reportCommitted = () => reportReview(client,{fresh:{
      documents:{done:intent.remote.pages.filter(([id])=>confirmedPages.has(id)).length,total:intent.remote.pages.length},
      folders:{done:intent.remote.folders.filter(([id])=>confirmedFolders.has(id)).length,total:intent.remote.folders.length},validation:'pending'}});
    importReview={value:review,proof:JSON.stringify(review),state:JSON.stringify(plugin.data),index:readIndex()};
    reportCommitted();
    FRESH_WRITES.get(client).committed = async row => {
      await guard();
      if(row.kind==='folder')confirmedFolders.add(row.key);else confirmedPages.add(row.id);
      reportCommitted();
    };
    const saveImport=async()=>{await plugin.persist();};
    await guard();
    if(selected.length) await applyWorkingFolder(plugin.app,client,profile,saveImport,review,selected,()=>{},check);
    await guard(true);
    reportReview(client,{phase:'finalChecks',total:null,fresh:{validation:'running'}});
    const finalReview=await reviewWorkingFolder(plugin.app,client,profile,true,{prefetchAttachments:true});
    if(!freshEqual(freshRemoteProof(finalReview),intent.remote) || [...finalReview.rows,...finalReview.folderRows].some(r=>r.status!=='Unchanged')) throw new SyncError(FRESH_CHANGED);
    if(Object.values(profile.pages).some(e=>e.workingImport) || pendingFolderImports(profile) || profile.workingRootImport || intent.remote.pages.some(([id,path,,parent,version,bodyHash,inventory])=>{const e=profile.pages['file:'+path];return !e||e.id!==id||e.parent!==parent||e.version!==version||e.bodyHash!==bodyHash||!freshEqual(e.remoteAttachments,inventory);}) || intent.remote.folders.some(([,path])=>!profile.folders['dir:'+path] || !plugin.app.vault.getFolderByPath(path))) throw new SyncError(LOCAL_PATH_STALE);
    if(!freshEqual(Object.keys(profile.pages).sort(),intent.remote.pages.map(([,path])=>'file:'+path).sort()) ||
       !freshEqual(Object.keys(profile.folders).sort(),intent.remote.folders.map(([,path])=>'dir:'+path).sort())) throw new SyncError(LOCAL_PATH_STALE);
    const finalState=JSON.stringify(plugin.data);
    await freshRootProof(client); await guard(); local();
    if(JSON.stringify(plugin.data)!==finalState)throw new SyncError(LOCAL_PATH_STALE);
    const receipt=await complete(async()=>{await guard();local();if(JSON.stringify(plugin.data)!==finalState)throw new SyncError(LOCAL_PATH_STALE);});
    reportReview(client,{fresh:{validation:'complete'}});
    return receipt;
  } finally {FRESH_WRITES.delete(client);}
}
async function finishFreshFolder(plugin, outcome, completionCheck = null) {
  freshAssertReady(plugin); const intent=plugin.data.freshFolderImport;
  await freshVerifyIntent(plugin,intent);
  const disk=await plugin.loadData();
  if(!freshEqual(disk,plugin.confirmedFreshData??plugin.data)) {plugin.persistenceHold={before:plugin.confirmedFreshData,after:structuredClone(plugin.data)};throw new SyncError(FRESH_HOLD);}
  if(intent.phase==='prepared') {
    if(outcome!=='cancelled') throw new SyncError(LOCAL_PATH_STALE);
    if(intent.archiveVerified || plugin.app.vault.getAbstractFileByPath(intent.archivePath)) await freshArchiveProof(plugin,intent);
  } else if(!['complete','finished-partial'].includes(outcome)) throw new SyncError(LOCAL_PATH_STALE);
  const receipt={schema:1,ticket:intent.ticket,outcome,oldTarget:intent.oldTarget,newTarget:intent.newTarget,archivePath:intent.archivePath,archiveHash:intent.archiveHash,profileHash:await digest(JSON.stringify(plugin.data.profiles[intent.phase==='prepared'?intent.oldTarget:intent.newTarget]??null))};
  if(outcome==='complete') {if(!completionCheck)throw new SyncError(FRESH_CHANGED);await completionCheck();}
  (plugin.data.freshFolderReceipts??=[]).push(receipt); delete plugin.data.freshFolderImport;
  await plugin.persist();plugin.automatic?.configure();return receipt;
}

const RENAME_RECOVERY = 'A connection recovery record could not be verified. Keep the records and files, restore the verified archive, then review changes again.';
// Historical archive evidence is read once per queued event. It grants no remote write authority.
async function prepareRenameRetirements(plugin, event) {
  freshAssertReady(plugin);
  if (freshPending(plugin.data)) throw new SyncError(FRESH_PENDING);
  const data=plugin.data, profiles=data.profiles, state=JSON.stringify(data), eventState=JSON.stringify(event),
    context=connectionContext(plugin), storage=plugin.storageEpoch??0, archives=new Map(), retired=new Set();
  const fail=()=>{throw new SyncError(RENAME_RECOVERY);};
  const keys=(value,expected)=>plainRecord(value)&&freshEqual(Object.keys(value).sort(),expected.slice().sort());
  const canonical=target=>{
    const parts=mappingProfileKey(target);
    if(!parts || JSON.stringify(parts)!==target || !/^\d+$/.test(parts[1]) || vaultPath(parts[2])!==parts[2])fail();
    return parts;
  };
  for(const [key,profile] of Object.entries(profiles)) {
    if(!plainRecord(profile))fail();
    if(!Object.hasOwn(profile,'freshArchive')) {
      if(!plainRecord(profile.pages)||!plainRecord(profile.folders))fail();
      continue;
    }
    if(!keys(profile,['movedTo','freshArchive'])||!keys(profile.freshArchive,['ticket','path','hash']))fail();
    const receipt=profile.freshArchive,old=canonical(key),next=canonical(profile.movedTo);
    if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(receipt.ticket)||
       !/^[a-f0-9]{64}$/.test(receipt.hash)||old[0]!==next[0]||old[1]!==next[1]||freshOverlap(old[2],next[2])||!Object.hasOwn(profiles,profile.movedTo))fail();
    if(!archives.has(receipt.path)) {
      const file=plugin.app.vault.getFileByPath(receipt.path);if(!file)fail();
      const stat=JSON.stringify(file.stat),text=await plugin.app.vault.read(file);
      if(typeof text!=='string')fail();
      const hash=await digest(text);let archive;try{archive=JSON.parse(text);}catch{fail();}
      archives.set(receipt.path,{file,stat,hash,archive});
    }
    const proof=archives.get(receipt.path),a=proof.archive;
    if(proof.hash!==receipt.hash||!plainRecord(a)||Object.keys(a).some(k=>!['schema','ticket','target','connectionId','destination','newTarget','remoteHash','ancestors','connection','settings','profile','originalBackup','journalObservation'].includes(k))||a.schema!=='confluence-fresh-folder/v1'||a.ticket!==receipt.ticket||
       a.target!==key||a.newTarget!==profile.movedTo||a.destination!==next[2]||!plainRecord(a.profile)||
       !/^[a-f0-9]{64}$/.test(a.remoteHash)||!plainRecord(a.connection)||!plainRecord(a.settings))fail();
    let config;try{config=validatedConfig(a.settings);}catch{fail();}
    if(publicationTarget(config)!==key||publicationTarget({...config,source:a.destination})!==profile.movedTo||
       receipt.path!==config.inbox+'/Mappings/fresh-'+receipt.ticket+'.json'||!freshEqual(a.connection.settings,connectionSettings(a.settings)))fail();
    retired.add(key);
  }
  for(const key of retired) {
    const seen=new Set([key]);let next=profiles[key].movedTo;
    while(retired.has(next)){if(seen.has(next))fail();seen.add(next);next=profiles[next].movedTo;}
    if(!plainRecord(profiles[next]?.pages)||!plainRecord(profiles[next]?.folders))fail();
  }
  // Return a synchronous fence: awaiting this proof must not create a gap before rekey.
  return () => {
  freshAssertReady(plugin);
  if(plugin.unloaded||freshPending(plugin.data)||plugin.data!==data||plugin.data.profiles!==profiles||
     JSON.stringify(plugin.data)!==state||connectionContext(plugin)!==context||(plugin.storageEpoch??0)!==storage||
     plugin.renameEvents[0]!==event||JSON.stringify(event)!==eventState)fail();
  for(const [path,proof] of archives)if(plugin.app.vault.getFileByPath(path)!==proof.file||JSON.stringify(proof.file.stat)!==proof.stat)fail();
  return retired;
  };
}

function freshSameSourceDestination(plugin, destination) {
  if (freshPending(plugin.data)) return false;
  const config=validatedConfig(plugin.data.settings);
  if (typeof destination!=="string" || vaultPath(destination)!==destination || destination.split('/').some(part=>workingComponent(part)!==part)) return false;
  if (syncPathFold(destination)!==syncPathFold(config.source)) return false;
  assertFreshConnectionWrite(plugin);
  checkConnectionScopes(plugin.data,config); const profile=activePathProfile(plugin);assertLocalPathWritersReady(profile);
  if(profile?.reconnect||profile?.linkRepair||profile?.renameConflicts?.length)throw new SyncError(LOCAL_PATH_PENDING);
  return true;
}
