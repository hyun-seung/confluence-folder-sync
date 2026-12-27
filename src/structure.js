const STRUCTURE_STALE = 'The local structure or Confluence changed. Review the folder structure again.';
function structureOwner(client, profile, key, entry, kind = 'page', allowPending = false) {
  const config = client.config, retired = kind === 'folder';
  const owners = retired ? [...Object.entries(profile.folders ?? {}), ...Object.entries(profile.retiredFolders ?? {})] : Object.entries(profile.pages);
  if (!entry?.id || entry.id === config.folderId || owners.filter(([, value]) => value.id === entry.id).length !== 1) throw new SyncError('This item has ambiguous ownership.');
  const global = (retired ? config.folderOwners : config.workingOwners)?.(entry.id);
  if (global && (global.length !== 1 || global[0].target !== publicationTarget(config) || global[0].path !== key || retired && !global[0].retired)) throw new SyncError('This item has ambiguous ownership.');
  if (!retired) {
    const aliases = Object.entries(profile.folders).filter(([, folder]) => folder.id === entry.id);
    const folders = config.folderOwners?.(entry.id);
    if (aliases.length > 1 || Object.values(profile.retiredFolders ?? {}).some(folder => folder.id === entry.id) ||
        aliases.some(([, folder]) => folder.remoteKind !== 'page') ||
        folders && (folders.length !== aliases.length || folders.some(owner => owner.target !== publicationTarget(config) || owner.path !== aliases[0]?.[0] || owner.retired))) throw new SyncError('This item has ambiguous ownership.');
  }
  if (entry.authoritative || entry.workingImport || entry.creating || entry.trashPending && !allowPending) throw new SyncError('Finish or recover pending changes before whole-folder publication.');
  guardMappedPath(profile, key.slice(retired ? 4 : 5));
}
async function structureSnapshot(client, profile, key, catalog, kind = 'page') {
  const config = client.config, path = key.slice(kind === 'folder' ? 4 : 5);
  const entry = (kind === 'folder' ? profile.retiredFolders : profile.pages)?.[key];
  if (!visibleSourcePath(path, config.source)) throw new SyncError(STRUCTURE_STALE);
  assertSyncIncluded(config, path + (kind === 'folder' ? '/' : ''));
  structureOwner(client, profile, key, entry, kind);
  const trail = authorityTrail(catalog, entry.id, config.folderId);
  assertRemoteSyncIncluded(config, entry.id, trail, profile);
  const remote = kind === 'page' ? await client.page(entry.id, undefined, true) : await client.get(API + '/folders/' + entry.id);
  const listed = catalog.get(entry.id);
  if (!listed || listed.type !== kind || String(listed.parentId) !== String(remote.parentId) || normalized(listed.title) !== normalized(remote.title)) throw new SyncError(STRUCTURE_STALE);
  if (kind === 'folder') {
    if (entry.remoteKind === 'page' || Object.values(profile.pages).some(page => page.id === entry.id)) throw new SyncError('Pages used as structural parents are never cleanup targets.');
    const parentPathname = parentPath(path), parentEntry = profile.retiredFolders?.['dir:' + parentPathname] ?? profile.folders['dir:' + parentPathname];
    const parent = entry.parent ?? (parentPathname === config.source ? config.folderId : parentEntry?.id);
    confirmParent('folder', remote, entry, parent, entry.title ?? normalized(path.split('/').at(-1)), client.spaceId);
    if ([...catalog.values()].some(item => String(item.parentId) === entry.id)) throw new SyncError('Only verified empty folders can be moved to trash. Review again after page cleanup.');
    if (entry.nameProof?.ignored) throw new SyncError(TITLE_ONLY_WARNING);
    if (entry.movedTo || entry.nameProof || entry.recoveredName)
      checkPreviousFolder(client,profile,key,remote,await readFolderName(client,remote));
    return { id: entry.id, kind, title: remote.title, parent: String(remote.parentId), mappingHash: await digest(JSON.stringify(entry)) };
  }
  const recovered = entry.pending && remote.version.number === entry.version + 1 && remote.version.message === entry.pending.message;
  if (entry.renamedFrom && !recovered && profile.retiredFolders) {
    const paths = ancestors(entry.renamedFrom, config.source);
    for (const [index,path] of paths.entries()) {
      const folderKey = 'dir:' + path, previous = profile.retiredFolders[folderKey];
      if (!previous) continue;
      if (previous.nameProof?.ignored) await requireConfirmedAlias(client,previous,catalog);
      const ancestor = trail[index];
      if (ancestor?.type !== 'folder' || String(ancestor.id) !== previous.id) throw new SyncError(PREVIOUS_FOLDER_CHANGED);
      const current = await client.get(API + '/folders/' + previous.id);
      confirmParent('folder',current,previous,String(ancestor.parentId),ancestor.title,client.spaceId);
      checkPreviousFolder(client,profile,folderKey,current,await readFolderName(client,current));
    }
  }
  confirmParent('page', remote, entry, recovered ? entry.pending.parent ?? entry.parent : entry.parent, recovered ? entry.pending.title ?? entry.title : entry.title, client.spaceId);
  validateVersion(remote, entry);
  const body = remote.body?.storage?.value;
  if (typeof body !== 'string') throw new SyncError("Confluence did not return the page's storage body.");
  const bodyHash = await digest(body);
  if (recovered ? bodyHash !== (entry.pending.confirmedBodyHash ?? entry.pending.bodyHash) : entry.bodyHash && bodyHash !== entry.bodyHash) throw new SyncError(STRUCTURE_STALE);
  const files = await client.attachments(entry.id);
  if (entry.remoteAttachments && attachmentsConflict(entry, { assets: new Map(), diagrams: new Map() }, files)) throw new SyncError('Confluence attachments changed. Review the conflict before publishing.');
  return { id: entry.id, kind, title: remote.title, parent: String(remote.parentId), version: remote.version.number, bodyHash,
    inventory: attachmentInventory(files), mappingHash: await digest(JSON.stringify(entry)) };
}
function structureDependencies(profile, row) {
  const paths = [...row.dependencies];
  for (const [key, alias] of Object.entries(profile.folders)) {
    if (alias.remoteKind !== 'page' || !alias.structureMove || !pathIn(row.path, key.slice(4))) continue;
    const owner = Object.entries(profile.pages).filter(([, page]) => page.id === alias.id);
    if (owner.length !== 1 || owner[0][0] !== 'file:' + key.slice(4) + '.md') throw new SyncError('The matching Confluence folder hierarchy is missing or ambiguous.');
    const path = owner[0][0].slice(5);
    if (path !== row.path) paths.push(path);
  }
  return [...new Set(paths)];
}
async function structureReview(app, client, profile, progress) {
  const prior = client.reviewProgress;
  if (progress) client.reviewProgress = progress;
  try {
    await client.check?.();
    const config = client.config, tree = await preparedNotes(app, config, () => client.check?.(), undefined, profile, undefined, progress);
    tree.source = config.source;
    const catalog = await client.catalog();
    const review = await publicationReview(app, client, profile, tree, catalog, { structure: true });
    for (const row of review.rows) {
      const entry = profile.pages['file:' + row.path];
      try {
        if (row.status === 'Conflict') continue;
        row.dependencies = structureDependencies(profile, row);
        // A moved page already has a verified snapshot from publicationReview.
        if (entry?.id && !row.remote) row.remote = await structureSnapshot(client, profile, 'file:' + row.path, catalog);
        if (entry?.renamedFrom && row.status === 'Unchanged') row.status = 'Changed';
        row.move = Boolean(entry?.renamedFrom);
        row.from = entry?.renamedFrom ?? row.path;
      } catch (error) { if (error.name === 'AbortError') throw error; row.status = 'Conflict'; row.reason = localizedError(error, config.language); }
      row.fingerprint = await digest(JSON.stringify(row));
    }
    const folders = tree.folders.filter(path => !profile.folders['dir:' + path]?.id && !profile.retiredFolders?.['dir:' + path]?.id);
    const cleanup = [];
    for (const [key, entry] of Object.entries(profile.retiredFolders ?? {})) {
      const path = key.slice(4);
      if (!key.startsWith('dir:') || !visibleSourcePath(path, config.source) || isSyncExcluded(config, path + '/')) continue;
      const row = { key, path, id: entry.id, kind: 'folder', status: 'Trash' };
      try {
        if (app.vault.getAbstractFileByPath(path) || Object.values(profile.pages).some(page => page.renamedFrom || page.structureMove || page.pending || page.uploadIntents)) throw new SyncError('Finish the reviewed moves before cleaning up old folders.');
        row.remote = await structureSnapshot(client, profile, key, catalog, 'folder');
      } catch (error) { if (error.name === 'AbortError') throw error; row.status = 'Conflict'; row.reason = localizedError(error, config.language); }
      row.fingerprint = await digest(JSON.stringify(row)); cleanup.push(row);
    }
    await client.check?.();
    return { ...review, folders, cleanup, inputKey: await digest(JSON.stringify([tree.notes.map(note => [note.path, note.inputHash]), tree.folders, profile.pages, profile.folders, profile.retiredFolders ?? {}])) };
  } finally { client.reviewProgress = prior; }
}
async function applyStructure(app, client, profile, save, review, paths, cleanupKeys = [], control = {}) {
  assertLocalPathWritersReady(profile);
  const oldCheck = client.check, scope = syncExclusionGuard(client.config, review.exclusionKey ?? '');
  const check = async () => { scope(); await oldCheck?.(); await control.check?.(); scope(); };
  client.check = check;
  const result = { published: 0, trashed: 0, backupPaths: [], remaining: [], publicationRemaining: [] };
  try {
    assertRemoteWrite(client); teamCheckGlobal(client.config);
    if (paths.length && cleanupKeys.length) throw new SyncError('Apply document changes first, then review old folders again for cleanup.');
    const current = await structureReview(app, client, profile, control.stage);
    if (review.inputKey !== current.inputKey) throw new SyncError(STRUCTURE_STALE);
    const chosen = authoritySelected(review, current, paths, cleanupKeys);
    const batchRoot = client.config.inbox + '/Remote backups/' + new Date().toISOString().replace(/[:.]/g, '-') + ' ' + crypto.randomUUID(), backups = new Map();
    for (const row of [...chosen.notes.filter(row => row.remote), ...chosen.cleanup]) {
      await check(); control.stage?.({ phase: 'backups', current: row.path, total: null });
      const receipt = await saveRemoteBackup(app, client, profile, row, check, batchRoot, structureSnapshot);
      backups.set(row.path, receipt); result.backupPaths.push(receipt.path);
    }
    const refreshed = await structureReview(app, client, profile, control.stage);
    if (review.inputKey !== refreshed.inputKey) throw new SyncError(STRUCTURE_STALE);
    authoritySelected(review, refreshed, paths, cleanupKeys);
    const run = { id: crypto.randomUUID(), target: review.target, paths: [...paths], cleanup: [...cleanupKeys], backups: [...backups], state: 'prepared' };
    profile.structureRuns ??= []; profile.structureRuns = profile.structureRuns.filter(item => item.state !== 'complete').concat(profile.structureRuns.filter(item => item.state === 'complete').slice(-19)); profile.structureRuns.push(run); await check(); await save();
    if (paths.length) {
      const tree = await preparedNotes(app, client.config, check, undefined, profile, undefined, control.stage); tree.source = client.config.source;
      const subset = selectionTree(tree, paths);
      subset.notes.sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path));
      const publisher = new Publisher(client, app, profile, save, false, true), catalog = await client.catalog();
      const checkInputs = async note => { await check(); for (const item of note ? [note] : subset.notes) await checkPublicationInput(app, item, client.config.source, client.config, profile); };
      await publisher.plan(subset, catalog);
      const expectedIds = new Map(chosen.notes.filter(row => row.id).map(row => ['file:' + row.path, row.id]));
      const beforeMutation = async (kind, key) => {
        await checkInputs();
        for (const receipt of backups.values()) await verifyRemoteBackup(app, client.config, receipt);
        if (expectedIds.has(key) && profile.pages[key]?.id !== expectedIds.get(key)) throw new SyncError(STRUCTURE_STALE);
        if (kind === 'page' && profile.pages[key]?.id) await structureSnapshot(client, profile, key, await client.catalog());
        else {
          const path = key.slice(kind === 'page' ? 5 : 4), title = kind === 'page' ? subset.notes.find(note => note.path === path)?.title : subset.folderNames[path].title;
          const parent = parentPath(path) === client.config.source ? client.config.folderId : profile.folders['dir:' + parentPath(path)]?.id;
          const matches = kind === 'page' ? await client.pageTitles(title) : [...(await client.catalog()).values()].filter(item => String(item.parentId) === parent && normalized(item.title).toLowerCase() === title.toLowerCase());
          if (matches.length) throw new SyncError(STRUCTURE_STALE);
        }
        await checkInputs();
      };
      try {
        await publisher.publish(subset, catalog, { ...control, check: checkInputs, beforeMutation });
        result.published = paths.length; run.state = 'complete'; await save();
      } catch (error) {
        run.state = 'interrupted'; await save();
        result.publicationRemaining = paths.filter(path => profile.pages['file:' + path]?.renamedFrom || profile.pages['file:' + path]?.pending || profile.pages['file:' + path]?.inputHash !== subset.notes.find(note => note.path === path)?.inputHash);
        result.published = paths.length - result.publicationRemaining.length;
        result.publicationError = localizedError(error, client.config.language); return result;
      }
    }
    for (const row of chosen.cleanup.sort((a, b) => b.path.split('/').length - a.path.split('/').length)) {
      const entry = profile.retiredFolders[row.key]; let started = false;
      try {
        await check();
        const fresh = await structureReview(app, client, profile, control.stage), selected = fresh.cleanup.find(item => item.key === row.key);
        if (!selected || selected.status !== 'Trash' || selected.fingerprint !== row.fingerprint) throw new SyncError(STRUCTURE_STALE);
        await verifyRemoteBackup(app, client.config, backups.get(row.path));
        entry.trashPending = { backup: backups.get(row.path), remote: row.remote, state: 'prepared' }; await save(); await check();
        // Recheck catalog and emptiness after the durable journal, immediately before DELETE.
        const pending = entry.trashPending; delete entry.trashPending;
        let snapshot;
        try { snapshot = await structureSnapshot(client, profile, row.key, await client.catalog(), 'folder'); }
        finally { entry.trashPending = pending; }
        if (JSON.stringify(snapshot) !== JSON.stringify(row.remote)) throw new SyncError(STRUCTURE_STALE);
        await check(); started = true; await client.trash('folder', row.id);
        entry.trashPending.state = 'confirmed'; await save();
        profile.trashed ??= {}; profile.trashed[row.key] = structuredClone(entry); delete profile.retiredFolders[row.key]; await save(); result.trashed++;
      } catch (error) {
        if (entry?.trashPending) { entry.trashPending.state = !started ? 'not-started' : error instanceof ApiError && [400,401,403,404,409,429].includes(error.status) ? 'denied' : 'uncertain'; await save(); }
        result.remaining.push({ path: row.path, reason: localizedError(error, client.config.language) });
        for (const pending of chosen.cleanup) if (pending.key !== row.key && profile.retiredFolders[pending.key] && !result.remaining.some(item => item.path === pending.path)) result.remaining.push({ path: pending.path, reason: translate(client.config.language, 'Not attempted') });
        break;
      }
    }
    if (cleanupKeys.length) { run.state = result.remaining.length ? 'interrupted' : 'complete'; await save(); }
    return result;
  } finally { client.check = oldCheck; }
}
async function recoverStructureTrash(app, client, profile, save, key) {
  const entry = profile.retiredFolders?.[key], pending = entry?.trashPending;
  if (!pending) throw new SyncError('No pending cleanup was found.');
  await client.check?.();
  if (!key.startsWith('dir:') || !visibleSourcePath(key.slice(4), client.config.source)) throw new SyncError(STRUCTURE_STALE);
  assertSyncIncluded(client.config, key.slice(4) + '/');
  structureOwner(client, profile, key, entry, 'folder', true);
  await verifyRemoteBackup(app, client.config, pending.backup);
  const remote = await client.get(API + '/folders/' + entry.id);
  await client.check?.();
  if (String(remote.id) !== entry.id || String(remote.spaceId) !== client.spaceId) throw new SyncError(STRUCTURE_STALE);
  if (remote.status === 'trashed') { profile.trashed ??= {}; profile.trashed[key] = structuredClone(entry); delete profile.retiredFolders[key]; await save(); return; }
  if (remote.status !== 'current' || !['denied','not-started'].includes(pending.state)) throw new SyncError('The cleanup result is uncertain. Inspect Confluence before retrying; no mutation was repeated.');
  delete entry.trashPending;
  try { await structureSnapshot(client, profile, key, await client.catalog(), 'folder'); await save(); }
  catch (error) { entry.trashPending = pending; throw error; }
}
