const AUTHORITY_STALE = 'The source, mapping or Confluence page changed. Review the whole folder again.';
const AUTHORITY_PENDING = 'A reviewed publication is unfinished. Recover it from the whole-folder review before using normal publishing.';
function authorityTrail(catalog, id, root) {
  const trail = [], seen = new Set(); let item = catalog.get(id);
  while (item) {
    if (seen.has(String(item.id)) || item.status !== 'current' || !['page', 'folder'].includes(item.type)) throw new SyncError(AUTHORITY_STALE);
    seen.add(String(item.id)); trail.unshift(item);
    if (String(item.parentId) === root) return trail;
    item = catalog.get(String(item.parentId));
  }
  throw new SyncError('The mapped item is outside the current target hierarchy.');
}
function authorityOwner(config, profile, key, entry, kind = 'page') {
  const entries = kind === 'page' ? profile.pages : profile.folders;
  if (!entry?.id || Object.entries(entries).filter(([, value]) => value.id === entry.id).length !== 1) throw new SyncError('This item has ambiguous ownership.');
  const owners = (kind === 'page' ? config.workingOwners : config.folderOwners)?.(entry.id);
  if (owners && (owners.length !== 1 || owners[0].target !== publicationTarget(config) || owners[0].path !== key)) throw new SyncError('This item has ambiguous ownership.');
  guardMappedPath(profile, key.slice(kind === 'page' ? 5 : 4));
  if (entry.trashPending || entry.renamedFrom || entry.creating || entry.workingImport || (!entry.authoritative && mappingInterrupted(entry))) throw new SyncError('Finish or recover pending changes before whole-folder publication.');
}
async function authoritySnapshot(client, profile, key, catalog, kind = 'page') {
  const config = client.config, path = key.slice(kind === 'page' ? 5 : 4), entry = (kind === 'page' ? profile.pages : profile.folders)[key];
  assertSyncIncluded(config, path + (kind === 'folder' ? '/' : ''));
  authorityOwner(config, profile, key, entry, kind);
  const trail = authorityTrail(catalog, entry.id, config.folderId);
  assertRemoteSyncIncluded(config, entry.id, trail, profile);
  const expectedParent = parentPath(path) === config.source ? config.folderId : profile.folders['dir:' + parentPath(path)]?.id;
  if (!expectedParent) throw new SyncError(AUTHORITY_STALE);
  const remote = kind === 'page' ? await client.page(entry.id, undefined, true) : await client.get(API + '/folders/' + entry.id);
  const title = entry.title ?? normalized(path.split('/').at(-1));
  confirmParent(kind, remote, entry, expectedParent, title, client.spaceId);
  const listed = catalog.get(entry.id);
  if (listed.type !== kind || String(listed.parentId) !== String(remote.parentId) || normalized(listed.title) !== normalized(remote.title)) throw new SyncError(AUTHORITY_STALE);
  if (kind === 'folder') {
    if (entry.remoteKind === 'page') throw new SyncError('Pages used as structural parents are never cleanup targets.');
    return { id: entry.id, title: remote.title, parent: String(remote.parentId), kind, mappingHash: await digest(JSON.stringify(entry)) };
  }
  const body = remote.body?.storage?.value;
  if (typeof body !== 'string') throw new SyncError('Confluence did not return the page\'s storage body.');
  const inventory = attachmentInventory(await client.attachments(entry.id));
  return { id: entry.id, title: remote.title, parent: String(remote.parentId), kind, version: remote.version.number,
    bodyHash: await digest(body), inventory, mappingHash: await digest(JSON.stringify(entry)) };
}
async function authoritativeReview(app, client, profile, progress, options = {}) {
  const previous = client.reviewProgress;
  if (progress) client.reviewProgress = progress;
  try { return await buildAuthoritativeReview(app, client, profile, options); }
  finally { client.reviewProgress = previous; }
}
async function buildAuthoritativeReview(app, client, profile, options = {}) {
  await client.check?.();
  const notePath=options.notePath;
  const config = client.config, tree = await preparedNotes(app, config, () => client.check?.(), notePath?new Set([notePath]):undefined, profile, undefined, event => reportReview(client, event));
  if (notePath) {
    const entry=profile.pages['file:'+notePath],note=tree.notes[0];
    if (tree.notes.length!==1 || note.path!==notePath || !entry?.id || entry.renamedFrom || entry.structureMove ||
        entry.syncContentReview || mappingInterrupted(entry) || usesCurrentFolderTitles(profile) ||
        tree.folders.some(path=>!profile.folders['dir:'+path]?.id) ||
        tree.namingNotes.filter(title=>title.toLowerCase()===note.title.toLowerCase()).length!==1)
      throw new SyncError(RESOLUTION_STALE);
  }
  reportReview(client, { phase: 'catalog', done: 0, total: null });
  const catalog = await client.catalog();
  const copy = structuredClone(profile), snapshots = new Map(), failures = new Map();
  let checked = 0;
  const linkedCount = tree.notes.filter(note => profile.pages['file:' + note.path]?.id).length;
  reportReview(client, { phase: 'incoming', done: 0, total: linkedCount });
  for (const note of tree.notes) {
    const key = 'file:' + note.path, entry = profile.pages[key];
    if (!entry?.id) continue;
    reportReview(client, { phase: 'incoming', current: note.path });
    try {
      const snapshot = await authoritySnapshot(client, profile, key, catalog);
      if (entry.title !== note.title) throw new SyncError('Finish or recover pending changes before whole-folder publication.');
      snapshots.set(note.path, snapshot);
      if (entry.authoritative?.readyForReview && (entry.pending || Object.keys(entry.uploadIntents ?? {}).length)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
      const baseline = copy.pages[key]; delete baseline.authoritative;
      if (!entry.authoritative || entry.authoritative.readyForReview) {
        delete baseline.pending; delete baseline.uploadIntents;
        // A confirmed server representation can differ from our desired output.
        // Preserve both baselines only while the actual stored body/inventory still
        // match. Independent remote edits must still be deliberately replaced.
        const confirmed = entry.bodyHash === snapshot.bodyHash && entry.version === snapshot.version &&
          JSON.stringify(entry.remoteAttachments) === JSON.stringify(snapshot.inventory);
        if (!confirmed || entry.authoritative?.readyForReview) {
          Object.assign(baseline, { version: snapshot.version, bodyHash: snapshot.bodyHash, outputHash: snapshot.bodyHash, remoteAttachments: snapshot.inventory });
          delete baseline.migratedInputHash; delete baseline.inputHash; baseline.formatRevision = MARKDOWN_FORMAT_REVISION;
        }
      } else if (entry.authoritative.inputHash !== note.inputHash) throw new SyncError(AUTHORITY_STALE);
    } catch (error) { if (error.name === 'AbortError') throw error; failures.set(note.path, error); }
    reportReview(client, { phase: 'incoming', done: ++checked, total: linkedCount });
  }
  const publication = await publicationReview(app, client, copy, tree, catalog,{existingFoldersOnly:Boolean(notePath)});
  for (const row of publication.rows) {
    const failure = failures.get(row.path), entry = profile.pages['file:' + row.path];
    if (failure) { row.status = 'Conflict'; row.reason = localizedError(failure, config.language); }
    if (snapshots.has(row.path)) row.remote = snapshots.get(row.path);
    if (entry?.authoritative && !failure && row.status !== 'Conflict') { row.status = 'Changed'; row.recovery = entry.authoritative.readyForReview ? 'authoritative-reapproval' : 'authoritative'; }
    if (entry?.authoritative && !entry.authoritative.readyForReview) { row.previousPublication = true; row.previousMappingHash = await digest(JSON.stringify(entry)); }
    if (options.forceRepublish && row.status === 'Unchanged') { row.status = 'Changed'; row.forceRepublish = true; }
    row.fingerprint = await digest(JSON.stringify(row));
  }
  const cleanup = [];
  if (notePath) {
    // Keep the namespace and ancestor checks. A one-note decision never
    // authorizes a create, a move, another page, or a cleanup.
    const row=publication.rows[0],note=tree.notes[0];
    if (publication.rows.length!==1 || row.path!==notePath || row.status!=='Changed' ||
        !row.remote || row.remote.id!==row.id || row.recovery || row.dependencies.length)
      throw new SyncError('This note needs a full review. Check its links, attachments and location before uploading.');
    publication.notePath=notePath;
    publication.sourceHash=note.sourceHash;
    publication.assetCount=note.assets.size+note.diagrams.size;
  }
  reportReview(client, { phase: 'cleanup', total: null });
  for (const [key, entry] of notePath ? [] : Object.entries(profile.pages)) {
    const path = key.slice(5);
    if (!key.startsWith('file:') || !visibleSourcePath(path, config.source) || isSyncExcluded(config, path) || app.vault.getAbstractFileByPath(path)) continue;
    const row = { key, path, kind: 'page', id: entry.id, status: 'Trash' };
    reportReview(client, { phase: 'cleanup', current: path });
    try {
      if (Object.values(profile.folders).some(folder => folder.remoteKind === 'page' && folder.id === entry.id)) throw new SyncError('Pages used as structural parents are never cleanup targets.');
      row.remote = await authoritySnapshot(client, profile, key, catalog);
      if (entry.authoritative) throw new SyncError(AUTHORITY_PENDING);
    } catch (error) { if (error.name === 'AbortError') throw error; row.status = 'Conflict'; row.reason = localizedError(error, config.language); }
    row.fingerprint = await digest(JSON.stringify(row)); cleanup.push(row);
  }
  for (const [key, entry] of notePath ? [] : Object.entries(profile.folders)) {
    const path = key.slice(4);
    if (!key.startsWith('dir:') || !visibleSourcePath(path, config.source) || isSyncExcluded(config, path + '/') || app.vault.getAbstractFileByPath(path)) continue;
    const row = { key, path, kind: 'folder', id: entry.id, status: 'Trash' };
    reportReview(client, { phase: 'cleanup', current: path });
    try {
      row.remote = await authoritySnapshot(client, profile, key, catalog, 'folder');
      const children = [...catalog.values()].filter(item => String(item.parentId) === entry.id);
      // Only an actually empty folder is reviewed for deletion. A folder with reviewed
      // page cleanup can be included after that cleanup and a fresh review.
      if (children.length) throw new SyncError('Only verified empty folders can be moved to trash. Review again after page cleanup.');
    } catch (error) { if (error.name === 'AbortError') throw error; row.status = 'Conflict'; row.reason = localizedError(error, config.language); }
    row.fingerprint = await digest(JSON.stringify(row)); cleanup.push(row);
  }
  await client.check?.(); assertSyncExclusionKey(config, tree.exclusionKey ?? '');
  return { ...publication, cleanup, forceRepublish: options.forceRepublish === true, inputKey: await digest(JSON.stringify([tree.notes.map(note => [note.path, note.inputHash]), tree.folders,
    profile.folders, profile.retiredFolders ?? {}])), target: publicationTarget(config) };
}
function authoritySelected(review, current, paths, cleanupKeys) {
  if (review.notePath!==current.notePath || review.notePath && (review.forceRepublish || paths.length!==1 ||
      paths[0]!==review.notePath || cleanupKeys.length || current.sourceHash!==review.sourceHash ||
      current.assetCount!==review.assetCount)) throw new SyncError(AUTHORITY_STALE);
  if (review.target !== current.target || review.connectionContext !== current.connectionContext || review.exclusionKey !== current.exclusionKey || review.inputKey !== current.inputKey || review.forceRepublish !== current.forceRepublish) throw new SyncError(AUTHORITY_STALE);
  const choose = (before, after, keys, field, eligible) => {
    if (new Set(keys).size !== keys.length) throw new SyncError(AUTHORITY_STALE);
    return keys.map(key => {
      const old = before.find(row => row[field] === key), row = after.find(row => row[field] === key);
      if (!old || !row || !eligible(row) || row.fingerprint !== old.fingerprint) throw new SyncError(AUTHORITY_STALE);
      return row;
    });
  };
  const notes = choose(review.rows, current.rows, paths, 'path', row => ['New', 'Changed'].includes(row.status));
  const cleanup = choose(review.cleanup, current.cleanup, cleanupKeys, 'key', row => row.status === 'Trash');
  for (const row of notes) if (row.dependencies.some(path => !paths.includes(path))) throw new SyncError('Also select the unpublished notes referenced by your selection.');
  if (!notes.length && !cleanup.length) throw new SyncError('Select at least one eligible note.');
  return { notes, cleanup };
}
async function saveRemoteBackup(app, client, profile, row, check = () => {}, batchRoot, snapshotter = authoritySnapshot) {
  await check();
  const catalog = await client.catalog(), snapshot = await snapshotter(client, profile, row.key ?? 'file:' + row.path, catalog, row.kind ?? 'page');
  if (JSON.stringify(snapshot) !== JSON.stringify(row.remote)) throw new SyncError(AUTHORITY_STALE);
  const remote = snapshot.kind === 'page' ? await client.page(snapshot.id, undefined, true) : null;
  if (remote && (remote.version.number !== snapshot.version || await digest(remote.body?.storage?.value ?? '') !== snapshot.bodyHash)) throw new SyncError(AUTHORITY_STALE);
  const root = batchRoot ?? client.config.inbox + '/Remote backups/' + new Date().toISOString().replace(/[:.]/g, '-') + ' ' + crypto.randomUUID();
  await makeVaultFolders(app.vault, root, client.config.inbox);
  const text = JSON.stringify({ schema: 'confluence-storage-backup/v1', description: 'Storage body and attachment inventory; attachment binaries are not archived.',
    target: publicationTarget(client.config), path: row.path, ...snapshot, storage: remote?.body.storage.value ?? null }, null, 2) + '\n';
  const path = root + '/' + snapshot.kind + '-' + snapshot.id + '.json';
  await check(); await app.vault.create(path, text); await check();
  const file = app.vault.getFileByPath(path);
  if (!file || await app.vault.read(file) !== text) throw new SyncError('The remote backup could not be verified. No destructive write was started.');
  return { path, hash: await digest(text) };
}
async function verifyRemoteBackup(app, config, receipt) {
  if (!receipt || vaultPath(receipt.path) !== receipt.path || !receipt.path.startsWith(config.inbox + '/Remote backups/') || pathIn(receipt.path, config.source)) throw new SyncError('The remote backup could not be verified. No destructive write was started.');
  const file = app.vault.getFileByPath(receipt.path);
  if (!file || await digest(await app.vault.read(file)) !== receipt.hash) throw new SyncError('The remote backup could not be verified. No destructive write was started.');
}
// A management route must carry the original pending body proof across pending
// removal. Never derive completion evidence from a newly observed entry.bodyHash.
async function authoritativeCompletionWitness(app, client, path, entry, remote) {
  const config = client.config, target = publicationTarget(config), authority = entry.authoritative, pending = entry.pending;
  const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (!authority || !pending || !visibleSourcePath(path, config.source) ||
      authority.target !== undefined && authority.target !== target || authority.id !== undefined && authority.id !== entry.id ||
      authority.title !== undefined && authority.title !== entry.title || authority.parent !== undefined && authority.parent !== entry.parent ||
      entry.version !== authority.approvedVersion || remote.page.version.number !== entry.version + 1 ||
      String(remote.page.id) !== entry.id || remote.page.version.message !== pending.message ||
      remote.page.title !== entry.title || String(remote.page.parentId) !== entry.parent ||
      pending.title !== entry.title || pending.parent !== entry.parent || pending.inputHash !== authority.inputHash ||
      !validHash(pending.bodyHash) || pending.confirmedBodyHash !== undefined && !validHash(pending.confirmedBodyHash) ||
      remote.bodyHash !== (pending.confirmedBodyHash ?? pending.bodyHash) ||
      pending.message !== 'Confluence Folder Sync ' + entry.ticket + ' ' + pending.bodyHash.slice(0, 24)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  assertSyncIncluded(config, path);
  await verifyRemoteBackup(app, config, authority.backup); await client.check?.();
  let backup;
  try { backup = JSON.parse(await app.vault.read(app.vault.getFileByPath(authority.backup.path))); }
  catch { throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN); }
  if (backup.schema !== 'confluence-storage-backup/v1' || backup.target !== target || backup.path !== path || backup.kind !== 'page' ||
      backup.id !== entry.id || backup.title !== entry.title || backup.parent !== entry.parent || backup.version !== authority.approvedVersion ||
      typeof backup.storage !== 'string' || await digest(backup.storage) !== backup.bodyHash) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  const files = remote.files;
  for (const [name, intent] of Object.entries(entry.uploadIntents ?? {})) {
    const found = files.filter(file => file.title === name);
    if (!validHash(intent.hash) || !Number.isSafeInteger(intent.size) || found.length !== 1 || found[0].comment !== intent.hash ||
        found[0].fileSize !== intent.size || found[0].version?.number !== 1) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  }
  if (!entry.remoteAttachments || attachmentsConflict(entry, { assets: new Map(), diagrams: new Map() }, files)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  const proof = { schema: 'authoritative-completion/v1', target, path, id: entry.id, title: entry.title, parent: entry.parent,
    approvedVersion: authority.approvedVersion, version: remote.page.version.number, backupHash: authority.backup.hash,
    pending: { bodyHash: pending.bodyHash, confirmedBodyHash: pending.confirmedBodyHash ?? null, message: pending.message,
      sourceHash: pending.sourceHash, inputHash: pending.inputHash, formatRevision: pending.formatRevision ?? 0 },
    bodyHash: remote.bodyHash, inventoryHash: await digest(JSON.stringify(attachmentInventory(files))) };
  return { ...proof, proofHash: await digest(JSON.stringify(proof)) };
}
async function validateAuthoritativeCompletionWitness(config, path, entry, page, bodyHash, inventory) {
  const authority = entry.authoritative, witness = authority?.completionWitness;
  if (!witness || witness.schema !== 'authoritative-completion/v1' || !witness.pending) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  const { proofHash, ...proof } = witness, pending = witness.pending;
  const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
  if (await digest(JSON.stringify(proof)) !== proofHash || witness.target !== publicationTarget(config) || witness.path !== path ||
      witness.id !== entry.id || witness.title !== entry.title || witness.parent !== entry.parent || witness.backupHash !== authority.backup?.hash ||
      witness.approvedVersion !== authority.approvedVersion || witness.version !== authority.approvedVersion + 1 || witness.version !== entry.version ||
      String(page.id) !== witness.id || page.version.number !== witness.version || page.version.message !== pending.message ||
      page.title !== witness.title || String(page.parentId) !== witness.parent || !validHash(pending.bodyHash) ||
      pending.confirmedBodyHash !== null && !validHash(pending.confirmedBodyHash) ||
      pending.message !== 'Confluence Folder Sync ' + entry.ticket + ' ' + pending.bodyHash.slice(0, 24) ||
      pending.inputHash !== authority.inputHash || pending.inputHash !== entry.inputHash || pending.sourceHash !== entry.sourceHash ||
      pending.bodyHash !== entry.outputHash || witness.bodyHash !== (pending.confirmedBodyHash ?? pending.bodyHash) ||
      witness.bodyHash !== bodyHash || witness.bodyHash !== entry.bodyHash ||
      witness.inventoryHash !== await digest(JSON.stringify(inventory))) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
  return witness;
}
async function publishAuthoritative(app, client, profile, save, review, paths, cleanupKeys = [], control = {}) {
  assertLocalPathWritersReady(profile);
  const options={forceRepublish:review.forceRepublish,notePath:review.notePath};
  const originalCheck = client.check, exclusionKey = review.exclusionKey ?? '';
  const check = async () => { assertSyncExclusionKey(client.config, exclusionKey); await originalCheck?.(); await control.check?.(); assertSyncExclusionKey(client.config, exclusionKey); };
  client.check = check;
  const result = { published: 0, trashed: 0, remaining: [], publicationRemaining: [], backupPaths: [] };
  try {
    assertRemoteWrite(client);
    teamCheckPaths(client.config,profile,paths);
    if (cleanupKeys.length || !review.notePath) teamCheckGlobal(client.config);
    await check();
    control.stage?.({ phase: 'revalidation', total: null });
    const current = await authoritativeReview(app, client, profile, control.stage, options), chosen = authoritySelected(review, current, paths, cleanupKeys);
    const backups = new Map(), batchRoot = client.config.inbox + '/Remote backups/' + new Date().toISOString().replace(/[:.]/g, '-') + ' ' + crypto.randomUUID();
    // Complete every required backup before the first mutation or mapping change.
    const backupRows = [...chosen.notes.filter(row => row.remote), ...chosen.cleanup];
    let backupDone = 0;
    for (const row of backupRows) {
      control.stage?.({ phase: 'backups', current: row.path, done: backupDone, total: backupRows.length });
      const entry = profile.pages['file:' + row.path];
      const receipt = row.kind !== 'folder' && entry?.authoritative?.backup && !entry.authoritative.readyForReview ? entry.authoritative.backup : await saveRemoteBackup(app, client, profile, row, check, batchRoot);
      await verifyRemoteBackup(app, client.config, receipt); backups.set(row.path, receipt); result.backupPaths.push(receipt.path);
      control.stage?.({ phase: 'backups', current: row.path, done: ++backupDone, total: backupRows.length });
    }
    await check();
    const refreshed = await authoritativeReview(app, client, profile, control.stage, options);
    authoritySelected(review, refreshed, paths, cleanupKeys);
    const tree = await preparedNotes(app, client.config, check, review.notePath?new Set(paths):undefined, profile), subset = selectionTree(tree, paths);
    if (await digest(JSON.stringify([tree.notes.map(note => [note.path, note.inputHash]), tree.folders, profile.folders, profile.retiredFolders ?? {}])) !== current.inputKey) throw new SyncError(AUTHORITY_STALE);
    const approvedInputs = new Map(chosen.notes.map(row => [row.path, row.inputHash]));
    for (const note of subset.notes) { if (note.inputHash !== approvedInputs.get(note.path)) throw new SyncError(AUTHORITY_STALE); await checkPublicationInput(app, note, client.config.source, client.config, profile); }
    for (const row of chosen.notes.filter(row => row.remote)) {
      const entry = profile.pages['file:' + row.path];
      if (!entry.authoritative || entry.authoritative.readyForReview) {
        const previous = structuredClone(entry); delete previous.authoritative;
        Object.assign(entry, { version: row.remote.version, bodyHash: row.remote.bodyHash, outputHash: row.remote.bodyHash, remoteAttachments: row.remote.inventory,
          authoritative: { schema: 1, target: publicationTarget(client.config), id: entry.id, title: entry.title, parent: entry.parent, previous, backup: backups.get(row.path), inputHash: row.inputHash, approvedVersion: row.remote.version } });
        delete entry.migratedInputHash; delete entry.inputHash; entry.formatRevision = MARKDOWN_FORMAT_REVISION;
        await save();
      }
    }
    const publisher = new Publisher(client, app, profile, save, true);
    publisher.forcePaths = new Set(chosen.notes.filter(row => row.forceRepublish).map(row => row.path));
    if (subset.notes.length) {
      const catalog = await client.catalog();
      await publisher.plan(subset, catalog);
      if (review.notePath && [...publisher.folderProofs.values()].some(proof=>proof.needsWrite))
        throw new SyncError(FOLDER_NAME_STALE);
      try { await publisher.publish(subset, catalog, { ...control, check: async note => {
        await check();
        for (const item of note ? [note] : subset.notes) {
          if (item.inputHash !== approvedInputs.get(item.path)) throw new SyncError(AUTHORITY_STALE);
          await checkPublicationInput(app, item, client.config.source, client.config, profile);
          const entry = profile.pages['file:' + item.path];
          if (entry?.authoritative) { if (entry.authoritative.readyForReview) throw new SyncError(AUTHORITY_STALE); if (entry.authoritative.inputHash !== approvedInputs.get(item.path)) throw new SyncError(AUTHORITY_STALE); authorityOwner(client.config, profile, 'file:' + item.path, entry); await verifyRemoteBackup(app, client.config, entry.authoritative.backup); }
        }
      } }); } catch (error) {
        result.publicationError = localizedError(error, client.config.language);
        result.publicationRemaining = chosen.notes.filter(row => { const entry = profile.pages['file:' + row.path]; return !entry || entry.authoritative || entry.pending || entry.inputHash !== row.inputHash; }).map(row => row.path);
        result.published = chosen.notes.length - result.publicationRemaining.length;
        result.remaining = chosen.cleanup.map(row => ({ path: row.path, reason: translate(client.config.language, 'Not attempted') }));
        return result;
      }
      result.published = chosen.notes.filter(row => { const entry = profile.pages['file:' + row.path]; return entry && !entry.authoritative && !entry.pending && entry.inputHash === row.inputHash; }).length;
    }
    for (const row of chosen.cleanup.sort((a, b) => a.kind === b.kind ? b.path.length - a.path.length : a.kind === 'page' ? -1 : 1)) {
      let requested = false;
      const entries = row.kind === 'page' ? profile.pages : profile.folders, entry = entries[row.key];
      try {
        await check();
        if (app.vault.getAbstractFileByPath(row.path)) throw new SyncError(AUTHORITY_STALE);
        const catalog = await client.catalog(), snapshot = await authoritySnapshot(client, profile, row.key, catalog, row.kind);
        if (JSON.stringify(snapshot) !== JSON.stringify(row.remote)) throw new SyncError(AUTHORITY_STALE);
        if (row.kind === 'folder' && [...catalog.values()].some(item => String(item.parentId) === row.id)) throw new SyncError(AUTHORITY_STALE);
        await verifyRemoteBackup(app, client.config, backups.get(row.path)); await check();
        entry.trashPending = { backup: backups.get(row.path), remote: row.remote, state: 'prepared' }; await save();
        await check();
        // Recheck current identity, body, inventory and children after the journal save.
        const latestCatalog = await client.catalog();
        const journal = entry.trashPending; delete entry.trashPending;
        let latest;
        try { latest = await authoritySnapshot(client, profile, row.key, latestCatalog, row.kind); } finally { entry.trashPending = journal; }
        if (JSON.stringify(latest) !== JSON.stringify(row.remote) || app.vault.getAbstractFileByPath(row.path) || row.kind === 'folder' && [...latestCatalog.values()].some(item => String(item.parentId) === row.id)) throw new SyncError(AUTHORITY_STALE);
        await check(); requested = true;
        await client.trash(row.kind, row.id);
        entry.trashPending.state = 'confirmed'; await save();
        // Keep the durable receipt separate from active mappings, including a lost save response.
        profile.trashed ??= {}; profile.trashed[row.key] = structuredClone(entry); delete entries[row.key]; await save();
        result.trashed++;
      } catch (error) {
        if (entry?.trashPending) { entry.trashPending.state = !requested ? 'not-started' : error instanceof ApiError && [400, 401, 403, 404, 409, 429].includes(error.status) ? 'denied' : 'uncertain'; try { await save(); } catch { result.journalUncertain = true; } }
        result.remaining.push({ path: row.path, reason: localizedError(error, client.config.language) });
        // Stop cleanup on the first failure. Already-published pages remain committed.
        for (const pending of chosen.cleanup.filter(item => item !== row && (item.kind === 'page' ? profile.pages : profile.folders)[item.key])) if (!result.remaining.some(item => item.path === pending.path)) result.remaining.push({ path: pending.path, reason: translate(client.config.language, 'Not attempted') });
        break;
      }
    }
    return result;
  } finally { client.check = originalCheck; }
}
// Recovery is read-only remotely. A denied/not-started request can be reviewed again;
// an ambiguous result stays blocked until Confluence explicitly confirms trash.
async function recoverAuthoritativeTrash(app, client, profile, save, key) {
  const entries = key.startsWith('file:') ? profile.pages : profile.folders, entry = entries[key];
  if (!entry?.trashPending) throw new SyncError('No pending cleanup was found.');
  const pending = entry.trashPending;
  if (entry.id !== pending.remote.id || !visibleSourcePath(key.slice(key.startsWith('file:') ? 5 : 4), client.config.source)) throw new SyncError(AUTHORITY_STALE);
  assertSyncIncluded(client.config, key.slice(key.startsWith('file:') ? 5 : 4) + (key.startsWith('dir:') ? '/' : ''));
  const kind = key.startsWith('file:') ? 'page' : 'folder';
  await client.check?.(); await verifyRemoteBackup(app, client.config, pending.backup);
  const remote = kind === 'page' ? await client.page(entry.id, undefined, true) : await client.get(API + '/folders/' + entry.id);
  if (String(remote.id) !== entry.id || String(remote.spaceId) !== client.spaceId) throw new SyncError(AUTHORITY_STALE);
  if (remote.status === 'trashed') {
    profile.trashed ??= {}; profile.trashed[key] = structuredClone(entry); delete entries[key]; await save(); return 'confirmed';
  }
  if (remote.status !== 'current' || !['denied', 'not-started'].includes(pending.state)) throw new SyncError('The cleanup result is uncertain. Inspect Confluence before retrying; no mutation was repeated.');
  delete entry.trashPending;
  try { await authoritySnapshot(client, profile, key, await client.catalog(), kind); await save(); }
  catch (error) { entry.trashPending = pending; throw error; }
  return 'review';
}

const AUTHORITY_RECOVERY_UNCERTAIN = 'The previous publication is not proven. Keep its journal and inspect Confluence; no remote request was repeated.';
// Reconcile only durable mutation facts, independently of today's source text.
// This never publishes or authorizes that text: the retained marker requires a new review.
async function recoverAuthoritativePublication(app, client, profile, save, path, expected = {}, control = {}) {
  const config = client.config, target = publicationTarget(config), key = 'file:' + path, entry = profile.pages[key];
  const exclusionKey = syncExclusionKey(config), originalCheck = client.check;
  const check = async () => { assertSyncExclusionKey(config, exclusionKey); await originalCheck?.(); await control.check?.(); assertSyncExclusionKey(config, exclusionKey); };
  client.check = check;
  const mappingHash = await digest(JSON.stringify(entry));
  try {
    await check();
    if (!visibleSourcePath(path, config.source) || !entry?.authoritative || entry.authoritative.readyForReview ||
        expected.id !== undefined && expected.id !== entry.id || expected.mappingHash !== undefined && expected.mappingHash !== mappingHash) throw new SyncError(AUTHORITY_STALE);
    const authority = entry.authoritative;
    if (authority.target !== undefined && authority.target !== target || authority.id !== undefined && authority.id !== entry.id ||
        authority.title !== undefined && authority.title !== entry.title || authority.parent !== undefined && authority.parent !== entry.parent) throw new SyncError(AUTHORITY_STALE);
    authorityOwner(config, profile, key, entry);
    await verifyRemoteBackup(app, config, authority.backup); await check();
    const backupFile = app.vault.getFileByPath(authority.backup.path);
    let backup;
    try { backup = JSON.parse(await app.vault.read(backupFile)); } catch { throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN); }
    if (backup.schema !== 'confluence-storage-backup/v1' || backup.target !== target || backup.path !== path || backup.id !== entry.id ||
        backup.kind !== 'page' || backup.title !== entry.title || backup.parent !== entry.parent || backup.version !== authority.approvedVersion ||
        typeof backup.storage !== 'string' || await digest(backup.storage) !== backup.bodyHash || !Array.isArray(backup.inventory)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
    const snapshot = await authoritySnapshot(client, profile, key, await client.catalog());
    const page = await client.page(entry.id, undefined, true), files = await client.attachments(entry.id);
    await check();
    confirmParent('page', page, entry, entry.parent, entry.title, client.spaceId);
    if (page.version.number !== snapshot.version || await digest(page.body?.storage?.value ?? '') !== snapshot.bodyHash ||
        JSON.stringify(attachmentInventory(files)) !== JSON.stringify(snapshot.inventory)) throw new SyncError(AUTHORITY_STALE);
    // Every old upload intent must be positively visible with its immutable content
    // comment, first version and size. Missing/unknown results are never discarded.
    const intents = Object.entries(entry.uploadIntents ?? {});
    for (const [name, intent] of intents) {
      const found = files.filter(file => file.title === name);
      if (!/^[a-f0-9]{64}$/.test(intent.hash ?? '') || !Number.isSafeInteger(intent.size) || found.length !== 1 ||
          found[0].comment !== intent.hash || found[0].fileSize !== intent.size || found[0].version?.number !== 1) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
    }
    if (!entry.remoteAttachments || attachmentsConflict(entry, { assets: new Map(), diagrams: new Map() }, files)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
    const pending = entry.pending, next = structuredClone(entry);
    let disposition;
    if (pending && snapshot.version === entry.version + 1 && page.version.message === pending.message) {
      if (entry.version !== authority.approvedVersion || pending.title !== entry.title || pending.parent !== entry.parent ||
          pending.inputHash !== authority.inputHash || snapshot.bodyHash !== (pending.confirmedBodyHash ?? pending.bodyHash)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
      Object.assign(next, { version: snapshot.version, bodyHash: snapshot.bodyHash, outputHash: pending.bodyHash,
        sourceHash: pending.sourceHash, inputHash: pending.inputHash, formatRevision: pending.formatRevision ?? 0 });
      disposition = 'completed';
    } else if (!pending && entry.version === authority.approvedVersion + 1 && entry.inputHash === authority.inputHash &&
        snapshot.version === entry.version && snapshot.bodyHash === entry.bodyHash &&
        typeof entry.outputHash === 'string' && page.version.message === 'Confluence Folder Sync ' + entry.ticket + ' ' + entry.outputHash.slice(0, 24)) {
      // The management route must retain validated original pending proof.
      // A current hash copied into entry.bodyHash is not completion evidence.
      await validateAuthoritativeCompletionWitness(config, path, entry, page, snapshot.bodyHash, snapshot.inventory);
      disposition = 'completed';
    } else if (snapshot.version === authority.approvedVersion && entry.version === authority.approvedVersion &&
        snapshot.bodyHash === backup.bodyHash && entry.bodyHash === backup.bodyHash &&
        (!pending || ['prepared', 'not-started', 'denied'].includes(pending.requestState))) {
      if (pending && (pending.inputHash !== authority.inputHash || pending.title !== entry.title || pending.parent !== entry.parent)) throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
      disposition = intents.length ? 'uploads-confirmed' : 'not-started';
    } else throw new SyncError(AUTHORITY_RECOVERY_UNCERTAIN);
    next.remoteAttachments = snapshot.inventory; next.importImages = conversionImageRecords(files);
    delete next.pending; delete next.uploadIntents;
    next.requiresReview = true;
    next.authoritative = { ...structuredClone(authority), readyForReview: true,
      recovery: { disposition, version: snapshot.version, bodyHash: snapshot.bodyHash, inventory: snapshot.inventory } };
    // Re-read exact remote state after backup parsing and reconciliation. This
    // prevents accepting a foreign edit or changed inventory during the awaits.
    await verifyRemoteBackup(app, config, authority.backup); await check();
    const latest = await authoritySnapshot(client, profile, key, await client.catalog());
    const latestPage = await client.page(entry.id, undefined, true);
    if (JSON.stringify(latest) !== JSON.stringify(snapshot) || latestPage.version.number !== page.version.number ||
        latestPage.version.message !== page.version.message || await digest(latestPage.body?.storage?.value ?? '') !== snapshot.bodyHash ||
        await digest(JSON.stringify(entry)) !== mappingHash) throw new SyncError(AUTHORITY_STALE);
    await check();
    const original = structuredClone(entry), previousRecoveries = structuredClone(profile.authoritativeRecoveries ?? []);
    profile.authoritativeRecoveries = [...previousRecoveries, { time: new Date().toISOString(), target, path, disposition, mapping: original }].slice(-100);
    for (const name of Object.keys(entry)) delete entry[name]; Object.assign(entry, next);
    try { await save(); await check(); }
    catch (error) {
      for (const name of Object.keys(entry)) delete entry[name]; Object.assign(entry, original);
      profile.authoritativeRecoveries = previousRecoveries;
      try { await save(); } catch { throw new SyncError('Publication recovery could not be saved. Reopen the review and inspect the retained journal.'); }
      throw error;
    }
    return { disposition, remoteBackupPaths: [authority.backup.path] };
  } finally { client.check = originalCheck; }
}
