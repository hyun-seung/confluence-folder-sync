// A cleanup selection belongs only to one interactive, full download review.
// It never enters a bookmark, automatic download, retry or settings.
async function prepareLatestCleanup(app,client,profile,plan) {
  const scope=plan.review.recovery;
  if (!scope || plan.review.reviewPath || plan.retryIds || client.readOnly!==true) return;
  const missing=plan.review.rows.map(row=>missingItem(row.recovery)).filter(Boolean);
  if (!missing.length) return;
  const opened=openPCNotes(app);
  const rewritten=new Set(plan.recovery?.rewrites?.map(row=>row.path));
  const notes=missing.filter(item=>canCleanPCNote(item) && !opened.has(syncPathFold(item.path)) && !rewritten.has(item.path));
  const candidates=new Set(missing.filter(item=>item.kind==='folder').map(item=>item.path));
  const folders=[];
  if (candidates.size) {
    // Only proven removals may join the download. A 404 still requires the
    // separate empty-folder workflow and can never include a document.
    try {
      const paths=new Set(notes.map(item=>item.path));
      // Same-ID moves in this plan are mandatory and verified before cleanup.
      const moves=(plan.locations??[]).filter(row=>row.kind==='page' && row.mode==='same-id' && row.from!==row.to);
      const projected=await prepareLocalFolderCleanup(app,client,profile,new Set([...paths,...moves.map(row=>row.from)]));
      const eligible=new Set();
      const ordered=projected.rows.filter(row=>row.eligible && row.origin==='confirmed-remote-removal' && candidates.has(row.path))
        .sort((a,b)=>b.path.length-a.path.length);
      for (const row of ordered) {
        if (row.nativeProof.entries.some(name=>!eligible.has(row.path+'/'+name)) ||
            moves.some(move=>pathIn(move.to,row.path)) || plan.documents?.some(doc=>pathIn(doc.path,row.path)) ||
            plan.folders?.some(folder=>pathIn(folder.path,row.path)) || plan.deferred?.some(item=>pathIn(item.path,row.path))) continue;
        const requires=[...paths].filter(path=>pathIn(path,row.path));
        folders.push({row,requires});
        eligible.add(row.path);
      }
    } catch(error) {
      if (error.name==='AbortError') throw error;
      // Unverified folders stay in the normal review; do not block an unrelated download.
      client.config.checkLocalPathWrite?.();
    }
  }
  if (notes.length || folders.length) return {notes,folders};
}

function latestCleanupOptions(t,plan) {
  const {notes,folders}=plan.cleanup;
  const selection=new Set();
  const hasDownload=plan.keys.length || plan.incomingKeys.length;
  const render=(host,button)=>{
    host.createEl('h3',{text:t('Optional PC cleanup')});
    host.createEl('p',{text:t('Unchecked items stay on this PC. Selected notes are backed up before moving to Obsidian trash. Only empty folders are removed. Confluence stays unchanged.')});
    const fields=[], count=host.createDiv({attr:{role:'status'}});
    const refresh=()=>{
      const files=notes.filter(item=>selection.has(item.path)).length;
      for (const {path,toggle,folder} of fields) {
        const locked=folder ? folder.requires.some(key=>!selection.has(key)) ||
          folder.row.nativeProof.entries.some(name=>!selection.has(path+'/'+name)) :
          files>=PC_CLEANUP_LIMIT && !selection.has(path);
        if (locked) selection.delete(path);
        toggle.setValue(selection.has(path)).setDisabled(locked);
      }
      count.textContent=t('PC cleanup selected · Notes {notes} · Folders {folders}',{notes:files,folders:selection.size-files});
      const action=selection.size ? (hasDownload?'Download and clean up selected PC items':'Apply PC cleanup') :
        (hasDownload?'Apply reviewed download':'Keep copies and view results');
      button.setButtonText(t(action));
    };
    const add=(path,label,folder)=>new Setting(host).setName(path).setDesc(t(label)).addToggle(toggle=>{
      fields.push({path,toggle,folder});
      toggle.setValue(false).onChange(on=>{if (on) selection.add(path);else selection.delete(path);refresh();});
    });
    if (notes.length>PC_CLEANUP_LIMIT) host.createEl('p',{text:t('Review up to 500 notes at once. Check changes again for the rest.')});
    new Setting(host).addButton(b=>b.setButtonText(t('Select confirmed removals')).onClick(()=>{
      let selectedNotes=notes.filter(item=>selection.has(item.path)).length;
      for (const item of notes) {
        if (selectedNotes>=PC_CLEANUP_LIMIT) break;
        if (!selection.has(item.path)) {selection.add(item.path);selectedNotes++;}
      }
      for (const {row} of folders) selection.add(row.path);
      refresh();
    })).addButton(b=>b.setButtonText(t('Keep all PC copies')).onClick(()=>{selection.clear();refresh();}));
    for (const item of notes) add(item.path,item.absent?'Release obsolete connection record':'Back up and move to Obsidian trash');
    for (const folder of folders) add(folder.row.path,folder.row.nativeProof.absent?'Release obsolete connection record':
      folder.requires.length || folder.row.nativeProof.entries.length?'Select the contents first. Remove this folder only after it is empty.':'Remove this empty PC folder',folder);
    refresh();
  };
  return {render,selection};
}

async function confirmLatestDownload(modal,plan,summary) {
  const {t}=modal;
  const options=plan.cleanup && latestCleanupOptions(t,plan);
  const accepted=await confirmSyncTask(modal,t('Bring this folder up to date?'),summary,t('Apply reviewed download'),options?.render);
  if (!accepted) return false;
  if (options?.selection.size) plan.cleanupSelection=new Set(options.selection);
  return true;
}

async function applyLatestCleanup(plugin,ctx,plan,review,control) {
  const {client,profile,save}=ctx, {app}=plugin, selection=plan.cleanupSelection;
  if (client.readOnly!==true || plan.review.reviewPath || plan.retryIds || !plan.cleanup || !selection?.size)
    throw new SyncError(PC_NOTE_STALE);
  const check=()=>{control.check?.();syncRecoveryScopeCheck(client.config,plan);client.config.checkLocalPathWrite();};
  check();
  const notes=plan.cleanup.notes.filter(item=>selection.has(item.path));
  const folders=plan.cleanup.folders.filter(item=>selection.has(item.row.path));
  if (notes.length+folders.length!==selection.size || folders.some(({row,requires})=>
      requires.some(path=>!selection.has(path)) || row.nativeProof.entries.some(name=>!selection.has(row.path+'/'+name))))
    throw new SyncError(PC_NOTE_STALE);
  const counts=control.counts??{};
  counts.cleanupTotal=selection.size;
  const current=uniqueSyncRows(review.rows.map(row=>missingItem(row.recovery)).filter(canCleanPCNote),item=>item.path);
  if (notes.some(item=>!freshEqual(item,current.get(item.path)))) throw new SyncError(PC_NOTE_STALE);
  if (notes.length) await applyRemovedPCNotes(plugin,ctx,plan,notes,check,done=>{counts.cleanedNotes=done;});
  if (folders.length) {
    check();
    const fresh=await prepareLocalFolderCleanup(app,client,profile);
    const byKey=uniqueSyncRows(fresh.rows);
    for (const {row} of folders) {
      if (row.origin!=='confirmed-remote-removal' || !freshEqual(row,byKey.get(row.key))) throw new SyncError(CLEANUP_STALE);
    }
    counts.cleanedFolders=await commitLocalFolderCleanup(app,client,profile,save,fresh,folders.map(({row})=>row.key),[],check,
      done=>{counts.cleanedFolders=done;});
  }
  check();
}

function latestCleanupSummary(t,counts) {
  const done=(counts?.cleanedNotes??0)+(counts?.cleanedFolders??0);
  if (done<counts?.cleanupTotal) return ' · '+t('PC cleanup stopped · Verified {done}/{total}. Check changes again.',{done,total:counts.cleanupTotal});
  return done ? ' · '+t('PC cleanup complete · Notes {notes} · Folders {folders}',
    {notes:counts.cleanedNotes??0,folders:counts.cleanedFolders??0}) : '';
}
