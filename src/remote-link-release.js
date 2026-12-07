const REMOVED_LINKS_STALE = 'Removed-item links or Confluence changed. Review the local link release again.';
const REMOVED_LINKS_PENDING = 'Check the interrupted local link release before syncing or changing this connection.';

function removedLinkEntries(profile) {
  return [['pages', 'file:'], ['folders', 'dir:']].flatMap(([group, prefix]) =>
    Object.entries(profile[group] ?? {}).filter(([, entry]) => entry.remoteRemoved).map(([key, entry]) => ({
      key, group, prefix, entry, path: key.slice(prefix.length), kind: group === 'pages' ? 'page' : 'folder', id: String(entry.id),
    })));
}
function removedLinksBlocker(profile, pendingAllowed = false) {
  if (profile.remoteLinkReleasePending && !pendingAllowed) return REMOVED_LINKS_PENDING;
  const view = { ...profile }; delete view.remoteLinkReleasePending;
  return remoteItemsBlocker(view);
}
async function removedLinkEvidence(app, client, profile, mapping) {
  const { entry, id, kind, path } = mapping, marker = entry.remoteRemoved;
  const history = marker && profile.remoteTrashHistory?.[marker.job];
  const row = history?.rows?.find(item => item.id === id);
  if (id === String(client.config.folderId) || numericId(id) !== id || marker.id !== id || history?.target !== publicationTarget(client.config) ||
      !['complete', 'finished-partial'].includes(history.state) || row?.state !== 'confirmed' || row.kind !== kind || row.snapshot?.id !== id ||
      !['delete-success', 'explicit-trashed-read'].includes(marker.evidence) || marker.evidence !== row.evidence || marker.time !== row.completedAt ||
      JSON.stringify(marker.backup) !== JSON.stringify(row.backup) || mapping.kind === 'folder' && entry.remoteKind === 'page' ||
      mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove || !mapping.key.startsWith(mapping.prefix) || !visibleSourcePath(path, client.config.source)) throw new SyncError(REMOVED_LINKS_STALE);
  assertSyncIncluded(client.config, path + (kind === 'folder' ? '/' : ''));
  const mappings = [...Object.values(profile.pages ?? {}), ...Object.values(profile.folders ?? {}), ...Object.values(profile.retiredFolders ?? {})].filter(item => String(item.id) === id);
  if (mappings.length !== 1) throw new SyncError('This item has ambiguous ownership.');
  const owners = [...(client.config.workingOwners?.(id) ?? []), ...(client.config.folderOwners?.(id) ?? [])];
  if (owners.some(owner => owner.target !== publicationTarget(client.config) || (owner.path ?? owner.key) !== mapping.key)) throw new SyncError('Another saved connection owns this Confluence item.');
  assertLocalPathOwnership(client.config, path, kind);
  await verifyRemoteBackup(app, client.config, marker.backup);
  let backup;
  try { backup = JSON.parse(await app.vault.read(app.vault.getFileByPath(marker.backup.path))); }
  catch { throw new SyncError(REMOVED_LINKS_STALE); }
  if (backup.schema !== 'confluence-remote-trash-backup/v1' || backup.target !== publicationTarget(client.config) ||
      backup.snapshot?.id !== id || backup.snapshot.kind !== kind || JSON.stringify(backup.snapshot) !== JSON.stringify(row.snapshot)) throw new SyncError(REMOVED_LINKS_STALE);
}

// Absence alone is never evidence. Eligibility requires a positively confirmed
// trash operation, its unchanged active link, and its verified durable backup.
async function reviewRemovedRemoteLinks(app, client, profile) {
  await client.check?.();
  const scope = remoteItemsScope(client.config), catalog = await client.catalog();
  if (!(catalog instanceof Map)) throw new SyncError(REMOVED_LINKS_STALE);
  const blocker = removedLinksBlocker(profile), rows = [];
  for (const mapping of removedLinkEntries(profile)) {
    const row = { key: mapping.key, group: mapping.group, id: mapping.id, path: mapping.path, kind: mapping.kind, selectable: false };
    try {
      if (blocker) throw new SyncError(blocker);
      await removedLinkEvidence(app, client, profile, mapping);
      row.action = catalog.has(mapping.id) ? 'restore' : 'release';
      if (row.action === 'restore') {
        remoteItemsTrail(catalog, mapping.id, String(client.config.folderId));
        const remote = mapping.kind === 'page' ? await client.page(mapping.id, undefined, true) : await client.get(API + '/folders/' + mapping.id);
        confirmParent(mapping.kind, remote, mapping.entry, String(mapping.entry.parent), mapping.entry.title, client.spaceId);
        const proof = remoteItemsIdentity(remote, catalog.get(mapping.id), client);
        if (mapping.kind === 'page') {
          if (typeof remote.body?.storage?.value !== 'string') throw new SyncError(REMOVED_LINKS_STALE);
          proof.bodyHash = await digest(remote.body.storage.value); proof.inventory = attachmentInventory(await client.attachments(mapping.id));
        }
        row.restoredHash = await digest(JSON.stringify(proof));
      }
      row.mappingHash = await digest(JSON.stringify(mapping.entry)); row.selectable = true;
    } catch (error) { if (error.name === 'AbortError') throw error; row.reason = localizedError(error, client.config.language); }
    row.fingerprint = await digest(JSON.stringify(row)); rows.push(row);
  }
  await client.check?.(); remoteItemsCheckScope(client.config, scope);
  return { ...scope, rows: rows.sort((left, right) => left.path.localeCompare(right.path)) };
}
function removedLinksSelection(profile, review, keys, mode = 'release') {
  if (!Array.isArray(keys) || !keys.length || keys.length > 500 || new Set(keys).size !== keys.length) throw new SyncError('Select between 1 and 500 local links.');
  const rows = keys.map(key => review.rows.find(row => row.key === key));
  if (rows.some(row => !row?.selectable || row.action !== mode)) throw new SyncError(REMOVED_LINKS_STALE);
  const selected = new Set(keys);
  for (const row of rows) {
    if (mode === 'release' && row.kind === 'folder') for (const [group, prefix] of [['pages', 'file:'], ['folders', 'dir:']]) {
      for (const key of Object.keys(profile[group] ?? {})) if (key.slice(prefix.length).startsWith(row.path + '/') && !selected.has(key)) {
        throw new SyncError('Select the removed parent folders and all their linked descendants together.');
      }
    }
    for (const [key, entry] of Object.entries(profile.folders ?? {})) if (entry.remoteRemoved && row.path.startsWith(key.slice(4) + '/') && !selected.has(key)) {
      throw new SyncError('Select the removed parent folders and all their linked descendants together.');
    }
  }
  return rows;
}
async function removedLinksPersist(client, profile, save) {
  if (typeof client.config.verifyRemoteLinkPersistence !== 'function') throw new SyncError(REMOVED_LINKS_PENDING);
  await save();
  if (await client.config.verifyRemoteLinkPersistence(structuredClone(profile)) === false) throw new SyncError(REMOVED_LINKS_PENDING);
}
function removedLinksFinalProfile(profile, pending) {
  const next = structuredClone(profile);
  for (const item of pending.entries) {
    if (JSON.stringify(next[item.group]?.[item.key]) !== JSON.stringify(item.entry)) throw new SyncError(REMOVED_LINKS_PENDING);
    if (pending.mode === 'restore') delete next[item.group][item.key].remoteRemoved;
    else delete next[item.group][item.key];
  }
  next.remoteLinkReleases[pending.id].state = 'released';
  delete next.remoteLinkReleasePending;
  return next;
}
async function removedLinksValidatePending(app, client, profile) {
  const pending = profile.remoteLinkReleasePending;
  if (!pending || pending.schema !== 1 || typeof pending.id !== 'string' || !/^[a-f0-9-]{36}$/.test(pending.id) ||
      !['release', 'restore'].includes(pending.mode) || typeof pending.archiveExisted !== 'boolean' || !Array.isArray(pending.entries) || !pending.entries.length || pending.entries.length > 500 ||
      new Set(pending.entries.map(item => item.key)).size !== pending.entries.length ||
      JSON.stringify(profile.remoteLinkReleases?.[pending.id]) !== JSON.stringify({ ...pending, state: 'prepared' })) throw new SyncError(REMOVED_LINKS_PENDING);
  remoteItemsCheckScope(client.config, pending, true);
  for (const item of pending.entries) {
    if (!['pages', 'folders'].includes(item.group) || !item.key.startsWith(item.group === 'pages' ? 'file:' : 'dir:') ||
        JSON.stringify(profile[item.group]?.[item.key]) !== JSON.stringify(item.entry)) throw new SyncError(REMOVED_LINKS_PENDING);
  }
  await verifyRemovedLinkBackup(app, client.config, pending.backup);
  const file = app.vault.getFileByPath(pending.backup.path);
  let backup; try { backup = JSON.parse(await app.vault.read(file)); } catch { throw new SyncError(REMOVED_LINKS_PENDING); }
  if (backup.schema !== 'confluence-local-link-release/v1' || backup.target !== pending.target || backup.id !== pending.id ||
      JSON.stringify(backup.entries) !== JSON.stringify(pending.entries)) throw new SyncError(REMOVED_LINKS_PENDING);
  return pending;
}
async function completeRemovedLinks(app, client, profile, save) {
  const pending = await removedLinksValidatePending(app, client, profile);
  await client.check?.(); remoteItemsCheckScope(client.config, pending, true);
  const next = removedLinksFinalProfile(profile, pending), original = structuredClone(profile);
  replacePathRecord(profile, next);
  try { await removedLinksPersist(client, profile, save); }
  catch (error) { replacePathRecord(profile, original); throw error; }
  return removedLinksResult(pending);
}
async function applyRemovedRemoteLinks(app, client, profile, save, review, keys) {
  return applyRemovedLinkChange(app, client, profile, save, review, keys, 'release');
}
async function restoreRemovedRemoteLinks(app, client, profile, save, review, keys) {
  return applyRemovedLinkChange(app, client, profile, save, review, keys, 'restore');
}
async function verifyRemovedLinkBackup(app, config, receipt) {
  if (!receipt || vaultPath(receipt.path) !== receipt.path || !receipt.path.startsWith(config.inbox + '/Mappings/Released links/') || pathIn(receipt.path, config.source)) throw new SyncError(REMOVED_LINKS_PENDING);
  const file = app.vault.getFileByPath(receipt.path);
  if (!file || await digest(await app.vault.read(file)) !== receipt.hash) throw new SyncError(REMOVED_LINKS_PENDING);
}
function removedLinksResult(pending) {
  return { released: pending.mode === 'release' ? pending.entries.length : 0, restored: pending.mode === 'restore' ? pending.entries.length : 0,
    paths: pending.entries.map(item => item.key.slice(item.group === 'pages' ? 5 : 4)), remoteBackupPaths: [pending.backup.path] };
}
async function applyRemovedLinkChange(app, client, profile, save, review, keys, mode) {
  const blocker = removedLinksBlocker(profile); if (blocker) throw new SyncError(blocker);
  if (typeof client.config.verifyRemoteLinkPersistence !== 'function') throw new SyncError(REMOVED_LINKS_PENDING);
  remoteItemsCheckScope(client.config, review);
  const current = await reviewRemovedRemoteLinks(app, client, profile), rows = removedLinksSelection(profile, review, keys, mode);
  removedLinksSelection(profile, current, keys, mode);
  for (const row of rows) if (current.rows.find(item => item.key === row.key)?.fingerprint !== row.fingerprint) throw new SyncError(REMOVED_LINKS_STALE);
  const pending = { schema: 1, id: crypto.randomUUID(), mode, archiveExisted: Object.hasOwn(profile, 'remoteLinkReleases'), ...remoteItemsScope(client.config), preparedAt: new Date().toISOString(),
    entries: rows.map(row => ({ group: row.group, key: row.key, entry: structuredClone(profile[row.group][row.key]), ...(row.restoredHash ? {restoredHash: row.restoredHash} : {}) })) };
  const root = client.config.inbox + '/Mappings/Released links/' + pending.id;
  await makeVaultFolders(app.vault, root, client.config.inbox);
  const text = JSON.stringify({ schema: 'confluence-local-link-release/v1', id: pending.id, target: pending.target, entries: pending.entries }, null, 2) + '\n';
  const path = root + '/links.json';
  await app.vault.create(path, text); pending.backup = { path, hash: await digest(text) };
  await verifyRemovedLinkBackup(app, client.config, pending.backup);
  await client.check?.(); remoteItemsCheckScope(client.config, review);
  // Backups and persistence callbacks may yield to unrelated changes. Re-read
  // before staging, then compare the entire durable profile before committing.
  const finalReview = await reviewRemovedRemoteLinks(app, client, profile);
  removedLinksSelection(profile, finalReview, keys, mode);
  for (const row of rows) if (finalReview.rows.find(item => item.key === row.key)?.fingerprint !== row.fingerprint) throw new SyncError(REMOVED_LINKS_STALE);
  profile.remoteLinkReleases ??= {};
  profile.remoteLinkReleases[pending.id] = { ...structuredClone(pending), state: 'prepared' };
  profile.remoteLinkReleasePending = pending;
  await removedLinksPersist(client, profile, save);
  await client.check?.(); remoteItemsCheckScope(client.config, pending);
  await removedLinksCheckPreparedReview(app, client, profile, pending);
  return completeRemovedLinks(app, client, profile, save);
}

// Recovery first recognizes an already committed local transaction. Otherwise
// it continues only an exact saved prepared intent; it never writes Confluence.
async function reconcileRemovedRemoteLinks(app, client, profile, save) {
  if (typeof client.config.verifyRemoteLinkPersistence !== 'function') throw new SyncError(REMOVED_LINKS_PENDING);
  const pending = await removedLinksValidatePending(app, client, profile);
  const finalProfile = removedLinksFinalProfile(profile, pending);
  let committed = false;
  try { committed = await client.config.verifyRemoteLinkPersistence(finalProfile) !== false; } catch { /* Compare prepared snapshot below. */ }
  if (committed) {
    replacePathRecord(profile, finalProfile);
    return removedLinksResult(pending);
  }
  const cancelledProfile = removedLinksCancelledProfile(profile, pending);
  let cancelled = false;
  try { cancelled = await client.config.verifyRemoteLinkPersistence(cancelledProfile) !== false; } catch { /* Compare prepared snapshot below. */ }
  if (cancelled) { replacePathRecord(profile, cancelledProfile); return { released: 0, paths: [], remoteBackupPaths: [pending.backup.path] }; }
  const originalProfile = removedLinksOriginalProfile(profile, pending);
  let unstarted = false;
  try { unstarted = await client.config.verifyRemoteLinkPersistence(originalProfile) !== false; } catch { /* Compare prepared snapshot below. */ }
  if (unstarted) { replacePathRecord(profile, originalProfile); return { released: 0, paths: [], remoteBackupPaths: [pending.backup.path] }; }
  if (await client.config.verifyRemoteLinkPersistence(structuredClone(profile)) === false) throw new SyncError(REMOVED_LINKS_PENDING);
  await client.check?.(); remoteItemsCheckScope(client.config, pending, true);
  const blocker = removedLinksBlocker(profile, true); if (blocker) throw new SyncError(blocker);
  await removedLinksCheckPreparedReview(app, client, profile, pending);
  return completeRemovedLinks(app, client, profile, save);
}
async function removedLinksCheckPreparedReview(app, client, profile, pending) {
  const view = { ...profile }; delete view.remoteLinkReleasePending;
  const review = await reviewRemovedRemoteLinks(app, client, view);
  removedLinksSelection(profile, review, pending.entries.map(item => item.key), pending.mode);
  for (const item of pending.entries) {
    const row = review.rows.find(candidate => candidate.key === item.key);
    if (pending.mode === 'restore' && row.restoredHash !== item.restoredHash) throw new SyncError(REMOVED_LINKS_STALE);
  }
}
function removedLinksCancelledProfile(profile, pending) {
  const next = structuredClone(profile); next.remoteLinkReleases[pending.id].state = 'cancelled'; delete next.remoteLinkReleasePending; return next;
}
function removedLinksOriginalProfile(profile, pending) {
  const next = structuredClone(profile); delete next.remoteLinkReleases[pending.id]; delete next.remoteLinkReleasePending;
  if (!pending.archiveExisted) delete next.remoteLinkReleases;
  return next;
}
async function cancelRemovedRemoteLinks(app, client, profile, save) {
  const pending = await removedLinksValidatePending(app, client, profile);
  if (typeof client.config.verifyRemoteLinkPersistence !== 'function') throw new SyncError(REMOVED_LINKS_PENDING);
  const unstartedProfile = removedLinksOriginalProfile(profile, pending);
  let unstarted = false;
  try { unstarted = await client.config.verifyRemoteLinkPersistence(unstartedProfile) !== false; } catch { /* Require saved prepared intent below. */ }
  if (unstarted) { replacePathRecord(profile, unstartedProfile); return { released: 0, paths: [], remoteBackupPaths: [pending.backup.path] }; }
  if (await client.config.verifyRemoteLinkPersistence(structuredClone(profile)) === false) throw new SyncError(REMOVED_LINKS_PENDING);
  await client.check?.(); remoteItemsCheckScope(client.config, pending, true);
  const original = structuredClone(profile); replacePathRecord(profile, removedLinksCancelledProfile(profile, pending));
  try { await removedLinksPersist(client, profile, save); }
  catch (error) { replacePathRecord(profile, original); throw error; }
  return { released: 0, paths: [], remoteBackupPaths: [pending.backup.path] };
}
