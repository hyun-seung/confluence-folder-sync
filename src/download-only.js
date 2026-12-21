async function syncDownloadOnly(plugin, {client,profile,save}, {check,stage,confirm,retry,automatic=false,onPlan}) {
  const {app} = plugin, {config} = client;
  if (!config.downloadOnly || freshPending(plugin.data)) throw new SyncError(CONNECTION_STALE);
  if (automatic && (!client.readOnly || !app.vault.getFolderByPath(config.source) || rebuildHasPending(profile)))
    throw new SyncError('Check connection and remaining tasks');
  const plan = await prepareLatestImport(app,client,profile,check,stage,{retry,automatic});
  onPlan?.(plan);
  const backup = async receipt => {
    const file = app.vault.getFileByPath(receipt.backup);
    if (!file || await digest(await app.vault.read(file)) !== receipt.backupHash)
      throw new SyncError('The local restore copy could not be verified. The note was kept.');
    await check();
    await plugin.recordBackup(receipt);
  };
  let {review,locations,imported} = plan.keys.length || plan.incomingKeys.length ?
    await applyLatestImport(app,client,profile,save,plan,backup,{check,stage,immediate:true,backupOptions:{contentBackup:automatic}}) :
    {review:plan.review,locations:0,imported:0};
  const edits = review.rows.filter(row => row.group === 'Conflict' && !row.recovery &&
    (row.incoming?.status === 'Local changes' || row.blocker === 'both-changed')).map(row=>row.incoming);
  if (!automatic && !retry && edits.length && await confirm?.(edits)) {
    await assertSyncIndexReady(app,config,check);
    for (const row of edits) {
      const key = 'file:' + row.path, prior = profile.pages[key];
      const guard = () => {
        config.checkLocalPathWrite?.();
        syncRecoveryScopeCheck(config,plan);
        syncRecoveryOwner(config,profile,key,prior);
        if (profile.pages[key] !== prior || prior.id !== row.id || prior.title !== row.title || prior.parent !== row.parent)
          throw new SyncError(LATEST_IMPORT_STALE);
      };
      await check(); guard();
      if (await digest(JSON.stringify(prior)) !== row.entryHash) throw new SyncError(LATEST_IMPORT_STALE);
      await resolveConflict(app,client,profile,save,workingContentConflict(row,prior,review),row.remote,
        backup,{contentBackup:true},async () => {await check();guard();return guard;});
      imported++;
    }
    review = await prepareSyncChanges(app,client,profile,check,stage,{incomingOnly:true});
  }
  const pending = review.rows.filter(row=>row.group !== 'Unchanged');
  return {locations,imported,remaining:pending.length,pending};
}

function renderDownloadControls(modal, {recovery=null,resetOnly=false,inline=false}={}) {
  const {plugin,t,contentEl:host,busy} = modal, job = plugin.data.folderRebuild;
  const fresh = plugin.data.freshFolderImport;
  const context = connectionContext(plugin);
  const recoveryTicket = job?.recoveryTicket ?? recovery?.ticket;
  const button = (label,action,primary=false) => b => {
    b.setButtonText(t(label)).setDisabled(busy).onClick(()=>{
      if (context !== connectionContext(plugin) || job !== plugin.data.folderRebuild || fresh !== plugin.data.freshFolderImport ||
          recovery && (activePathProfile(plugin)?.syncRecovery !== recovery || recovery.ticket !== recoveryTicket)) {
        modal.status=t(CONNECTION_STALE); modal.render(); return;
      }
      return runDownloadAction(modal,action,recoveryTicket);
    });
    if (primary) b.setCta();
  };
  const backup = toggle => {
    toggle.toggleEl?.setAttribute('aria-label',t('Keep a backup of the previous folder'));
    toggle.setValue(modal.keepFolderBackup === true).setDisabled(busy).onChange(value=>{modal.keepFolderBackup=value;});
  };
  if (inline) {
    // The standard review owns its progress, status and change selections.
    const row = new Setting(host).setName(t('Keep a backup of the previous folder'))
      .addToggle(backup).addButton(button('Reset and download again','reset'));
    row.settingEl.addClass('cfs-reset-controls');
    return;
  }
  if (job) {
    const moved=job.original!==null && !plugin.app?.vault?.getFolderByPath?.(job.source) && !plugin.app?.vault?.getFolderByPath?.(job.previous);
    new Setting(host).setName(t(moved?'Working folder missing. Stop to keep all copies, or put it back before resuming.':job.original === null ? 'Resume or stop the new download.' : REBUILD_PENDING)).setDesc(job.source)
      .addButton(button('Resume reset','resume',true))
      .addButton(button(job.original === null || moved ? 'Stop reset' : 'Restore previous folder','restore'));
    if (job.original !== null) host.createEl('p',{text:t(job.keepBackup ? 'Previous folder backup on' : 'Previous folder backup off')});
    new Setting(host).setName(t('Start a new reset from the latest Confluence version'))
      .addButton(button('Reset and download again','restart'));
    new Setting(host).setName(t('Keep a backup of the previous folder')).addToggle(backup);
  } else {
    if (!recovery && !resetOnly) new Setting(host).setName(t('Download only'))
      .setDesc(t('Get changes and verified moves. Local edits require confirmation. Nothing is uploaded.'))
      .addButton(button('Sync latest changes','latest',true));
    new Setting(host).setName(t(recovery ? 'Start over from Confluence' : 'Rebuild in the same folder'))
      .setDesc(t(recovery ? 'Skip the remaining moves. The interrupted task is retired only after the new copy is verified.' :
        'Download and verify a new copy before replacing this folder.'))
      .addButton(button('Reset and download again','reset'));
    new Setting(host).setName(t('Keep a backup of the previous folder'))
      .setDesc(t('Off by default. Local edits, personal files and unverified items are kept separately.'))
      .addToggle(backup);
  }
  if (recovery) return;
  if (modal.status) host.createEl('p',{text:modal.status,attr:{role:'status','aria-live':'polite'}});
  mountReviewProgress(modal,host);
  if (modal.downloadRemaining?.length) {
    if (modal.retryKeys?.size) new Setting(host).addButton(button('Retry remaining downloads','retry'));
    const details = host.createEl('details');
    details.createEl('summary',{text:t('Review remaining items')});
    for (const item of modal.downloadRemaining) details.createEl('p',{text:item});
  }
}

async function runDownloadAction(modal, action, recoveryTicket) {
  if (!modal.opened || modal.busy) return;
  const {plugin,t} = modal, job = plugin.data.folderRebuild;
  const fresh = plugin.data.freshFolderImport;
  const keepBackup = modal.keepFolderBackup === true;
  let resetApproved = false;
  const retry=action==='retry'?modal.retryKeys:null;
  modal.busy=true; modal.cancelled=false; modal.status=''; modal.downloadRemaining=[]; modal.retryKeys=null;
  modal.connectionContext=connectionContext(plugin);
  modal.offlineRestore=action==='restore';
  startReviewProgress(modal); modal.render();
  const check = () => modal.guard();
  const stage = event => {modal.scanProgress?.report(event);updateReviewProgress(modal);};
  const options = {fresh:true,readOnly:true,check,onActivity:event=>{
    modal.scanProgress?.network(event);updateReviewProgress(modal);
  }};
  try {
    if (action === 'restore') {
      const offline = () => {
        modal.checkConnection();
        if (modal.cancelled || !modal.opened || plugin.data.folderRebuild !== job) throw new SyncError(CONNECTION_STALE);
      };
      const moved=job.original!==null && !await plugin.app.vault.adapter.stat(job.source) && !await plugin.app.vault.adapter.stat(job.previous);
      const label=t(job.original === null || moved ? 'Stop reset' : 'Restore previous folder');
      const message=job.original === null ? t('Keep downloaded files where they are. No previous folder existed.') :
        t('The temporary download will be kept at {path}.',{path:job.destination});
      if (!await confirmSyncTask(modal,label,message,label)) return;
      const path = await plugin.exclusive(()=>restoreRebuild(plugin,offline),{fresh:true,rebuild:true});
      modal.status=job.original === null || moved ? t('Reset stopped. Downloaded files were kept.') :
        t('Reset stopped. Previous folder retained. Temporary download path: {path}',{path});
      return;
    }
    activateRemoteConnection(plugin,modal); check();
    if (action === 'latest' || action==='retry') {
      if (action==='retry' && !retry?.size) throw new SyncError(CONNECTION_STALE);
      const result = await plugin.withConnection(context=>syncDownloadOnly(plugin,context,{check,stage,retry,
        onPlan:plan=>{modal.retryKeys=new Set([...plan.incomingKeys,...plan.keys.map(key=>'recovery:'+key)]);},
        confirm:edits=>confirmSyncTask(modal,t('Replace local edits?'),[t('Save a restore copy of each listed note and use the Confluence version. Cancel to keep local edits.'),
          ...edits.map(row=>row.path)].join('\n'),t('Back up and replace'))}),options);
      modal.status=t('Locations updated {locations} · Imported {imported} · Remaining {remaining}',result);
      setSyncSummary(plugin,modal.status);
      modal.retryKeys=new Set(result.pending.filter(row=>row.incoming?.status!=='Local changes' && row.blocker!=='both-changed' &&
        (!retry || retry.has(row.key))).map(row=>row.key));
      modal.downloadRemaining=result.pending.map(row=>(row.path || row.title) + ' · ' +
        t(row.incoming?.status==='Local changes'?'Local changes':row.reason || row.group));
      return;
    }
    const result = await plugin.withConnection(async ({client})=>{
      if (job !== plugin.data.folderRebuild || fresh !== plugin.data.freshFolderImport ||
          Boolean(job) !== (action==='resume' || action==='restart')) throw new SyncError(CONNECTION_STALE);
      if (action==='restart' || fresh) {
        if (fresh && (!freshActive(plugin) || job)) throw new SyncError(FRESH_PENDING);
        const moved=job && !await plugin.app.vault.adapter.stat(job.source) && !await plugin.app.vault.adapter.stat(job.previous);
        const message = job && job.original !== null && !moved ? t('Stop the previous reset and restore the original folder before a new preview. Temporary files stay at {path}.',{path:job.destination}) :
          t('End the previous download and keep its files before a new preview.');
        if (!await confirmSyncTask(modal,t('Reset and download again'),message,t('Start a new preview'))) return;
        check();
        if (job) await restoreRebuild(plugin,check);
        else await finishFreshFolder(plugin,fresh.phase==='prepared'?'cancelled':'finished-partial');
        check();
        recoveryTicket=activePathProfile(plugin)?.syncRecovery?.ticket;
      }
      client.reviewProgress=stage;
      const confirm = async (plan,protectedItems) => {
        const changed = rebuildNameChanges(plan);
        const paths = changed.slice(0, 5).map(([,path]) => plan.source + path.slice(plan.destination.length));
        if (changed.length > paths.length) paths.push('…');
        resetApproved = await confirmSyncTask(modal,t('Reset and download again'),[
          ...(recoveryTicket ? [t('This ends the interrupted location change after replacement. The saved plan is archived. Nothing is uploaded.')] : []),
          t(plan.retirePending ? 'Archive previous tasks after replacement. No uploads or deletions will be retried. Automatic uploads will be off.' :
            changed.length ? 'Nothing is uploaded. Automatic uploads will be off after folder recovery.' :
            'Nothing is uploaded during this reset. Your connection settings stay the same.'),
          ...(changed.length ? [t('Use the current Confluence structure for {count} renamed or moved folders.\n{paths}',
            {count:changed.length,paths:paths.join('\n')})] : []),
          t(plan.original === null ? 'Create {path} with {count} verified Confluence documents. No previous folder exists.' :
            'Replace {path} with {count} verified Confluence documents.',{path:plan.source,count:plan.remote.pages.length}),
          ...(plan.original === null ? [] : [t(plan.keepBackup?'Keep the previous folder at {path}.':'Send verified old copies to the vault trash after replacement.',{path:plan.previous})]),
          ...(!plan.keepBackup && protectedItems.length?[t('Protected items will be kept at {path}.',{path:plan.previous}),...protectedItems.map(item=>plan.source+item.path)]:[])
        ].join('\n\n'),t('Reset and download again'));
        return resetApproved;
      };
      return runRebuild(plugin,client,{check,keepBackup,recoveryTicket,confirm,startOver:true});
    },{...options,rebuild:true,ephemeralProfile:true});
    if (result) modal.status = t(result.created ? 'Folder created · {count} documents verified' : 'Folder replaced · {count} documents verified',result) +
      (result.cleanupPending ? ' · '+t('Check previous copies at {path}.',{path:result.cleanupPending}) :
       result.kept ? ' · '+t('Kept at {path}',{path:result.kept}) : '');
    if (result) setSyncSummary(plugin,t('Verified documents · {count}',result));
  } catch (error) {
    if ((action==='latest'||action==='retry') && (modal.retryKeys?.size||retry?.size)) {
      modal.retryKeys=modal.retryKeys?.size?modal.retryKeys:retry;
      modal.downloadRemaining=[t('Retry checks the remaining items again and skips completed downloads.')];
    }
    modal.status=error?.template === FRESH_CHANGED && plugin.data.folderRebuild?.phase === 'downloading'
      ? t('Confluence changed. The working folder is unchanged. Choose Reset and download again for a new preview. Temporary files are kept.')
      : localizedError(error,plugin.language);
  } finally {
    if (job || resetApproved) {
      modal.review=null; modal.pageReview=null; modal.selected.clear(); modal.recoveryChoices={}; modal.localRecoveryChoices={};
      modal.recoveryResult=null; modal.requestedImportIds=null; modal.mermaidDrafts.clear(); modal.orderSelection?.clear();
      resetContentBackupChoice(modal);
    }
    // Startup skips automatic checks while a saved reset is pending.
    if (job && !plugin.data.folderRebuild && !plugin.unloaded && (plugin.data.settings.autoCheck||downloadInterval(plugin)) && !plugin.automatic?.interval)
      plugin.automatic?.configure();
    modal.offlineRestore=false; modal.keepFolderBackup=false; modal.busy=false; stopReviewProgress(modal);
    if (modal.opened) modal.render();
  }
}
