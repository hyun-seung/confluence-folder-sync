const REMOTE_ITEMS_STALE = 'Confluence items or connection settings changed. Review the remote selection again.';
const REMOTE_TRASH_PENDING = 'Finish or check the pending Confluence trash operation before syncing.';
const REMOTE_TRASH_UNCERTAIN = 'The trash result is uncertain. Check Confluence; no delete request was repeated.';

function remoteItemsScope(config) {
  return { target: publicationTarget(config), context: config.connectionContext ?? null,
    exclusionKey: syncExclusionKey(config), settingsProof: pathSettingsProof(config) };
}
function remoteItemsCheckScope(config, expected, restart = false) {
  const actual = remoteItemsScope(config);
  if (actual.target !== expected.target || actual.settingsProof !== expected.settingsProof || actual.exclusionKey !== expected.exclusionKey ||
      !restart && JSON.stringify(actual.context) !== JSON.stringify(expected.context)) throw new SyncError(REMOTE_ITEMS_STALE);
}
function remoteItemsBlocker(profile, pendingAllowed = false) {
  if (profile.pageOrder) return PAGE_ORDER_PENDING;
  if (!pendingAllowed && profile.remoteTrash) return REMOTE_TRASH_PENDING;
  if (profile.localFolderCleanup || profile.folderNameOperation || profile.localPathOperation || profile.workingRootImport || profile.remoteLinkReleasePending ||
      profile.linkRepair || profile.reconnect?.state === 'pending' || profile.movedTo || pendingFolderImports(profile)) return 'Finish pending connection or folder changes before managing Confluence items.';
  return null;
}
function remoteItemsMappings(profile, id) {
  return [['pages', 'file:'], ['folders', 'dir:'], ['retiredFolders', 'dir:']].flatMap(([group, prefix]) =>
    Object.entries(profile[group] ?? {}).filter(([, entry]) => String(entry.id) === id).map(([key, entry]) => ({ group, key, prefix, entry })));
}
function remoteItemsOwnership(config, profile, id, kind) {
  const mappings = remoteItemsMappings(profile, id), target = publicationTarget(config);
  if (config.pendingRemoteItem?.(id)) throw new SyncError(REMOTE_TRASH_PENDING);
  for (const owner of [...(config.workingOwners?.(id) ?? []), ...(config.folderOwners?.(id) ?? [])]) {
    if (owner.target !== target || !mappings.some(mapping => mapping.key === (owner.path ?? owner.key))) throw new SyncError('Another saved connection owns this Confluence item.');
  }
  if (mappings.some(mapping => mapping.group === 'retiredFolders' || mappingInterrupted(mapping.entry) || mapping.entry.renamedFrom ||
      mapping.entry.structureMove || mapping.entry.remoteRemoved || kind === 'page' && mapping.group === 'folders')) throw new SyncError('Finish or repair this item’s existing connection before moving it to trash.');
  if (mappings.length > 1) throw new SyncError('This item has ambiguous ownership.');
  for (const mapping of mappings) {
    const path = mapping.key.slice(mapping.prefix.length);
    if (!visibleSourcePath(path, config.source)) throw new SyncError(REMOTE_ITEMS_STALE);
    assertSyncIncluded(config, path + (mapping.group === 'pages' ? '' : '/'));
  }
  return mappings;
}
function remoteItemsTrail(catalog, id, root) {
  const trail = [], visited = new Set();
  let current = id;
  while (current !== root) {
    if (visited.has(current)) throw new SyncError(REMOTE_ITEMS_STALE);
    visited.add(current);
    const item = catalog.get(current);
    if (!item || String(item.id) !== current || !['page', 'folder'].includes(item.type) || item.status !== 'current' || typeof item.title !== 'string') throw new SyncError(REMOTE_ITEMS_STALE);
    trail.unshift(item); current = numericId(item.parentId);
  }
  return trail;
}
function remoteItemsIdentity(remote, listed, client) {
  if (!remote || String(remote.id) !== String(listed.id) || remote.status !== 'current' ||
      String(remote.spaceId) !== String(client.spaceId) || String(remote.parentId) !== String(listed.parentId) ||
      remote.title !== listed.title || remote.type && remote.type !== listed.type || !Number.isSafeInteger(remote.version?.number) || remote.version.number < 1) throw new SyncError(REMOTE_ITEMS_STALE);
  return { id: String(remote.id), kind: listed.type, title: remote.title, parent: String(remote.parentId),
    version: remote.version.number, spaceId: String(remote.spaceId) };
}
async function remoteItemsChildren(client, kind, id) {
  if (typeof client.directChildren !== 'function') throw new SyncError('Direct child verification is unavailable. No items can be moved to trash.');
  const children = await client.directChildren(kind, id);
  if (!Array.isArray(children)) throw new SyncError(REMOTE_ITEMS_STALE);
  const ids = children.map(child => {
    if (!child || !['page', 'folder', 'database', 'embed', 'whiteboard'].includes(child.type) || child.status !== 'current' ||
        child.parentId !== undefined && String(child.parentId) !== id || typeof child.title !== 'string') throw new SyncError(REMOTE_ITEMS_STALE);
    return numericId(child.id);
  });
  if (new Set(ids).size !== ids.length) throw new SyncError(REMOTE_ITEMS_STALE);
  return ids.sort();
}
function remoteItemsExcluded(config, profile, trail, names) {
  if (!syncExclusionKey(config)) return false;
  for (const candidate of [trail, namedLogicalTrail(trail, names)]) {
    for (let index = 0; index < candidate.length; index++) {
      const item = candidate[index], path = config.source + '/' + candidate.slice(0, index + 1).map(node => node.title).join('/');
      if (isSyncExcluded(config, path + (item.type === 'folder' || index < candidate.length - 1 ? '/' : '.md'))) return true;
      for (const mapping of remoteItemsMappings(profile, String(item.id))) if (isSyncExcluded(config, mapping.key.slice(mapping.prefix.length) + (mapping.group === 'pages' ? '' : '/'))) return true;
    }
  }
  return remoteSyncExcluded(config, String(trail.at(-1).id), trail, profile, names);
}

// This list has no local writes. Titles are display strings, never vault paths.
async function reviewRemoteItems(app, client, profile, options = {}) {
  const scope = remoteItemsScope(client.config), config = client.config, rows = [], details = new Map(), names = new Map();
  await client.check?.();
  const catalog = await client.catalog();
  if (!(catalog instanceof Map)) throw new SyncError(REMOTE_ITEMS_STALE);
  if (catalog.has(String(config.folderId))) throw new SyncError(REMOTE_ITEMS_STALE);
  // Writes need current proof for the remaining selection and its ancestors,
  // rather than metadata/direct-child reads for unrelated branches. The fresh
  // complete catalog still detects new descendants and changed membership.
  let wanted = null;
  if (options.ids) {
    wanted = new Set();
    for (const id of options.ids) {
      const trail = remoteItemsTrail(catalog, numericId(id), String(config.folderId));
      if (!trail.length) throw new SyncError(REMOTE_ITEMS_STALE);
      for (const item of trail) wanted.add(String(item.id));
    }
  }
  const blocker = remoteItemsBlocker(profile);
  for (const [id, item] of catalog) {
    if (wanted && !wanted.has(String(id))) continue;
    await client.check?.(); remoteItemsCheckScope(config, scope);
    if (String(id) === String(config.folderId)) throw new SyncError(REMOTE_ITEMS_STALE);
    const row = { id: numericId(id), kind: item.type, title: typeof item.title === 'string' ? item.title : '',
      path: item.title ?? String(id), parent: String(item.parentId), children: [], selectable: false, reason: blocker,
      localPaths: remoteItemsMappings(profile, String(id)).map(mapping => mapping.key.slice(mapping.prefix.length)) };
    try {
      const trail = remoteItemsTrail(catalog, row.id, String(config.folderId));
      row.path = trail.map(node => node.title + ' [' + node.id + ']').join(' / ');
      row.depth = trail.length;
      const remote = row.kind === 'page' ? await client.page(row.id) : await client.get(API + '/folders/' + row.id);
      row.remote = remoteItemsIdentity(remote, item, client);
      details.set(row.id, row.remote);
      const logical = syncExclusionKey(config) ? await logicalTrailNames(client, trail, names) : [];
      row.names = logical;
      if (remoteItemsExcluded(config, profile, trail, logical)) throw new SyncError('This Confluence item is excluded from sync.');
      remoteItemsOwnership(config, profile, row.id, row.kind);
      row.mappingHash = await digest(JSON.stringify(remoteItemsMappings(profile, row.id)));
      row.children = await remoteItemsChildren(client, row.kind, row.id);
      const listedChildren = [...catalog.values()].filter(node => String(node.parentId) === row.id).map(node => numericId(node.id)).sort();
      if (JSON.stringify(row.children) !== JSON.stringify(listedChildren)) throw new SyncError(REMOTE_ITEMS_STALE);
      row.selectable = !blocker;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      row.reason = localizedError(error, config.language);
    }
    rows.push(row);
  }
  for (const row of rows) if (row.selectable) {
    try {
      row.ancestry = remoteItemsTrail(catalog, row.id, String(config.folderId)).slice(0, -1).map(node => {
        const detail = details.get(String(node.id));
        if (!detail || !rows.find(candidate => candidate.id === String(node.id))?.selectable) throw new SyncError('A parent item needs attention before this item can be managed.');
        return detail;
      });
    } catch (error) { row.selectable = false; row.reason = localizedError(error, config.language); }
  }
  for (const row of rows) row.fingerprint = await digest(JSON.stringify(row));
  rows.sort((left, right) => left.path.localeCompare(right.path));
  await client.check?.(); remoteItemsCheckScope(config, scope);
  return { ...scope, rows };
}

function remoteTrashSelection(review, selectedIds) {
  if (!Array.isArray(selectedIds) || !selectedIds.length || selectedIds.length > 500 || new Set(selectedIds).size !== selectedIds.length) throw new SyncError('Select between 1 and 500 Confluence items.');
  const selected = new Set(selectedIds.map(numericId));
  const rows = [...selected].map(id => {
    const row = review.rows.find(candidate => candidate.id === id);
    if (!row?.selectable) throw new SyncError(REMOTE_ITEMS_STALE);
    for (const child of row.children) if (!selected.has(child)) throw new SyncError('Select every child item explicitly before moving its parent to trash.');
    return row;
  });
  return rows.sort((left, right) => right.depth - left.depth || left.id.localeCompare(right.id));
}
async function remoteTrashSnapshot(client, row) {
  const listed = { ...row.remote, type: row.kind, parentId: row.parent };
  const remote = row.kind === 'page' ? await client.page(row.id, undefined, true) : await client.get(API + '/folders/' + row.id);
  const identity = remoteItemsIdentity(remote, listed, client);
  const snapshot = { ...identity, ancestry: row.ancestry, names: row.names, children: row.children, mappingHash: row.mappingHash };
  if (row.kind === 'page') {
    if (typeof remote.body?.storage?.value !== 'string') throw new SyncError(REMOTE_ITEMS_STALE);
    snapshot.storage = remote.body.storage.value;
    snapshot.bodyHash = await digest(snapshot.storage);
    snapshot.inventory = attachmentInventory(await client.attachments(row.id));
  }
  return snapshot;
}
async function prepareRemoteTrash(app, client, profile, review, selectedIds) {
  remoteItemsCheckScope(client.config, review);
  const blocker = remoteItemsBlocker(profile); if (blocker) throw new SyncError(blocker);
  const current = await reviewRemoteItems(app, client, profile, { ids: selectedIds }), selected = remoteTrashSelection(review, selectedIds), rows = [];
  remoteTrashSelection(current, selectedIds);
  for (const row of selected) {
    const fresh = current.rows.find(candidate => candidate.id === row.id);
    if (row.fingerprint !== fresh?.fingerprint) throw new SyncError(REMOTE_ITEMS_STALE);
    const snapshot = await remoteTrashSnapshot(client, fresh);
    if (snapshot.version !== row.remote.version) throw new SyncError(REMOTE_ITEMS_STALE);
    rows.push({ ...fresh, snapshot });
  }
  await client.check?.(); remoteItemsCheckScope(client.config, review);
  const plan = { ...remoteItemsScope(client.config), rows };
  plan.hash = await digest(JSON.stringify(plan));
  return plan;
}

function remoteTrashValidateJob(job, config) {
  if (!job || job.schema !== 1 || typeof job.id !== 'string' || !/^[a-f0-9-]{36}$/.test(job.id) ||
      !Array.isArray(job.rows) || !job.rows.length || job.rows.length > 500 || new Set(job.rows.map(row => row.id)).size !== job.rows.length) throw new SyncError(REMOTE_TRASH_UNCERTAIN);
  remoteItemsCheckScope(config, job, true);
  for (const row of job.rows) if (!['page', 'folder'].includes(row.kind) || numericId(row.id) !== row.id || row.id === String(config.folderId) ||
      !['planned', 'started', 'denied', 'confirmed'].includes(row.state) || row.snapshot?.id !== row.id || row.snapshot?.kind !== row.kind || !row.backup?.path) throw new SyncError(REMOTE_TRASH_UNCERTAIN);
}
async function remoteTrashPersist(client, profile, save) {
  if (typeof client.config.verifyRemoteTrashPersistence !== 'function') throw new SyncError('The Confluence trash journal could not be verified. No delete request was started.');
  await save();
  if (await client.config.verifyRemoteTrashPersistence(profile.remoteTrash ?? null) === false) throw new SyncError('The Confluence trash journal could not be verified. No delete request was started.');
}
async function remoteTrashBackup(app, client, row, root, check) {
  await check();
  await makeVaultFolders(app.vault, root, client.config.inbox);
  const text = JSON.stringify({ schema: 'confluence-remote-trash-backup/v1', target: publicationTarget(client.config),
    description: 'Storage body and attachment inventory; attachment binaries are not archived.', path: row.path, snapshot: row.snapshot }, null, 2) + '\n';
  const path = root + '/' + row.kind + '-' + row.id + '.json';
  await app.vault.create(path, text); await check();
  const receipt = { path, hash: await digest(text) };
  await verifyRemoteBackup(app, client.config, receipt);
  return receipt;
}
function remoteTrashMarkRemoved(profile, row, job) {
  for (const mapping of remoteItemsMappings(profile, row.id)) mapping.entry.remoteRemoved = {
    id: row.id, job: job.id, evidence: row.evidence, time: row.completedAt, backup: structuredClone(row.backup) };
}
function remoteTrashResult(job) {
  const backupPaths = job.rows.map(row => row.backup.path);
  return { trashed: job.rows.filter(row => row.state === 'confirmed').length,
    remaining: job.rows.filter(row => row.state !== 'confirmed').map(row => ({ path: row.path, reason: row.reason ?? REMOTE_TRASH_PENDING })),
    backupPaths, remoteBackupPaths: backupPaths };
}
async function remoteTrashRevalidate(app, client, profile, job) {
  remoteTrashValidateJob(job, client.config);
  // A fresh cache is essential after each confirmed deletion.
  const view = { ...profile }; delete view.remoteTrash;
  const current = await reviewRemoteItems(app, client, view, { ids: job.rows.filter(row => row.state !== 'confirmed').map(row => row.id) });
  const completed = new Set(job.rows.filter(row => row.state === 'confirmed').map(row => row.id));
  for (const row of job.rows.filter(item => item.state !== 'confirmed')) {
    const fresh = current.rows.find(item => item.id === row.id);
    if (!fresh?.selectable) throw new SyncError(REMOTE_ITEMS_STALE);
    const expected = structuredClone(row.snapshot);
    expected.children = expected.children.filter(id => !completed.has(id));
    if (JSON.stringify(await remoteTrashSnapshot(client, fresh)) !== JSON.stringify(expected)) throw new SyncError(REMOTE_ITEMS_STALE);
  }
  return current;
}

// REST DELETE has no documented conditional version/atomic emptiness guard.
// Rechecks reduce stale actions but cannot lock out an editor after the last read.
async function applyRemoteTrash(app, client, profile, save, plan, control = {}) {
  assertRemoteWrite(client); teamCheckGlobal(client.config);
  if (client.config.connectionMode === 'read-only') throw new SyncError('This connection is read-only.');
  const blocker = remoteItemsBlocker(profile); if (blocker) throw new SyncError(blocker);
  remoteItemsCheckScope(client.config, plan);
  const { hash, ...unsigned } = plan;
  if (await digest(JSON.stringify(unsigned)) !== hash) throw new SyncError(REMOTE_ITEMS_STALE);
  const check = async () => { await client.check?.(); await control.check?.(); remoteItemsCheckScope(client.config, plan); };
  await check();
  const current = await reviewRemoteItems(app, client, profile, { ids: plan.rows.map(row => row.id) });
  remoteTrashSelection(current, plan.rows.map(row => row.id));
  for (const row of plan.rows) {
    const fresh = current.rows.find(item => item.id === row.id);
    if (row.fingerprint !== fresh?.fingerprint || JSON.stringify(await remoteTrashSnapshot(client, fresh)) !== JSON.stringify(row.snapshot)) throw new SyncError(REMOTE_ITEMS_STALE);
  }
  const job = { schema: 1, id: crypto.randomUUID(), target: plan.target, settingsProof: plan.settingsProof,
    exclusionKey: plan.exclusionKey, createdAt: new Date().toISOString(), state: 'pending', rows: [] };
  const root = client.config.inbox + '/Remote backups/' + new Date().toISOString().replace(/[:.]/g, '-') + ' ' + job.id;
  for (const row of plan.rows) job.rows.push({ ...structuredClone(row), state: 'planned', backup: await remoteTrashBackup(app, client, row, root, check) });
  await check(); profile.remoteTrash = job;
  await remoteTrashPersist(client, profile, save);
  for (const row of job.rows) {
    let requested = false;
    try {
      await check();
      for (const item of job.rows) await verifyRemoteBackup(app, client.config, item.backup);
      await remoteTrashRevalidate(app, client, profile, job);
      if ((await remoteItemsChildren(client, row.kind, row.id)).length) throw new SyncError('Only empty items may be moved to trash. Review the child items first.');
      await check(); row.state = 'started';
      await remoteTrashPersist(client, profile, save);
      // Save/readback can take time or execute callbacks; recheck after it too.
      await remoteTrashRevalidate(app, client, profile, job);
      if ((await remoteItemsChildren(client, row.kind, row.id)).length) throw new SyncError(REMOTE_ITEMS_STALE);
      for (const item of job.rows) await verifyRemoteBackup(app, client.config, item.backup);
      await check();
      try { requested = true; await client.trash(row.kind, row.id); }
      catch (error) {
        if (error instanceof ApiError && [400, 401, 403, 405, 409, 429].includes(error.status)) row.state = 'denied';
        row.reason = localizedError(error, client.config.language); await remoteTrashPersist(client, profile, save); break;
      }
      // Do not invoke cancellation until the positive remote result is durable.
      row.state = 'confirmed'; row.evidence = 'delete-success'; row.completedAt = new Date().toISOString();
      remoteTrashMarkRemoved(profile, row, job); await remoteTrashPersist(client, profile, save);
      control.progress?.(job.rows.filter(item => item.state === 'confirmed').length, job.rows.length, row.path);
    } catch (error) {
      row.reason = localizedError(error, client.config.language);
      // A failure before the DELETE is positively known unstarted. A failed
      // result save after DELETE must retain confirmed/started evidence.
      if (row.state === 'started' && !requested) row.state = 'planned';
      else if (row.state === 'started' && !row.evidence) row.reason += ' ' + REMOTE_TRASH_UNCERTAIN;
      try { await remoteTrashPersist(client, profile, save); } catch { /* Keep the in-memory hold as well as the last durable intent. */ }
      break;
    }
  }
  if (job.rows.every(row => row.state === 'confirmed')) { job.state = 'complete'; await remoteTrashPersist(client, profile, save); }
  return remoteTrashResult(job);
}

async function reconcileRemoteTrash(app, client, profile, save, control = {}) {
  const job = profile.remoteTrash; remoteTrashValidateJob(job, client.config);
  for (const row of job.rows) {
    await client.check?.(); await control.check?.(); remoteItemsCheckScope(client.config, job, true);
    await verifyRemoteBackup(app, client.config, row.backup);
    if (row.state !== 'started') continue;
    try {
      const remote = typeof client.trashStatus === 'function' ? await client.trashStatus(row.kind, row.id) :
        row.kind === 'page' ? await client.page(row.id, undefined, true) : await client.get(API + '/folders/' + row.id);
      if (!remote || String(remote.id) !== row.id || String(remote.spaceId) !== String(client.spaceId) || remote.type && remote.type !== row.kind) throw new SyncError(REMOTE_TRASH_UNCERTAIN);
      if (remote.status !== 'trashed') { row.reason = REMOTE_TRASH_UNCERTAIN; continue; }
      row.state = 'confirmed'; row.evidence = 'explicit-trashed-read'; row.completedAt = new Date().toISOString(); delete row.reason;
      remoteTrashMarkRemoved(profile, row, job);
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      row.reason = REMOTE_TRASH_UNCERTAIN;
    }
  }
  if (job.rows.every(row => row.state === 'confirmed')) job.state = 'complete';
  await remoteTrashPersist(client, profile, save);
  return remoteTrashResult(job);
}

async function finishRemoteTrash(app, client, profile, save) {
  const job = profile.remoteTrash; remoteTrashValidateJob(job, client.config);
  await client.check?.();
  if (job.rows.some(row => row.state === 'started')) throw new SyncError(REMOTE_TRASH_UNCERTAIN);
  for (const row of job.rows) await verifyRemoteBackup(app, client.config, row.backup);
  remoteItemsCheckScope(client.config, job, true);
  profile.remoteTrashHistory ??= {};
  profile.remoteTrashHistory[job.id] = structuredClone({ ...job, state: job.state === 'complete' ? 'complete' : 'finished-partial', finishedAt: new Date().toISOString() });
  delete profile.remoteTrash;
  try { await remoteTrashPersist(client, profile, save); }
  catch (error) { profile.remoteTrash = job; throw error; }
  return remoteTrashResult(job);
}
