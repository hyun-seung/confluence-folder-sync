function markDownloadSuccess(plugin) {
  const connection=plugin.data.connections?.[plugin.data.activeConnectionId];
  if (connection) connection.lastDownload={target:syncReviewModeKey(plugin),excluded:syncExclusionKey(plugin.data.settings),time:Date.now()};
}

function downloadReport(plugin,result,client) {
  const items=result.pending.map(row=>{
    const move=row.recovery, path=move?.from??row.path;
    const reason=row.failed?'Could not save this note. Other independent downloads continued.':
      move?.localEdits?'Local edits hold this move. Open the original note to review it.':
      move?.reason??(syncDisplayGroup(row)==='Kept'?'Local changes':row.reason||row.group);
    return {key:row.key,id:row.id,path,title:row.title,to:move?.to,reason,retryable:row.retryable,missing:missingItem(move),
      resolution:row.failed || row.retryable?undefined:resolutionItem(row),
      category:row.failed || row.retryable?'retry':syncDisplayGroup(row),
      compare:typeof row.incoming?.original==='string' && typeof row.incoming?.remote==='string',
      url:row.kind!=='folder' && /^\d+$/.test(row.id)?client.pageUrl(row.id):null};
  });
  return {scope:downloadScheduleScope(plugin),context:connectionContext(plugin),time:Date.now(),cleanupScope:client.config && items.some(item=>item.missing)?syncRecoveryScope(client.config):null,
    items,kept:items.filter(item=>item.category==='Kept').length,counts:result.counts,locations:result.locations,failed:result.failed,elapsed:result.elapsed,scoped:result.scoped};
}

// Only scheduled downloads may classify a completed offline binding as metadata.
// Keep the actual profile intact for the normal disk, editor and live page checks.
function checkScheduledProfile(profile,config) {
  const pages={...profile.pages},claimed=new Set();
  let owners;
  for (const [key,entry] of Object.entries(pages)) {
    if (!entry || !Object.hasOwn(entry,'htmlBindings')) continue;
    const {htmlBindings,...rest}=entry,guide=key.slice(5);
    if (!plainRecord(entry) || !plainRecord(htmlBindings) || Object.keys(htmlBindings).length!==1 ||
        !key.startsWith('file:') || !/\.md$/i.test(guide) || vaultPath(guide)!==guide ||
        typeof entry.id!=='string' || !/^\d+$/.test(entry.id) || entry.workingCopy!==true ||
        !Number.isSafeInteger(entry.version) || entry.version<1 ||
        [entry.bodyHash,entry.sourceHash,entry.migratedInputHash??entry.inputHash].some(hash=>
          typeof hash!=='string' || !/^[a-f0-9]{64}$/.test(hash)) ||
        Object.hasOwn(entry,'workingImport') || Object.hasOwn(entry,'workingFolderImport'))
      throw htmlLinkIssue('baseline');
    const [[path,b]]=Object.entries(htmlBindings);
    const match=plainRecord(b) && typeof b.title==='string' && MANAGED_HTML.exec(b.title);
    if (!match || Object.keys(b).some(k=>!['id','title','size','version','hash','downloaded'].includes(k)) ||
        b.downloaded!==true || b.version!==1 || typeof b.id!=='string' || !/^\d+$/.test(b.id) ||
        !Number.isSafeInteger(b.size) || b.size<1 || b.size>MAX_ATTACHMENT_BYTES ||
        typeof b.hash!=='string' || !/^[a-f0-9]{64}$/.test(b.hash) || b.hash.slice(0,24)!==match[1] ||
        path!==parentPath(guide)+'/'+workingComponent(match[2]) || vaultPath(path)!==path ||
        claimed.has(syncPathFold(path))) throw htmlLinkIssue('baseline');
    for (const records of [entry.remoteAttachments,entry.importImages]) {
      if (!Array.isArray(records) || !records.every(plainRecord)) throw htmlLinkIssue('baseline');
      const hits=records.filter(item=>item.id===b.id || item.title===b.title);
      if (hits.length!==1 || hits[0].id!==b.id || hits[0].title!==b.title ||
          hits[0].size!==b.size || hits[0].version!==b.version ||
          (records===entry.importImages && hits[0].comment!==b.hash)) throw htmlLinkIssue('baseline');
    }
    owners??=syncMappingsById(profile.pages);
    // Exclusions filter individual documents in the import plan. A completed
    // binding on an excluded guide must not block unrelated downloads.
    assertMappedOwner(config,owners,key,entry);
    assertLocalPathOwnership(config,path);
    claimed.add(syncPathFold(path));
    pages[key]=rest;
  }
  freshUnknown({...profile,pages});
}

async function syncDownloadOnly(plugin, {client,profile,save}, {check,stage,confirm,retry,reviewIds,automatic=false,onPlan,record=false,progress,confirmRetry,confirmCleanup,readCheck=check}) {
  const {app} = plugin, {config} = client;
  if (!config.downloadOnly || freshPending(plugin.data)) throw new SyncError(CONNECTION_STALE);
  const started=Date.now(), failures=new Set(), counts={created:0,updated:0,matched:0,folders:0};
  if (automatic) {
    if (!client.readOnly || !app.vault.getFolderByPath(config.source)) throw new SyncError('Check connection and remaining tasks');
    checkScheduledProfile(profile,config);
    assertLocalPathWritersReady(profile);
    if (Object.values(profile.pages).some(entry=>entry.workingImport))
      await freshJournalObservation(plugin,profile,publicationTarget(config));
  }
  const plan = await prepareLatestImport(app,client,profile,readCheck,stage,{retry,automatic,reviewIds,includeCleanup:!!confirmCleanup});
  await onPlan?.(plan,counts);
  const backup = async receipt => {
    const file = app.vault.getFileByPath(receipt.backup);
    if (!file || await digest(await app.vault.read(file)) !== receipt.backupHash)
      throw new SyncError('The local restore copy could not be verified. The note was kept.');
    await check();
    await plugin.recordBackup(receipt);
  };
  if (plan.cleanup && !await confirmCleanup(plan)) return null;
  const hasChanges=plan.keys.length || plan.incomingKeys.length || plan.cleanupSelection?.size;
  if (hasChanges && confirmRetry && !await confirmRetry(plan)) return null;
  await check();
  const apply=()=>applyLatestImport(app,client,profile,save,plan,backup,{check,stage,progress,
    immediate:!confirmRetry && !plan.cleanup,counts,cleanupPlugin:plugin,failures:automatic?failures:undefined,backupOptions:{contentBackup:automatic && pcBackupMode(plugin)==='standard'}});
  const track=record && !automatic && typeof plugin.recordOperation==='function';
  let {review,locations,imported} = !hasChanges ? {review:plan.review,locations:0,imported:0} :
    track ? await plugin.recordOperation('Import latest reviewed changes',apply,plan.keys.length || plan.incomingKeys.length ? downloadBookmark(plugin,plan) : undefined) : await apply();
  const edits = review.rows.filter(row => row.group === 'Conflict' && !row.recovery &&
    (localEditOnly(row) || row.blocker === 'both-changed')).map(row=>row.incoming);
  const approval=!automatic && !retry && edits.length && await confirm?.(edits);
  if (approval) {
    const policy=contentBackupPolicy(approval===true ? {} : approval);
    await assertSyncIndexReady(app,config,check);
    for (const row of edits) {
      const key = 'file:' + row.path, prior = profile.pages[key];
      const guard = () => {
        config.checkLocalPathWrite?.();
        syncRecoveryScopeCheck(config,plan);
        syncRecoveryOwner(config,syncMappingsById(profile.pages),key,prior);
        if (profile.pages[key] !== prior || prior.id !== row.id || prior.title !== row.title || prior.parent !== row.parent)
          throw new SyncError(LATEST_IMPORT_STALE);
      };
      await check(); guard();
      if (await digest(JSON.stringify(prior)) !== row.entryHash) throw new SyncError(LATEST_IMPORT_STALE);
      await resolveConflict(app,client,profile,save,workingContentConflict(row,prior,review),row.remote,
        backup,policy,async () => {await check();guard();return guard;});
      imported++; counts.updated++;
    }
    review = await prepareSyncChanges(app,client,profile,check,stage,{incomingOnly:true});
  }
  const pending = review.rows.filter(row=>row.group !== 'Unchanged').map(row=>{
    const failed=row.kind!=='folder' && failures.has(row.id);
    const retryable=(!retry || retry.has(row.key)) && (failed || row.group==='Incoming' && row.incoming?.status!=='Restore missing local note' ||
      row.incoming?.blocker==='unavailable' && !row.incoming?.deferredStatus ||
      row.recovery?.mode==='unavailable' && !row.recovery.localEdits && !row.recovery.removalProof && !row.recovery.missingFolder);
    return {...row,failed,retryable};
  });
  // An unavailable child also prevents its parent moving. Retry the reviewed
  // dependency group together, unless any member requires user intervention.
  const moves=new Map(pending.filter(row=>row.recovery).map(row=>[row.recovery.key,row]));
  const links=new Map([...moves.keys()].map(key=>[key,new Set()]));
  for (const [key,row] of moves) for (const dep of row.recovery.dependencies) if (moves.has(dep)) {
    links.get(key).add(dep); links.get(dep).add(key);
  }
  const seen=new Set();
  for (const [key,row] of moves) {
    if (!row.retryable || seen.has(key)) continue;
    const group=new Set([key]);
    for (const member of group) {
      seen.add(member);
      for (const dep of links.get(member)) group.add(dep);
    }
    const peers=[...group].map(member=>moves.get(member));
    const safe=peers.every(peer=>peer.retryable || (peer.recovery.mode==='same-id' && peer.recovery.selectable &&
      !peer.recovery.localEdits && !peer.recovery.contentReviewRequired && (!retry || retry.has(peer.key))));
    for (const peer of peers) peer.retryable=safe;
  }
  // Include only previously listed dependants of a retryable parent. A
  // missing local parent needs a manual restore before its subtree can run.
  const missing=new Set(pending.filter(row=>row.incoming?.restoreMissing).map(row=>row.id));
  const retryParents=new Set(pending.filter(row=>row.retryable).map(row=>row.id));
  for (const row of pending) {
    const input=row.incoming;
    if (!input) continue;
    const trail=input.ancestors??input.folders??[];
    if (trail.some(item=>missing.has(item.mapping?.id??item.id))) {
      row.retryable=false;
      row.reason='Review the missing local parent before downloading its children.';
    } else if (input.blockedBy && retryParents.has(input.blockedBy) && (!retry || retry.has(row.key))) {
      row.retryable=true;
    }
  }
  const result={locations,imported,remaining:pending.length,pending,counts,failed:failures.size,
    scoped:Boolean(plan.retryIds),elapsed:Date.now()-started};
  if (record) {
    await check();
    if (!retry && !pending.length) {
      markDownloadSuccess(plugin);
      await save();
      await check();
    }
    plugin.downloadReport=downloadReport(plugin,result,client);
    if (!retry) {
      reviewExplorer(plugin,review.rows);
      await rememberSyncCheck(plugin,syncSummaryCounts(review),true,check);
    }
  }
  return result;
}

function renderDownloadSummary(modal,host) {
  const {plugin,t}=modal,report=plugin.data.settings.downloadOnly ? plugin.downloadReport :
    modal.latestResult?.review===modal.review ? modal.latestResult : null;
  const last=plugin.data.connections?.[plugin.data.activeConnectionId]?.lastDownload;
  if (last?.target===syncReviewModeKey(plugin) && last.excluded===syncExclusionKey(plugin.data.settings) && Number.isFinite(last.time))
    host.createEl('p',{cls:'cfs-field-hint',text:t('Last successful download · {time}',{time:new Date(last.time).toLocaleString()})});
  if (modal.busy || !report || report.context!==connectionContext(plugin) || report.scope!==downloadScheduleScope(plugin)) return;
  const review=report.remaining!=null?report.remaining-(report.kept??0):report.items.filter(item=>!item.retryable && item.category!=='Kept').length;
  const summary=t('New {created} · Updated {updated} · Folders {folders} · Moves {locations} · Failed {failed} · Review {review}',{
    ...report.counts,locations:report.locations,failed:report.failed,review})+latestCleanupSummary(t,report.counts);
  const retry=report.items?.filter(item=>item.retryable).length??0;
  const total=review+retry;
  const heading=total?t('Check {count} remaining items',{count:total}):report.review?.reviewPath?t('Selected path checked'):report.scoped?t('Retry complete'):
    report.kept?t('PC edits kept. No action needed.'):t('Download complete');
  const details=host.createEl('details',{cls:'cfs-download-result'});
  details.createEl('summary',{text:heading+' · '+t('Download details')});
  details.createEl('p',{text:summary});
  details.createEl('p',{cls:'cfs-field-hint',text:t('Checked {time} · {seconds} s · Baseline only {matched}',{
    time:new Date(report.time).toLocaleTimeString(),seconds:(report.elapsed/1000).toFixed(1),matched:report.counts.matched})});
  if (report.review?.reviewPath) host.createEl('p',{cls:'cfs-field-hint',text:t('Selected path checked')+' · '+report.review.reviewPath});
  else if (report.scoped) host.createEl('p',{cls:'cfs-field-hint',text:t('Retry checked selected documents. Use Get latest documents for a full check.')});
  return report;
}

function renderDownloadItem(modal,host,item,focus=false) {
  const {plugin,t}=modal, context=connectionContext(plugin);
  const path=item.path||item.title;
  const setting=new Setting(host).setName(item.to && item.to!==path ? path+' → '+item.to : path)
    .setDesc(item.resolution?'':t(item.missing?missingLabel(item.missing):item.reason));
  if (item.resolution) renderResolutionActions(modal,host,item.resolution);
  if (item.missing) renderMissingAdvice(modal,host,item.missing,plugin.downloadReport);
  if (item.path && plugin.app.vault.getFileByPath(item.path)) setting.addButton(button=>button
    .setButtonText(t('Open local document')).onClick(()=>{
      if (context===connectionContext(plugin) && plugin.app.vault.getFileByPath(item.path))
        void plugin.app.workspace.openLinkText(item.path,'',true);
    }));
  if (item.url && !item.retryable && !item.missing) setting.addButton(button=>button.setButtonText(t('View edit history'))
    .setDisabled(Boolean(modal.busy)).onClick(()=>{if(context===connectionContext(plugin) && host.contains(setting.settingEl)) return openNoteTimeline(modal,item);}));
  if (item.url) setting.addButton(button=>button.setButtonText(t('Open current connection')).onClick(()=>{
    if (context===connectionContext(plugin)) window.open(item.url,'_blank','noopener');
  }));
  if (focus && setting.settingEl.isConnected) {
    setting.settingEl.tabIndex=-1;
    setting.settingEl.focus();
  }
  if (!item.compare) return;
  // The report retains no document bodies. Read both versions on demand.
  const diff=host.createEl('details');
  diff.createEl('summary',{text:t('Version differences')});
  const body=diff.createDiv();
  let loading=false;
  diff.addEventListener('toggle',async()=>{
    if (!diff.open || loading) return;
    const check=()=>{assertConnection(plugin,context);modal.guard();};
    loading=true;
    body.textContent=t('Reading page content');
    try {
      const review=await plugin.withConnection(({client,profile})=>reviewWorkingFolder(plugin.app,client,profile,false,
        {pageIds:[item.id],partial:true}),{check,readOnly:true,ephemeralProfile:true});
      check();
      const row=review.rows.find(row=>row.id===item.id && row.path===item.path);
      if (typeof row?.original!=='string' || typeof row.remote!=='string') throw new SyncError(LATEST_IMPORT_STALE);
      body.empty();
      renderVersionReader(body,row.original,row.remote,row.version,t,{peers:item.category==='Both',document:{plugin,path:row.path},view:modal,
        direction:item.category==='Kept' && row.status==='Local changes'?'Kept':'Conflict'});
    } catch(error) {body.textContent=localizedError(error,plugin.language);}
    finally {loading=false;}
  });
}

function renderDownloadControls(modal, {recovery=null,resetOnly=false,inline=false,resetHost=modal.contentEl}={}) {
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
    const row = new Setting(resetHost).setName(t('Rebuild in the same folder'))
      .setDesc(t('Download and verify a new copy before replacing this folder.'))
      .addToggle(toggle=>{
        backup(toggle);
        const label=toggle.toggleEl.parentElement.createSpan({cls:'cfs-backup-label',text:t('Keep a backup of the previous folder')});
        toggle.toggleEl.before(label);
      }).addButton(button('Reset and download again','reset'));
    row.settingEl.addClass('cfs-reset-controls');
    renderDownloadSummary(modal,host);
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
    if (!recovery && !resetOnly) {
      const primary = new Setting(host).setName(t('Download only'))
      .setDesc(t('Get changes and verified moves. Local edits require confirmation. Nothing is uploaded.'))
      .addButton(button('Sync latest changes','latest',true));
      primary.settingEl.addClass('cfs-download-primary');
      syncIcon(primary.settingEl.querySelector('button'),'arrow-down-to-line');
    }
    const reset=!recovery && !resetOnly && plugin.data.settings.downloadOnly ?
      host.createEl('details',{cls:'cfs-reader-reset'}) : host;
    if (reset!==host) {
      reset.createEl('summary',{text:t('Reset and download again')});
      reset.open=modal.resetExpanded===true;
      reset.addEventListener('toggle',()=>{if(host.contains(reset)) modal.resetExpanded=reset.open;});
    }
    new Setting(reset).setName(t(recovery ? 'Start over from Confluence' : 'Rebuild in the same folder'))
      .setDesc(t(recovery ? 'Skip the remaining moves. The interrupted task is retired only after the new copy is verified.' :
        'Download and verify a new copy before replacing this folder.'))
      .addButton(button('Reset and download again','reset'));
    new Setting(reset).setName(t('Keep a backup of the previous folder'))
      .setDesc(t('Off by default. Local edits, personal files and unverified items are kept separately.'))
      .addToggle(backup);
  }
  if (recovery) return;
  if (modal.status && (busy || !plugin.downloadReport || modal.status!==plugin.downloadReport.status)) host.createEl('p',{text:modal.status,attr:{role:'status','aria-live':'polite'}});
  mountReviewProgress(modal,host);
  const report=!job && !resetOnly && renderDownloadSummary(modal,host);
  if (!job && !resetOnly) renderDownloadPause(host,plugin,context,()=>{if(modal.opened)modal.render();},busy);
  if (!job && !resetOnly) {
    renderResolutionUndo(modal,host);
    renderPreviousPCFolders(modal,host,activePathProfile(plugin));
  }
  if (report) {
    if (report.cleanupScope) renderPCCleanup(modal,host,report.items.map(item=>item.missing).filter(Boolean),report.cleanupScope);
    modal.downloadRemaining=report.items;
    modal.retryKeys=new Set(report.items.filter(item=>item.retryable).map(item=>item.key));
  }
  if (!busy && !job && !resetOnly && modal.downloadRemaining?.length) {
    if (report) renderBatchEntry(modal,host);
    if (modal.retryKeys?.size) new Setting(host).addButton(button('Retry remaining downloads','retry'));
    const category=item=>typeof item==='string'||item.retryable?'retry':
      item.category==='Kept'?'kept':item.category==='Both'?'both':'review';
    for (const [key,label] of [['retry','Can retry · {count}'],['both','Both edited ({count})'],
                               ['review','Needs your review · {count}'],['kept','PC edits kept ({count})']]) {
      const items=modal.downloadRemaining.filter(item=>category(item)===key);
      if (!items.length) continue;
      const details = host.createEl('details');
      details.createEl('summary',{text:t(label,{count:items.length})});
      const target=modal.restoreDownloadId && items.find(item=>item.resolution?.id===modal.restoreDownloadId);
      if (target) details.open=true;
      details.addEventListener('toggle',()=>{
        if (!details.open || details.dataset.loaded) return;
        details.dataset.loaded='true';
        for (const item of items) {
          if (typeof item==='string') details.createEl('p',{text:item});
          else renderDownloadItem(modal,details,item,item===target);
        }
      });
    }
  }
}

async function runDownloadAction(modal, action, recoveryTicket,restoredKeys) {
  if (!modal.opened || modal.busy) return;
  const {plugin,t} = modal, job = plugin.data.folderRebuild;
  const fresh = plugin.data.freshFolderImport;
  const keepBackup = modal.keepFolderBackup === true;
  let resetApproved = false, downloadCounts;
  const retry=action==='retry'?(restoredKeys??modal.retryKeys):null;
  modal.latestResult=null;modal.resolutionReceipts=null;
  const reviewIds=retry ? (modal.downloadRemaining??[]).filter(item=>!item.retryable && item.id).map(item=>item.id) : [];
  plugin.downloadReport=null;
  modal.busy=true; modal.cancelled=false; modal.status=''; modal.downloadRemaining=[]; modal.retryKeys=null;
  modal.connectionContext=connectionContext(plugin);
  modal.offlineRestore=action==='restore';
  startReviewProgress(modal);
  modal.pausable=Boolean(modal.taskOwned && (action==='latest'||action==='retry')); modal.render();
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
      options.latestCleanup=action==='latest';
      const result = await plugin.withConnection(context=>syncDownloadOnly(plugin,context,{check,stage,retry,reviewIds,record:true,
        confirmCleanup:plan=>confirmLatestDownload(modal,plan,[
          ...plan.locations.map(row=>syncRecoverySummary(t,row)),...plan.folders.map(row=>row.path),
          ...plan.documents.map(row=>row.path),...plan.deferred.map(row=>row.path),
          ...(plan.recovery?.rewrites??[]).map(row=>t('Local link update')+' · '+row.path),
          t('Local edits and uncertain removals stay on this PC.')
        ].join('\n')),
        progress:(done,total)=>syncDocumentBoundary(modal,done,total),
        confirmRetry:restoredKeys ? plan=>confirmSyncTask(modal,t('Bring this folder up to date?'),[
          ...plan.locations.map(row=>syncRecoverySummary(t,row)),...plan.folders.map(row=>row.path),
          ...plan.documents.map(row=>row.path),...plan.deferred.map(row=>row.path),
          ...(plan.recovery?.rewrites??[]).map(row=>t('Local link update')+' · '+row.path),
          t('Uncertain connections and local edits stay for separate review. No remote pages or old folders are deleted.')
        ].join('\n'),t('Apply reviewed download')) : undefined,
        readCheck:()=>syncReadBoundary(modal),
        onPlan:async (plan,counts)=>{
          downloadCounts=counts;
          modal.retryKeys=new Set([...plan.incomingKeys,...plan.deferred.map(row=>row.key),...plan.keys.map(key=>'recovery:'+key)]);
          await finishPausableRead(modal);
        },
        confirm:edits=>confirmConflictDownload(modal,t('Replace local edits?'),[t('Replace the listed PC edits with Confluence text. Cancel to keep them and compare individual notes.'),
          ...edits.map(row=>row.path+' · v'+row.version)].join('\n'),'Back up and replace',edits.length)}),options);
      if (!result) return;
      const kept=result.pending.filter(row=>!row.failed && !row.retryable && syncDisplayGroup(row)==='Kept').length;
      modal.status=t('Locations updated {locations} · Imported {imported} · Remaining {remaining}',{...result,remaining:result.remaining-kept})+latestCleanupSummary(t,result.counts)+
        (kept?' · '+t('PC edits kept ({count})',{count:kept}):'');
      if (plugin.downloadReport) plugin.downloadReport.status=modal.status;
      setSyncSummary(plugin,modal.status);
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
        const changed = rebuildNameChanges(plan).filter(([, , mapping]) => !mapping.nameProof.ignored);
        const currentNames = rebuildCurrentTitleSummary(plan,t,client.config.folderId);
        const paths = changed.slice(0, 5).map(([,path]) => plan.source + path.slice(plan.destination.length));
        if (changed.length > paths.length) paths.push('…');
        resetApproved = await confirmSyncTask(modal,t('Reset and download again'),[
          ...(recoveryTicket ? [t('This ends the interrupted location change after replacement. The saved plan is archived. Nothing is uploaded.')] : []),
          t(plan.retirePending ? 'Archive previous tasks after replacement. No uploads or deletions will be retried. Automatic uploads will be off.' :
            changed.length || currentNames ? 'Nothing is uploaded. Automatic uploads will be off after folder recovery.' :
            'Nothing is uploaded during this reset. Your connection settings stay the same.'),
          ...(currentNames ? [currentNames] : []),
          ...(changed.length ? [t('Use the current Confluence structure for {count} renamed or moved folders.\n{paths}',
            {count:changed.length,paths:paths.join('\n')})] : []),
          t(plan.original === null ? 'Create {path} with {count} verified Confluence documents. No previous folder exists.' :
            'Replace {path} with {count} verified Confluence documents.',{path:plan.source,count:plan.remote.pages.length}),
          ...(plan.original === null ? [] : [t(plan.keepBackup?'Keep the previous folder at {path}.':'Send verified old copies to the vault trash after replacement.',{path:plan.previous})]),
          ...(!plan.keepBackup && protectedItems.length?[t('Protected items will be kept at {path}.',{path:plan.previous}),...protectedItems.map(item=>plan.source+item.path)]:[])
        ].join('\n\n'),t(currentNames ? 'Use current names and download' : 'Reset and download again'));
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
      : localizedError(error,plugin.language)+latestCleanupSummary(t,downloadCounts);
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
