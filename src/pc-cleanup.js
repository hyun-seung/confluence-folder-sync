// A missing catalog entry is a prompt to review, never permission to remove a file.
function missingItem(change) {
  if (!change || change.selectable) return;
  if (change.missingFolder) return {kind:'folder',path:change.from,id:change.id,moves:change.movingNotes};
  if (change.kind!=='page' || !change.missingPage || change.candidates?.length) return;
  const confirmed=Boolean(change.removalProof) && change.oldRemoteProof?.kind==='non-current' &&
    ['trashed','deleted'].includes(change.oldRemoteProof.status) && change.oldRemoteProof.id===change.oldId;
  return {kind:'page',path:change.from,id:change.oldId,confirmed,edited:change.localEdits,
    absent:change.localText===null,proof:change.removalProof,catalogHash:change.removalCatalog};
}
function missingLabel(item) {
  if (item.kind==='folder') return 'Previous folder not listed';
  if (!item.confirmed) return 'Page unavailable';
  return item.edited?'Removed remotely · PC edit kept':'Removed in Confluence';
}
function missingAdvice(item) {
  if (item.kind==='folder') return item.moves ?
    'Review {count} same-ID document moves first. Then check the old folder. Linked notes and personal files block cleanup.' :
    'Check the old folder in Confluence. If it was removed, review the empty PC folder or its remaining link. Files are kept.';
  if (!item.confirmed) return 'Check the previous link and your access. A missing page alone cannot authorize moving a note to trash.';
  if (item.edited) return 'This note has unpublished edits. Keep it on this PC and review the previous link before deciding what to publish.';
  return item.absent?'The PC file is already absent. Review releasing only its saved link.':
    'Keep this PC copy or review moving it to Obsidian trash. Only an unchanged note can be moved.';
}

const PC_CLEANUP_LIMIT=500;
function openPCNotes(app) {
  return new Set(app.workspace.getLeavesOfType('markdown').map(leaf=>leaf.view?.file?.path).filter(Boolean).map(syncPathFold));
}
const PC_NOTE_STALE='The note, connection or remote removal could not be verified. Check changes again.';
async function pcCatalogHash(catalog) {
  return digest(JSON.stringify([...catalog].map(([id,item])=>[id,item.type,item.parentId,item.title]).sort(([a],[b])=>a.localeCompare(b))));
}
function inspectPCNote(app,config,path,expected) {
  return cleanupNativeInspect(app,config,path,expected,true);
}
function checkedRemovalEntry(client,profile,item) {
  const {path,id}=item, key='file:'+path, entry=profile.pages[key];
  if (client.readOnly!==true || !item.confirmed || item.edited || item.kind!=='page' || !item.proof ||
      !/^\d+$/.test(id) || id===String(client.config.folderId) || remoteItemsBlocker(profile) || profile.syncRecovery ||
      !entry || entry.id!==id || entry.remoteRemoved || syncRecoveryDeferred(entry) ||
      cleanupRelativePath(path)!==path || !visibleSourcePath(path,client.config.source) || !/\.md$/i.test(path) ||
      remoteItemsOwnership(client.config,profile,id,'page').length!==1 ||
      Object.keys(profile.pages).some(other=>other!==key && syncPathFold(other.slice(5))===syncPathFold(path)))
    throw new SyncError(PC_NOTE_STALE);
  assertSyncIncluded(client.config,path);
  pathOwner(client,profile,'page',key,entry);
  return entry;
}
async function checkRemovedPage(client,item) {
  const page=await client.trashStatus('page',item.id);
  if (!page || String(page.id)!==item.id || !client.spaceId || String(page.spaceId)!==String(client.spaceId) ||
      page.type && page.type!=='page' || !['trashed','deleted'].includes(page.status)) throw new SyncError(PC_NOTE_STALE);
}
async function verifyPCNote(app,client,profile,item,check,expected) {
  const {path}=item, vault=app.vault;
  const entry=checkedRemovalEntry(client,profile,item);
  if (await digest(JSON.stringify(entry))!==item.proof) throw new SyncError(PC_NOTE_STALE);
  if (openPCNotes(app).has(syncPathFold(path))) throw new SyncError('Save and close this note before cleanup: {path}',{path});
  const identity=await inspectPCNote(app,client.config,path,expected);
  if (identity.absent!==item.absent) throw new SyncError(PC_NOTE_STALE);
  const file=vault.getFileByPath(path);
  if (item.absent) {
    if (file || vault.getAbstractFileByPath(path) || await vault.adapter.exists(path)) throw new SyncError(PC_NOTE_STALE);
    return {entry,identity};
  }
  if (!file || file.path!==path || file.extension!=='md') throw new SyncError(PC_NOTE_STALE);
  const before=await vault.adapter.stat(path);
  const original=await vault.read(file);
  if (await digest(original)!==entry.sourceHash || !editorMatches(app,path,original)) throw new SyncError(PC_NOTE_STALE);
  const after=await vault.adapter.stat(path);
  if (before?.type!=='file' || after?.type!=='file' || before.mtime!==after.mtime || before.size!==after.size ||
      after.mtime!==file.stat.mtime || after.size!==file.stat.size) throw new SyncError(PC_NOTE_STALE);
  check();
  return {file,original,entry,identity};
}
async function applyRemovedPCNotes(plugin,{client,profile,save},scope,items,check,progress) {
  const {app}=plugin, {config}=client;
  const guard=()=>{check();syncRecoveryScopeCheck(config,scope);config.checkLocalPathWrite();};
  guard();
  if (!items.length || items.length>PC_CLEANUP_LIMIT || new Set(items.map(item=>item.id)).size!==items.length ||
      new Set(items.map(item=>syncPathFold(item.path))).size!==items.length) throw new SyncError(PC_NOTE_STALE);
  assertLocalPathWritersReady(profile);
  if (typeof config.verifySyncRecoveryPersistence!=='function') throw new SyncError(PC_NOTE_STALE);
  const catalog=await client.catalog(),catalogHash=await pcCatalogHash(catalog);
  const copies=[];
  for (const item of items) {
    guard();
    if (catalog.has(item.id) || catalogHash!==item.catalogHash) throw new SyncError(PC_NOTE_STALE);
    const copy=await verifyPCNote(app,client,profile,item,guard);
    await checkRemovedPage(client,item);
    copies.push(copy);
  }
  const paths=new Set(items.filter(item=>!item.absent).map(item=>item.path));
  if (paths.size) {
    const tree=await preparedNotes(app,config,guard,paths,profile);
    const notes=uniqueSyncRows(tree.notes,note=>note.path);
    for (const path of paths) {
      const entry=profile.pages['file:'+path], note=notes.get(path);
      if (!note || note.problem || note.inputHash!==(entry.migratedInputHash??entry.inputHash)) throw new SyncError(PC_NOTE_STALE);
    }
  }
  guard();
  const backup=await mappingPathBackup(app,config,{ticket:crypto.randomUUID(),target:scope.target,
    action:'removed-pc-notes',pages:items.map((item,i)=>({path:item.path,entry:copies[i].entry}))},guard);
  // Finish the whole backup set before moving the first file. A failed
  // backup on a later note must leave every original in place.
  for (const [index,item] of items.entries()) {
    guard();
    const copy=copies[index];
    if (copy.file) copy.receipt=await saveNoteBackup(app,config,item.path,copy.original,'',r=>plugin.recordBackup(r));
  }
  const verifyCopy=async copy=>{
    if (!copy.file) return;
    const saved=app.vault.getFileByPath(copy.receipt.backup);
    if (!saved || await app.vault.read(saved)!==copy.original) throw new SyncError(PC_NOTE_STALE);
  };
  for (const copy of copies) {
    guard();
    await verifyCopy(copy);
  }
  // A replacement with a new ID can appear while backups are being saved.
  guard();
  if (await pcCatalogHash(await client.catalog())!==catalogHash) throw new SyncError(PC_NOTE_STALE);
  for (const [index,item] of items.entries()) {
    const {file,original,entry}=copies[index], path=item.path;
    guard();
    const mappingFile=app.vault.getFileByPath(backup.path);
    if (!mappingFile || await digest(await app.vault.read(mappingFile))!==backup.hash) throw new SyncError(PC_NOTE_STALE);
    await checkRemovedPage(client,item);
    await verifyCopy(copies[index]);
    const fresh=await verifyPCNote(app,client,profile,item,guard,copies[index].identity);
    guard();
    if (fresh.entry!==entry || fresh.file!==file || fresh.original!==original ||
        openPCNotes(app).has(syncPathFold(path)))
      throw new SyncError(PC_NOTE_STALE);
    if (file) {
      if (file.path!==path || app.vault.getFileByPath(path)!==file) throw new SyncError(PC_NOTE_STALE);
      await app.vault.trash(file,false);
    }
    // If the response was lost, a new review can release the absent file's
    // link. Never replay a trash operation on a replacement at the same path.
    if (await app.vault.adapter.exists(path) || app.vault.getAbstractFileByPath(path)) throw new SyncError(PC_NOTE_STALE);
    guard();
    if (profile.pages['file:'+path]!==entry) throw new SyncError(PC_NOTE_STALE);
    delete profile.pages['file:'+path];
    await syncRecoveryPersist(client,profile,save);
    progress(index+1);
  }
}

function openPCFolderReview(modal) {
  if (modal.busy || !modal.opened) return;
  try {
    modal.checkConnection();
    const panel=new LocalFolderCleanupModal(modal.plugin);
    const context=connectionContext(modal.plugin);
    panel.afterCleanup=()=>{
      if (connectionContext(modal.plugin)!==context || !modal.opened || modal.busy) return;
      modal.downloadRemaining=[];
      modal.plugin.downloadReport=null;
      modal.latestResult=null;
      modal.invalidateReview('Folder review finished. Check changes again before syncing.');
    };
    panel.open();
    if (!activePathProfile(modal.plugin)?.localFolderCleanup) void panel.run('review');
  } catch(error) { new Notice(localizedError(error,modal.plugin.language)); }
}
function canCleanPCNote(item) {
  return item?.kind==='page' && item.confirmed && !item.edited && !!item.proof;
}
function renderMissingAdvice(modal,host,item,downloadReport) {
  const scope=downloadReport ? downloadReport.cleanupScope : modal.review?.recovery;
  const {t}=modal;
  const setting=new Setting(host).setName(t(missingLabel(item))).setDesc(t(missingAdvice(item),{count:item.moves}));
  if (item.kind==='page') {
    const {plugin}=modal, review=modal.review, report=plugin.downloadReport;
    const valid=()=>modal.opened && !modal.busy && setting.settingEl.isConnected &&
      modal.review===review && plugin.downloadReport===report && modal.connectionContext===connectionContext(plugin);
    if (canCleanPCNote(item) && scope) {
      const open=openPCNotes(plugin.app).has(syncPathFold(item.path));
      if (open) setting.setDesc(t('Open note kept. Save and close it, then check changes again.'));
      setting.addButton(b=>b.setButtonText(t(item.absent?'Release obsolete connection record':'Back up and move to Obsidian trash'))
        .setDisabled(modal.busy || open).onClick(()=>{
          if (!valid()) return;
          if (modal.selected?.size) {new Notice(t('Finish or clear your existing selection before cleaning up PC copies.'));return;}
          return runPCCleanup(modal,scope,[item]);
        }));
    }
    if (!downloadReport && plugin.app.vault.getFileByPath(item.path))
      setting.addButton(b=>b.setButtonText(t('Open local document')).setDisabled(modal.busy).onClick(()=>{
        if (valid() && plugin.app.vault.getFileByPath(item.path)) return plugin.app.workspace.openLinkText(item.path,'',true);
      }));
    if (!item.confirmed) setting.addButton(b=>b.setButtonText(t('Open access details')).setDisabled(modal.busy)
      .onClick(()=>{if (valid()) new AccessModal(plugin).open();}));
  }
  if (item.kind==='folder' && !item.moves)
    setting.addButton(b=>b.setButtonText(t('Review empty folders')).setDisabled(modal.busy).onClick(()=>openPCFolderReview(modal)));
  if (item.kind==='folder' && item.moves && modal.review && modal.showGroup)
    setting.addButton(b=>b.setButtonText(t('Review related moves')).setDisabled(modal.busy).onClick(()=>{
      if (modal.busy || !modal.searchInput) return;
      modal.kindFilter='';modal.query='path:'+item.path;
      modal.searchInput.setValue(modal.query);modal.showGroup('Recovery');
    }));
}
function renderPCCleanup(modal,host,items,scope) {
  if (!items.length || !scope) return;
  const {t}=modal;
  const folders=items.filter(item=>item.kind==='folder');
  const notes=items.filter(canCleanPCNote);
  if (!folders.length && !notes.length) return;
  const panel=host.createEl('details',{cls:'cfs-pc-cleanup'});
  panel.createEl('summary',{text:t('Review previous PC items · Folders {folders} · Removed notes {notes}',{folders:folders.length,notes:notes.length})});
  panel.createEl('p',{cls:'cfs-field-hint',text:t('Keep all copies by default. Apply moves before reviewing empty folders. This does not change Confluence.')});
  if (folders.length) new Setting(panel).setName(t('Empty PC folders'))
    .addButton(b=>b.setButtonText(t('Review empty folders')).setDisabled(modal.busy).onClick(()=>openPCFolderReview(modal)));
  if (!notes.length) return;
  const selected=new Set(), toggles=[], opened=openPCNotes(modal.plugin.app);
  if (notes.length>PC_CLEANUP_LIMIT) panel.createEl('p',{text:t('Review up to 500 notes at once. Check changes again for the rest.')});
  const locked=modal.busy;
  if (modal.selected?.size) panel.createEl('p',{text:t('Finish or clear your existing selection before cleaning up PC copies.')});
  let apply;
  const update=()=>apply.setDisabled(locked || !selected.size || selected.size>PC_CLEANUP_LIMIT).setButtonText(t('Review PC cleanup ({count})',{count:selected.size}));
  for (const item of notes) {
    const open=opened.has(syncPathFold(item.path));
    new Setting(panel).setName(item.path)
      .setDesc(t(open?'Open note kept. Save and close it, then check changes again.':
        item.absent?'Release obsolete connection record':'Back up and move to Obsidian trash'))
      .addToggle(toggle=>{
        if (!open) toggles.push({item,toggle});
        toggle.setValue(false).setDisabled(locked || open).onChange(yes=>{if(yes)selected.add(item);else selected.delete(item);update();});
      });
  }
  new Setting(panel).addButton(b=>b.setButtonText(t('Select confirmed removals')).setDisabled(locked || !toggles.length).onClick(()=>{
    for (const {item,toggle} of toggles) {
      if (selected.size>=PC_CLEANUP_LIMIT) break;
      selected.add(item);toggle.setValue(true);
    }
    update();
  })).addButton(b=>{apply=b;update();b.onClick(()=>{
    if (!host.contains(panel) || modal.busy || !selected.size) return;
    if (modal.selected?.size) { new Notice(t('Finish or clear your existing selection before cleaning up PC copies.'));return; }
    void runPCCleanup(modal,scope,[...selected]);
  });});
}
async function runPCCleanup(modal,scope,items) {
  const {plugin,t}=modal;
  const check=()=>modal.guard();
  let started=false,done=0;
  modal.busy=true;modal.cancelled=false;
  const summary=[t('Back up and move the listed unchanged notes to Obsidian trash? Missing files only lose their old links. Confluence stays unchanged.'),
    ...items.map(item=>t(item.absent?'Release obsolete connection record':'Back up and move to Obsidian trash')+' · '+item.path)].join('\n');
  try {
    activateRemoteConnection(plugin,modal);check();
    if (!await confirmSyncTask(modal,t('Review PC cleanup ({count})',{count:items.length}),summary,t('Apply PC cleanup'))) return;
    check();started=true;modal.render();
    await plugin.operation('Apply PC cleanup',ctx=>applyRemovedPCNotes(plugin,ctx,scope,items,check,count=>{done=count;}),
      {readOnly:true,check});
    modal.status=t('PC cleanup complete ({count}). Check changes again.',{count:done});
  } catch(error) {
    modal.status=t('PC cleanup stopped · Verified {done}/{total}. Check changes again.',{done,total:items.length})+' '+localizedError(error,plugin.language);
  } finally {
    if (started) {
      modal.review=null;modal.latestResult=null;modal.downloadRemaining=[];plugin.downloadReport=null;
      modal.selected?.clear();modal.retryKeys?.clear();
      reviewExplorer(plugin,[]);
      setSyncSummary(plugin,modal.status);
    }
    modal.busy=false;if (modal.opened) modal.render();
  }
}
