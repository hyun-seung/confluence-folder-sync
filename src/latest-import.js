const LATEST_IMPORT_STALE = 'The reviewed download changed. Completed locations are kept; review the remaining changes before continuing.';

function latestContentProof(row) {
  return JSON.stringify([String(row.id), row.path, row.title, String(row.parent), row.version,
    row.bodyHash, row.inventory, row.imageRecords]);
}

async function latestLocalInputGuards(app, client, profile, plan, selected, check, current) {
  const updates = new Set(current.incoming.rows.filter(row => !row.comparisonOnly && ['Remote changes','Formatting update'].includes(row.status)).map(row=>String(row.id)));
  const paths = new Set(plan.documents.filter(row => updates.has(row.id) && selected.includes(row.id)).map(row => row.path));
  const tree = paths.size ? await preparedNotes(app, client.config, check, paths, profile) : {notes:[]};
  const proofs = new Map();
  for (const path of paths) {
    const note = tree.notes.find(row => row.path === path), entry = profile.pages['file:'+path];
    const approved = plan.documents.find(row => row.path === path);
    if (!note || note.problem || note.original !== approved.original ||
        note.inputHash !== (entry?.migratedInputHash ?? entry?.inputHash)) throw new SyncError(LATEST_IMPORT_STALE);
    proofs.set(path, {mode:note.mermaidMode, assets:[...note.assets].map(([path,asset])=>({path,hash:asset.hash}))});
  }
  return async row => {
    const proof = proofs.get(row.path);
    if (!proof) throw new SyncError(LATEST_IMPORT_STALE);
    const stamps = [];
    const guard = () => {
      syncRecoveryScopeCheck(client.config,plan);
      client.config.checkPreparation?.();
      if (noteMermaidMode(client.config,profile,row.path) !== proof.mode || stamps.some(({file,path,stamp})=>
        app.vault.getFileByPath(path)!==file || file.path!==path || JSON.stringify(file.stat)!==stamp))
        throw new SyncError(LATEST_IMPORT_STALE);
    };
    await check(); guard();
    for (const asset of proof.assets) {
      const file=app.vault.getFileByPath(asset.path);
      if (!file) throw new SyncError(LATEST_IMPORT_STALE);
      stamps.push({file,path:asset.path,stamp:JSON.stringify(file.stat)});
      if (await digest(await app.vault.readBinary(file)) !== asset.hash) throw new SyncError(LATEST_IMPORT_STALE);
      await check(); guard();
    }
    return guard;
  };
}

// This is a single-use, in-memory approval. Durable recovery journals remain
// owned by the existing writers; restarting never resumes a content approval.
async function prepareLatestImport(app, client, profile, check = () => {}, progress, {retry,automatic=false}={}) {
  const review = await prepareSyncChanges(app, client, profile, check, progress, { incomingOnly: true, quick:client.config.downloadOnly===true });
  if (profile.syncRecovery || review.pageOrder?.pending) throw new SyncError(SYNC_RECOVERY_PENDING);
  const wanted = row=>!retry || retry.has(row.key);
  let locations = routineRemoteLocationRows(review).filter(wanted);
  if (retry) {
    let count;
    do {
      count=locations.length;
      const allowed=new Set(locations.map(row=>row.recovery.key));
      locations=locations.filter(row=>row.recovery.dependencies.every(key=>allowed.has(key)));
    } while(locations.length!==count);
  }
  let keys = locations.map(row => row.recovery.key);
  let recovery = keys.length ? await prepareSyncRecovery(app, client, profile, { selectedKeys: keys, incomingOnly: true }) : null;
  if (automatic && recovery?.rewrites.some(item=>profile.pages['file:'+item.path]?.sourceHash!==item.beforeHash)) {
    // A location update would also edit an unrelated or unpublished note.
    recovery=null; locations=[]; keys=[];
  }
  if (recovery) {
    if (recovery.linkIssue || recovery.beforeHash !== review.recovery.beforeHash) throw new SyncError(LATEST_IMPORT_STALE);
    for (const row of locations) if (recovery.rows.find(item => item.key === row.recovery.key)?.fingerprint !== row.recovery.fingerprint)
      throw new SyncError(LATEST_IMPORT_STALE);
  }
  const incoming = review.rows.filter(row => row.group === 'Incoming' && wanted(row) &&
    !(automatic && ['Restore missing local note','Resume download','Resume folder import'].includes(row.incoming?.status)));
  const documents = incoming.filter(row => row.kind !== 'folder').map(row => ({
    id: String(row.id), path: row.path, title: row.title, original: row.incoming.original,
    comparisonOnly: row.incoming.comparisonOnly === true,
    remote: row.incoming.remote, version: row.incoming.version, proof: latestContentProof(row.incoming), moved: false,
  }));
  for (const row of locations.filter(row => row.kind === 'page')) {
    const change = row.recovery, remote = change.remoteProof;
    documents.push({ id: String(row.id), path: change.to, title: remote.title, version:remote.version,
      original: change.localText, remote: change.remoteText, moved: true,
      proof: latestContentProof({ ...remote, path: change.to }),
    });
  }
  for (const document of documents) {
    const rewrite = recovery?.rewrites.find(item => item.to === document.path);
    if (rewrite) document.original = rewrite.after;
  }
  await check();
  return { ...syncRecoveryScope(client.config), review, recovery, keys, documents,
    folders: incoming.filter(row => row.kind === 'folder').map(row => ({key:row.key, path:row.path})),
    incomingKeys: incoming.map(row => row.key), locations: locations.map(row => row.recovery),
    attention: review.rows.filter(row => row.group === 'Conflict' || row.group === 'Recovery' && !keys.includes(row.recovery.key)).length };
}

async function applyLatestImport(app, client, profile, save, plan, recordBackup, control = {}) {
  const check = control.check ?? (() => {}), policy = contentBackupPolicy(control.backupOptions);
  if (plan.consumed || profile.syncRecovery) throw new SyncError(LATEST_IMPORT_STALE);
  plan.consumed = true;
  await check(); syncRecoveryScopeCheck(client.config, plan);
  const before = control.immediate === true && !plan.keys.length ? plan.review :
    await prepareSyncChanges(app, client, profile, check, control.stage, { incomingOnly: true });
  const safe = new Set(routineRemoteLocationRows(before).map(row => row.recovery.key));
  if (plan.keys.some(key => !safe.has(key))) throw new SyncError(LATEST_IMPORT_STALE);
  if (plan.incomingKeys.length) checkedSyncSelection(plan.review, before, 'Incoming', plan.incomingKeys);
  let locations = 0;
  if (plan.keys.length) {
    const result = await applySyncRecovery(app, client, profile, save, plan.recovery, plan.keys, { check });
    if (!result.verified) throw new SyncError(LATEST_IMPORT_STALE);
    locations = result.updated; control.locations?.(result);
  }
  await check(); syncRecoveryScopeCheck(client.config, plan);
  const current = plan.keys.length ? await prepareSyncChanges(app, client, profile, check, control.stage, { incomingOnly: true }) : before;
  const selected = [];
  for (const document of plan.documents) {
    const row = current.rows.find(row => row.kind !== 'folder' && String(row.id) === document.id);
    if (!row || !['Incoming', 'Unchanged'].includes(row.group) || !row.incoming ||
        latestContentProof(row.incoming) !== document.proof || row.incoming.original !== document.original ||
        document.moved && row.group === 'Incoming' && row.localInputState !== 'Unchanged')
      throw new SyncError(LATEST_IMPORT_STALE);
    if (row.group === 'Incoming') selected.push(row.id);
  }
  for (const key of plan.incomingKeys) {
    const prior = plan.review.rows.find(row => row.key === key);
    if (prior.kind !== 'folder') continue;
    const row = current.rows.find(row => row.key === key);
    if (!row || !['Incoming', 'Unchanged'].includes(row.group) || row.path !== prior.path ||
        row.group === 'Incoming' && row.incoming.fingerprint !== prior.incoming.fingerprint)
      throw new SyncError(LATEST_IMPORT_STALE);
    if (row.group === 'Incoming') selected.push(row.key);
  }
  const verifyLocalInputs = await latestLocalInputGuards(app,client,profile,plan,selected,check,current);
  const imported = selected.length ? await applyWorkingFolder(app, client, profile, save, current.incoming,
    selected, recordBackup, check, control.progress, policy, {verifyLocalInputs}) : 0;
  control.imported?.(imported);
  await check();
  const final = await prepareSyncChanges(app, client, profile, check, control.stage, {
    incomingOnly: true, quick:client.config.downloadOnly===true, verifyIds:new Set(plan.documents.map(row=>row.id)) });
  return { locations, imported, review: final,
    remaining: final.rows.filter(row => row.group !== 'Unchanged').length };
}

async function applyLatestImportFromModal(modal) {
  if (modal.busy || !modal.opened) return;
  modal.busy = true; modal.cancelled = false; modal.status = ''; startReviewProgress(modal); modal.render();
  let locations = 0, imported = 0, started = false;
  const options = { syncRecovery: true, readOnly: true, check: () => modal.guard(),
    onActivity: event => { modal.scanProgress?.network(event); updateReviewProgress(modal); } };
  const stage = event => { modal.scanProgress?.report(event); updateReviewProgress(modal); };
  try {
    activateRemoteConnection(modal.plugin, modal); modal.guard();
    modal.incomingOnly = true;
    (modal.plugin.syncReviewModes ??= new Map()).set(syncReviewModeKey(modal.plugin), true);
    const policy = reviewedContentBackup(modal);
    const plan = await modal.plugin.withConnection(({ client, profile }) =>
      prepareLatestImport(modal.app, client, profile, () => modal.guard(), stage), options);
    modal.guard();
    if (!plan.keys.length && !plan.incomingKeys.length) {
      modal.review = plan.review;
      modal.selected.clear();
      modal.group = initialSyncGroup(plan.review);
      modal.status = modal.t(plan.attention ? 'No eligible downloads. Review the items needing attention.' : 'No changes to apply.');
      setSyncSummary(modal.plugin,modal.status);
      return;
    }
    const summary = [modal.t('Locations {locations} · Download candidates {documents} · Need attention {attention}', {
      locations: plan.keys.length, documents: plan.documents.length + plan.incomingKeys.filter(key => key.startsWith('folder:')).length, attention: plan.attention }),
      ...plan.locations.map(row => syncRecoverySummary(modal.t, row)),
      ...plan.folders.map(row => modal.t('Folder') + ': ' + row.path),
      ...plan.documents.map(row => row.path + '\n' + modal.t('Page {id} · Version {version}',row) + '\n' + modal.t(
        row.comparisonOnly ? 'Update the comparison baseline only. The local text already matches.' :
        row.original === null ? 'New remote page' : row.original === row.remote ? 'Local text and comparison baselines are kept.' : 'Import reviewed remote content')),
      ...(plan.recovery?.rewrites ?? []).map(row => modal.t('Local link update') + ': ' + row.path),
      contentBackupConfirmation(modal, policy), modal.t('Uncertain connections and local edits stay for separate review. No remote pages or old folders are deleted.')].join('\n\n');
    if (!await confirmSyncTask(modal, modal.t('Bring this folder up to date?'), summary, modal.t('Apply reviewed download'))) return;
    modal.guard(); started = true;
    const result = await modal.plugin.operation('Import latest reviewed changes', ({ client, profile, save }) =>
      applyLatestImport(modal.app, client, profile, save, plan, receipt => modal.plugin.recordBackup(receipt), {
        check: () => modal.guard(), stage, backupOptions: policy,
        locations: result => { locations = result.updated; modal.recoveryResult = result; },
        progress: done => { imported = done; },
        imported: count => { imported = count; },
      }), options);
    modal.guard(); modal.review = result.review; modal.selected.clear(); modal.incomingOnly = true;
    modal.status = modal.t('Locations updated {locations} · Imported {imported} · Remaining {remaining}', result);
    setSyncSummary(modal.plugin,modal.status);
    modal.group = initialSyncGroup(result.review);
  } catch (error) {
    modal.review = null; modal.selected.clear();
    modal.status = (started ? modal.t('Locations updated {locations} · Imported {imported}. Review remaining changes.', {locations, imported}) + ' ' : '') + localizedError(error, modal.plugin.language);
  } finally {
    stopReviewProgress(modal); modal.busy = false; resetContentBackupChoice(modal);
    if (modal.opened) modal.render();
  }
}
