// Task lifetime belongs to the plugin, not to a particular tab or popout.
// The registry is deliberately outside plugin.data and is never serialized.
function rememberSyncTask(plugin, kind, controller) {
  plugin.syncTaskSessions ??= new Map();
  controller.taskKind = kind; controller.taskOwned = true;
  plugin.syncTaskSessions.set(kind, controller);
  return controller;
}

function syncTaskGuard(controller) {
  if (controller.taskKind === 'setup') controller.guard(setupFingerprint(controller.draft), controller.saved ? controller.savedSettings : controller.baseline);
  else controller.guard();
}

function cancelSyncTask(controller) {
  controller.cancelled = true;
  releaseSyncPause(controller);
  const pending = controller.pendingTaskConfirmation;
  if (pending) {
    controller.pendingTaskConfirmation = null; pending.settled = true; pending.resolve(false);
  }
  controller.status = controller.t('Stopping reads; waiting for any active write…');
  if (controller.opened && !controller.plugin.unloaded) controller.render();
}

function endSyncTask(controller) {
  controller.opened = false;
  cancelSyncTask(controller); controller.taskOwned = false;
  const registry = controller.plugin.syncTaskSessions;
  if (registry?.get(controller.taskKind) === controller) registry.delete(controller.taskKind);
  controller.onClose();
}

function detachSyncTask(view) {
  const controller = view.controller; view.controller = null;
  if (!controller || controller.workspaceView !== view) return;
  controller.lastViewTarget = view.contentEl.ownerDocument === controller.app.workspace.containerEl.ownerDocument ? 'split' : 'window';
  controller.workspaceView = null; controller.backgrounded = true;
  // Release every widget tied to the closed window. The model/progress stays.
  controller.releaseTree?.();
  for (const key of ['statusEl','rowsEl','tabsEl','incomingButton','outgoingButton','recoveryButton','orderButton','selectVisibleButton','selectionEl','eligibilityEl','reportContainer','issueContainer','scanElements']) controller[key] = null;
  controller.tabButtons = null; controller.selection = null;
  controller.exclusionsPanel?.close(); controller.exclusionsPanel = null;
  const parking = controller.app.workspace.containerEl.ownerDocument.createElement('div');
  controller.contentEl = parking; controller.modalEl = parking; controller.containerEl = parking;
  updateSyncTaskStatus(controller.plugin);
}

function syncTaskRender(controller) {
  if (!controller.taskOwned) return true;
  updateSyncTaskStatus(controller.plugin);
  return !controller.backgrounded && Boolean(controller.workspaceView);
}

// These are historical counts for the idle view only. They never reconstruct
// rows, ownership, approvals, retry selections or a comparison baseline.
function syncReviewCounts(review) {
  const counts={Incoming:0,Outgoing:0,Recovery:0,Conflict:0,Unchanged:0};
  for (const row of review.rows) if (Object.hasOwn(counts,row.group)) counts[row.group]++;
  return counts;
}

function syncCheckIdentity(plugin) {
  const settings=plugin.data.settings;
  return JSON.stringify([downloadScheduleScope(plugin),settings.connectionMode,settings.allowPublish===true,
    settings.downloadOnly===true,IMPORT_FORMAT_REVISION]);
}

async function syncCheckSlot(plugin,check) {
  const context=connectionContext(plugin), identity=syncCheckIdentity(plugin);
  const scope=await digest(identity).catch(()=>null);
  if (check) await check();
  if (!scope || plugin.unloaded || context!==connectionContext(plugin) || identity!==syncCheckIdentity(plugin)) return;
  return 'confluence-folder-sync:checks:1:'+scope;
}

function validSyncCheck(record) {
  return plainRecord(record) && record.version===1 && Number.isSafeInteger(record.time) &&
    (record.Kept===undefined || Number.isSafeInteger(record.Kept) && record.Kept>=0 && record.Kept<=10_000_000) &&
    record.time>0 && record.time<=Date.now() && ['Incoming','Outgoing','Recovery','Conflict'].every(
      key=>Number.isSafeInteger(record[key]) && record[key]>=0 && record[key]<=10_000_000);
}

async function rememberSyncCheck(plugin,counts,incomingOnly,check=()=>{}) {
  if (!plugin.app?.saveLocalStorage) return;
  const mode=incomingOnly?'download':'full';
  const record={version:1,time:Date.now(),Incoming:counts.Incoming,Outgoing:incomingOnly?0:counts.Outgoing,
    Recovery:counts.Recovery,Conflict:counts.Conflict,...(counts.Kept?{Kept:counts.Kept}:{})};
  if (!validSyncCheck(record)) return;
  const key=await syncCheckSlot(plugin,check);
  if (!key) return;
  try { plugin.app.saveLocalStorage(key+':'+mode,record); }
  catch { /* Optional local history cannot turn a verified operation into a failure. */ }
}

async function previousSyncChecks(plugin) {
  if (!plugin.app?.loadLocalStorage) return [];
  try {
    const key=await syncCheckSlot(plugin);
    if (!key) return [];
    const full=!plugin.data.settings.downloadOnly && plugin.app.loadLocalStorage(key+':full');
    const download=plugin.app.loadLocalStorage(key+':download');
    const checks=[];
    if (validSyncCheck(full)) checks.push({mode:'full',record:full});
    if (validSyncCheck(download) && (!checks.length || download.time>full.time))
      checks.unshift({mode:'download',record:download});
    return checks;
  } catch { return []; }
}

async function renderPreviousSyncChecks(modal,host) {
  const {plugin,t}=modal;
  if (!plugin.app?.loadLocalStorage || modal.busy || modal.review || modal.requestedImportIds || interruptedReview(plugin) ||
      (plugin.data.settings.downloadOnly && plugin.downloadReport?.scope===downloadScheduleScope(plugin))) return;
  const context=connectionContext(plugin), parent=host.createDiv();
  const checks=await previousSyncChecks(plugin);
  if (!checks.length || modal.busy || modal.review || plugin.unloaded || context!==connectionContext(plugin) ||
      parent.parentElement!==host) return;
  parent.addClass('cfs-previous-checks');
  const {record:latest,mode:kind}=checks[0];
  if(!plugin.data.settings.downloadOnly && typeof modal.load==='function') {
    const tiles=parent.createDiv({cls:'cfs-team-stats'});
    for(const [key,label,icon] of [['Incoming','Incoming','arrow-down'],['Outgoing','Outgoing','arrow-up'],
      ['Recovery','Moves and connections','folder-sync'],['Conflict','Diagnostics','list-checks']]) {
      if(kind==='download' && key==='Outgoing') continue;
      const btn=syncTool(modal,tiles,label,icon,async()=>{
        await modal.load(false);
        if(!modal.opened || modal.busy || context!==connectionContext(plugin) || !modal.review || modal.review.pageOrder?.pending) return;
        if(key==='Conflict') {
          if(modal.review.rows.some(row=>row.group==='Conflict')) new TeamDiagnosticsModal(modal).open();
        } else if(modal.review.rows.some(row=>row.group===key)) modal.showGroup(key);
      },t(label));
      btn.createEl('strong',{text:String(latest[key])});
    }
  }
  for (const {mode,record} of checks) {
    const time=new Date(record.time).toLocaleString();
    parent.createEl('p',{cls:'cfs-field-hint',text:t(mode==='full' ?
      'Last full check · {time} · ↓ {incoming} · ↑ {outgoing} · Moves and links {recovery} · Review {conflicts}' :
      'Last download check · {time} · ↓ {incoming} · Moves and links {recovery} · Review {conflicts}',
      {time,incoming:record.Incoming,outgoing:record.Outgoing,recovery:record.Recovery,conflicts:record.Conflict})+
      (record.Kept?' · '+t('PC edits kept ({count})',{count:record.Kept}):'')});
  }
  parent.createEl('p',{cls:'cfs-field-hint',text:t('These counts are from this PC. Check again for current changes.')});
}

function setSyncSummary(plugin,text) {
  plugin.syncSummary={context:connectionContext(plugin),text,time:new Date().toLocaleTimeString()};
  updateSyncTaskStatus(plugin);
}

function statusSelection(plugin) {
  const sessions=plugin.syncTaskSessions, modal=sessions?.get('changes');
  if (plugin.unloaded || !modal?.opened || !modal.review || !modal.selected?.size ||
      modal.connectionContext!==connectionContext(plugin) || modal.review.pageOrder?.pending ||
      plugin.data.settings.downloadOnly || [...sessions.values()].some(task=>task.busy || task.pendingTaskConfirmation)) return null;
  return modal;
}

function updateSelectionStatus(plugin) {
  const element=plugin.syncSelectionStatusEl;
  if (!element) return;
  const modal=statusSelection(plugin);
  element.hidden=!modal;
  if (!modal) return;
  const text=plugin.t('Selected: {count}',{count:modal.selected.size});
  element.textContent=text;
  element.title=plugin.t('Show selected changes');
  element.setAttribute('aria-label',element.title+' · '+text);
}

async function showStatusSelection(plugin) {
  const current=statusSelection(plugin);
  if (!current) return;
  const review=current.review,modal=await openSyncChanges(plugin,{revealReview:review});
  if (modal!==current || statusSelection(plugin)!==current || current.review!==review || !modal.rowsEl) return;
  modal.inspector?.classList.remove('cfs-detail-open');
  modal.showGroup('Selected');
  modal.rowsEl.focus();
}

function initializeSyncTaskStatus(plugin) {
  if (typeof plugin.addStatusBarItem !== 'function') return;
  const element = plugin.addStatusBarItem(); plugin.syncTaskStatusEl = element;
  element.addClass('cfs-background-status'); element.setAttribute('role', 'button'); element.tabIndex = 0; element.hidden = true;
  const activate = () => {
    const sessions = [...plugin.syncTaskSessions.values()];
    const current = sessions.find(task => task.pendingTaskConfirmation) ?? sessions.find(task => task.busy) ?? sessions.find(task=>task.taskCompleted);
    if (!current) { if (plugin.syncSummary?.context===connectionContext(plugin)) void openSyncChanges(plugin); return; }
    if (current.taskKind === 'setup') void openSyncSetup(plugin, undefined, { resume: true });
    else void openSyncChanges(plugin);
  };
  element.addEventListener('click', activate);
  element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
  const selection=plugin.syncSelectionStatusEl=plugin.addStatusBarItem();
  selection.addClass('cfs-background-status'); selection.hidden=true;
  selection.setAttribute('role','button'); selection.tabIndex=0;
  selection.addEventListener('click',()=>void showStatusSelection(plugin));
  selection.addEventListener('keydown',event=>{
    if (event.key!=='Enter' && event.key!==' ') return;
    event.preventDefault();
    if (!event.repeat) void showStatusSelection(plugin);
  });
}

function updateSyncTaskStatus(plugin) {
  if (!plugin || plugin.unloaded) return;
  const sessions = [...plugin.syncTaskSessions?.values() ?? []];
  for (const task of sessions) {
    if (task.taskSawProgress && !task.busy) {
      task.taskSawProgress = false; task.taskCompleted = true;
      if (task.backgrounded && !plugin.unloaded) new Notice(plugin.t('The Confluence task finished. Open its status to review the result.'));
    }
  }
  updateSelectionStatus(plugin);
  const element = plugin.syncTaskStatusEl; if (!element) return;
  const current = sessions.find(task => task.pendingTaskConfirmation) ?? sessions.find(task => task.busy) ?? sessions.find(task => task.taskCompleted);
  const summary=plugin.syncSummary;
  const valid=summary && summary.context===connectionContext(plugin);
  element.hidden = !current && !valid;
  if (!current || (valid && current.taskKind==='changes' && !current.busy && !current.backgrounded &&
      !current.pendingTaskConfirmation && current.review && !current.status)) {
    if (valid) {
      element.textContent='Confluence · '+summary.text;
      element.setAttribute('aria-label',element.textContent+' · '+summary.time);
      element.title=element.textContent+' · '+summary.time;
    }
    return;
  }
  const state = current.pendingTaskConfirmation ? 'Confluence: confirmation needed' : current.syncPause?.waiting ? 'Confluence: paused' : current.busy ? current.cancelled ? 'Confluence: stopping' : 'Confluence: working in background' : 'Confluence: review task result';
  const scan=current.scanProgress, counts=scan?.fresh?.documents??scan;
  element.textContent = plugin.t(state)+(current.busy && !current.cancelled && !current.pendingTaskConfirmation && counts?.total>0 ?
    ' · '+counts.done+'/'+counts.total : '');
  element.setAttribute('aria-label', element.textContent);
  element.title=element.textContent;
  plugin.lastSyncTaskKind = current.taskKind;
}

function startSyncTaskProgress(controller) {
  if (!controller.taskOwned) return;
  controller.taskSawProgress = true; controller.taskCompleted = false;
  controller.plugin.lastSyncTaskKind = controller.taskKind;
  updateSyncTaskStatus(controller.plugin);
}

async function confirmSyncTask(controller, title, summary, button, renderOptions) {
  if (!controller.taskOwned || !controller.backgrounded) return controller.plugin.confirm(title, summary, button, renderOptions);
  syncTaskGuard(controller);
  return new Promise(resolve => {
    const request = { title, summary, button, renderOptions, resolve, settled: false, showing: false };
    controller.pendingTaskConfirmation = request; updateSyncTaskStatus(controller.plugin);
  });
}

function renderSyncTaskControls(controller, host, showWindow = true) {
  if (showWindow) renderSyncChangesWindowAction(controller, host);
  if (!controller.taskOwned) return;
  if (controller.busy && controller.pausable && !controller.cancelled)
    new Setting(host).addButton(button=>button.setButtonText(controller.t(controller.syncPause?'Resume task':'Pause task'))
      .onClick(()=>toggleSyncPause(controller)));
  if (controller.busy) new Setting(host).setDesc(controller.t('This task keeps running when its tab or window is closed. Use Cancel to stop it.'))
    .addButton(button => button.setButtonText(controller.t('Cancel')).setDisabled(controller.cancelled === true).onClick(() => cancelSyncTask(controller)));
  const pending = controller.pendingTaskConfirmation;
  if (pending) new Setting(host).setName(controller.t('Prepared changes are waiting for your confirmation.'))
    .addButton(button => button.setButtonText(controller.t('Review prepared changes')).setDisabled(pending.showing).onClick(async () => {
      if (pending.settled || pending.showing || controller.pendingTaskConfirmation !== pending) return;
      pending.showing = true;
      try {
        syncTaskGuard(controller);
        const accepted = await controller.plugin.confirm(pending.title, pending.summary, pending.button, pending.renderOptions);
        if (pending.settled || controller.pendingTaskConfirmation !== pending) return;
        syncTaskGuard(controller);
        pending.settled = true; controller.pendingTaskConfirmation = null; pending.resolve(accepted);
      } catch (error) {
        controller.status = localizedError(error, controller.plugin.language);
        if (!pending.settled && controller.pendingTaskConfirmation === pending) {
          pending.settled = true; controller.pendingTaskConfirmation = null; pending.resolve(false);
        }
      } finally { if (controller.opened) controller.render(); }
    }));
}

// A pause is honoured at a read boundary or between committed documents.
// Never suspend a request or wait halfway through a write journal.
function releaseSyncPause(modal) {
  const pause=modal.syncPause;
  modal.syncPause=null;
  pause?.resolve();
}

function toggleSyncPause(modal) {
  if (!modal.pausable || !modal.opened || modal.cancelled || !modal.busy) return;
  if (modal.syncPause) releaseSyncPause(modal);
  else {
    const pause={waiting:false};
    pause.done=new Promise(resolve=>{pause.resolve=resolve;});
    modal.syncPause=pause;
  }
  modal.render();
}

async function syncReadBoundary(modal) {
  modal.guard();
  while (modal.syncPause) {
    const pause=modal.syncPause;
    if (!pause.waiting) {pause.waiting=true;updateReviewProgress(modal);}
    await pause.done;
    modal.guard();
  }
}

async function syncDocumentBoundary(modal,done,total) {
  if (!modal.taskOwned) return;
  if (!done && total>1) { modal.pausable=true;modal.render(); }
  if (done<total && modal.pausable) await syncReadBoundary(modal);
  if (done===total && modal.pausable) {
    modal.pausable=false;releaseSyncPause(modal);modal.render();
  }
}

async function finishPausableRead(modal) {
  if (!modal.pausable) return;
  await syncReadBoundary(modal);
  modal.pausable=false;
  modal.render();
}

// Remember identifiers and comparison fingerprints only. A bookmark is a
// filter for a new review. It cannot restore consent or bypass a journal.
function reviewBookmark(plugin,kind,items,reviewPath) {
  if (!items.length || items.length>10000) return;
  return {version:1,kind,target:syncReviewModeKey(plugin),excluded:syncExclusionKey(plugin.data.settings),
    downloadOnly:plugin.data.settings.downloadOnly===true,items,...(reviewPath?{reviewPath}:{})};
}

function bookmarkScope(plugin) {
  const settings=plugin.data.settings;
  return digest(JSON.stringify([downloadScheduleScope(plugin),settings.connectionMode,settings.downloadOnly===true]));
}

function downloadBookmark(plugin,plan) {
  const keys=new Set([...plan.incomingKeys,...plan.deferred.map(row=>row.key),
    ...plan.keys.map(key=>'recovery:'+key)]);
  // A committed move may now need only its remaining content download.
  for (const doc of plan.documents) if (doc.moved) keys.add('page:'+doc.id);
  return reviewBookmark(plugin,'Latest',[...keys].map(key=>({key})),plan.review?.reviewPath);
}

function interruptedReview(plugin) {
  if (plugin.running || plugin.unloaded || plugin.data.folderRebuild) return;
  const item=plugin.data.history?.findLast(entry=>entry?.connectionId===plugin.data.activeConnectionId && entry.reviewBookmark);
  const hint=item?.reviewBookmark;
  if (!hint || !['Running','Failed','Cancelled'].includes(item.status) || hint.version!==1 || !/^[a-f0-9]{64}$/.test(hint.scope) ||
      !['Latest','Incoming','Outgoing'].includes(hint.kind) || hint.target!==syncReviewModeKey(plugin) ||
      hint.excluded!==syncExclusionKey(plugin.data.settings) || hint.downloadOnly!==(plugin.data.settings.downloadOnly===true) ||
      hint.reviewPath!==undefined && (hint.downloadOnly || typeof hint.reviewPath!=='string' ||
        !hint.reviewPath || hint.reviewPath.length>8192) ||
      hint.downloadOnly && hint.kind!=='Latest' || !Array.isArray(hint.items) ||
      !hint.items.length || hint.items.length>10000 || !hint.items.every(i=>typeof i?.key==='string' && i.key.length<=8192)) return;
  return hint;
}

function restoreReviewSelection(modal,hint) {
  const prior=new Map(hint.items.map(item=>[item.key,item.proof]));
  modal.selected.clear();
  for (const row of modal.review.rows) {
    const fingerprint=hint.kind==='Incoming'?row.incoming?.fingerprint:row.outgoing?.fingerprint;
    if (row.group===hint.kind && typeof fingerprint==='string' && fingerprint && prior.get(row.key)===fingerprint)
      modal.selected.add(row.key);
  }
  modal.group=modal.selected.size?hint.kind:'Changes';
  modal.status=modal.t('Rechecked previous selection · {count} still match. Completed or changed items were not selected.',{count:modal.selected.size});
}

function renderInterruptedReview(modal,host) {
  if (modal.busy || modal.review || modal.requestedImportIds) return;
  const {plugin,t}=modal, hint=interruptedReview(plugin);
  if (!hint || modal.hiddenBookmark===hint) return;
  const context=connectionContext(plugin);
  new Setting(host).setName(t('Interrupted task · {direction}',{direction:t(hint.kind==='Latest'?'Review latest download':hint.kind)}))
    .setDesc(t('Recheck the previous selection. Completed items are skipped. Changes need fresh confirmation.'))
    .addButton(button=>button.setButtonText(t('Review interrupted task')).onClick(async()=>{
      const scope=await bookmarkScope(plugin);
      if (!modal.opened || modal.busy || modal.selected.size || modal.review || context!==connectionContext(plugin) || interruptedReview(plugin)!==hint) return;
      if (scope!==hint.scope) {modal.status=t(CONNECTION_STALE);modal.hiddenBookmark=hint;modal.render();return;}
      if (hint.kind==='Latest') {
        const retry=new Set(hint.items.map(item=>item.key));
        if (hint.downloadOnly) return runDownloadAction(modal,'retry',undefined,retry);
        return applyLatestImportFromModal(modal,retry,hint.reviewPath);
      }
      modal.query='';modal.userGroupChosen=false;
      await modal.load(false,false,null,null,null,hint.reviewPath);
      if (!modal.opened || !modal.review || modal.busy || context!==connectionContext(plugin) || interruptedReview(plugin)!==hint) return;
      restoreReviewSelection(modal,hint);modal.render();
    }))
    .addButton(button=>button.setButtonText(t('Hide for now')).onClick(()=>{modal.hiddenBookmark=hint;modal.render();}));
}
