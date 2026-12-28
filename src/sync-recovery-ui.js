function attachSyncRecoveryRows(review, localInputs = new Map()) {
  const coveredIds=new Set(),coveredPaths=new Set(),recoveries=[];
  for (const change of review.recovery?.rows ?? []) {
    if (change.mode === 'unchanged') continue;
    const paths = [change.from, change.to, ...(change.localCandidates ?? []).map(candidate => typeof candidate === 'string' ? candidate : candidate.path)].filter(Boolean), ids = [change.oldId, change.id].filter(Boolean);
    // Two moves can share a destination/source. Never collapse a different ID
    // or a recovery row already emitted for another connection.
    for (const id of ids) coveredIds.add(change.kind+':'+id);
    for (const path of paths) coveredPaths.add(path);
    recoveries.push({ key: 'recovery:' + change.key, group: 'Recovery', kind: change.kind, id: change.id ?? change.oldId,
      path: change.to ?? change.from, title: change.title ?? (change.from ?? '').split('/').at(-1),
      localInputState: localInputs.get(change.from) ?? 'Unknown',
      reason: change.mode === 'replace-id' ? 'The remote document connection changed.' : change.mode === 'local-move' ?
        'An existing local document moved.' : change.mode === 'same-id' ? 'The existing Confluence document moved or was renamed.' :
        'The existing connection needs verification.', recovery: change });
  }
  review.rows=review.rows.filter(row=>row.recovery || (row.id ?
    !coveredIds.has((row.kind??'page')+':'+row.id) : !coveredPaths.has(row.path))).concat(recoveries);
  review.rows.sort((a, b) => SYNC_GROUPS.indexOf(a.group) - SYNC_GROUPS.indexOf(b.group) || (a.path ?? '').localeCompare(b.path ?? ''));
}

// This shortcut chooses only proven unchanged local inputs. It reuses the
// ordinary guarded recovery writer and its final confirmation; no auto-merge.
function routineRemoteLocationRows(review,wanted=()=>true) {
  if (review.recovery?.linkIssue || review.recovery?.pending) return [];
  const candidates = review.rows.filter(row => row.group === 'Recovery' && row.recovery?.selectable &&
    row.recovery.mode === 'same-id' && !row.recovery.localEdits && !row.recovery.contentReviewRequired &&
    (row.kind === 'folder' || row.localInputState === 'Unchanged') && wanted(row));
  // Propagate a missing dependency once, even through folder/page cycles.
  // A retry must retain the same closed group as the full download.
  const eligible=uniqueSyncRows(candidates,row=>row.recovery.key);
  const dependants=new Map(),blocked=new Set();
  for (const {recovery} of candidates) {
    if (!eligible.get(recovery.key)) blocked.add(recovery.key);
    for (const key of recovery.dependencies??[]) {
      if (!eligible.get(key)) blocked.add(recovery.key);
      if (!dependants.has(key)) dependants.set(key,[]);
      dependants.get(key).push(recovery.key);
    }
  }
  for (const key of blocked) for (const child of dependants.get(key)??[]) blocked.add(child);
  return candidates.filter(row=>!blocked.has(row.recovery.key));
}

async function applyRoutineRemoteLocations(modal) {
  if (modal.busy || !modal.opened || !modal.review) return;
  try { modal.guard(); } catch (error) { modal.status = localizedError(error, modal.plugin.language); modal.render(); return; }
  const expected = connectionContext(modal.plugin);
  const rows = routineRemoteLocationRows(modal.review);
  if (!rows.length) return;
  const ids = new Set(rows.filter(row => row.kind === 'page').map(row => String(row.id)));
  const saved=remainingSelections(modal.review,modal.selected,null);
  const result = await applySyncRecoveryFromModal(modal, false, {routineKeys: rows.map(row => row.recovery.key)});
  if (!result?.verified || !modal.opened || !modal.review || expected !== connectionContext(modal.plugin)) return;
  modal.selected.clear();
  const restored=verifiedSelections(saved,modal.review);
  for (const key of restored) modal.selected.add(key);
  const imports = modal.review.rows.filter(row => row.group === 'Incoming' && row.kind !== 'folder' && ids.has(String(row.id)));
  for (const row of imports) modal.selected.add(row.key);
  if (restored.length) modal.group='Selected';
  else if (imports.length) modal.group = 'Incoming';
  modal.status = modal.t('Remote locations updated: {count}. Content updates ready to import: {imports}.', {count:result.updated, imports:imports.length});
  modal.render();
}

function renderFolderAlignment(modal,host) {
  const {t,review}=modal;
  const rows=routineRemoteLocationRows(review);
  if (!rows.length) return;
  const folders=rows.filter(row=>row.kind==='folder');
  const panel=host.createDiv({cls:'cfs-pc-cleanup'});
  panel.createEl('strong',{text:t('Match Confluence locations')});
  panel.createEl('p',{cls:'cfs-field-hint',text:t('Ready to move · {folders} folders · {notes} notes',{folders:folders.length,notes:rows.length-folders.length})});
  const actions=panel.createDiv({cls:'cfs-resolution-buttons'});
  const add=(label,run)=>{
    const button=resolutionButton(actions,t(label),()=>{
      if (modal.opened && !modal.busy && modal.review===review && modal.contentEl.contains(button)) return run(modal);
    });
    button.disabled=Boolean(modal.busy);
  };
  add('Review moves and downloads',applyLatestImportFromModal);
  add('Review locations only',applyRoutineRemoteLocations);
  panel.createEl('p',{cls:'cfs-field-hint',text:t('Reviews the whole connection. Local edits and uncertain moves stay for separate review. No upload or deletion.')});
}

function renderPreviousPCFolders(modal,host,profile) {
  if (modal.busy) return;
  const moved=previousPCFolders(profile,modal.plugin.data.settings.source).filter(item=>modal.app.vault.getFolderByPath(item.from));
  if (!moved.length) return;
  const panel=host.createEl('details',{cls:'cfs-pc-cleanup'});
  panel.createEl('summary',{text:modal.t('Previous folders still on this PC ({count})',{count:moved.length})});
  panel.createEl('p',{cls:'cfs-field-hint',text:modal.t('Only verified empty paths can be selected. Files and the new locations are protected.')});
  const button=resolutionButton(panel,modal.t('Review empty folders'),()=>{
    if (modal.contentEl.contains(button)) openPCFolderReview(modal);
  });
  for (const item of moved) renderPathComparison(panel,item.from,item.to,modal.t);
}

function recoveryDisplay(t,row) {
  const old=row.oldId??row.id, next=row.id??old;
  const reason=row.mode==='replace-id' ? 'Replace document connection' : row.mode==='local-move' ? 'Recover an external local move' :
    row.mode==='same-id' ? 'Follow the existing document ID' : 'The existing connection needs verification.';
  const known=row.mode==='same-id' || row.mode==='local-move';
  const identity=!old ? '' : String(old)!==String(next) ? t('Connection {old} → {next}',{old,next}) :
    t(known ? 'Same Confluence ID · {id}' : 'Saved Confluence ID · {id}',{id:old});
  const preservation=row.contentReviewRequired ? 'Local text kept; content needs a separate review.' :
    row.localEdits ? 'Unpublished local edits are kept.' : 'Local text and comparison baselines are kept.';
  return {reason:t(reason),identity,preservation:row.kind==='folder' ? '' : t(preservation)};
}

function syncRecoverySummary(t,row) {
  const {reason,identity,preservation}=recoveryDisplay(t,row);
  const paths=row.to && row.to!==row.from ?
    [t('Previous path')+'  '+row.from,t('New path')+'  '+row.to] : [row.from];
  return [reason,...paths,identity,preservation].filter(Boolean).join('\n');
}

function recoveryBatchSummary(t,rows) {
  const items=rows.map(row=>syncRecoverySummary(t,row));
  if (rows.length>1) {
    const moves=rows.filter(row=>row.from && row.to && row.from!==row.to).length;
    const links=rows.filter(row=>row.oldId && row.id && String(row.oldId)!==String(row.id)).length;
    const edits=rows.filter(row=>row.localEdits).length;
    const review=rows.filter(row=>row.contentReviewRequired).length;
    items.unshift(t('Selected {total} · Path changes {moves} · ID changes {links}',{total:rows.length,moves,links})+
      '\n'+t('Local edits kept {edits} · Separate content reviews {review}',{edits,review}));
  }
  return items.join('\n\n');
}

// One shared entry for exceptional recovery. Normal remote moves and imports
// stay in the changes review; these tools retain their existing guarded writers.
function renderSyncRecoveryTools(modal, host, options = {}) {
  const {plugin, t} = modal;
  const tools = host.createDiv({cls:'cfs-recovery-tools'});
  if (!options.grouped) tools.createEl('h3', {text:t('Recovery and new copies')});
  tools.createEl('p', {cls:'cfs-field-hint', text:t('For ordinary remote edits or moves, use Get latest documents. Choose recovery only for a broken connection or a separate new copy.')});
  const open = callback => () => {
    try { modal.checkConnection(); modal.close(); callback(); }
    catch(error) { modal.status=localizedError(error,plugin.language); if(modal.opened)modal.render(); }
  };
  if (!options.pendingReload) new Setting(tools).setName(t('Keep this folder and review its remote links'))
    .addButton(button=>button.setButtonText(t('Review reload')).setDisabled(modal.busy||freshActive(plugin))
      .onClick(open(()=>new ReloadConfluenceModal(plugin).open())));
  if (!options.pendingFresh) renderFreshFolderEntry(tools,plugin,modal.busy,()=>{modal.checkConnection();modal.close();});
  if (!plugin.data.settings.downloadOnly && !options.pendingNames) renderFolderNameEntry(tools,plugin,modal.busy,()=>{modal.checkConnection();modal.close();});
  if (!options.pendingPaths) renderLocalPathEntries(tools,plugin,modal.busy,()=>{modal.checkConnection();modal.close();});
  new Setting(tools).setName(t('Review saved document links'))
    .addButton(button=>button.setButtonText(t('Repair local folder links')).setDisabled(modal.busy||freshActive(plugin))
      .onClick(open(()=>new LocalLinkRepairModal(plugin).open())));
}
function renderSyncRecoveryPending(modal, host) {
  const { plugin, t } = modal, job = activePathProfile(plugin)?.syncRecovery;
  const canReset = !freshPending(plugin.data);
  host.createEl('p', { cls:'cfs-location-pending', text: t(canReset ? 'Location changes stopped. Continue the saved work or start over from Confluence.' :
    'Saved connection and location changes need verification. Completed moves are kept; only verified remaining work is continued.') });
  const actions = job?.actions ?? [], done = actions.filter(action => action.state === 'done').length;
  host.createEl('p', { text: t('Saved actions: completed {done} · Need verification {remaining}', { done, remaining: actions.length - done }), attr: { role: 'status' } });
  if (canReset) renderDownloadControls(modal, {recovery:job});
  const body = host.createDiv({ cls: 'cfs-sync-rows' });
  for (const row of job?.plan?.rows ?? job?.rows ?? []) body.createEl('p', { text: syncRecoverySummary(t, row), cls: 'cfs-recovery-path' });
  for (const action of actions) body.createEl('p', { text: t(action.kind === 'move' ? 'Path move' : action.kind === 'links' ? 'Local link update' : 'Destination folder') + ': ' + action.path + ' · ' +
    t(action.state === 'done' ? 'Recorded complete; will verify' : action.state === 'started' ? 'Result uncertain; will verify before retry' : 'Not started'), cls: 'cfs-recovery-path' });
  const footer = host.createDiv({ cls: 'cfs-sync-actions' });
  new Setting(footer).addButton(button => button.setButtonText(t('Verify and continue saved changes')).setDisabled(modal.busy).onClick(() => modal.resumeRecovery()))
    .addButton(button => button.setButtonText(t('Close')).setDisabled(modal.busy).onClick(() => modal.close()));
  if (modal.status) host.createEl('p', { text: modal.status, attr: { role: 'status', 'aria-live': 'polite' } });
  mountReviewProgress(modal, host);
}
function renderSyncRecoveryRow(modal, item, row) {
  const { t } = modal, change = row.recovery;
  const {reason,identity,preservation}=recoveryDisplay(t,change);
  const missing=missingItem(change);
  if (missing) {
    renderMissingAdvice(modal,item,missing);
    if (missing.kind==='page' && !missing.confirmed)
      attentionButton(modal,item,'Recheck access',button=>recheckAttention(modal,row,button,'Recheck access'));
  }
  if ((!missing || missing.kind==='page' && !change.oldRemoteProof) && !change.selectable && change.reason)
    item.createEl('p',{cls:'cfs-path-warning',text:t(change.reason)});
  if (!missing && change.mode!=='same-id') item.createEl('p',{cls:'cfs-field-hint',text:reason});
  renderPathComparison(item,change.from,change.to,t);
  if (preservation && (change.selectable || change.localEdits || change.contentReviewRequired))
    item.createEl('p',{cls:'cfs-path-preserve',text:preservation});
  if (change.selectable && change.reason) item.createEl('p',{cls:'cfs-field-hint',text:t(change.reason)});
  const evidence=(change.evidence??[]).filter(value=>!identity || ![
    'The existing Confluence page ID is unchanged.','The existing Confluence folder ID is unchanged.',
    'The existing Confluence page ID is retained.'
  ].includes(value));
  if (evidence.length) item.createEl('p', { text: evidence.map(value => t(typeof value === 'string' ? value : value.detail ?? value.kind ?? '')).join(' · '), cls: 'cfs-field-hint' });
  if (identity || change.oldUrl || change.url) {
    const links=new Setting(item).setName(identity||t('Document connections'));
    if (change.oldUrl && change.oldUrl!==change.url) links.addButton(button => button.setButtonText(t('Open previous connection')).setDisabled(modal.busy).onClick(() => window.open(change.oldUrl, '_blank', 'noopener')));
    if (change.url) links.addButton(button => button.setButtonText(t('Open current connection')).setDisabled(modal.busy).onClick(() => window.open(change.url, '_blank', 'noopener')));
  }
  if (change.candidates?.length) {
    const choice = modal.recoveryChoices[change.key] ?? {};
    new Setting(item).setName(t('Replacement document candidate')).addDropdown(dropdown => {
      dropdown.selectEl.setAttribute('aria-label', t('Replacement candidate for {path}', { path: change.from }));
      dropdown.addOption('', t('Choose after comparing the documents'));
      for (const candidate of change.candidates) {
        dropdown.addOption(candidate.id, (candidate.path ?? candidate.title ?? candidate.id) + ' · ID ' + candidate.id);
        const option = [...dropdown.selectEl.options].find(option => option.value === candidate.id);
        if (option) option.disabled = candidate.selectable === false;
      }
      dropdown.setValue(choice.id ?? '').setDisabled(modal.busy).onChange(async id => {
        modal.recoveryChoices[change.key] = { id, confirmed: false }; await modal.load(undefined,false,row.key);
      });
    });
    if (choice.id) {
      const candidate = change.candidates.find(candidate => candidate.id === choice.id);
      if (candidate?.reason) item.createEl('p', { text: t(candidate.reason), cls: 'cfs-field-hint' });
      if (candidate?.url) item.createEl('a', { text: t('Open selected candidate'), href: candidate.url, attr: { target: '_blank', rel: 'noopener noreferrer' } });
      new Setting(item).setName(t('I compared the old and new connections and confirm this is the intended document.'))
        .setDesc(t('Matching titles or content alone cannot distinguish a copied document. This choice never deletes the old page.'))
        .addToggle(toggle => {
          toggle.toggleEl?.setAttribute('aria-label', t('Confirm replacement identity for {path}', { path: change.from }));
          toggle.setValue(choice.confirmed === true).setDisabled(modal.busy).onChange(async confirmed => {
            modal.recoveryChoices[change.key] = { id: choice.id, confirmed }; await modal.load(undefined,false,row.key);
          });
        });
    }
  }
  if (change.localCandidates?.length) {
    const choice = modal.localRecoveryChoices[change.key] ?? {};
    new Setting(item).setName(t('Moved local file')).addDropdown(dropdown => {
      dropdown.selectEl.setAttribute('aria-label', t('Moved file for {path}', { path: change.from }));
      dropdown.addOption('', t('Choose an existing local file'));
      for (const candidate of change.localCandidates) {
        const path = typeof candidate === 'string' ? candidate : candidate.path;
        dropdown.addOption(path, path);
        const option = [...dropdown.selectEl.options].find(option => option.value === path);
        if (option && candidate.selectable === false) option.disabled = true;
      }
      dropdown.setValue(choice.path ?? '').setDisabled(modal.busy).onChange(async path => {
        modal.localRecoveryChoices[change.key] = { path, confirmed: false }; await modal.load(undefined,false,row.key);
      });
    });
    if (choice.path) new Setting(item).setName(t('I confirm the selected local file continues this existing document.'))
      .addToggle(toggle => {
        toggle.toggleEl?.setAttribute('aria-label', t('Confirm local move for {path}', { path: change.from }));
        toggle.setValue(choice.confirmed === true).setDisabled(modal.busy).onChange(async confirmed => {
          modal.localRecoveryChoices[change.key] = { path: choice.path, confirmed }; await modal.load(undefined,false,row.key);
        });
      });
  }
  if (typeof change.localText === 'string' && typeof change.remoteText === 'string') {
    const same=change.mode==='same-id';
    const local=same ? syncRecoveryComparable(change.localText) : change.localText;
    const remote=same ? syncRecoveryComparable(change.remoteText) : change.remoteText;
    if (same && local===remote) {
      item.createEl('p',{cls:'cfs-field-hint',text:t('No text differences.')});
      return;
    }
    const comparison=item.createEl('details');
    comparison.createEl('summary',{text:t(same?'Compare PC and Confluence text':'Compare local and candidate text')});
    let shown=false;
    comparison.addEventListener('toggle',()=>{
      if (!comparison.open || shown) return;
      shown=true;
      renderTextDiff(comparison,local,remote,t,{document:{plugin:modal.plugin,path:change.from}});
    });
  }
}

async function applySyncRecoveryFromModal(modal, resume = false, control = {}) {
  if (modal.busy || !modal.opened) return;
  const reviewPath=modal.review?.reviewPath;
  const { plugin, t } = modal;
  const keys = resume ? null : control.routineKeys ?? modal.selectedRows('Recovery').map(row => row.recovery.key);
  if (!resume && !keys.length) return;
  let applied;
  modal.busy = true; modal.cancelled = false; modal.status = ''; startReviewProgress(modal); modal.render();
  try {
    activateRemoteConnection(plugin, modal); modal.guard();
    const options = { syncRecovery: true, readOnly: true, check: () => modal.guard(), onActivity: event => { modal.scanProgress?.network(event); updateReviewProgress(modal); } };
    let plan;
    if (!resume) {
      plan = await plugin.withConnection(async ({ client, profile }) => {
        const recoveryOptions = { choices: modal.recoveryChoices, localChoices: modal.localRecoveryChoices, selectedKeys: keys, incomingOnly: modal.incomingOnly === true };
        if (!control.routineKeys) return prepareSyncRecovery(modal.app, client, profile, recoveryOptions);
        const fresh = await prepareSyncChanges(modal.app, client, profile, () => modal.guard(),
          event => { modal.scanProgress?.report(event); updateReviewProgress(modal); }, recoveryOptions);
        const safe = new Set(routineRemoteLocationRows(fresh).map(row => row.recovery.key));
        const original=uniqueSyncRows(modal.review.recovery.rows),current=uniqueSyncRows(fresh.recovery.rows);
        if (keys.some(key=>!safe.has(key) || !original.get(key) || original.get(key).fingerprint!==current.get(key)?.fingerprint))
          throw new SyncError('Local inputs or related locations changed. Check changes again before applying remote locations.');
        return fresh.recovery;
      }, options);
      modal.guard();
      const rows = plan.rows.filter(row => keys.includes(row.key));
      const rewrites = plan.rewrites ?? plan.linkChanges ?? [];
      const summary = recoveryBatchSummary(t, rows) +
        (rewrites.length ? '\n\n' + t('Reviewed local link updates: {count}', { count: rewrites.length }) + '\n' + rewrites.map(row => row.path ?? row.from).join('\n') : '');
      if (!await confirmSyncTask(modal, t('Apply reviewed connection and location changes?'), summary, t('Apply reviewed changes'))) return;
      modal.guard();
    }
    const result = await plugin.operation('Apply connection and location changes', ({ client, profile, save }) => resume ?
      resumeSyncRecovery(modal.app, client, profile, save, { check: () => modal.guard() }) :
      applySyncRecovery(modal.app, client, profile, save, plan, keys, { check: () => modal.guard() }), options);
    modal.guard(); applied = result; modal.recoveryResult = result; modal.selected.clear(); modal.review = null;
    modal.status = t('Updated {updated} · Moved {moved} · Reconnected {rebound} · Remaining {remaining}', {
      updated: result.updated ?? 0, moved: result.moved ?? 0, rebound: result.rebound ?? 0, remaining: result.remaining?.length ?? 0,
    });
  } catch (error) { modal.status = localizedError(error, plugin.language); }
  finally { stopReviewProgress(modal); modal.busy = false; if (modal.opened) modal.render(); }
  if (modal.opened && applied?.verified && !activePathProfile(plugin)?.syncRecovery) await modal.load(undefined,false,null,applied,null,reviewPath);
  return applied;
}
