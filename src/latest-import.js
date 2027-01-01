const LATEST_IMPORT_STALE = 'The reviewed download changed. Completed locations are kept; review the remaining changes before continuing.';

function latestContentProof(row) {
  return JSON.stringify([String(row.id), row.path, row.title, String(row.parent), row.version,
    row.bodyHash, row.inventory, row.imageRecords]);
}

// This is a single-use, in-memory approval. Durable recovery journals remain
// owned by the existing writers; restarting never resumes a content approval.
async function prepareLatestImport(app, client, profile, check = () => {}, progress, {retry,automatic=false,reviewIds=[],reviewPath,includeCleanup=false}={}) {
  const retryIds=retry?.size && [...retry].every(key=>/^page:\d+$/.test(key)) ?
    new Set([...reviewIds,...[...retry].map(key=>key.slice(5))]) : null;
  const review = await prepareSyncChanges(app, client, profile, check, progress, { incomingOnly: true, retryIds, reviewPath });
  if (profile.syncRecovery || review.pageOrder?.pending) throw new SyncError(SYNC_RECOVERY_PENDING);
  const manual=row=>[row.path,row.recovery?.from,row.recovery?.to].some(path=>teamRestricted(client.config,path,'manual',row.kind==='folder'));
  const inside=path=>!review.reviewPath || !path || teamInPath({path},review.reviewPath);
  const wanted = row=>inside(row.path) && inside(row.recovery?.from) && inside(row.recovery?.to) && (!retry || retry.has(row.key)) && (!automatic || !manual(row));
  let locations = routineRemoteLocationRows(review,wanted);
  let keys = locations.map(row => row.recovery.key);
  // The full preview already contains link rewrites for all selectable
  // moves. A subset needs its own link plan. Both are rechecked on apply.
  let recovery=null;
  if (keys.length) {
    syncRecoverySelect(review.recovery,keys);
    recovery=keys.length===review.recovery.rows.filter(row=>row.selectable).length ? review.recovery :
      await prepareSyncRecovery(app, client, profile, { selectedKeys: keys, incomingOnly: true });
  }
  if (recovery?.rewrites.some(item=>!inside(item.path) || !inside(item.to) ||
      automatic && (teamRestricted(client.config,item.path,'manual') || profile.pages['file:'+item.path]?.sourceHash!==item.beforeHash))) {
    // A location update would also edit an unrelated or unpublished note.
    recovery=null; locations=[]; keys=[];
  }
  if (recovery) {
    if (recovery.linkIssue || recovery.beforeHash !== review.recovery.beforeHash) throw new SyncError(LATEST_IMPORT_STALE);
    const byKey=uniqueSyncRows(recovery.rows);
    for (const row of locations) if (byKey.get(row.recovery.key)?.fingerprint !== row.recovery.fingerprint)
      throw new SyncError(LATEST_IMPORT_STALE);
  }
  // Retain the original fingerprint from before ancestor blocking. Only
  // already reviewed new children can be released by an approved move.
  const movedIds=new Set(locations.map(row=>String(row.id)));
  const deferred=review.rows.filter(row=>wanted(row) && row.group==='Conflict' &&
    ['New remote page','New remote folder'].includes(row.incoming?.deferredStatus) &&
    (row.incoming.ancestors??row.incoming.folders??[]).some(item=>movedIds.has(item.mapping?.id??item.id)));
  const heldParents = new Set(review.rows.filter(row=>row.kind!=='folder' &&
    (row.incoming?.interrupted || row.incoming?.restoreMissing) && (automatic || !wanted(row))).map(row=>row.id));
  const incoming = review.rows.filter(row => row.group === 'Incoming' && wanted(row) &&
    !(automatic && ['Restore missing local note','Resume download','Resume folder import'].includes(row.incoming?.status)) &&
    !(row.incoming.ancestors??row.incoming.folders??[]).some(item=>heldParents.has(item.mapping?.id??item.id)));
  const documents = incoming.filter(row => row.kind !== 'folder').map(row => ({
    id: String(row.id), path: row.path, title: row.title, original: row.incoming.original,
    htmlPath:row.incoming.htmlDownload?.path, comparisonOnly: row.incoming.comparisonOnly === true,
    remote: row.incoming.remote, version: row.incoming.version, proof: latestContentProof(row.incoming), moved: false,
  }));
  for (const row of locations.filter(row => row.kind === 'page')) {
    const change = row.recovery, remote = change.remoteProof;
    documents.push({ id: String(row.id), path: change.to, title: remote.title, version:remote.version,
      original: change.localText, remote: change.remoteText, moved: true,
      proof: latestContentProof({ ...remote, path: change.to }),
    });
  }
  const rewrites=uniqueSyncRows(recovery?.rewrites??[],item=>item.to);
  for (const document of documents) {
    const rewrite = rewrites.get(document.path);
    if (rewrite===null) throw new SyncError(LATEST_IMPORT_STALE);
    if (rewrite) document.original = rewrite.after;
  }
  await check();
  const plan={ ...syncRecoveryScope(client.config), review, recovery, keys, documents, deferred, retryIds,
    folders: incoming.filter(row => row.kind === 'folder').map(row => ({key:row.key, path:row.path})),
    incomingKeys: incoming.map(row => row.key), locations: locations.map(row => row.recovery),
    attention: review.rows.filter(row => automatic && row.group==='Incoming' && manual(row) || row.group === 'Conflict' || row.group === 'Recovery' && !keys.includes(row.recovery.key)).length - deferred.length };
  if (includeCleanup && !automatic && !retry && !reviewPath) {
    plan.cleanup=await prepareLatestCleanup(app,client,profile,plan);
    await check();
  }
  return plan;
}

async function applyLatestImport(app, client, profile, save, plan, recordBackup, control = {}) {
  const policy = contentBackupPolicy(control.backupOptions);
  if (plan.consumed || profile.syncRecovery) throw new SyncError(LATEST_IMPORT_STALE);
  plan.consumed = true;
  syncRecoveryScopeCheck(client.config, plan);
  const {current:before,check}=await revalidateSyncExecution(app,client,profile,plan.review,'Incoming',plan.incomingKeys,control,plan);
  const safe = new Set(routineRemoteLocationRows(before).map(row => row.recovery.key));
  if (plan.keys.some(key => !safe.has(key))) throw new SyncError(LATEST_IMPORT_STALE);
  let locations = 0;
  if (plan.keys.length) {
    const result = await applySyncRecovery(app, client, profile, save, plan.recovery, plan.keys, { check });
    if (!result.verified) throw new SyncError(LATEST_IMPORT_STALE);
    locations = result.updated; control.locations?.(result);
  }
  await check(); syncRecoveryScopeCheck(client.config, plan);
  // A move can now look unchanged at its new path. Its body and image proof
  // must still match the reviewed move, even if its version stayed the same.
  const verifyIds = new Set([...plan.documents,...(plan.deferred??[])].map(row=>row.id));
  const current = plan.keys.length ? await prepareSyncChanges(app, client, profile, check, control.stage, { incomingOnly: true, verifyIds, reviewPath:plan.review.reviewPath }) : before;
  const selected = [];
  const byId=uniqueSyncRows(current.rows.filter(row=>row.kind!=='folder'),row=>String(row.id));
  const byKey=uniqueSyncRows(current.rows), priorByKey=uniqueSyncRows(plan.review.rows);
  for (const document of plan.documents) {
    const row = byId.get(document.id);
    if (!row || !['Incoming', 'Unchanged'].includes(row.group) || !row.incoming ||
        latestContentProof(row.incoming) !== document.proof || row.incoming.original !== document.original ||
        document.moved && row.group === 'Incoming' && row.localInputState !== 'Unchanged')
      throw new SyncError(LATEST_IMPORT_STALE);
    if (row.group === 'Incoming') selected.push(row.id);
  }
  for (const key of plan.incomingKeys) {
    const prior = priorByKey.get(key);
    if (!prior) throw new SyncError(LATEST_IMPORT_STALE);
    if (prior.kind !== 'folder') continue;
    const row = byKey.get(key);
    if (!row || !['Incoming', 'Unchanged'].includes(row.group) || row.path !== prior.path ||
        row.group === 'Incoming' && row.incoming.fingerprint !== prior.incoming.fingerprint)
      throw new SyncError(LATEST_IMPORT_STALE);
    if (row.group === 'Incoming') selected.push(row.key);
  }
  for (const prior of plan.deferred??[]) {
    const row=byKey.get(prior.key);
    if (row?.group!=='Incoming' || row.incoming.status!==prior.incoming.deferredStatus ||
        row.incoming.fingerprint!==prior.incoming.fingerprint) throw new SyncError(LATEST_IMPORT_STALE);
    selected.push(row.kind==='folder'?row.key:row.id);
  }
  const imported = selected.length ? await applySyncDownload(app,client,profile,save,current,
    selected,recordBackup,{...control,check,backupOptions:policy}) : 0;
  control.imported?.(imported);
  await check();
  const scan=()=>prepareSyncChanges(app,client,profile,check,control.stage,{
    incomingOnly:true,retryIds:plan.retryIds,reviewPath:plan.review.reviewPath,verifyIds});
  let final=await scan();
  if (plan.cleanupSelection?.size) {
    if (!control.cleanupPlugin || control.cleanupPlugin.app!==app) throw new SyncError(PC_NOTE_STALE);
    await applyLatestCleanup(control.cleanupPlugin,{client,profile,save},plan,final,control);
    final=await scan();
  }
  return { locations, imported, review: final,
    remaining: final.rows.filter(row => row.group !== 'Unchanged').length };
}

async function applyLatestImportFromModal(modal,retry,reviewPath=modal.review?.reviewPath) {
  if (modal.busy || !modal.opened) return;
  const begin=Date.now(), counts={created:0,updated:0,matched:0,folders:0};
  const previousStatus=modal.status;
  const uploads = modal.review && modal.selected.size ? modal.selectedRows('Outgoing') : [];
  const saved = uploads.length ? remainingSelections(modal.review,modal.selected,'Incoming') : null;
  modal.busy = true; modal.cancelled = false; modal.status = ''; startReviewProgress(modal);
  modal.pausable=Boolean(modal.taskOwned); modal.render();
  let locations = 0, imported = 0, started = false, transfer = null;
  const options = { syncRecovery: true, readOnly: true, check: () => modal.guard(),
    onActivity: event => { modal.scanProgress?.network(event); updateReviewProgress(modal); } };
  const stage = event => { modal.scanProgress?.report(event); updateReviewProgress(modal); };
  const finish = async (review,message,result) => {
    // A download scan omits local publication proofs. Only recheck both
    // directions when there are uploads to restore, including a no-op download.
    if (saved) {
      transfer = {saved,other:uploads.length,ids:new Set(uploads.map(row=>row.id).filter(Boolean)),
        message:result ? modal.t('Locations updated {locations} · Imported {imported}',result)+latestCleanupSummary(modal.t,counts) : modal.t('No documents to download.')};
      return;
    }
    if (!retry && !reviewPath) {
      await rememberSyncCheck(modal.plugin,syncSummaryCounts(review),true,()=>modal.guard());
      modal.guard();
      reviewExplorer(modal.plugin,review.rows);
    }
    modal.review = review;
    modal.status = message;
    if (!retry && !reviewPath) setSyncSummary(modal.plugin,message);
    modal.selected.clear();
    modal.group = initialSyncGroup(review);
    modal.query = modal.kindFilter = '';
    modal.incomingOnly = true;
    (modal.plugin.syncReviewModes ??= new Map()).set(syncReviewModeKey(modal.plugin), true);
  };
  try {
    activateRemoteConnection(modal.plugin, modal); modal.guard();
    const policy = reviewedContentBackup(modal);
    const plan = await modal.plugin.withConnection(({ client, profile }) =>
      prepareLatestImport(modal.app, client, profile, () => syncReadBoundary(modal), stage,{retry,reviewPath,includeCleanup:true}), options);
    await finishPausableRead(modal);
    modal.guard();
    if (!plan.keys.length && !plan.incomingKeys.length && !plan.cleanup) {
      modal.latestResult=null;
      const kept=syncDisplayCounts(plan.review.rows).Kept??0;
      await finish(plan.review,modal.t(plan.attention>kept ? 'No eligible downloads. Review the items needing attention.' : 'No changes to apply.')+
        (kept?' · '+modal.t('PC edits kept ({count})',{count:kept}):''));
      return;
    }
    const protectedCount=syncDisplayCounts(plan.review.rows).Kept??0;
    const summary = [ ...(reviewPath?[reviewPath]:[]), modal.t('Locations {locations} · Download candidates {documents} · Need attention {attention}', {
      locations: plan.keys.length, documents: plan.documents.length + plan.deferred.length + plan.incomingKeys.filter(key => key.startsWith('folder:')).length, attention: Math.max(0,plan.attention-protectedCount) }),
      ...(protectedCount?[modal.t('PC edits kept ({count})',{count:protectedCount})]:[]),
      ...plan.locations.map(row => syncRecoverySummary(modal.t, row)),
      ...plan.deferred.map(row=>modal.t('New after move · {path}',row)+(row.kind==='folder'?'':'\n'+modal.t('Page {id} · Version {version}',row.incoming))),
      ...plan.folders.map(row => modal.t('Folder') + ': ' + row.path),
      ...plan.documents.map(row => row.path + (row.htmlPath?'\nHTML → '+row.htmlPath:'') + '\n' + modal.t('Page {id} · Version {version}',row) + '\n' + modal.t(
        row.comparisonOnly ? 'Update the comparison baseline only. The local text already matches.' :
        row.original === null ? 'New remote page' : row.original === row.remote ? 'Local text and comparison baselines are kept.' : 'Import reviewed remote content')),
      ...(plan.recovery?.rewrites ?? []).map(row => modal.t('Local link update') + ': ' + row.path),
      contentBackupConfirmation(modal, policy), modal.t(plan.cleanup?'Local edits and uncertain removals stay on this PC.':'Uncertain connections and local edits stay for separate review. No remote pages or old folders are deleted.')].join('\n\n');
    if (!await confirmLatestDownload(modal,plan,summary)) {
      modal.guard();
      modal.status = previousStatus;
      return;
    }
    modal.guard();
    if (!plan.incomingKeys.length && !plan.keys.length && !plan.cleanupSelection?.size) {
      modal.latestResult=null;
      await finish(plan.review,modal.t('No eligible downloads. Review the items needing attention.'));
      return;
    }
    started = true;
    if (plan.incomingKeys.length || plan.keys.length) options.reviewBookmark=downloadBookmark(modal.plugin,plan);
    if (plan.cleanupSelection?.size && plan.cleanup.folders.some(({row})=>plan.cleanupSelection.has(row.path))) {
      options.fresh=true;options.latestCleanup=true;
    }
    const result = await modal.plugin.operation('Import latest reviewed changes', async ({ client, profile, save }) => {
      const applied=await applyLatestImport(modal.app, client, profile, save, plan, receipt => modal.plugin.recordBackup(receipt), {
        check: () => modal.guard(), stage, backupOptions: policy, counts, cleanupPlugin:modal.plugin,
        locations: result => { locations = result.updated; modal.recoveryResult = result; },
        progress: (done,total) => { imported = done;return syncDocumentBoundary(modal,done,total); },
        imported: count => { imported = count; },
      });
      modal.guard();
      if (!retry && !reviewPath && !applied.remaining) {markDownloadSuccess(modal.plugin);await save();}
      return applied;
    }, options);
    modal.guard();
    modal.latestResult={review:result.review,context:connectionContext(modal.plugin),scope:downloadScheduleScope(modal.plugin),
      counts,time:Date.now(),locations:result.locations,failed:0,remaining:result.remaining,scoped:Boolean(retry || reviewPath),elapsed:Date.now()-begin};
    const kept=syncDisplayCounts(result.review.rows).Kept??0;
    modal.latestResult.kept=kept;
    await finish(result.review,modal.t('Locations updated {locations} · Imported {imported} · Remaining {remaining}', {...result,remaining:result.remaining-kept})+latestCleanupSummary(modal.t,counts)+
      (kept?' · '+modal.t('PC edits kept ({count})',{count:kept}):''),result);
    modal.latestResult.status=modal.status;
  } catch (error) {
    if (started || error?.name !== 'AbortError') {
      modal.review = null; modal.selected.clear(); modal.latestResult=null;
    }
    modal.status = (started ? modal.t('Locations updated {locations} · Imported {imported}. Review remaining changes.', {locations, imported}) + latestCleanupSummary(modal.t,counts)+' ' : '') + localizedError(error, modal.plugin.language);
  } finally {
    stopReviewProgress(modal); modal.busy = false; resetContentBackupChoice(modal);
    if (transfer && modal.opened && !modal.cancelled && !modal.plugin.unloaded) {
      modal.query=modal.kindFilter='';
      await modal.load(false,false,null,null,transfer,reviewPath);
    } else if (modal.opened) modal.render();
  }
}
