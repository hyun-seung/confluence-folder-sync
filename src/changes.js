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
      row.blocker = 'ambiguous-links';
      row.reason = "The document has ambiguous page links. Review its connection before syncing.";
    } else if (input && output && (output.version != null && input.version !== output.version || output.parent != null && input.parent !== output.parent)) {
      row.blocker = 'review-changed';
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
      if (output?.status === "Conflict" && !(input.htmlDownload && output.htmlIssue==='download') && !(input.status === "Resume download" && output.blocker === "working-import") &&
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
  return (config.downloadHtml===true?'html:':'')+(config.downloadOnly===true?'download:':'standard:')+pathSettingsProof(config)+(config.folderRules?.length?JSON.stringify(config.folderRules):'');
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
    // Preserve all title and hierarchy reservations. Narrow expensive content checks only.
    if (options.reviewPath && options.reviewPath!==client.config.source) {
      const path=options.reviewPath;
      if (!pathIn(syncPathFold(path),syncPathFold(client.config.source)) || vaultPath(path)!==normalized(path)) throw new SyncError(CONNECTION_STALE);
      // The explorer folder scopes discovery, never expands an approved selection.
      if (!options.selectedPaths) {
        const ids=new Set();
        for (const [key,entry] of Object.entries(profile.pages)) {
          if (key.startsWith('file:') && teamInPath({path:key.slice(5),outgoing:{renamedFrom:entry.renamedFrom??entry.structureMove?.from}},path)) ids.add(entry.id);
        }
        options={...options,recheckIds:ids};
      }
    }
    // Only an explicit access retry may omit previously unchanged notes.
    // Never copy old rows into the new review or treat it as a full check.
    const accessSkip = !options.reviewPath && options.quick !== false && options.accessSkip;
    const incoming = await reviewWorkingFolder(app, reads, profile, false, {
      prefetchAttachments: true, partial: options.incomingOnly === true, quick: options.quick !== false,
      accessSkip, verifyIds:options.verifyIds, retryIds:options.incomingOnly && client.config.downloadOnly ? options.retryIds : null,
      recheckIds:options.recheckIds, reviewPath:options.reviewPath, selectionOnly:!!options.selectedPaths });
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
    const accessSkipped=accessSkip?.size && incoming.deferredContent?.size ? incoming.deferredContent : null;
    const localScope=options.incomingOnly ? null : accessSkipped ?
      path=>!accessSkipped.has(profile.pages['file:'+path]?.id) :
      options.recheckIds && (options.reviewPath || options.selectedPaths) ? path=>{
      const entry=profile.pages['file:'+path];
      return options.recheckIds.has(entry?.id) || (options.selectedPaths ? options.selectedPaths.has(path) :
        teamInPath({path},options.reviewPath));
    } : null;
    const tree = root && !idle ? await preparedNotes(app, client.config, () => client.check?.(), downloadPaths, profile, undefined, event => reportReview(client, event),localScope) : { notes: [], folders: [], exclusionKey: syncExclusionKey(client.config) };
    await client.check();
    const catalog = options.incomingOnly && (idle || client.config.downloadOnly === true || usesCurrentFolderTitles(profile)) ?
      null : await reads.catalog();
    const publication = !catalog ?
      { target: incoming.target, connectionContext: incoming.context, exclusionKey: incoming.exclusionKey, rows: [] } :
      await prepareSyncPublication(app, reads, profile, tree, catalog, incoming.deferredContent);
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
      for (const row of merged.rows) if (!row.blocker && row.incoming?.publishPending && profile.pages['file:' + row.path]?.renamedFrom)
        row.reason = titleOnly ? TITLE_ONLY_WARNING : client.config.downloadOnly ?
          'A local move is pending. This download-only connection cannot upload it.' :
          'A local move is pending. Use Check changes to review the upload.';
    }
    if (canRecover) {
      merged.recovery = downloadRecovery ?? await prepareSyncRecovery(app, reads, profile, options);
      attachSyncRecoveryRows(merged, localInputs);
    }
    if (options.incomingOnly) {
      restrictToDownloads(merged);
    } else if (options.recheckIds || accessSkipped) {
      merged.pageOrder = {plans:[]};
    } else if (usesCurrentFolderTitles(profile)) {
      merged.aliasLinks = await reviewAliasLinks(app,reads,profile);
      merged.pageOrder = {plans:[]};
    } else merged.pageOrder = await preparePageOrder(app, reads, profile, tree, publication, catalog);
    if (settingsProof!==syncExecutionSettings(client.config)) throw new SyncError(CONNECTION_STALE);
    if (options.reviewPath && options.reviewPath!==client.config.source) {
      merged.reviewPath=options.reviewPath;
      merged.publication.scoped=true;
      merged.rows=merged.rows.filter(row=>teamInPath(row,options.reviewPath));
    }
    if (client.config.folderRules?.length) for(const row of merged.rows) {
      if ((row.group==='Outgoing' || row.group==='Conflict' && !row.incoming && !row.id && titleBlocker(row)) &&
          [row.path,row.outgoing?.renamedFrom,row.outgoing?.from,profile.pages['file:'+row.path]?.renamedFrom].some(path=>teamRestricted(client.config,path,'pull'))) {
        row.group='Conflict';row.blocker='pull-only';row.reason=TEAM_PROTECTED;
      }
    }
    if (accessSkipped) {
      merged.accessSkipped=accessSkipped;
      merged.publication.scoped=true;
    }
    if (!options.incomingOnly) indexDuplicateTitles(merged,tree,profile,catalog);
    merged.settingsProof=settingsProof;
    return merged;
  } finally { client.check = previous; client.reviewProgress = previousProgress; }
}

// Search only the loaded comparison. Cache normalized labels by row, never
// document bodies, credentials, or search terms. A changed path invalidates it.
const syncSearchLabels = new WeakMap();
const reviewRecoveryReports = new WeakMap();
function syncSearchText(row) {
  const raw=[row.title,row.path,row.outgoing?.renamedFrom,row.recovery?.from,
    row.recovery?.to,row.incoming?.proposedPath].join('\n');
  let entry=syncSearchLabels.get(row);
  if (entry?.raw!==raw) {
    entry={raw,text:normalized(raw).toLowerCase()};
    syncSearchLabels.set(row,entry);
  }
  return entry.text;
}

function reviewUrlId(review,search) {
  try {
    const url=new URL(search);
    if (url.protocol!=='https:' || url.username || url.password || url.origin!==mappingProfileKey(review.target)?.[0]) return null;
    const ids=url.searchParams.getAll('pageId');
    if (url.pathname==='/wiki/pages/viewpage.action')
      return ids.length===1 && /^\d+$/.test(ids[0]) ? ids[0] : null;
    const id=/^\/wiki\/spaces\/[\w~-]+\/(?:pages|folder)\/(\d+)(?:\/[^/]*)?\/?$/.exec(url.pathname)?.[1];
    return id && (!ids.length || ids.length===1 && ids[0]===id) ? id : null;
  } catch { return null; }
}

function filterSyncRows(review,query,kind) {
  const rows=searchSyncRows(review,query);
  if (!kind) return rows;
  return rows.filter(row=>changeKind(row)[1]===kind);
}

function searchSyncRows(review,query) {
  const input=normalized(query??'').trim();
  if (!input) return review.rows;
  const search=input.toLowerCase();
  if (search.startsWith('path:') && search.length>5) {
    const path=search.slice(5);
    return review.rows.filter(row=>[row.path,row.outgoing?.renamedFrom,row.recovery?.from,row.recovery?.to,row.incoming?.proposedPath].some(value=>
      value && pathIn(normalized(value).toLowerCase(),path)));
  }
  const isUrl=/^https?:\/\//i.test(input);
  const id=isUrl ? reviewUrlId(review,input) : /^(?:id:\s*)?(\d+)$/.exec(search)?.[1];
  if (isUrl && !id) return [];
  const exact=isUrl || (id && search.startsWith('id:'));
  return review.rows.filter(row=>
    (id && [row.id,row.recovery?.oldId,row.recovery?.id].some(value=>String(value)===id)) ||
    (!exact && syncSearchText(row).includes(search)));
}

function localEditOnly(row) {
  return row.incoming?.status==='Local changes' && !row.blocker && !row.incoming.blocker &&
    !row.incoming.interrupted && !row.incoming.publishPending && !row.recovery &&
    !row.outgoing?.blocker && row.outgoing?.status!=='Conflict';
}

// A partial local tree cannot authorize uploads. Keep more specific
// connection and version errors even when the local note was edited.
function restrictToDownloads(review) {
  review.mode = 'incoming';
  review.pageOrder = { plans: [] };
  for (const row of review.rows) {
    const outgoing = row.group === 'Outgoing';
    if (!outgoing && row.incoming?.status !== 'Local changes') continue;
    row.group = 'Conflict';
    if (outgoing || localEditOnly(row))
      row.reason = 'Local changes are kept. Use the full changes review to upload them.';
  }
}

// UI categories never grant write access. Keep the original group for
// execution, interruption journals and final revalidation.
function bulkSyncEligible(modal,row) {
  return modal.eligible(row) && syncDisplayGroup(row)!=='Diagrams';
}
function syncDisplayGroup(row) {
  if (row.group==='Outgoing' && row.outgoing?.diagramReview) return 'Diagrams';
  if (row.group!=='Conflict') return row.group;
  const blocker=row.blocker??row.incoming?.blocker;
  if (blocker==='unavailable') return 'Unavailable';
  if (blocker==='both-changed') return 'Both';
  if (localEditOnly(row)) return 'Kept';
  return 'Conflict';
}
function syncDisplayCounts(rows) {
  const counts=syncReviewCounts({rows});
  for (const row of rows) {
    const key=syncDisplayGroup(row);
    if (key!==row.group) {counts[row.group]--;counts[key]=(counts[key]??0)+1;}
  }
  return counts;
}
function syncSummaryCounts(review) {
  const counts=syncDisplayCounts(review.rows);
  counts.Conflict+=(counts.Both??0)+(counts.Unavailable??0);
  return counts;
}
function syncRowsInGroup(rows,group,selected,review) {
  if (group==='Recheck') return rows.filter(row=>review.recheckKeys?.has(row.key));
  return rows.filter(row=>group==='All' || (group==='Selected' ? selected?.has(row.key) :
    group==='Changes' ? row.group!=='Unchanged' && syncDisplayGroup(row)!=='Diagrams' : syncDisplayGroup(row)===group));
}

function visibleSyncRows(review,group,query,selected) {
  return syncRowsInGroup(searchSyncRows(review,query),group,selected,review);
}

const SYNC_REVIEW_PAGE_SIZE = 50;
function syncReviewPage(review, group, query, page = 0, selected, kind) {
  const results=filterSyncRows(review,query,kind);
  const matching=syncRowsInGroup(results,group,selected,review);
  const counts=syncDisplayCounts(results);
  if (review.recheckKeys) counts.Recheck=results.filter(row=>review.recheckKeys.has(row.key)).length;
  counts.All=results.length;
  counts.Changes=results.length-counts.Unchanged-(counts.Diagrams??0);
  // Opening Selected always clears the search to expose the full transfer scope.
  counts.Selected=selected?.size??0;
  const index = Math.max(0, Math.min(Number.isInteger(page) ? page : 0, Math.ceil(matching.length / SYNC_REVIEW_PAGE_SIZE) - 1));
  const start = index * SYNC_REVIEW_PAGE_SIZE;
  return { counts, matching, index, start, rows: matching.slice(start, start + SYNC_REVIEW_PAGE_SIZE) };
}

function syncRowRevision(row) {
  return JSON.stringify([row.group,row.kind??'page',row.id,row.path,row.localInputState,
    row.incoming?.fingerprint??null,row.outgoing?.fingerprint??null]);
}
function remainingSelections(review,selected,direction) {
  const wanted=direction==='Incoming'?'Outgoing':direction==='Outgoing'?'Incoming':null;
  const proofs=new Map(), hints=new Map();
  for (const [key,row] of uniqueSyncRows(review.rows.filter(row=>selected.has(row.key)))) {
    if (!row || wanted && row.group!==wanted) continue;
    hints.set(key,{path:row.path,group:row.group,version:row.incoming?.version,inputHash:row.outgoing?.inputHash});
    if (!['Incoming','Outgoing'].includes(row.group)) continue;
    const proof=row.group==='Incoming'?row.incoming?.fingerprint:row.outgoing?.fingerprint;
    if (typeof proof==='string' && proof) proofs.set(key,syncRowRevision(row));
  }
  return {proofs,hints,target:review.target,context:review.context,mode:review.mode,path:review.reviewPath,
    settings:review.settingsProof,excluded:review.exclusionKey};
}
function selectionHolds(saved,review,selected,t) {
  const reasons=new Map(), missing=[];
  if (!saved?.hints?.size) return {reasons,missing};
  const current=uniqueSyncRows(review.rows);
  for (const [key,old] of saved.hints) {
    if (selected.has(key)) continue;
    const row=current.get(key);
    if (!row) { missing.push(old.path || key); continue; }
    const version=row.incoming?.version;
    reasons.set(key,row.group==='Unchanged'?t('Already up to date. No action needed.'):
      row.path!==old.path?t('Location changed from {path}. Review the new location.',{path:old.path}):
      Number.isSafeInteger(old.version) && Number.isSafeInteger(version) && version!==old.version?
        t('Version changed from v{before} to v{after}. Compare again.',{before:old.version,after:version}):
      old.inputHash && row.outgoing?.inputHash && old.inputHash!==row.outgoing.inputHash?
        t('PC content or attachments changed. Compare again.'):
      row.group!==old.group?t('Sync action changed. Review the new action.'):
        t('The previous selection could not be verified. Review the note and its connection.'));
  }
  return {reasons,missing};
}
function verifiedSelections(saved,review) {
  if (!saved || !review?.target || saved.target!==review.target || saved.context!==review.context ||
      saved.path!==review.reviewPath || saved.settings!==review.settingsProof || saved.mode!==review.mode || saved.excluded!==review.exclusionKey ||
      !saved.proofs.size || review.pageOrder?.pending) return [];
  const fresh=uniqueSyncRows(review.rows.filter(row=>saved.proofs.has(row.key))), keys=[];
  for (const [key,revision] of saved.proofs) {
    const row=fresh.get(key);
    if (row && revision===syncRowRevision(row)) keys.push(key);
  }
  return keys;
}

// Raised only by the pre-write comparison. Never retry a writer or treat a
// failure after a PUT as an invitation to start another operation.
class SelectionChanged extends Error {
  constructor(keys,prior,row) {
    super('The page changed during review. Check changes again.');
    this.keys=keys;
    if (row && prior.key==='page:'+prior.id && prior.id===row.id && prior.path===row.path &&
        Number.isSafeInteger(prior.incoming?.version) && Number.isSafeInteger(row.incoming?.version) &&
        row.incoming.version>prior.incoming.version) {
      this.before=prior.incoming.version;
      this.after=row.incoming.version;
    }
  }
}

function selectionRecheck(review,selected,message,changed=[]) {
  const wanted=new Set([...selected,...changed]);
  const saved=remainingSelections(review,wanted,null);
  for (const key of changed) saved.proofs.delete(key);
  const ids=new Set(review.rows.filter(row=>wanted.has(row.key)).map(row=>row.id).filter(Boolean));
  return {saved,other:wanted.size,ids,message,wanted};
}

function checkedSyncSelection(review, current, direction, keys) {
  if ((current.mode ?? 'both') !== (review.mode ?? 'both')) throw new SyncError('The review mode changed. Check changes again.');
  if (current.target !== review.target || current.context !== review.context || current.settingsProof!==review.settingsProof ||
      (current.exclusionKey ?? "") !== (review.exclusionKey ?? "")) throw new SyncError(CONNECTION_STALE);
  if (!["Incoming", "Outgoing"].includes(direction) || !keys.length) throw new Error("Select at least one eligible note.");
  const revision = syncRowRevision;
  const priorRows = uniqueSyncRows(review.rows), currentRows = uniqueSyncRows(current.rows);
  const changed=[], rows=[];
  for (const key of new Set(keys)) {
    const prior=priorRows.get(key),row=currentRows.get(key);
    if (prior?.group!==direction) throw new Error("The page changed during review. Check changes again.");
    if (row?.group!==direction || revision(row)!==revision(prior)) changed.push(key);
    else rows.push(row);
  }
  if (changed.length) throw new SelectionChanged(changed,priorRows.get(changed[0]),currentRows.get(changed[0]));
  return rows;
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
  if (direction==='Outgoing' && pageOnly && !review.publication?.selectedFoldersOnly) {
    const selected=uniqueSyncRows(review.rows);
    const ordered=new Set(control.orderAfterUpload===false?[]:review.pageOrder?.plans.flatMap(plan=>plan.reason?[]:plan.notes.map(note=>note.path)));
    narrow=keys.every(key=>{
      const row=selected.get(key),output=row?.outgoing;
      return row?.group==='Outgoing' && !ordered.has(row.path) && output?.status==='Changed' && !output.move &&
        !output.renamedFrom && !output.recovery && !output.dependencies?.length;
    });
  }
  const recheckIds=narrow?new Set(keys.map(key=>key.slice(5))):null;
  const selectedPaths=narrow && !latest && Array.isArray(review.rows) ?
    new Set(review.rows.filter(row=>recheckIds.has(row.id)).map(row=>row.path)) : null;
  const current=latest && control.immediate===true && !moving ? review :
    await prepareSyncChanges(app,client,profile,check,control.stage,{incomingOnly:review.mode==='incoming',recheckIds,selectedPaths,reviewPath:review.reviewPath});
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
  const previous=client.reviewProgress;
  if (control.stage) client.reviewProgress=control.stage;
  try {
    return await applyWorkingFolder(app,client,profile,save,current.incoming,selected,recordBackup,
      control.check,control.progress,policy,{verifyLocalInputs,failures:control.failures,counts:control.counts});
  } finally {client.reviewProgress=previous;}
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
  const groups = new Set(review.rows.map(syncDisplayGroup));
  if (groups.has("Incoming") !== groups.has("Outgoing")) return groups.has("Incoming") ? "Incoming" : "Outgoing";
  if (!groups.has("Incoming") && !groups.has("Outgoing"))
    for (const key of ['Both','Conflict','Unavailable','Kept','Diagrams']) if (groups.has(key)) return key;
  return "Changes";
}

class SyncChangesModal extends WorkingFolderModal {
  constructor(plugin, options = {}) { super(plugin); this.taskKind = "changes"; this.group = "All"; this.query = ""; this.mermaidDrafts = new Map(); this.requestedImportIds = options.importIds ? new Set(options.importIds) : null; this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.incomingOnly = syncReviewMode(plugin); }
  onOpen() { resetContentBackupChoice(this); this.opened = true; this.cancelled = false; if (!this.plugin.data.folderRebuild && !requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass("cfs-changes"); this.modalEl.addClass("cfs-changes-modal"); this.render(); }
  onClose() {
    if (this.transferringToView) return;
    this.cancelled = true; stopReviewProgress(this); this.review = null; this.pageReview = null;
    this.resolutionDrafts?.clear(); this.clearedSelection=this.retrySelection=null; this.releaseTree(); this.selected.clear(); this.mermaidDrafts.clear(); super.onClose();
  }
  releaseTree() {
    if (this.resolutionSelection?.review!==this.review) this.resolutionSelection=null;
    this.canReviewUploads=false;
    this.quietSummary?.parentElement?.classList.remove('cfs-clean');
    this.quietSummary=null;
    this.kindSelect=this.foldButton=null;
    this.navObserver?.disconnect();
    this.navObserver = this.checkStamp = null;
    this.inspector = this.inspectButton = this.rowsEl = null;
    this.clearSelectionButton = this.reviewSelectionButton = this.allMatchingButton = this.matchingEligible = null;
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
    if (this.clearedSelection?.review!==this.review) this.clearedSelection=null;
    if (this.retrySelection && (this.review || this.retrySelection.scope!==explorerScope(this.plugin))) this.retrySelection=null;
    contentEl.empty();
    const ready = !this.plugin.data.folderRebuild && (!this.workspaceView || connectionReadiness(this.plugin).ready);
    if (ready) renderSyncHeader(this);
    else contentEl.createEl("h2", { text: t("Sync changes") });
    if (this.workspaceView && this.connectionContext !== connectionContext(this.plugin)) {
      this.query = ""; this.inspectedKey = null; this.recoveryResult=null; this.clearedSelection=null;
      this.review = null; this.selected.clear(); this.mermaidDrafts.clear(); this.orderSelection?.clear();
      this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.requestedImportIds = null;
      this.keepFolderBackup = false; this.downloadRemaining = [];
      this.incomingOnly = syncReviewMode(this.plugin);
      resetContentBackupChoice(this);
      this.status = t('The connection changed. Check changes again in this tab.');
    }
    renderSyncTaskControls(this, contentEl, !ready);
    if (this.plugin.data.folderRebuild) return renderDownloadControls(this);
    if (!ready) {
      renderConnectFirst(contentEl, this.plugin, () => openConnectionSetup(this.plugin, () => { if (this.opened) this.render(); }));
      return;
    }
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
      void renderTeamResume(this,contentEl);
    }
    if (profile?.localPathOperation) {
      renderLocalPathEntries(contentEl,this.plugin,this.busy,()=>{this.checkConnection();this.close();});
      if (showDownloads) renderDownloadControls(this,{resetOnly:true});
      return;
    }
    if (this.plugin.data.settings.downloadOnly && showDownloads && !pendingReload) {
      renderDownloadControls(this);
      renderSyncTools(this,{showDownloads,pendingReload,titleOnly});
      return;
    }
    renderSyncActions(this,showDownloads && !pendingReload && !profile?.pageOrder);
    if (pendingReload) new Setting(contentEl).setName(t('Reload from Confluence'))
      .addButton(button=>button.setButtonText(t('Continue folder reload')).setDisabled(this.busy).onClick(()=>{
        try { activateRemoteConnection(this.plugin,this); this.close(); new ReloadConfluenceModal(this.plugin).open(); }
        catch (error) { this.status=localizedError(error,this.plugin.language); this.render(); }
      }));
    renderSyncTools(this,{showDownloads,pendingReload,titleOnly});
    if (this.busy && !this.taskOwned) new Setting(contentEl).addButton(button => button.setButtonText(t("Cancel"))
      .onClick(() => { this.cancelled = true; this.status = t("Stopping reads; waiting for any active write…"); this.render(); }));
    this.statusEl = contentEl.createEl("p", { cls: "cfs-sync-status", text: this.status ?? "", attr: { role: "status", "aria-live": "polite" } });
    this.statusEl.hidden = !this.status || Boolean(this.review) && this.latestResult?.review===this.review &&
      this.latestResult.status===this.status;
    if(this.accessFailure?.context===connectionContext(this.plugin)) renderAccessHelp(this,contentEl,this.accessFailure);
    const retry=this.retrySelection;
    if (!this.review && !this.busy && retry) new Setting(contentEl)
      .setDesc(t('Recheck the previous selection. Completed items are skipped. Changes need fresh confirmation.'))
      .addButton(button=>button.setButtonText(t('Retry selection check')).onClick(()=>this.retryCheck(retry)));
    else if (!this.review && this.status && !this.busy && !interruptedReview(this.plugin)) new Setting(contentEl)
      .addButton(button => button.setButtonText(t('Review remaining changes')).onClick(() => this.load()));
    mountReviewProgress(this, contentEl);
    renderResolutionUndo(this,contentEl);
    renderResolutionProgress(this,contentEl);
    if (showDownloads && !pendingReload && !profile?.pageOrder) renderPreviousPCFolders(this,contentEl,profile);
    if (!this.review) { this.pageReview = null; return; }
    if (this.review.pageOrder?.pending) { renderPageOrderReview(this, contentEl); return; }
    if (this.review.recovery) renderPCCleanup(this,contentEl,this.review.rows.map(row=>missingItem(row.recovery)).filter(Boolean),this.review.recovery);
    contentEl.createEl('p', { cls: 'cfs-field-hint', text: t('Documents: {notes} · Folders: {folders}', { notes: this.review.rows.filter(row => row.kind !== 'folder').length, folders: this.review.rows.filter(row => row.kind === 'folder').length }) });
    if (this.review.aliasLinks) renderAliasLinks(this,contentEl,this.review.aliasLinks,t);
    const titleIssue=this.review.rows.find(row=>row.group==='Conflict' && !row.id && !row.incoming && duplicateNotes.has(row));
    const showNameIssue=this.review.publication?.nameIssue && !this.review.recovery?.rows.length;
    const focus=titleIssue || showNameIssue && this.review.rows.find(row=>row.blocker==='occupied-local-path' && titleBlocker(row));
    if (focus) {
      const banner=contentEl.createDiv({cls:'cfs-name-alert',attr:{role:'alert'}});
      const label=titleIssue?'Review duplicate titles ({count})':'Review saved document links';
      banner.createSpan({text:t(attentionStep(focus)[0])+' · '+(titleIssue?focus.outgoing.title:focus.path)+' '});
      attentionButton(this,banner,label,()=>{
        this.query=this.kindFilter='';this.searchInput?.setValue('');
        this.restoreInspection=focus.key;this.showGroup(syncDisplayGroup(focus));
      },{count:duplicateNotes.get(focus)?.peers.length});
    } else if (showNameIssue) {
      contentEl.createEl('p',{cls:'cfs-name-alert',text:this.review.publication.nameIssue,attr:{role:'alert'}});
    }
    this.tabsEl = contentEl.createDiv({ cls: "cfs-sync-tabs", attr: { role: "tablist", "aria-label": t("Sync direction") } });
    this.tabButtons = new Map();
    const labels = this.groupLabels = { Changes:"Changed items", Recheck:"Review again", Selected:"Selected items", Recovery: "Connections and locations", Incoming: this.review.rows.some(row => row.kind === "folder" && row.group === "Incoming") ? "To import items" : "To import", Outgoing: "To upload", Diagrams:"Review diagrams", Kept:'PC edits kept', Both:'Both edited', Unavailable:'Could not check', Conflict: "Needs attention", All: "All", Unchanged: "Unchanged" };
    if (this.review!==this.pageReview && !this.restoreResolutionFilter) this.kindFilter='';
    this.restoreResolutionFilter=false;
    const display=syncDisplayCounts(this.review.rows);
    const groups = ["Changes","Selected",...(this.review.recheckKeys?.size?["Recheck"]:[]),...(display.Recovery?["Recovery"]:[]),"Incoming","Outgoing",
      ...['Diagrams','Kept','Both','Unavailable'].filter(key=>display[key]),"Conflict","All","Unchanged"];
    if (!groups.includes(this.group)) this.group=initialSyncGroup(this.review);
    for (const group of groups) {
      const tab = this.tabsEl.createEl("button", { cls: "cfs-sync-tab", attr: { type: "button", role: "tab", "data-group": group } });
      tab.createSpan({ text: t(labels[group]) });
      tab.createSpan({ cls: "cfs-tab-count" });
      tab.disabled = Boolean(this.busy);
      tab.addEventListener("click", () => this.showGroup(group));
      tab.addEventListener("keydown", event => {
        if (event.altKey || event.metaKey || event.ctrlKey) return;
        let index = groups.indexOf(group);
        if (event.key === "ArrowRight" || event.key === "ArrowDown") index = (index + 1) % groups.length;
        else if (event.key === "ArrowLeft" || event.key === "ArrowUp") index = (index + groups.length - 1) % groups.length;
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
      // Modal Escape belongs to Obsidian. Clear only in the workspace.
      if (this.workspaceView) input.inputEl.addEventListener('keydown',event=>{
        if (event.key!=='Escape' || event.isComposing || this.busy || (!this.query && !this.kindFilter) || this.searchInput!==input) return;
        event.preventDefault(); event.stopPropagation(); this.clearReviewSearch();
      });
      input.setValue(this.query).setPlaceholder(t("Name, folder, ID or Confluence URL")).setDisabled(this.busy)
        .onChange(value => { this.query = value; this.renderRows(); });
    });
    filters.addButton(button=>{
      this.clearPathButton=button.buttonEl;
      button.setDisabled(this.busy).onClick(()=>this.clearReviewSearch());
    });
    filters.addButton(button=>{
      this.selectVisibleButton=button;
      button.onClick(()=>{
        if (this.busy || this.selectVisibleButton!==button || !this.reviewPage) return;
        const rows=this.reviewPage.rows.filter(row=>bulkSyncEligible(this,row));
        this.setReviewRows(rows,!rows.every(row=>this.selected.has(row.key)));
      });
    }).addButton(button=>{
      this.clearSelectionButton=button;
      button.onClick(()=>{
        if (!this.busy && this.clearSelectionButton===button && this.review) this.toggleClearSelection();
      });
    });
    const controls=filters.settingEl.querySelector('.setting-item-control')??filters.settingEl;
    const kinds=new Map();
    for (const row of this.review.rows) {
      const label=changeKind(row)[1];
      kinds.set(label,(kinds.get(label)??0)+1);
    }
    if ([...kinds.keys()].filter(kind=>kind!=='Unchanged').length>1) {
      const select=this.kindSelect=controls.createEl('select',{cls:'cfs-kind-filter',attr:{'aria-label':t('Change type')}});
      select.createEl('option',{text:t('All types'),attr:{value:''}});
      for (const [label,count] of kinds) select.createEl('option',{text:t(label)+' ('+count+')',attr:{value:label}});
      select.disabled=Boolean(this.busy);
      select.addEventListener('change',()=>{
        if (this.busy || this.kindSelect!==select) return;
        this.kindFilter=select.value;this.renderRows();
      });
      this.searchInput.inputEl.after(select);
    }
    const layout=controls.createEl('button',{attr:{type:'button'}});
    const layoutLabel=()=>{layout.textContent=t(this.flatList?'Folder tree':'Flat list');};
    layoutLabel();
    layout.addEventListener('click',()=>{
      if (!this.busy) {this.flatList=!this.flatList;layoutLabel();this.renderRows();}
    });
    const fold=this.foldButton=controls.createEl('button',{cls:'cfs-fold-all',attr:{type:'button'}});
    fold.addEventListener('click',()=>{
      if (this.busy || this.foldButton!==fold) return;
      const branches=[...this.rowsEl.querySelectorAll('.cfs-branch')];
      const open=!branches.some(branch=>branch.open);
      for (const branch of branches) {
        branch.open=open;
        if (open) this.collapsedFolders.delete(branch.dataset.path);
        else this.collapsedFolders.add(branch.dataset.path);
      }
      this.updateFoldButton();
    });
    this.eligibilityEl = contentEl.createEl("p", { cls: "cfs-field-hint", attr: {role:"status", "aria-live":"polite"} });
    const top = contentEl.createDiv({cls:'cfs-review-top'});
    contentEl.insertBefore(top,this.tabsEl);
    while (contentEl.firstElementChild!==top) top.appendChild(contentEl.firstElementChild);
    const bench=contentEl.createDiv({cls:'cfs-workbench'});
    const main=renderSyncNavigation(this,bench);
    renderTeamTools(this,top);
    renderReviewOutcome(this,top,bench,display);
    bench.addEventListener('keydown',event=>{
      if (this.busy || event.isComposing || event.defaultPrevented || event.shiftKey ||
          event.target.closest('input,textarea,select,[contenteditable=true]')) return;
      if ((event.ctrlKey||event.metaKey) && !event.altKey && event.key.toLowerCase()==='f') {
        event.preventDefault();event.stopPropagation();
        this.inspector.classList.remove('cfs-detail-open');
        this.searchInput.inputEl.focus();this.searchInput.inputEl.select();
      } else if (event.altKey && !event.ctrlKey && !event.metaKey && ['ArrowUp','ArrowDown'].includes(event.key)) {
        if (!this.review || !this.tabButtons.has('Both')) return;
        const both=this.review.rows.filter(row=>syncDisplayGroup(row)==='Both');
        if (!both.length) return;
        event.preventDefault();event.stopPropagation();
        const index=both.findIndex(row=>row.key===this.inspectedKey);
        const next=index<0?0:(index+(event.key==='ArrowUp'?-1:1)+both.length)%both.length;
        this.restoreInspection=both[next].key;
        this.kindFilter=this.query='';this.searchInput.setValue('');
        this.showGroup('Both');
        this.inspectButton?.scrollIntoView({block:'nearest'});this.inspector.focus({preventScroll:true});
      }
    });
    const tools=main.createDiv({cls:'cfs-list-tools'});
    tools.appendChild(filters.settingEl);tools.appendChild(this.eligibilityEl);
    const split = main.createDiv({cls:'cfs-change-split'});
    this.rowsEl = split.createDiv({ cls: "cfs-sync-rows", attr: { role: "tabpanel", tabindex: "0", "aria-label": t(labels[this.group]) } });
    renderReviewDivider(this,split);
    this.inspector = split.createDiv({cls:'cfs-inspector',attr:{role:'region',tabindex:'-1','aria-label':t('Version differences')}});
    this.inspector.hidden = true;
    const footer = contentEl.createDiv({ cls: "cfs-sync-actions" });
    renderContentBackupChoice(this, footer, this.review.rows.some(row => row.group === "Incoming" && row.kind !== "folder" && this.app.vault.getFileByPath(row.path)));
    const actions = new Setting(footer);
    actions.settingEl.addClass("cfs-transfer-actions");
    actions.addButton(button => { this.incomingButton = button; button.setCta().onClick(() => this.applyDirection("Incoming")); });
    actions.addButton(button => { this.outgoingButton = button; button.onClick(() => this.applyDirection("Outgoing")); });
    if (this.review.rows.some(row => row.group === 'Recovery')) actions.addButton(button => { this.recoveryButton = button; button.onClick(() => this.applyRecovery()); });
    this.selectionEl = footer.createEl("p", { cls: "cfs-field-hint", attr: { role: "status", "aria-live": "polite" } });
    this.reviewSelectionButton=actions.settingEl.createEl('button',{cls:'cfs-review-selected',text:t('Review selection'),attr:{type:'button'}});
    this.reviewSelectionButton.addEventListener('click',()=>{
      if (this.busy || !this.review) return;
      this.showGroup('Selected'); this.tabButtons.get('Selected').focus();
    });
    actions.settingEl.prepend(this.selectionEl,this.reviewSelectionButton);
    renderHelp(footer, t, "Attachments and formatting", ["No attachment files are downloaded. Editing and publishing converts Markdown; check rich content and image links first."]);
    this.renderRows();
  }
  async reviewUploads() {
    if (!this.canReviewUploads || this.busy || !this.opened || this.requestedImportIds ||
        this.plugin.unloaded || this.plugin.data.settings.downloadOnly) return;
    const context=connectionContext(this.plugin),review=this.review;
    if (!review || review.accessSkipped || this.incomingOnly || this.plugin.explorerHints?.dirty || this.plugin.syncSummary?.dirty) {
      if (this.selected.size || this.mermaidDrafts.size || this.orderSelection?.size) {
        this.busy=true;
        try {
          if (!await confirmSyncTask(this,this.t('Review uploads'),this.t('Refresh and clear the current selection?'),this.t('Review uploads'))) return;
          if (!this.opened || this.plugin.unloaded || context!==connectionContext(this.plugin) || this.review!==review) return;
        } finally { this.busy=false; }
      }
      await this.load(false,false,null,null,null,review?.reviewPath);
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
  updateFoldButton() {
    const button=this.foldButton;
    if (!button || !this.rowsEl) return;
    const branches=this.rowsEl.querySelectorAll('.cfs-branch');
    button.hidden=!branches.length;
    button.disabled=Boolean(this.busy);
    if (branches.length) button.textContent=this.t(this.rowsEl.querySelector('.cfs-branch[open]')?'Collapse folders':'Expand folders');
  }
  clearReviewSearch() {
    if (this.busy || !this.review || !this.searchInput) return;
    const path=/^path:.+/i.test(this.query.trim());
    this.kindFilter=this.query=''; this.searchInput.setValue('');
    this.showGroup(path?'Changes':this.group);
    this.searchInput.inputEl.focus();
  }
  setReviewRows(rows,select) {
    if (this.busy || !this.review) return;
    for (const row of rows) {
      if (select) this.selected.add(row.key);
      else this.selected.delete(row.key);
    }
    this.refreshReviewSelection();
  }
  refreshReviewSelection() {
    // Selection alone should not rebuild the tree or reopen a folded comparison.
    if (this.group==='Selected') return this.renderRows();
    for (const [key,toggle] of this.rowToggles) toggle.checked=this.selected.has(key);
    this.updateActions();
  }
  toggleClearSelection() {
    if (this.selected.size) {
      this.clearedSelection={review:this.review,context:connectionContext(this.plugin),keys:new Set(this.selected)};
      this.selected.clear();
      this.refreshReviewSelection();
    } else {
      const saved=this.clearedSelection;
      this.clearedSelection=null;
      if (saved?.review!==this.review || saved.context!==connectionContext(this.plugin)) return;
      this.setReviewRows(this.review.rows.filter(row=>saved.keys.has(row.key) && this.eligible(row)),true);
    }
  }
  showGroup(group) {
    if (this.busy) return;
    if (group==='Selected') {
      this.kindFilter=this.query='';
      this.searchInput?.setValue('');
    }
    this.userGroupChosen=true; this.group=group; this.renderRows();
  }
  visibleRows() { return syncReviewPage(this.review, this.group, this.query, this.rowPage,this.selected,this.kindFilter).rows; }
  selectedRows(group) { return this.review.rows.filter(row => row.group === group && this.selected.has(row.key) && this.eligible(row)); }
  renderRows(edge) {
    if (!this.rowsEl || !this.review) return;
    const { t } = this;
    if (this.quietSummary && (this.group!=='Changes' || this.query || this.kindFilter)) {
      if (this.checkStamp) this.tabsEl.parentElement?.appendChild(this.checkStamp);
      this.quietSummary.remove();
      this.quietSummary=null;
      this.contentEl.classList.remove('cfs-clean');
    }
    const changed=this.pageReview !== this.review || this.pageGroup !== this.group || this.pageQuery !== this.query || this.pageKind!==this.kindFilter;
    this.pageKind=this.kindFilter;
    if (this.kindSelect) this.kindSelect.value=this.kindFilter||'';
    this.clearPathButton.hidden=!this.query && !this.kindFilter;
    this.clearPathButton.textContent=t(this.review.reviewPath?'Clear filters':/^path:.+/i.test(this.query.trim())?'Show all changes':this.kindFilter?'Clear filters':'Clear search');
    this.allMatchingButton=this.matchingEligible=null;
    if (changed) {
      this.rowPage=0; this.inspectorClosed=false; this.rowsEl.scrollTop=0;
      this.inspector.classList.remove('cfs-detail-open');
    }
    if (this.pageReview!==this.review) this.collapsedFolders=new Set();
    this.pageReview = this.review; this.pageGroup = this.group; this.pageQuery = this.query;
    if (this.restoreInspection) {
      const index=syncRowsInGroup(filterSyncRows(this.review,this.query,this.kindFilter),this.group,this.selected,this.review).findIndex(row=>row.key===this.restoreInspection);
      if (index>=0) {
        this.rowPage=Math.floor(index/SYNC_REVIEW_PAGE_SIZE);
        this.inspectedKey=this.restoreInspection;
        this.inspector.addClass('cfs-detail-open');
      }
      this.restoreInspection=null;
    }
    const page = this.reviewPage = syncReviewPage(this.review, this.group, this.query, this.rowPage,this.selected,this.kindFilter);
    this.rowPage = page.index;
    this.rowsEl.empty();
    this.inspector.empty(); this.inspector.hidden = true; this.inspectButton = this.inspectSelection = null;
    this.inspectButtons=new Map();
    const treeBranch = changeTree(this,page);
    const branch=this.flatList ? ()=>this.rowsEl : treeBranch;
    if (['Recovery','Changes','All'].includes(this.group) && !this.query && !this.kindFilter && page.counts.Recovery)
      renderFolderAlignment(this,this.rowsEl);
    if (this.group !== 'Recovery' && this.group!=='Selected' && page.counts.Recovery) new Setting(this.rowsEl).setName(t('Connection and location changes found: {count}', { count: page.counts.Recovery }))
      .addButton(button => button.setButtonText(t('Review connection changes')).setDisabled(this.busy).onClick(() => { this.group = 'Recovery'; this.userGroupChosen = true; this.renderRows(); }));
    const recovered=reviewRecoveryReports.get(this.review);
    if (recovered) this.rowsEl.createEl('p',{cls:'cfs-field-hint',attr:{role:'status'},
      text:t('Last recovery: {updated} updated · Need attention {conflicts} · Uploads {uploads} · Imports {imports} · Connections needing review {connections}',recovered)});
    if (this.incomingOnly) {
      const hint=this.rowsEl.createEl('details',{cls:'cfs-download-scope'});
      hint.createEl('summary',{text:t('Download check · Local edits protected')});
      hint.createEl('p',{text:t('Download review: local edits are protected. Upload preparation and page ordering are skipped for unrelated notes.')});
    }
    renderPageOrderReview(this, this.rowsEl);
    for (const [group, tab] of this.tabButtons ?? []) {
      tab.setAttribute("aria-selected", String(group === this.group));
      tab.tabIndex = group === this.group ? 0 : -1;
      tab.querySelector('.cfs-tab-count').textContent=String(page.counts[group]??0);
    }
    this.rowsEl.setAttribute("aria-label", t(this.groupLabels[this.group]));
    revealSyncTab(this);
    const rows = page.rows;
    if (page.counts.Diagrams && ['Changes','Outgoing','All','Diagrams'].includes(this.group)) {
      const hint=this.rowsEl.createDiv({cls:'cfs-field-hint'});
      hint.createSpan({text:t('Unchanged Markdown in {count} notes. Check diagrams and links separately. Bulk selection skips these notes.',{count:page.counts.Diagrams})});
      if (this.group!=='Diagrams') {
        const button=hint.createEl('button',{text:t('Review diagrams'),attr:{type:'button'}});
        button.disabled=this.busy;
        button.addEventListener('click',()=>{if (!this.busy && this.reviewPage===page) this.showGroup('Diagrams');});
      }
    }
    const displayed = new Set(rows);
    for (const move of folderMoveGroups(page.matching)) {
      if (!move.rows.some(row => displayed.has(row))) continue;
      new Setting(this.rowsEl).setName(t('{from} → {to} · {count} documents',
        {from:move.from,to:move.to,count:move.rows.length}))
        .addButton(button => button.setButtonText(t('Select these moves')).setDisabled(this.busy).onClick(() => {
          if (this.busy) return;
          this.setReviewRows(move.rows,true);
        }));
    }
    if (page.matching.length > SYNC_REVIEW_PAGE_SIZE) {
      const pager = this.rowsEl.createDiv({ cls: 'cfs-sync-pagination', attr: { role: 'group', 'aria-label': t('Document pages') } });
      const nav=pager.createDiv({cls:'cfs-page-nav'});
      const turn=(delta,label,disabled)=>{
        const button=nav.createEl('button',{text:delta<0?'‹':'›',attr:{type:'button',title:t(label),'aria-label':t(label)}});
        button.disabled=this.busy || disabled;
        button.addEventListener('click',()=>{
          if (this.busy || this.reviewPage!==page) return;
          this.rowPage+=delta; this.renderRows(); this.rowsEl.scrollTop=0; this.rowsEl.focus();
        });
      };
      turn(-1,'Previous page',!page.index);
      nav.createSpan({text:t('Page {current} of {pages}',{current:page.index+1,pages:Math.ceil(page.matching.length/SYNC_REVIEW_PAGE_SIZE)})});
      turn(1,'Next page',page.start+rows.length>=page.matching.length);
      const eligible=page.matching.filter(row=>bulkSyncEligible(this,row));
      if (eligible.length && this.group!=='Selected') {
        this.matchingEligible=eligible;
        const button=this.allMatchingButton=pager.createEl('button',{text:t('Select all matching changes ({count})',{count:eligible.length}),attr:{type:'button'}});
        button.addEventListener('click',()=>{
          if (!this.busy && this.reviewPage===page) this.setReviewRows(eligible,true);
        });
      }
    }
    if (!rows.length && (this.query || this.kindFilter) && page.counts.All) {
      const other=this.rowsEl.createEl('button',{cls:'cfs-other-results',text:t('Show results in all groups ({count})',{count:page.counts.All}),attr:{type:'button'}});
      other.disabled=this.busy;
      other.addEventListener('click',()=>{this.showGroup('All');this.rowsEl.focus();});
    } else if (!rows.length && !(page.counts.Diagrams && ['Changes','Outgoing'].includes(this.group))) this.rowsEl.createEl("p", { cls:'cfs-list-empty',text:t(this.group==='Selected' && !this.query && !this.kindFilter ?
      'No items selected. Select changes in the other tabs to review them here.' :
      this.group==='Changes' && !this.query && !this.kindFilter ? 'No changes to apply.' : "No documents match this view.") });
    // Folder grouping can bring non-adjacent results together on the same page.
    renderResolutionSelection(this,page);
    const entries=new Map();
    for (const row of rows) {
      renderChangeEntry(this,branch(row),row);
      entries.set(this.inspectButtons.get(row.key),row);
    }
    this.updateFoldButton();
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
    const {t,reviewPage:page}=this;
    const total=this.selected.size;
    if (total || this.clearedSelection?.review!==this.review) this.clearedSelection=null;
    let incoming=0,outgoing=0,recovery=0,folders=false;
    for (const row of this.review.rows) {
      if (!this.selected.has(row.key) || !this.eligible(row)) continue;
      if (row.group==='Incoming') { incoming++; folders ||= row.kind==='folder'; }
      else if (row.group==='Outgoing') outgoing++;
      else recovery++;
    }
    this.incomingButton.setButtonText(t(folders ? "Import selected items ({count})" : "Import selected ({count})", { count: incoming })).setDisabled(this.busy || !incoming);
    this.outgoingButton.setButtonText(t("Upload selected ({count})", { count: outgoing })).setDisabled(this.busy || !outgoing);
    this.recoveryButton?.setButtonText(t('Review connection changes ({count})',{count:recovery})).setDisabled(this.busy || !recovery);
    const primary = ["Incoming", "Outgoing"].includes(this.group) ? this.group :
      Boolean(incoming) !== Boolean(outgoing) ? incoming ? "Incoming" : "Outgoing" : null;
    this.incomingButton.buttonEl?.classList.toggle("mod-cta", primary === "Incoming");
    this.outgoingButton.buttonEl?.classList.toggle("mod-cta", primary === "Outgoing");
    if (this.outgoingButton.buttonEl) this.outgoingButton.buttonEl.title = outgoing ? "" : this.t("Select documents in To upload first.");
    // A mixed selection must keep all its actions available across filters.
    this.incomingButton.buttonEl.hidden = !incoming;
    this.outgoingButton.buttonEl.hidden = !outgoing;
    if (this.recoveryButton) this.recoveryButton.buttonEl.hidden=!recovery;
    const eligible=page.rows.filter(row=>bulkSyncEligible(this,row));
    const onPage=page.rows.filter(row=>this.selected.has(row.key)).length;
    const hidden=Math.max(0,total-onPage);
    const complete=eligible.length>0 && eligible.every(row=>this.selected.has(row.key));
    this.selectVisibleButton.setButtonText(t(complete?'Deselect this page':'Select this page'))
      .setDisabled(this.busy || !eligible.length);
    this.selectVisibleButton.buttonEl.hidden=!eligible.length;
    this.selectVisibleButton.buttonEl.title=t('Includes eligible items in collapsed folders on this page.');
    this.clearSelectionButton.setButtonText(t(this.clearedSelection?'Undo clear':'Clear all selections'))
      .setDisabled(this.busy || (!total && !this.clearedSelection));
    this.clearSelectionButton.buttonEl.hidden=!total && !this.clearedSelection;
    if (this.allMatchingButton) {
      const done=this.matchingEligible.every(row=>this.selected.has(row.key));
      this.allMatchingButton.disabled=this.busy || done;
      if (done) this.allMatchingButton.textContent=t('All results selected');
      else this.allMatchingButton.textContent=t('Select all matching changes ({count})',{count:this.matchingEligible.length});
    }
    this.eligibilityEl.textContent=page.matching.length>SYNC_REVIEW_PAGE_SIZE ?
      t('Showing {from}–{to} of {total}',{from:page.start+1,to:page.start+page.rows.length,total:page.matching.length}) :
      eligible.length ? t('Available in this list: {count}',{count:eligible.length}) : '';
    if (page.matching.length && (this.group==='Both' || this.group==='Kept'))
      this.eligibilityEl.textContent=[this.eligibilityEl.textContent,t(this.group==='Both'?
        'Open a note to choose a version or merge sections.':'Open a note to compare or restore it. Doing nothing keeps PC edits.')].filter(Boolean).join(' · ');
    this.tabButtons.get('Selected').querySelector('.cfs-tab-count').textContent=String(total);
    this.recoveryButton?.buttonEl?.classList.toggle('mod-cta',this.group==='Recovery' && !this.recoveryButton.buttonEl.disabled);
    this.selectionEl.textContent=hidden ? t('Selected: {count} · outside this page: {hidden}',{count:total,hidden}) :
      t('Selected items ({count})',{count:total});
    this.selectionEl.classList.toggle('has-other-selections',hidden>0);
    this.reviewSelectionButton.hidden=!hidden || this.group==='Selected' && !this.query && !this.kindFilter;
    this.reviewSelectionButton.disabled=Boolean(this.busy);
  }
  retryCheck(retry) {
    if (!retry || this.retrySelection!==retry || this.busy || !this.opened || this.review ||
        this.plugin.unloaded || retry.scope!==explorerScope(this.plugin)) return;
    this.query=this.kindFilter='';
    return this.load(retry.incoming,retry.full,null,null,retry.transfer,retry.path);
  }
  recheck(full=false,incoming=false,focus=null) {
    if (!this.review && this.retrySelection?.incoming===incoming && !this.retrySelection.path && !full &&
        this.retrySelection.scope===explorerScope(this.plugin))
      return this.retryCheck(this.retrySelection);
    const transfer=this.review && (this.selected.size || focus) && this.incomingOnly===incoming &&
      this.connectionContext===connectionContext(this.plugin) ?
      selectionRecheck(this.review,this.selected,this.t(focus?'Recheck access':'Review selection')):null;
    if (transfer && focus && this.review.rows.includes(focus)) {
      transfer.changedKey=focus.key;
      if (focus.id) transfer.ids.add(focus.id);
      if (!full && !this.review.reviewPath && !this.review.pageOrder?.plans?.length && !this.review.aliasLinks) {
        const skip=new Set(this.review.accessSkipped);
        for (const row of this.review.rows) if (row.id && row.kind!=='folder' && row.group==='Unchanged') skip.add(row.id);
        if (skip.size) transfer.accessSkip=skip;
      }
    }
    if (transfer) this.query=this.kindFilter='';
    return this.load(incoming,full,null,null,transfer,this.review?.reviewPath);
  }
  async load(incomingOnly,fullContent=false,inspectAfterLoad=null,recovered=null,transfer=null,reviewPath=null) {
    if (this.busy || !this.opened) return;
    this.retrySelection=null;
    if (!reviewPath && (transfer || recovered || inspectAfterLoad) && this.review?.reviewPath) reviewPath=this.review.reviewPath;
    this.advancedOpen=false; this.clearedSelection=null;
    if (!transfer?.afterResolution) this.resolutionReceipts=null;
    this.latestResult=null; this.inspectedKey=null; this.restoreInspection=null;
    if(this.group==='Selected') { this.group='Changes'; this.userGroupChosen=false; this.initialGroupChosen=false; }
    if (incomingOnly === undefined) incomingOnly = this.connectionContext !== connectionContext(this.plugin) ?
      syncReviewMode(this.plugin) : this.incomingOnly ?? false;
    this.incomingOnly = this.plugin.data.settings.downloadOnly === true || incomingOnly === true;
    (this.plugin.syncReviewModes ??= new Map()).set(syncReviewModeKey(this.plugin), this.incomingOnly);
    if (this.workspaceView && this.connectionContext !== connectionContext(this.plugin)) {
      this.connectionContext = connectionContext(this.plugin);this.orderAfterUpload=undefined;
      this.recoveryChoices = {}; this.localRecoveryChoices = {}; this.requestedImportIds = null;
    }
    resetContentBackupChoice(this); this.busy = true; this.cancelled = false; this.review = null; this.selected.clear(); this.mermaidDrafts.clear(); this.orderSelection?.clear();
    this.accessFailure=null;
    startReviewProgress(this); this.pausable=Boolean(this.taskOwned); this.status = transfer?transfer.message+' · '+this.t('Rechecking remaining changes…'):""; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      await this.plugin.rememberSyncReviewMode?.(this.incomingOnly, () => this.guard());
      const review = await this.plugin.withConnection(({ client, profile }) => prepareSyncChanges(this.app, client, profile, () => syncReadBoundary(this),
        event => { this.scanProgress?.report(event); updateReviewProgress(this); }, { choices: this.recoveryChoices, localChoices: this.localRecoveryChoices, incomingOnly: this.incomingOnly, quick: !fullContent, verifyIds:transfer?.ids, accessSkip:transfer?.accessSkip, reviewPath }), {
          syncRecovery: true, pageOrder: true, readOnly: true, ephemeralProfile: true, check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); },
        });
      await syncReadBoundary(this);
      const counts=syncSummaryCounts(review);
      const wholeFolder=!review.reviewPath && !review.accessSkipped && !review.pageOrder?.pending;
      if (wholeFolder) await rememberSyncCheck(this.plugin,counts,this.incomingOnly,()=>this.guard());
      this.guard(); this.review = review; this.status = "";
      if (wholeFolder) rememberTeamVersions(this.plugin,review);
      if (this.orderAfterUpload===undefined) this.orderAfterUpload=this.plugin.data.connections?.[this.plugin.data.activeConnectionId]?.orderAfterUpload!==false;
      if (transfer) {
        review.rechecked=true;
        const keys=verifiedSelections(transfer.saved,review);
        for (const key of keys) this.selected.add(key);
        this.group=keys.length?'Selected':transfer.other && counts.Unchanged!==review.rows.length?'Changes':initialSyncGroup(review);
        if (transfer.saved?.hints?.size && !review.pageOrder?.pending) {
          review.holds=selectionHolds(transfer.saved,review,this.selected,this.t);
          review.recheckKeys=new Set(review.holds.reasons.keys());
          if (review.recheckKeys.size) {
            this.group='Recheck';
            this.restoreInspection=review.recheckKeys.values().next().value;
          }
        }
        if (transfer.afterResolution) {
          const groups=syncDisplayCounts(review.rows);
          this.restoreResolutionFilter=Boolean(this.kindFilter && filterSyncRows(review,this.query,this.kindFilter).length);
          if (groups.Both) this.group='Both';
          else if (groups.Kept) this.group='Kept';
        }
        if (transfer.changedKey && !review.pageOrder?.pending) {
          const row=uniqueSyncRows(review.rows).get(transfer.changedKey);
          if (row && (!transfer.nextConflict || resolutionItem(row))) {
            this.group=syncDisplayGroup(row);
            this.restoreInspection=row.key;
          }
        }
        this.initialGroupChosen=true; this.userGroupChosen=false;
        const kept=counts.Kept??0;
        const remaining=review.rows.length-counts.Unchanged-kept;
        this.status=[transfer.message,this.t('Rechecked · Remaining {count} · PC edits kept {kept}',{count:remaining,kept}),
          keys.length?this.t('Selections restored {restored}/{total} · Confirm again before applying',{restored:keys.length,total:transfer.other}):'',
          transfer.other>keys.length?this.t('Previous selections on hold · {count}',{count:transfer.other-keys.length}):''].filter(Boolean).join(' · ');
      }
      reviewTimes.set(review,new Date().toLocaleTimeString());
      if (recovered?.verified) reviewRecoveryReports.set(review,{
        updated:recovered.updated??0,conflicts:counts.Conflict,uploads:counts.Outgoing,imports:counts.Incoming,connections:counts.Recovery,
      });
      if (inspectAfterLoad && review.rows.some(row=>row.group==='Recovery' && row.key===inspectAfterLoad))
        this.restoreInspection=inspectAfterLoad;
      if (wholeFolder) reviewExplorer(this.plugin,review.rows);
      const count=group=>counts[group]??0;
      if (wholeFolder) setSyncSummary(this.plugin,this.t('↓ {incoming} · ↑ {outgoing} · Review {attention}',
        {incoming:count('Incoming'),outgoing:this.incomingOnly?'–':count('Outgoing'),attention:count('Conflict')+count('Recovery')+(review.pageOrder?.pending?1:0)}));
      if (this.requestedImportIds) {
        this.group = 'Incoming'; this.initialGroupChosen = true;
        for (const row of review.rows) if (row.group === 'Incoming' && this.requestedImportIds.has(row.id)) this.selected.add(row.key);
        this.requestedImportIds = null;
      }
      if (!this.initialGroupChosen && !this.userGroupChosen) { this.group = initialSyncGroup(review);
        this.initialGroupChosen = true; }
      else if (!transfer && !this.userGroupChosen && this.group !== 'All' && !this.query && !count(this.group) && folderMoveGroups(review.rows).length)
        this.group = 'Outgoing';
    } catch (error) {
      const failure=localizedError(error,this.plugin.language);
      // Keep only review evidence in memory. A retry can only run another read.
      if (!this.review && (transfer?.saved?.proofs.size || transfer?.wanted?.size || transfer?.changedKey && transfer?.wanted) && !this.cancelled &&
          error.name!=='AbortError' && this.opened && !this.plugin.unloaded && this.connectionContext===connectionContext(this.plugin)) {
        const {saved,wanted,other,ids,message,changedKey}=transfer;
        this.retrySelection={scope:explorerScope(this.plugin),incoming:this.incomingOnly,full:fullContent,
          path:reviewPath,transfer:{saved,wanted,other,ids,message,changedKey,accessSkip:transfer.accessSkip,nextConflict:transfer.nextConflict}};
      }
      this.status=transfer ? transfer.message+' · '+this.t('Refresh incomplete. Check remaining changes before retrying.')+' '+failure : failure;
    } finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  applyRecovery() { return applySyncRecoveryFromModal(this); }
  resumeRecovery() { return applySyncRecoveryFromModal(this, true); }
  async applyDirection(direction,only) {
    if (this.busy || !this.opened || !this.review || !["Incoming", "Outgoing"].includes(direction)) return;
    if (only && (direction!=='Incoming' || only.group!=='Incoming' || only.kind==='folder' ||
        !this.review.rows.includes(only) || this.inspectedKey!==only.key || !this.reviewPage?.rows.includes(only))) return;
    const rows = only ? [only] : this.selectedRows(direction);
    if (!rows.length) return;
    const review = this.review;
    const pageKeys=new Set(this.reviewPage?.rows.map(row=>row.key)??[]);
    const outside=rows.filter(row=>!pageKeys.has(row.key)).length;
    const remaining=new Set(this.selected);
    for (const row of rows) remaining.delete(row.key);
    const other=remaining.size;
    this.busy = true; this.cancelled = false; this.render();
    let started = false, completed = 0, orderResult = null, transfer=null, applied=false;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const incoming = direction === "Incoming", policy = incoming ? reviewedContentBackup(this) : contentBackupPolicy();
      const title = only ? this.t('Import just this note') : this.t(incoming ? rows.some(row => row.kind === "folder") ? "Import selected items ({count})" : "Import selected ({count})" : "Upload selected ({count})", { count: rows.length });
      const message = incoming ? "Import reviewed documents and folders into this PC folder? Unrelated files are kept." :
        "Publish {count} selected notes to {destination}?";
      const restoreCount = incoming ? workingRestorationCount(rows) : 0;
      const confirmation = this.t(message, { count: rows.length, destination: review.publication.destination }) + (!incoming && this.orderAfterUpload !== false && review.pageOrder?.plans.some(plan => !plan.reason && plan.notes.some(note => rows.some(row => row.path === note.path))) ? "\n" + this.t("Reviewed numbered page orders for these uploads will also be applied.") : "") + (incoming ? "\n" + contentBackupConfirmation(this, policy) : "") +
        (restoreCount ? "\n\n" + this.t("Recreate {count} missing local notes at their original paths using the latest reviewed Confluence content and links.", { count: restoreCount }) : "");
      const scope=[
        this.planHeld?this.t('Changed since review · {count} held for recheck',{count:this.planHeld}):'',
        outside ? this.t('Includes {count} selections outside this page.',{count:outside}) : '',
        other ? this.t('{count} selections for other actions are excluded. Only unchanged import or upload selections can be restored.',{count:other}) : '',
      ].filter(Boolean);
      const paths = [...scope,...rows.map(row=>changePath(row)||row.title)];
      if (only) paths.push('Confluence v'+only.incoming.version);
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
        reviewBookmark:reviewBookmark(this.plugin,direction,rows.map(row=>({key:row.key,proof:incoming?row.incoming?.fingerprint:row.outgoing?.fingerprint})),review.reviewPath),
        onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } });
      this.guard();
      const saved=other ? remainingSelections(review,remaining,only?null:direction) : null;
      this.review = null; this.selected.clear();
      this.status = this.t(incoming?'Imported {count} items':'Processed {count} upload selections',{count:incoming?count:rows.length});
      if (orderResult) this.status += " " + this.t("Page order verified: {folders} folders, {moves} moves.", { folders: orderResult.ordered, moves: orderResult.moved }) + (orderResult.deferred ? " " + this.t("Some orders need the remaining document uploads. Check changes again.") : "");
      if (!incoming && folderMoveGroups(rows).length) this.status += ' ' + this.t('Previous folder kept in Confluence. Review cleanup separately after moving documents.');
      applied=true;
      transfer={saved,other,message:this.status,ids:new Set(rows.map(row=>row.id).filter(Boolean))};
    } catch (error) {
      this.accessFailure=accessFailure(error);if(this.accessFailure)this.accessFailure.context=connectionContext(this.plugin);
      this.status = (started ? this.t("Completed {count}; check changes again before retrying.", { count: completed }) + " " : "") + localizedError(error, this.plugin.language);
      if (error instanceof SelectionChanged && !completed && !this.cancelled && this.opened &&
          this.connectionContext===connectionContext(this.plugin) && !this.plugin.unloaded) {
        this.status=this.t(error.after?'Confluence changed from v{before} to v{after}. Nothing was applied. Review the changed note.':
          'The selection changed during review. Nothing was applied.',error);
        transfer=selectionRecheck(review,this.selected,this.status,error.keys);
      }
      this.review = null; this.selected.clear();
    } finally { stopReviewProgress(this); this.busy = false; if (!this.review) resetContentBackupChoice(this); if (this.opened && !transfer) this.render(); }
    if (transfer && this.opened && !this.cancelled && !this.plugin.unloaded) {
      this.query='';this.kindFilter='';this.group='Changes';
      await this.load(this.incomingOnly,false,null,null,transfer,review.reviewPath);
      return applied && !!this.review && !this.review.pageOrder?.pending;
    }
  }
}
