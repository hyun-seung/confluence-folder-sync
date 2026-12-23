const SYNC_GROUPS = ["Recovery", "Incoming", "Outgoing", "Conflict", "Unchanged"];
const INCOMING_STATUSES = ["New remote page", "Remote changes", "Resume download", "Formatting update", "Restore missing local note"];
function syncReviewModeKey(plugin) {
  return JSON.stringify([plugin.data.activeConnectionId, plugin.data.settings.folderUrl, plugin.data.settings.source]);
}
function savedSyncReviewMode(plugin) {
  const preference = plugin.data.connections?.[plugin.data.activeConnectionId]?.reviewMode;
  return plainRecord(preference) && typeof preference.incomingOnly === 'boolean' &&
    typeof preference.target === 'string' && preference.target.length <= 8192 &&
    preference.target === syncReviewModeKey(plugin) ? preference.incomingOnly : undefined;
}
function syncReviewMode(plugin) {
  return plugin.syncReviewModes?.get(syncReviewModeKey(plugin)) ?? savedSyncReviewMode(plugin) ?? false;
}
async function rememberSyncReviewMode(plugin, incomingOnly, check = () => {}) {
  if (savedSyncReviewMode(plugin) === incomingOnly) return;
  const context = connectionContext(plugin), target = syncReviewModeKey(plugin);
  await plugin.exclusive(async () => {
    check(); assertConnection(plugin, context); assertFreshConnectionWrite(plugin);
    if (syncReviewModeKey(plugin) !== target) throw new SyncError(CONNECTION_STALE);
    const connection = plugin.data.connections?.[plugin.data.activeConnectionId];
    if (!connection || target.length > 8192) throw new SyncError(CONNECTION_STALE);
    connection.reviewMode = { target, incomingOnly: incomingOnly === true };
    await plugin.persist();
    check(); assertConnection(plugin, context);
  }, { fresh: true });
}

function renderSyncConflictHelp(modal, host, row) {
  const blocker = row.blocker ?? row.incoming?.blocker;
  const label = blocker === 'occupied-local-path' ? 'A different file occupies the download path. Keep it and review its location.' :
    blocker === 'both-changed' ? 'Both document bodies changed. Compare the two versions below.' :
    blocker === 'remote-structure' ? 'This document moved remotely. Review its connection and location first.' :
    blocker === 'local-assets' ? 'Local attachments or conversion settings changed. Keep them until reviewed.' :
    blocker === 'missing-baseline' ? 'The comparison baseline is missing. Review the existing connection before replacing text.' : null;
  if (label) host.createEl('p', {cls:'cfs-field-hint', text:modal.t(label)});
  if (row.path && modal.app.vault.getFileByPath(row.path)) new Setting(host)
    .addButton(button => button.setButtonText(modal.t('Open local document')).setDisabled(modal.busy)
      .onClick(() => { if (modal.app.vault.getFileByPath(row.path)) void modal.app.workspace.openLinkText(row.path, '', true); }));
  if (blocker === 'remote-structure' && modal.review.rows.some(item => item.group === 'Recovery')) new Setting(host)
    .addButton(button => button.setButtonText(modal.t('Review connection changes')).setDisabled(modal.busy)
      .onClick(() => { modal.group = 'Recovery'; modal.userGroupChosen = true; modal.renderRows(); }));
}

function folderMoveGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const from = row.outgoing?.renamedFrom;
    if (row.group !== 'Outgoing' || !from || parentPath(from) === parentPath(row.path)) continue;
    const pair = [parentPath(from), parentPath(row.path)], key = JSON.stringify(pair);
    if (!groups.has(key)) groups.set(key,{from:pair[0],to:pair[1],rows:[]});
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

function folderMoveSummary(rows, t) {
  const moves = folderMoveGroups(rows);
  if (!moves.length) return '';
  const edits = moves.flatMap(move => move.rows).filter(row => row.outgoing.content);
  return '\n\n' + [t('Keep page IDs and move the selected documents. Previous folders stay in Confluence.'),
    ...(edits.length ? [t('Also update the content of {count} moved documents.',{count:edits.length})] : []),
    ...moves.map(({from,to,rows}) => t('{from} → {to} · {count} documents',{from,to,count:rows.length}))].join('\n');
}

// Keep the original reviews intact: each direction is applied by its existing guarded writer.
function mergeSyncReviews(incoming, publication, localInputs = new Map()) {
  if ((incoming.exclusionKey ?? "") !== (publication.exclusionKey ?? "") || incoming.target !== publication.target || (incoming.context ?? null) !== (publication.connectionContext ?? null)) {
    throw new SyncError(CONNECTION_STALE);
  }
  const groups = new Set(), byId = new Map(), byPath = new Map();
  let nextOrder = 0;
  const index = (item, group) => {
    if (item.row.id) byId.set(String(item.row.id), group);
    if (item.row.path) byPath.set(syncPathFold(item.row.path), group);
  };
  for (const [direction, rows] of [["incoming", incoming.rows], ["outgoing", publication.rows]]) {
    for (const row of rows) {
      const matches = [...new Set([row.id ? byId.get(String(row.id)) : null, row.path ? byPath.get(syncPathFold(row.path)) : null].filter(Boolean))]
        .sort((a, b) => a.order - b.order);
      const group = matches[0] ?? { order: nextOrder++, items: [] };
      groups.add(group);
      // A row can bridge two previously separate ID/path groups. Retarget every
      // member so later rows cannot escape the resulting ambiguous connection.
      for (const extra of matches.slice(1)) {
        for (const item of extra.items) { group.items.push(item); index(item, group); }
        groups.delete(extra);
      }
      const item = { direction, row };
      group.items.push(item); index(item, group);
    }
  }
  const rows = [...groups].map(({ items }, index) => {
    const ins = items.filter(item => item.direction === "incoming").map(item => item.row);
    const outs = items.filter(item => item.direction === "outgoing").map(item => item.row);
    const input = ins[0], output = outs[0];
    const ids = new Set(items.map(item => item.row.id).filter(Boolean).map(String));
    const paths = new Set(items.map(item => item.row.path).filter(Boolean));
    const row = { key: "sync-" + index, id: input?.id ?? output?.id ?? null,
      title: output?.title ?? input?.title ?? "", path: output?.path ?? input?.path ?? "",
      group: "Conflict", incoming: input, outgoing: output, localInputState: localInputs.get(input?.path ?? output?.path) ?? "Unknown" };
    row.key = ids.size === 1 ? "page:" + [...ids][0] : paths.size === 1 ? "file:" + [...paths][0] : "conflict:" + index;
    if (ins.length > 1 || outs.length > 1 || ids.size > 1 || paths.size > 1) {
      row.reason = "The document has ambiguous page links. Review its connection before syncing.";
    } else if (input && output && (output.version != null && input.version !== output.version || output.parent != null && input.parent !== output.parent)) {
      row.reason = "The page changed during review. Check changes again.";
    } else if (output?.recovery === "create" && output.status === "Changed" && input?.status === "Conflict" &&
        ["occupied-local-path", "both-changed"].includes(input.blocker) && input.path === output.path &&
        String(input.id) === String(output.id) && input.title === output.title) {
      row.group = "Outgoing"; row.reason = output.reason ?? output.status;
    } else if (input?.publishPending && output && ["New", "Changed"].includes(output.status)) {
      row.group = "Outgoing"; row.reason = output.reason ?? output.status;
    } else if (input?.status === 'Unchanged' && !input.publishPending && row.localInputState === 'Unchanged' &&
        output?.blocker === 'alias-unconfirmed' && !output.renamedFrom) {
      row.group = 'Unchanged';
    } else if (input && INCOMING_STATUSES.includes(input.status)) {
      if (output?.status === "Conflict" && !(input.status === "Resume download" && output.blocker === "working-import") &&
          !["remote-version", "remote-attachments", "sync-content-review", "alias-unconfirmed"].includes(output.blocker)) {
        row.reason = output.reason ?? "The document has no eligible sync action. Check changes again.";
      } else if (input.comparisonOnly) {
        row.group = 'Incoming'; row.reason = 'Update comparison only. Local text is already identical.';
      } else if (["Remote changes", "Formatting update"].includes(input.status) && row.localInputState !== "Unchanged") {
        row.blocker = row.localInputState === "Unknown" ? "missing-baseline" : "local-assets";
        row.reason = row.localInputState === "Unknown" ? "No comparison baseline. Check the working-copy link before importing." :
          "Local attachments or conversion settings changed. Review those changes before importing.";
      } else if (output && ["New", "Changed"].includes(output.status)) {
        row.reason = "Both directions need attention. Review the conflict before syncing.";
      } else { row.group = "Incoming"; row.reason = input.status; }
    } else if (input?.publishPending && output?.renamedFrom && output.status === 'Conflict') {
      row.reason = output.reason ?? output.status;
    } else if (input && !["Unchanged", "Local changes"].includes(input.status)) {
      row.blocker = input.blocker;
      row.reason = input.blocker === "both-changed" ? "Both note bodies changed. Resolve the text conflict before syncing." : input.reason ?? input.status;
    } else if (output?.status === "Conflict") {
      row.reason = output.reason ?? output.status;
    } else if (output && ["New", "Changed"].includes(output.status)) {
      row.group = "Outgoing"; row.reason = output.reason ?? output.status;
    } else if (output?.status === "Unchanged" || input?.status === "Unchanged") {
      row.group = "Unchanged";
    } else {
      row.reason = "The document has no eligible sync action. Check changes again.";
    }
    return row;
  });
  for (const folder of incoming.folderRows ?? []) rows.push({ key: folder.key, kind: 'folder', id: folder.id, title: folder.title, path: folder.path ?? folder.title,
    group: FOLDER_INCOMING_STATUSES.includes(folder.status) ? 'Incoming' : folder.status === 'Unchanged' ? 'Unchanged' : 'Conflict', reason: folder.reason ?? folder.status, incoming: folder });
  rows.sort((left, right) => SYNC_GROUPS.indexOf(left.group) - SYNC_GROUPS.indexOf(right.group) ||
    (left.path || left.title).localeCompare(right.path || right.title));
  return { target: incoming.target, context: incoming.context ?? null, exclusionKey: incoming.exclusionKey ?? "", rows, incoming, publication };
}

function syncExecutionSettings(config) {
  return (config.downloadOnly===true?'download:':'standard:')+pathSettingsProof(config);
}

async function prepareSyncChanges(app, client, profile, check = () => {}, progress, options = {}) {
  const settingsProof=syncExecutionSettings(client.config);
  const previous = client.check;
  const previousProgress = client.reviewProgress;
  if (progress) client.reviewProgress = progress;
  client.check = async () => { await previous?.(); await check(); };
  try {
    await client.check();
    if (profile.pageOrder) return { rows: [], pageOrder: { scope: remoteItemsScope(client.config), plans: [], pending: structuredClone(profile.pageOrder) } };
    await assertSyncIndexReady(app, client.config, () => client.check?.());
    const reads = new ReviewReads(client);
    const incoming = await reviewWorkingFolder(app, reads, profile, false, {
      prefetchAttachments: true, partial: options.incomingOnly === true, quick: options.quick !== false,
      verifyIds:options.verifyIds, retryIds:options.incomingOnly && client.config.downloadOnly ? options.retryIds : null,
      recheckIds:options.recheckIds });
    // A deleted working root can be restored from reviewed remote pages. Publication
    // still uses preparedNotes' strict existing-root guard in every actual writer.
    const root = workingDestination(app.vault, client.config.source, true);
    const canRecover = app.vault.adapter?.list && app.vault.adapter?.stat && app.vault.adapter?.readBinary && app.vault.getRoot;
    const downloadRecovery = options.incomingOnly && canRecover ? await prepareSyncRecovery(app, reads, profile, options) : null;
    const downloadPaths = options.incomingOnly ? new Set(incoming.rows.filter(row =>
      row.path && app.vault.getFileByPath(row.path) && (INCOMING_STATUSES.includes(row.status) || row.blocker === 'remote-structure'))
      .map(row => row.path)) : undefined;
    for (const change of downloadRecovery?.rows ?? []) if (change.kind === 'page' && change.selectable && change.mode === 'same-id') downloadPaths.add(change.from);
    // Recovery already checked the filesystem against the index after the
    // remote reads. Avoid a third traversal to prepare an empty local set.
    const idle=downloadPaths?.size===0 && downloadRecovery &&
      !downloadRecovery.deferReason && !downloadRecovery.rows.length &&
      incoming.rows.every(row=>row.status==='Unchanged') && incoming.folderRows.every(row=>row.status==='Unchanged');
    const tree = root && !idle ? await preparedNotes(app, client.config, () => client.check?.(), downloadPaths, profile, undefined, event => reportReview(client, event)) : { notes: [], folders: [], exclusionKey: syncExclusionKey(client.config) };
    await client.check();
    const publication = options.incomingOnly && (idle || client.config.downloadOnly === true || usesCurrentFolderTitles(profile)) ?
      { target: incoming.target, connectionContext: incoming.context, exclusionKey: incoming.exclusionKey, rows: [] } :
      await prepareSyncPublication(app, reads, profile, tree, await reads.catalog(), incoming.deferredContent);
    const localInputs = new Map(tree.notes.map(note => {
      const entry = profile.pages["file:" + note.path];
      const baseline = entry?.migratedInputHash ?? entry?.inputHash;
      return [note.path, note.problem || !baseline ? "Unknown" : note.inputHash === baseline ? "Unchanged" : "Changed"];
    }));
    reportReview(client, { phase: "merging", total: null });
    const merged = mergeSyncReviews(incoming, publication, localInputs);
    if (!options.incomingOnly) {
      const added = new Set(merged.rows.filter(row=>row.outgoing?.status==='New').map(row=>row.path));
      merged.newLocalText = new Map(tree.notes.filter(note=>added.has(note.path)).map(note=>[note.path,note.original]));
    }
    if (options.incomingOnly) {
      const titleOnly = usesCurrentFolderTitles(profile);
      for (const row of merged.rows) if (row.incoming?.publishPending && profile.pages['file:' + row.path]?.renamedFrom)
        row.reason = titleOnly ? TITLE_ONLY_WARNING : client.config.downloadOnly ?
          'A local move is pending. This download-only connection cannot upload it.' :
          'A local move is pending. Use Check changes to review the upload.';
    }
    if (canRecover) {
      merged.recovery = downloadRecovery ?? await prepareSyncRecovery(app, reads, profile, options);
      attachSyncRecoveryRows(merged, localInputs);
    }
    if (options.incomingOnly) {
      merged.mode = 'incoming';
      // Never expose upload actions from the deliberately partial local tree.
      for (const row of merged.rows) if (row.group === 'Outgoing' || row.incoming?.status === 'Local changes') {
        row.group = 'Conflict'; row.reason = 'Local changes are kept. Use the full changes review to upload them.';
      }
      merged.pageOrder = { plans: [] };
    } else if (options.recheckIds) {
      merged.pageOrder = {plans:[]};
    } else if (usesCurrentFolderTitles(profile)) {
      merged.aliasLinks = await reviewAliasLinks(app,reads,profile);
      merged.pageOrder = {plans:[]};
    } else merged.pageOrder = await preparePageOrder(app, reads, profile, tree, publication, await reads.catalog());
    if (settingsProof!==syncExecutionSettings(client.config)) throw new SyncError(CONNECTION_STALE);
    merged.settingsProof=settingsProof;
    return merged;
  } finally { client.check = previous; client.reviewProgress = previousProgress; }
}

function visibleSyncRows(review, group, query, selected) {
  const search = normalized(query ?? "").trim().toLowerCase();
  const matches=row=>group==='All' || (group==='Selected' ? selected?.has(row.key) :
    group==='Changes' ? row.group!=='Unchanged' : row.group===group);
  if (search.startsWith('path:') && search.length > 5) {
    const path = search.slice(5);
    return review.rows.filter(row=>matches(row) &&
      [row.path,row.outgoing?.renamedFrom,row.recovery?.from,row.recovery?.to].some(value=>
        value && pathIn(normalized(value).toLowerCase(),path)));
  }
  return review.rows.filter(row => matches(row) && (!search ||
    normalized(row.title + "\n" + row.path + "\n" + (row.outgoing?.renamedFrom ?? row.recovery?.from ?? '')).toLowerCase().includes(search)));
}

const SYNC_REVIEW_PAGE_SIZE = 50;
function syncReviewPage(review, group, query, page = 0, selected) {
  const matching = visibleSyncRows(review, group, query, selected);
  const index = Math.max(0, Math.min(Number.isInteger(page) ? page : 0, Math.ceil(matching.length / SYNC_REVIEW_PAGE_SIZE) - 1));
  const start = index * SYNC_REVIEW_PAGE_SIZE;
  return { matching, index, start, rows: matching.slice(start, start + SYNC_REVIEW_PAGE_SIZE) };
}

function checkedSyncSelection(review, current, direction, keys) {
  if ((current.mode ?? 'both') !== (review.mode ?? 'both')) throw new SyncError('The review mode changed. Check changes again.');
  if (current.target !== review.target || current.context !== review.context || current.settingsProof!==review.settingsProof ||
      (current.exclusionKey ?? "") !== (review.exclusionKey ?? "")) throw new SyncError(CONNECTION_STALE);
  if (!["Incoming", "Outgoing"].includes(direction) || !keys.length) throw new Error("Select at least one eligible note.");
  const revision = row => JSON.stringify([row.group, row.kind??'page', row.id, row.path, row.localInputState,
    row.incoming?.fingerprint ?? null, row.outgoing?.fingerprint ?? null]);
  const priorRows = uniqueSyncRows(review.rows), currentRows = uniqueSyncRows(current.rows);
  return [...new Set(keys)].map(key => {
    const prior = priorRows.get(key), row = currentRows.get(key);
    if (!prior || !row || row.group !== direction || prior.group !== direction || revision(row) !== revision(prior)) {
      throw new Error("The page changed during review. Check changes again.");
    }
    return row;
  });
}

// One preflight for selected transfers and the latest-download plan. Only a
// direct download with no intervening confirmation can reuse its own review.
async function revalidateSyncExecution(app,client,profile,review,direction,keys,control,latest) {
  const check=async(...args)=>{
    await control.check?.(...args);
    if (review.settingsProof!==undefined && review.settingsProof!==syncExecutionSettings(client.config))
      throw new SyncError(CONNECTION_STALE);
  };
  await check();
  if (review.mode==='incoming' && direction!=='Incoming') throw new SyncError('Use the full changes review before uploading.');
  const moving=latest?.keys.length>0;
  const pageOnly=keys.length && keys.every(key=>/^page:\d+$/.test(key));
  let narrow=direction==='Incoming' && pageOnly && !moving && !latest?.deferred?.length;
  if (direction==='Outgoing' && pageOnly && !review.pageOrder?.plans.length && !review.publication?.selectedFoldersOnly) {
    const selected=uniqueSyncRows(review.rows);
    narrow=keys.every(key=>{
      const row=selected.get(key),output=row?.outgoing;
      return row?.group==='Outgoing' && output?.status==='Changed' && !output.move &&
        !output.renamedFrom && !output.recovery && !output.dependencies?.length;
    });
  }
  const recheckIds=narrow?new Set(keys.map(key=>key.slice(5))):null;
  const current=latest && control.immediate===true && !moving ? review :
    await prepareSyncChanges(app,client,profile,check,control.stage,{incomingOnly:review.mode==='incoming',recheckIds});
  if (direction==='Outgoing' && !!review.publication?.selectedFoldersOnly !== !!current.publication?.selectedFoldersOnly)
    throw new SyncError(FOLDER_NAME_STALE);
  const rows=latest && !keys.length ? [] : checkedSyncSelection(review,current,direction,keys);
  await check();
  return {current,rows,check};
}

// Both import entry points must fence the same local attachments and
// conversion settings through the backup, Vault edit and baseline commit.
async function syncDownloadInputGuards(app,client,profile,scope,updates,check) {
  const paths=new Set(updates.keys());
  const tree=paths.size ? await preparedNotes(app,client.config,check,paths,profile) : {notes:[]};
  const notes=uniqueSyncRows(tree.notes,note=>note.path), proofs=new Map();
  for (const [path,approved] of updates) {
    const note=notes.get(path),entry=profile.pages['file:'+path];
    if (!note || note.problem || note.original!==approved.original ||
        note.inputHash!==(entry?.migratedInputHash??entry?.inputHash)) throw new SyncError(LATEST_IMPORT_STALE);
    proofs.set(path, {mode:note.mermaidMode, assets:[...note.assets].map(([path,asset])=>({path,hash:asset.hash}))});
  }
  return async row => {
    const proof = proofs.get(row.path);
    if (!proof) throw new SyncError(LATEST_IMPORT_STALE);
    const stamps = [];
    const guard = () => {
      syncRecoveryScopeCheck(client.config,scope);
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

async function applySyncDownload(app,client,profile,save,current,selected,recordBackup,control) {
  const policy=contentBackupPolicy(control.backupOptions);
  const scope=syncRecoveryScope(client.config), ids=new Set(selected);
  const updates=uniqueSyncRows(current.incoming.rows.filter(row=>ids.has(row.id) && !row.comparisonOnly &&
    ['Remote changes','Formatting update'].includes(row.status)),row=>row.path);
  if ([...updates.values()].includes(null)) throw new SyncError(LATEST_IMPORT_STALE);
  const verifyLocalInputs=await syncDownloadInputGuards(app,client,profile,scope,updates,control.check);
  await control.check();
  return applyWorkingFolder(app,client,profile,save,current.incoming,selected,recordBackup,
    control.check,control.progress,policy,{verifyLocalInputs,failures:control.failures,counts:control.counts});
}

async function applySyncChanges(app, client, profile, save, review, direction, keys, recordBackup, control = {}) {
  const previousProgress = client.reviewProgress;
  if (control.stage) client.reviewProgress = control.stage;
  try {
    control.stage?.({ phase: "revalidation", total: null });
    const {current:fresh,rows,check}=await revalidateSyncExecution(app,client,profile,review,direction,keys,control);
    if (direction === "Incoming") return await applySyncDownload(app,client,profile,save,fresh,
      rows.map(row=>row.kind==='folder'?row.key:row.incoming.id),recordBackup,{...control,check});
    // Freeze the ordering review before publication. A fresh body review cannot
    // authorize a different sibling order on the user's behalf.
    const orderReview = control.orderAfterUpload === false || !review.pageOrder?.plans.some(plan =>
      !plan.reason && plan.notes.some(note => rows.some(row => row.path === note.path))) ? null : review.pageOrder;
    if (orderReview) for (const plan of orderReview.plans.filter(plan => !plan.reason && plan.notes.some(note => rows.some(row => row.path === note.path)))) {
      const current = fresh.pageOrder.plans.find(item => item.key === plan.key);
      if (!current || !pageOrderEqual(current, plan)) throw new SyncError(PAGE_ORDER_STALE);
    }
    // A narrowed check can have fewer rows. Keep the original approved
    // folder scope so a single-page selection cannot become a full upload.
    const paths=rows.map(row=>row.outgoing.path);
    checkedSelection(review.publication,fresh.publication,paths);
    const result = await publishSelection(app, client, profile, save, review.publication, paths, { ...control, check, structure: fresh.publication.structure === true });
    if (orderReview) {
      try {
        const ordered = await pageOrderAfterUpload(app, client, profile, save, orderReview, rows.map(row => row.path), {...control,check});
        control.orderResult?.(ordered);
      }
      catch (error) { throw new SyncError('Documents were uploaded, but page ordering needs review. {reason}', { reason: localizedError(error, client.config.language) }); }
    }
    return result;
  } finally { client.reviewProgress = previousProgress; }
}

function initialSyncGroup(review) {
  if (review.rows.some(row => row.group === 'Recovery')) return 'Recovery';
  const groups = new Set(review.rows.map(row => row.group));
  if (groups.has("Incoming") !== groups.has("Outgoing")) return groups.has("Incoming") ? "Incoming" : "Outgoing";
  if (!groups.has("Incoming") && !groups.has("Outgoing") && groups.has("Conflict")) return "Conflict";
  return "Changes";
}

class SyncChangesModal extends WorkingFolderModal {
  constructor(plugin, options = {}) { super(plugin); this.taskKind = "changes"; this.group = "All"; this.query = ""; this.mermaidDrafts = new Map(); this.requestedImportIds = options.importIds ? new Set(options.importIds) : null; this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.incomingOnly = syncReviewMode(plugin); }
  onOpen() { resetContentBackupChoice(this); this.opened = true; this.cancelled = false; if (!this.plugin.data.folderRebuild && !requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass("cfs-changes"); this.modalEl.addClass("cfs-changes-modal"); this.render(); }
  onClose() {
    if (this.transferringToView) return;
    this.cancelled = true; stopReviewProgress(this); this.review = null; this.pageReview = null;
    this.releaseTree(); this.selected.clear(); this.mermaidDrafts.clear(); super.onClose();
  }
  releaseTree() {
    this.canReviewUploads=false;
    this.inspector = this.inspectButton = this.rowsEl = null;
    this.reviewPage = this.searchInput = this.inspectSelection = this.recoveryButton = this.clearPathButton = null;
    this.inspectButtons?.clear();
    this.rowToggles?.clear(); this.branchControls = [];
  }
  guard() {
    if (this.plugin.data.folderRebuild && this.offlineRestore) assertRemoteOwner(this.plugin,this);
    else super.guard();
    if (this.cancelled || this.plugin.unloaded) {
      const error = new Error("The operation was cancelled. Completed changes are preserved.");
      error.name = "AbortError";
      throw error;
    }
  }
  render() {
    if (!syncTaskRender(this)) return;
    const { contentEl, t } = this;
    this.releaseTree();
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Sync changes") });
    if (this.workspaceView && this.connectionContext !== connectionContext(this.plugin)) {
      this.query = ""; this.inspectedKey = null;
      this.review = null; this.selected.clear(); this.mermaidDrafts.clear(); this.orderSelection?.clear();
      this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.requestedImportIds = null;
      this.keepFolderBackup = false; this.downloadRemaining = [];
      this.incomingOnly = syncReviewMode(this.plugin);
      resetContentBackupChoice(this);
      this.status = t('The connection changed. Check changes again in this tab.');
    }
    renderSyncTaskControls(this, contentEl);
    if (this.plugin.data.folderRebuild) return renderDownloadControls(this);
    if (this.workspaceView && !connectionReadiness(this.plugin).ready) {
      renderConnectFirst(contentEl, this.plugin, () => openConnectionSetup(this.plugin, () => { if (this.opened) this.render(); }));
      return;
    }
    contentEl.createEl("p", { cls: "cfs-field-hint cfs-sync-context", text: t("Active connection: {name}", { name: activeConnectionName(this.plugin) }) + " · " + t("PC: {path}", { path: this.plugin.data.settings.source }) });
    const profile = activePathProfile(this.plugin);
    const titleOnly = usesCurrentFolderTitles(profile);
    if (titleOnly && !this.review?.aliasLinks) contentEl.createEl('p',{text:t(TITLE_ONLY_WARNING)});
    if (freshActive(this.plugin)) {
      renderFreshFolderEntry(contentEl,this.plugin,this.busy,()=>this.close());
      return renderDownloadControls(this,{resetOnly:true});
    }
    if (profile?.syncRecovery) { renderSyncRecoveryPending(this, contentEl); return; }
    const showDownloads = !freshPending(this.plugin.data);
    if (profile?.remoteTrash || profile?.remoteLinkReleasePending || profile?.localFolderCleanup || profile?.folderNameOperation) {
      const open = () => { this.checkConnection(); this.close(); };
      if (profile.remoteTrash || profile.remoteLinkReleasePending) renderRemoteItemsEntry(contentEl,this.plugin,this.busy,open);
      else if (profile.localFolderCleanup) renderLocalFolderCleanupEntry(contentEl,this.plugin,this.busy,open);
      else renderFolderNameEntry(contentEl,this.plugin,this.busy,open);
      if (showDownloads) renderDownloadControls(this,{resetOnly:true});
      return;
    }
    const pendingReload = Boolean(profile?.reconnect);
    if (showDownloads && !pendingReload && !profile?.pageOrder) {
      renderInterruptedReview(this,contentEl);
      void renderPreviousSyncChecks(this,contentEl);
    }
    if (this.plugin.data.settings.downloadOnly && showDownloads && !pendingReload) return renderDownloadControls(this);
    const toolbar = new Setting(contentEl);
    toolbar.settingEl.addClass('cfs-scan-tools');
    toolbar.addButton(button => button.setButtonText(t("Check changes")).setCta().setDisabled(this.busy).onClick(() => this.load(false)));
    if (showDownloads && !pendingReload && !profile?.pageOrder) {
      renderRoutineRemoteLocations(this,toolbar);
      this.canReviewUploads=true;
      toolbar.addButton(button=>button.setButtonText(t('Review uploads')).setDisabled(this.busy)
        .onClick(()=>this.reviewUploads()));
    }
    const advanced = contentEl.createEl("details", { cls: "cfs-advanced-entry" });
    advanced.createEl("summary", { text: t("Folder connections and advanced tools") });
    new Setting(advanced)
      .addButton(button => button.setButtonText(t('Check all content')).setDisabled(this.busy).onClick(() => this.load(false,true)))
      .addButton(button => button.setButtonText(t('Check downloads')).setDisabled(this.busy).onClick(() => this.load(true)))
      .addButton(button => button.setButtonText(t("Sync exclusions")).setDisabled(this.busy).onClick(() => this.openExclusions()));
    if (showDownloads) renderDownloadControls(this,{inline:true,resetHost:this.review ? advanced : contentEl});
    new Setting(advanced).addButton(button=>button.setButtonText(t("Open history")).setDisabled(this.busy)
      .onClick(()=>this.openHistory()));
    const renderReload = host => new Setting(host).setName(t("Reload from Confluence")).setDesc(t("Use after deleting local copies or when the remote folder was rebuilt.")).addButton(button => button.setButtonText(t(pendingReload ? "Continue folder reload" : "Review reload")).setDisabled(this.busy).onClick(() => { try { activateRemoteConnection(this.plugin, this); this.close(); new ReloadConfluenceModal(this.plugin).open(); } catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); } }));
    if (pendingReload) renderReload(contentEl);
    advanced.open = Boolean(this.advancedOpen);
    advanced.addEventListener("toggle", () => { this.advancedOpen = advanced.open; });
    renderRemoteItemsEntry(advanced, this.plugin, this.busy, () => { this.checkConnection(); this.close(); });
    renderSyncRecoveryTools(this,advanced,{pendingReload});
    new Setting(advanced).addButton(button => button.setButtonText(t("Publish entire folder from this PC")).setDisabled(this.busy || titleOnly).onClick(() => { try { activateRemoteConnection(this.plugin, this); new AuthoritativeModal(this.plugin).open(); } catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); } }))
      .addButton(button => button.setButtonText(t("Connection and access")).setDisabled(this.busy).onClick(() => { try { activateRemoteConnection(this.plugin, this); new AccessModal(this.plugin).open(); } catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); } }));
    if (this.busy && !this.taskOwned) new Setting(contentEl).addButton(button => button.setButtonText(t("Cancel"))
      .onClick(() => { this.cancelled = true; this.status = t("Stopping reads; waiting for any active write…"); this.render(); }));
    this.statusEl = contentEl.createEl("p", { cls: "cfs-sync-status", text: this.status ?? "", attr: { role: "status", "aria-live": "polite" } });
    this.statusEl.hidden = !this.status;
    if (!this.review && this.status && !this.busy) new Setting(contentEl)
      .addButton(button => button.setButtonText(t('Review remaining changes')).onClick(() => this.load()));
    mountReviewProgress(this, contentEl);
    if (!this.review) { this.pageReview = null; return; }
    if (this.review.pageOrder?.pending) { renderPageOrderReview(this, contentEl); return; }
    renderLocalFolderCleanupEntry(advanced, this.plugin, this.busy, () => { this.checkConnection(); this.close(); });
    contentEl.createEl('p', { cls: 'cfs-field-hint', text: t('Documents: {notes} · Folders: {folders}', { notes: this.review.rows.filter(row => row.kind !== 'folder').length, folders: this.review.rows.filter(row => row.kind === 'folder').length }) });
    if (this.review.aliasLinks) renderAliasLinks(this,contentEl,this.review.aliasLinks,t);
    if (!titleOnly && !this.plugin.data.settings.downloadOnly &&
        (this.recoveryResult || this.review.incoming?.folderRows?.some(row => row.previousFolder))) {
      new Setting(advanced).setName(t('Previous items need a separate cleanup review.'))
        .addButton(button => button.setButtonText(t('Review old empty folders')).setDisabled(this.busy).onClick(() => {
          try { this.checkConnection(); const panel = new StructureModal(this.plugin); panel.open(); void panel.load(true); }
          catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); }
        }));
    }
    if (this.review.publication?.nameIssue && !this.review.recovery?.rows.length) contentEl.createEl("p", { cls: "cfs-name-alert", text: this.review.publication.nameIssue, attr: { role: "alert" } });
    this.tabsEl = contentEl.createDiv({ cls: "cfs-sync-tabs", attr: { role: "tablist", "aria-label": t("Sync direction") } });
    this.tabButtons = new Map();
    const labels = this.groupLabels = { Changes:"Changed items", Selected:"Selected items", Recovery: "Connections and locations", Incoming: this.review.rows.some(row => row.kind === "folder" && row.group === "Incoming") ? "To import items" : "To import", Outgoing: "To upload", Conflict: "Needs attention", All: "All", Unchanged: "Unchanged" };
    const groups = ["Changes", "Selected", ...(this.review.rows.some(row => row.group === "Recovery") ? ["Recovery"] : []), "Incoming", "Outgoing", "Conflict", "All", "Unchanged"];
    if (!groups.includes(this.group)) this.group=initialSyncGroup(this.review);
    const counts=syncReviewCounts(this.review);
    for (const group of groups) {
      const count = group==='All' ? this.review.rows.length : group==='Changes' ? this.review.rows.length-counts.Unchanged :
        group==='Selected' ? this.selected.size : counts[group];
      const tab = this.tabsEl.createEl("button", { cls: "cfs-sync-tab", attr: { type: "button", role: "tab", "data-group": group } });
      tab.createSpan({ text: t(labels[group]) });
      tab.createSpan({ cls: "cfs-tab-count", text: String(count) });
      tab.disabled = Boolean(this.busy);
      tab.addEventListener("click", () => this.showGroup(group));
      tab.addEventListener("keydown", event => {
        let index = groups.indexOf(group);
        if (event.key === "ArrowRight") index = (index + 1) % groups.length;
        else if (event.key === "ArrowLeft") index = (index + groups.length - 1) % groups.length;
        else if (event.key === "Home") index = 0;
        else if (event.key === "End") index = groups.length - 1;
        else return;
        event.preventDefault();
        this.showGroup(groups[index]); this.tabButtons.get(this.group)?.focus();
      });
      this.tabButtons.set(group, tab);
    }
    const filters = new Setting(contentEl);
    filters.settingEl.addClass('cfs-change-filter');
    filters.addText(input => {
      this.searchInput=input;
      input.inputEl.setAttribute("aria-label", t("Search documents"));
      input.setValue(this.query).setPlaceholder(t("Title or folder")).setDisabled(this.busy)
        .onChange(value => { this.query = value; this.renderRows(); });
    });
    filters.addButton(button=>{
      this.clearPathButton=button.buttonEl;
      button.setButtonText(t('Show all changes')).setDisabled(this.busy).onClick(()=>{
        if (this.busy) return;
        this.query=''; this.searchInput.setValue('');
        this.showGroup('Changes'); this.rowsEl.focus();
      });
    });
    filters.addButton(button => { this.selectVisibleButton = button; button.setButtonText(t("Select visible changes")).setDisabled(this.busy).onClick(() => {
      for (const row of this.visibleRows()) if (this.eligible(row)) this.selected.add(row.key);
      this.renderRows();
    }); }).addButton(button => button.setButtonText(t("Clear selection")).setDisabled(this.busy)
      .onClick(() => { this.selected.clear(); this.renderRows(); }));
    this.eligibilityEl = contentEl.createEl("p", { cls: "cfs-field-hint", attr: {role:"status", "aria-live":"polite"} });
    const top = contentEl.createDiv({cls:'cfs-review-top'});
    contentEl.insertBefore(top,this.tabsEl);
    while (contentEl.firstElementChild!==top) top.appendChild(contentEl.firstElementChild);
    const tools=contentEl.createDiv({cls:'cfs-list-tools'});
    tools.appendChild(filters.settingEl);tools.appendChild(this.eligibilityEl);
    const split = contentEl.createDiv({cls:'cfs-change-split'});
    this.rowsEl = split.createDiv({ cls: "cfs-sync-rows", attr: { role: "tabpanel", tabindex: "0", "aria-label": t(labels[this.group]) } });
    this.inspector = split.createDiv({cls:'cfs-inspector',attr:{role:'region',tabindex:'-1','aria-label':t('Version differences')}});
    this.inspector.hidden = true;
    const footer = contentEl.createDiv({ cls: "cfs-sync-actions" });
    renderContentBackupChoice(this, footer, this.review.rows.some(row => row.group === "Incoming" && row.kind !== "folder" && this.app.vault.getFileByPath(row.path)));
    const actions = new Setting(footer);
    actions.addButton(button => { this.incomingButton = button; button.setCta().onClick(() => this.applyDirection("Incoming")); });
    actions.addButton(button => { this.outgoingButton = button; button.onClick(() => this.applyDirection("Outgoing")); });
    if (this.review.rows.some(row => row.group === 'Recovery')) actions.addButton(button => { this.recoveryButton = button; button.onClick(() => this.applyRecovery()); });
    this.selectionEl = footer.createEl("p", { cls: "cfs-field-hint", attr: { role: "status", "aria-live": "polite" } });
    renderHelp(footer, t, "Attachments and formatting", ["No attachment files are downloaded. Editing and publishing converts Markdown; check rich content and image links first."]);
    this.renderRows();
  }
  async reviewUploads() {
    if (!this.canReviewUploads || this.busy || !this.opened || this.requestedImportIds ||
        this.plugin.unloaded || this.plugin.data.settings.downloadOnly) return;
    const context=connectionContext(this.plugin),review=this.review;
    if (!review || this.incomingOnly || this.plugin.explorerHints?.dirty || this.plugin.syncSummary?.dirty) {
      if (this.selected.size || this.mermaidDrafts.size || this.orderSelection?.size) {
        this.busy=true;
        try {
          if (!await confirmSyncTask(this,this.t('Review uploads'),this.t('Refresh and clear the current selection?'),this.t('Review uploads'))) return;
          if (!this.opened || this.plugin.unloaded || context!==connectionContext(this.plugin) || this.review!==review) return;
        } finally { this.busy=false; }
      }
      await this.load(false);
    }
    if (this.review && this.rowsEl && !this.incomingOnly && this.opened && context===connectionContext(this.plugin)) {
      this.showGroup('Outgoing');
      this.tabButtons.get('Outgoing')?.focus();
    }
  }
  invalidateReview(message) {
    this.review=null; this.selected.clear(); this.mermaidDrafts.clear(); this.orderSelection?.clear();
    this.recoveryChoices={}; this.localRecoveryChoices={}; this.restoreInspection=null;
    resetContentBackupChoice(this);
    this.status=this.t(message);
    if (this.opened) this.render();
  }
  openHistory(path) {
    if (!this.opened || this.busy) return;
    try {
      this.checkConnection();
      new HistoryModal(this.plugin,path,()=>{
        if (this.opened && !this.busy && this.connectionContext===connectionContext(this.plugin))
          this.invalidateReview('Backup restored locally. Check changes again.');
      }).open();
    } catch (error) { this.status=localizedError(error,this.plugin.language); this.render(); }
  }
  openExclusions(rule) {
    if (!this.opened || this.busy) return;
    try {
      this.checkConnection();
      this.exclusionsPanel=new SyncExclusionsModal(this.plugin,()=>{
        this.connectionContext=connectionContext(this.plugin);
        this.invalidateReview('Exclusion rules saved. Check changes again.');
      });
      if (rule) this.exclusionsPanel.draft.add(rule);
      this.exclusionsPanel.rulesText();
      this.exclusionsPanel.open();
    } catch (error) { this.status=localizedError(error,this.plugin.language); this.render(); }
  }
  eligible(row) { return row.group === "Incoming" || row.group === "Outgoing" || row.group === 'Recovery' && row.recovery?.selectable === true; }
  showGroup(group) {
    if (this.busy) return;
    if (group==='Selected') {
      this.query='';
      this.searchInput?.setValue('');
    }
    this.userGroupChosen=true; this.group=group; this.renderRows();
  }
  visibleRows() { return syncReviewPage(this.review, this.group, this.query, this.rowPage,this.selected).rows; }
  selectedRows(group) { return this.review.rows.filter(row => row.group === group && this.selected.has(row.key) && this.eligible(row)); }
  renderRows(edge) {
    if (!this.rowsEl || !this.review) return;
    const { t } = this;
    const changed=this.pageReview !== this.review || this.pageGroup !== this.group || this.pageQuery !== this.query;
    this.clearPathButton.hidden=!/^path:.+/i.test(this.query.trim());
    if (changed) {
      this.rowPage=0; this.inspectorClosed=false; this.rowsEl.scrollTop=0;
      this.inspector.classList.remove('cfs-detail-open');
    }
    if (this.pageReview!==this.review) this.collapsedFolders=new Set();
    this.pageReview = this.review; this.pageGroup = this.group; this.pageQuery = this.query;
    if (this.restoreInspection) {
      const index=visibleSyncRows(this.review,this.group,this.query,this.selected).findIndex(row=>row.key===this.restoreInspection);
      if (index>=0) {
        this.rowPage=Math.floor(index/SYNC_REVIEW_PAGE_SIZE);
        this.inspectedKey=this.restoreInspection;
        this.inspector.addClass('cfs-detail-open');
      }
      this.restoreInspection=null;
    }
    const page = this.reviewPage = syncReviewPage(this.review, this.group, this.query, this.rowPage,this.selected);
    this.rowPage = page.index;
    this.rowsEl.empty();
    this.inspector.empty(); this.inspector.hidden = true; this.inspectButton = this.inspectSelection = null;
    this.inspectButtons=new Map();
    const branch = changeTree(this,page);
    if (this.group !== 'Recovery' && this.review.recovery?.rows.length) new Setting(this.rowsEl).setName(t('Connection and location changes found: {count}', { count: this.review.recovery.rows.length }))
      .addButton(button => button.setButtonText(t('Review connection changes')).setDisabled(this.busy).onClick(() => { this.group = 'Recovery'; this.userGroupChosen = true; this.renderRows(); }));
    if (this.recoveryResult) {
      this.rowsEl.createEl('p', { cls: 'cfs-field-hint', text: t('Last recovery: {updated} updated · Need attention {conflicts} · Uploads {uploads} · Imports {imports} · Connections needing review {connections}', {
        updated: this.recoveryResult.updated ?? 0, conflicts: this.review.rows.filter(row => row.group === 'Conflict').length,
        uploads: this.review.rows.filter(row => row.group === 'Outgoing').length, imports: this.review.rows.filter(row => row.group === 'Incoming').length, connections: this.review.rows.filter(row => row.group === 'Recovery').length,
      }), attr: { role: 'status' } });
    }
    if (this.incomingOnly) this.rowsEl.createEl('p', {cls:'cfs-field-hint', text:t('Download review: local edits are protected. Upload preparation and page ordering are skipped for unrelated notes.')});
    renderPageOrderReview(this, this.rowsEl);
    for (const [group, tab] of this.tabButtons ?? []) {
      tab.setAttribute("aria-selected", String(group === this.group));
      tab.tabIndex = group === this.group ? 0 : -1;
    }
    this.rowsEl.setAttribute("aria-label", t(this.groupLabels[this.group]));
    const tab=this.tabButtons.get(this.group);
    if (this.tabsEl.scrollWidth>this.tabsEl.clientWidth) {
      const activeTab=tab.getBoundingClientRect(),strip=this.tabsEl.getBoundingClientRect();
      if (activeTab.left<strip.left) this.tabsEl.scrollLeft+=activeTab.left-strip.left;
      else if (activeTab.right>strip.right) this.tabsEl.scrollLeft+=activeTab.right-strip.right;
    }
    const rows = page.rows;
    const displayed = new Set(rows);
    for (const move of folderMoveGroups(page.matching)) {
      if (!move.rows.some(row => displayed.has(row))) continue;
      new Setting(this.rowsEl).setName(t('{from} → {to} · {count} documents',
        {from:move.from,to:move.to,count:move.rows.length}))
        .addButton(button => button.setButtonText(t('Select these moves')).setDisabled(this.busy).onClick(() => {
          if (this.busy) return;
          for (const row of move.rows) this.selected.add(row.key);
          this.renderRows();
        }));
    }
    if (page.matching.length > SYNC_REVIEW_PAGE_SIZE) {
      const pager = this.rowsEl.createDiv({ cls: 'cfs-sync-pagination', attr: { role: 'group', 'aria-label': t('Document pages') } });
      new Setting(pager).setName(t('Showing {from}–{to} of {total}', { from: page.start + 1, to: page.start + rows.length, total: page.matching.length }))
        .addButton(button => button.setButtonText(t('Previous page')).setDisabled(this.busy || page.index === 0).onClick(() => {
          if (this.busy) return; this.rowPage--; this.renderRows(); this.rowsEl.scrollTop = 0; this.rowsEl.focus();
        }))
        .addButton(button => button.setButtonText(t('Next page')).setDisabled(this.busy || page.start + rows.length >= page.matching.length).onClick(() => {
          if (this.busy) return; this.rowPage++; this.renderRows(); this.rowsEl.scrollTop = 0; this.rowsEl.focus();
        }));
      const eligible = page.matching.filter(row => this.eligible(row));
      if (eligible.length) new Setting(pager).addButton(button => button
        .setButtonText(t('Select all matching changes ({count})', { count: eligible.length })).setDisabled(this.busy).onClick(() => {
          if (this.busy) return;
          for (const row of eligible) this.selected.add(row.key);
          this.renderRows();
        }));
    }
    if (!rows.length) this.rowsEl.createEl("p", { cls:'cfs-list-empty',text:t(this.group==='Selected' && !this.query ?
      'No items selected. Select changes in the other tabs to review them here.' :
      this.group==='Changes' && !this.query ? 'No changes to apply.' : "No documents match this view.") });
    // Folder grouping can bring non-adjacent results together on the same page.
    const entries=new Map();
    for (const row of rows) {
      renderChangeEntry(this,branch(row),row);
      entries.set(this.inspectButtons.get(row.key),row);
    }
    page.rows=Array.from(this.rowsEl.querySelectorAll('.cfs-inspect-button'),button=>entries.get(button));
    if (rows.length && !this.inspectorClosed) {
      const row=edge==='last'?page.rows.at(-1):page.rows.find(item=>item.key===this.inspectedKey)??page.rows[0];
      inspectChange(this,row);
    }
    if (!rows.length) this.inspector.classList.remove('cfs-detail-open');
    this.updateActions();
  }
  renderMermaidOptions(item, row) {
    const option = row.outgoing?.mermaid;
    if (!option) return;
    const { t } = this;
    const details = item.createEl("details", { cls: "cfs-note-mermaid" });
    details.createEl("summary", { text: t("Mermaid settings") });
    details.createEl("p", { cls: "cfs-field-hint", text: t("Effective mode: {mode}", {
      mode: t(option.mode === "image" ? "Local image and source" : "Source code only"),
    }) });
    if (!option.configurable) return;
    let draft = this.mermaidDrafts.get(row.path) ?? option.override;
    let saveButton;
    new Setting(details).setName(t("This note's Mermaid mode")).addDropdown(dropdown => {
      dropdown.selectEl.setAttribute("aria-label", t("Mermaid mode for {title}", { title: row.title }));
      dropdown.addOption("inherit", t("Inherit connection setting")).addOption("image", t("Local image and source"))
        .addOption("code", t("Source code only")).setValue(draft).setDisabled(this.busy).onChange(value => {
          draft = value; this.mermaidDrafts.set(row.path, value);
          saveButton?.setDisabled(this.busy || value === option.override);
        });
    }).addButton(button => {
      saveButton = button;
      button.setButtonText(t("Save Mermaid setting")).setDisabled(this.busy || draft === option.override)
        .onClick(() => this.saveMermaidMode(row, draft));
    });
  }
  async saveMermaidMode(row, mode) {
    if (this.busy || !this.opened || !this.review || !row.outgoing?.mermaid?.configurable) return;
    this.busy = true; this.cancelled = false; this.render();
    let started = false;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const sourceOnly = mode === "code" || mode === "inherit" && this.plugin.data.settings.mermaidMode === "code";
      if (sourceOnly && !await confirmSyncTask(this, this.t("Use source-only Mermaid"),
        this.t("This note will publish Mermaid code without images. Existing attachments stay in Confluence. Continue?"),
        this.t("Use source code only"))) return;
      this.guard();
      started = true;
      await this.plugin.configureNoteMermaid(row.path, mode, this.connectionContext, sourceOnly, () => this.guard(), row.id);
      this.connectionContext = connectionContext(this.plugin);
      this.review = null; this.selected.clear(); this.mermaidDrafts.clear();
      this.status = this.t("Mermaid setting saved. Check changes again before publishing.");
    } catch (error) {
      if (started) this.connectionContext = connectionContext(this.plugin);
      this.review = null; this.selected.clear(); this.mermaidDrafts.clear();
      this.status = localizedError(error, this.plugin.language);
    } finally { this.busy = false; if (this.opened) this.render(); }
  }
  updateActions() {
    if (this.taskOwned) updateSelectionStatus(this.plugin);
    updateInspectSelection(this);
    for (const update of this.branchControls ?? []) update();
    const incoming = this.selectedRows("Incoming").length, outgoing = this.selectedRows("Outgoing").length;
    this.incomingButton.setButtonText(this.t(this.selectedRows("Incoming").some(row => row.kind === "folder") ? "Import selected items ({count})" : "Import selected ({count})", { count: incoming })).setDisabled(this.busy || !incoming);
    this.outgoingButton.setButtonText(this.t("Upload selected ({count})", { count: outgoing })).setDisabled(this.busy || !outgoing);
    this.recoveryButton?.setButtonText(this.t('Review connection changes ({count})', { count: this.selectedRows('Recovery').length })).setDisabled(this.busy || !this.selectedRows('Recovery').length);
    const primary = ["Incoming", "Outgoing"].includes(this.group) ? this.group :
      Boolean(incoming) !== Boolean(outgoing) ? incoming ? "Incoming" : "Outgoing" : null;
    this.incomingButton.buttonEl?.classList.toggle("mod-cta", primary === "Incoming");
    this.outgoingButton.buttonEl?.classList.toggle("mod-cta", primary === "Outgoing");
    if (this.outgoingButton.buttonEl) this.outgoingButton.buttonEl.title = outgoing ? "" : this.t("Select documents in To upload first.");
    const visibleRows = this.reviewPage.rows;
    const available = visibleRows.filter(row => this.eligible(row)).length;
    this.selectVisibleButton?.setDisabled(this.busy || !available);
    if (this.eligibilityEl) {
      const page = this.reviewPage;
      this.eligibilityEl.textContent = this.t("Available in this list: {count}", {count:available}) +
        (page.matching.length > SYNC_REVIEW_PAGE_SIZE ? ' · ' + this.t('Showing {from}–{to} of {total}', {from:page.start+1,to:page.start+page.rows.length,total:page.matching.length}) : '');
    }
    const visible = new Set(visibleRows);
    const selectedTab=this.tabButtons.get('Selected');
    selectedTab.querySelector('.cfs-tab-count').textContent=String(this.selected.size);
    this.recoveryButton?.buttonEl?.classList.toggle('mod-cta',this.group==='Recovery' && !this.recoveryButton.buttonEl.disabled);
    const hidden = this.review.rows.filter(row => this.selected.has(row.key) && !visible.has(row)).length;
    this.selectionEl.textContent = this.t("Selected: {count} · outside this page: {hidden}", { count: this.selected.size, hidden });
  }
  async load(incomingOnly,fullContent=false,inspectAfterLoad=null) {
    if (this.busy || !this.opened) return;
    this.latestResult=null; this.inspectedKey=null; this.restoreInspection=null;
    if(this.group==='Selected') { this.group='Changes'; this.userGroupChosen=false; this.initialGroupChosen=false; }
    if (incomingOnly === undefined) incomingOnly = this.connectionContext !== connectionContext(this.plugin) ?
      syncReviewMode(this.plugin) : this.incomingOnly ?? false;
    this.incomingOnly = this.plugin.data.settings.downloadOnly === true || incomingOnly === true;
    (this.plugin.syncReviewModes ??= new Map()).set(syncReviewModeKey(this.plugin), this.incomingOnly);
    if (this.workspaceView && this.connectionContext !== connectionContext(this.plugin)) {
      this.connectionContext = connectionContext(this.plugin);
      this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.requestedImportIds = null;
    }
    resetContentBackupChoice(this); this.busy = true; this.cancelled = false; this.review = null; this.selected.clear(); this.mermaidDrafts.clear(); this.orderSelection?.clear();
    startReviewProgress(this); this.pausable=Boolean(this.taskOwned); this.status = ""; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      await this.plugin.rememberSyncReviewMode?.(this.incomingOnly, () => this.guard());
      const review = await this.plugin.withConnection(({ client, profile }) => prepareSyncChanges(this.app, client, profile, () => syncReadBoundary(this),
        event => { this.scanProgress?.report(event); updateReviewProgress(this); }, { choices: this.recoveryChoices, localChoices: this.localRecoveryChoices, incomingOnly: this.incomingOnly, quick: !fullContent }), {
          syncRecovery: true, pageOrder: true, readOnly: true, ephemeralProfile: true, check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); },
        });
      await syncReadBoundary(this);
      const counts=syncReviewCounts(review);
      if (!review.pageOrder?.pending) await rememberSyncCheck(this.plugin,counts,this.incomingOnly,()=>this.guard());
      this.guard(); this.review = review; this.status = "";
      if (inspectAfterLoad && review.rows.some(row=>row.group==='Recovery' && row.key===inspectAfterLoad))
        this.restoreInspection=inspectAfterLoad;
      reviewExplorer(this.plugin,review.rows);
      const count=group=>counts[group]??0;
      setSyncSummary(this.plugin,this.t('↓ {incoming} · ↑ {outgoing} · Review {attention}',
        {incoming:count('Incoming'),outgoing:this.incomingOnly?'–':count('Outgoing'),attention:count('Conflict')+count('Recovery')+(review.pageOrder?.pending?1:0)}));
      if (this.requestedImportIds) {
        this.group = 'Incoming'; this.initialGroupChosen = true;
        for (const row of review.rows) if (row.group === 'Incoming' && this.requestedImportIds.has(row.id)) this.selected.add(row.key);
        this.requestedImportIds = null;
      }
      if (!this.initialGroupChosen && !this.userGroupChosen) { this.group = initialSyncGroup(review);
        this.initialGroupChosen = true; }
      else if (!this.userGroupChosen && this.group !== 'All' && !this.query && !count(this.group) && folderMoveGroups(review.rows).length)
        this.group = 'Outgoing';
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  applyRecovery() { return applySyncRecoveryFromModal(this); }
  resumeRecovery() { return applySyncRecoveryFromModal(this, true); }
  async applyDirection(direction) {
    if (this.busy || !this.opened || !this.review || !["Incoming", "Outgoing"].includes(direction)) return;
    const rows = this.selectedRows(direction);
    if (!rows.length) return;
    const review = this.review;
    this.busy = true; this.cancelled = false; this.render();
    let started = false, completed = 0, orderResult = null;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const incoming = direction === "Incoming", policy = incoming ? reviewedContentBackup(this) : contentBackupPolicy();
      const title = this.t(incoming ? rows.some(row => row.kind === "folder") ? "Import selected items ({count})" : "Import selected ({count})" : "Upload selected ({count})", { count: rows.length });
      const message = incoming ? "Import reviewed documents and folders into this PC folder? Unrelated files are kept." :
        "Publish {count} selected notes to {destination}?";
      const restoreCount = incoming ? workingRestorationCount(rows) : 0;
      const confirmation = this.t(message, { count: rows.length, destination: review.publication.destination }) + (!incoming && this.orderAfterUpload !== false && review.pageOrder?.plans.some(plan => !plan.reason && plan.notes.some(note => rows.some(row => row.path === note.path))) ? "\n" + this.t("Reviewed numbered page orders for these uploads will also be applied.") : "") + (incoming ? "\n" + contentBackupConfirmation(this, policy) : "") +
        (restoreCount ? "\n\n" + this.t("Recreate {count} missing local notes at their original paths using the latest reviewed Confluence content and links.", { count: restoreCount }) : "");
      const paths = rows.map(row=>changePath(row)||row.title);
      if (!await confirmSyncTask(this, title, confirmation + (incoming ? '' : folderMoveSummary(rows,this.t)) +
          '\n\n' + paths.join('\n'), this.t("Apply changes"))) return;
      this.guard();
      started = true; startReviewProgress(this); this.render();
      const progress = async (done, total) => {
        completed = done; this.status = this.t("Syncing {done}/{total}", { done, total });
        if (this.opened && !this.backgrounded && this.statusEl) { this.statusEl.hidden = false; this.statusEl.textContent = this.status; }
        updateSyncTaskStatus(this.plugin);
        if (incoming) await syncDocumentBoundary(this,done,total);
      };
      const count = await this.plugin.operation(incoming ? "Import selected changes" : "Upload selected changes", async ({ client, profile, save }) => {
        if (publicationTarget(client.config) !== review.target || (client.config.connectionContext ?? null) !== review.context) throw new SyncError(CONNECTION_STALE);
        return applySyncChanges(this.app, client, profile, save, review, direction, rows.map(row => row.key),
          receipt => this.plugin.recordBackup(receipt), {
            orderAfterUpload: this.orderAfterUpload !== false, orderResult: result => { orderResult = result; },
            backupOptions: policy, check: () => this.guard(), progress, stage: event => { this.scanProgress?.report(event); updateReviewProgress(this); },
          });
      }, { reviewedUpload: !incoming, check: () => this.guard(),
        reviewBookmark:reviewBookmark(this.plugin,direction,rows.map(row=>({key:row.key,proof:incoming?row.incoming?.fingerprint:row.outgoing?.fingerprint}))),
        onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } });
      this.guard();
      this.review = null; this.selected.clear();
      this.status = this.t(incoming ? rows.some(row => row.kind === "folder") ? "Imported {count} items. Check changes again to refresh the list." : "Imported {count} documents. Check changes again to refresh the list." :
        "Handled {count} upload selections. Check changes again to refresh the list.", { count: incoming ? count : rows.length });
      if (orderResult) this.status += " " + this.t("Page order verified: {folders} folders, {moves} moves.", { folders: orderResult.ordered, moves: orderResult.moved }) + (orderResult.deferred ? " " + this.t("Some orders need the remaining document uploads. Check changes again.") : "");
      if (!incoming && folderMoveGroups(rows).length) this.status += ' ' + this.t('Previous folder kept in Confluence. Review cleanup separately after moving documents.');
    } catch (error) {
      this.status = (started ? this.t("Completed {count}; check changes again before retrying.", { count: completed }) + " " : "") + localizedError(error, this.plugin.language);
      this.review = null; this.selected.clear();
    } finally { stopReviewProgress(this); this.busy = false; if (!this.review) resetContentBackupChoice(this); if (this.opened) this.render(); }
  }
}
