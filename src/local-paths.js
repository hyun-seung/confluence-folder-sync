const LOCAL_PATH_STALE = 'Local paths, Confluence or connection settings changed. Review folder changes again.';
function stalePathChange(reason) { const error = new SyncError(LOCAL_PATH_STALE); error.pathChangeReason = reason; return error; }
const LOCAL_PATH_PENDING = 'Continue the interrupted folder change before syncing or changing this connection.';
function localPathBase(profile) { const base = structuredClone(profile); delete base.localPathOperation; return base; }
function replacePathRecord(record, next) { for (const key of Object.keys(record)) delete record[key]; Object.assign(record, structuredClone(next)); }
function assertNoLocalPathJob(profile) {
  if (profile?.pageOrder) throw new SyncError(PAGE_ORDER_PENDING);
  if (profile?.syncRecovery) throw new SyncError('Continue the saved connection and location changes before syncing or editing this connection.');
  if (profile?.remoteLinkReleasePending) throw new SyncError('Check the pending local link release before syncing or changing this connection.');
  if (profile?.remoteTrash) throw new SyncError('Check interrupted Confluence cleanup before syncing or changing this connection.');
  if (profile?.localFolderCleanup) { cleanupValidateJournal(profile.localFolderCleanup); throw new SyncError(CLEANUP_PENDING); }
  if (profile?.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  if (profile?.localPathOperation) throw new SyncError(LOCAL_PATH_PENDING);
}
function assertLocalPathWritersReady(profile) {
  assertNoLocalPathJob(profile);
  if (pendingFolderImports(profile) || profile?.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
}
function pendingFolderImports(profile) { return Object.values(profile?.folders ?? {}).some(entry => entry.workingFolderImport); }
function pathSettingsProof(config) {
  return JSON.stringify([publicationTarget(config), config.connectionId ?? null, config.inbox, syncExclusionKey(config), config.email, config.secretId, config.connectionMode, config.allowPublish, config.mermaidMode]);
}
function assertLocalPathOwnership(config, path, kind = 'page') {
  const target = publicationTarget(config);
  if ((config.localPathOwners?.(path, kind) ?? []).some(owner => owner.target !== target) ||
      (config.localPathConnections?.(path) ?? []).some(owner => owner.id !== config.connectionId)) throw new SyncError('Another connection owns this local path: {path}. Choose a separate folder or resolve its saved links.', { path });
}
function physicalPathOwners(profiles, path, kind = 'page') {
  const folded = syncPathFold(path), owners = [];
  for (const [target, profile] of Object.entries(profiles)) for (const [group, prefix] of [['pages','file:'],['folders','dir:'],['retiredFolders','dir:']]) {
    for (const key of Object.keys(profile[group] ?? {})) {
      if (!key.startsWith(prefix)) continue;
      const owned = syncPathFold(key.slice(prefix.length)), directory = group !== 'pages';
      if (owned === folded || directory && pathIn(folded, owned) || kind === 'folder' && pathIn(owned, folded)) owners.push({ target, path: key });
    }
  }
  return owners;
}
function pathOwner(client, profile, kind, key, entry) {
  assertLocalPathOwnership(client.config, key.slice(kind === 'page' ? 5 : 4), kind);
  const entries = kind === 'page' ? profile.pages : profile.folders;
  const owners = (kind === 'page' ? client.config.workingOwners : client.config.folderOwners)?.(entry.id);
  if (!entry.id || Object.values(entries).filter(item => item.id === entry.id).length !== 1 ||
      owners && (owners.length !== 1 || owners[0].target !== publicationTarget(client.config) || (owners[0].path ?? owners[0].key) !== key || owners[0].retired) ||
      mappingInterrupted(entry) || entry.nameIntent || entry.renamedFrom || entry.structureMove) throw new SyncError('This item has ambiguous ownership.');
}
function pathJobReady(profile) {
  if (profile.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  if (profile.movedTo || profile.reconnect || profile.linkRepair || profile.renameConflicts?.length ||
      Object.keys(profile.retiredFolders ?? {}).length || pendingFolderImports(profile)) throw new SyncError('Finish pending moves or downloads before repairing local links.');
}
// Vault.children omits dotfiles. Adapter.list/readBinary is the physical-tree proof.
async function localPathManifest(app, source, guard = () => {}, inspectPath) {
  const root = workingDestination(app.vault, source, true), adapter = app.vault.adapter;
  if (!adapter?.list || !adapter?.readBinary || !adapter?.stat) throw new SyncError(LOCAL_PATH_STALE);
  if (!root) {
    if (await adapter.stat(source)) throw new SyncError(LOCAL_PATH_STALE);
    return null;
  }
  const records = [], seen = new Set();
  const visit = async (path, kind) => {
    await guard();
    if (seen.has(syncPathFold(path)) || path !== source && (!pathIn(path, source) || parentPath(path) === path) ||
        path.includes('\\') || path.split('/').some(part => !part || part === '.' || part === '..')) throw new SyncError(LOCAL_PATH_STALE);
    seen.add(syncPathFold(path));
    if (inspectPath) await inspectPath(path);
    const stat = await adapter.stat(path);
    if (!stat || stat.type !== kind) throw new SyncError(LOCAL_PATH_STALE);
    const relative = path.slice(source.length);
    if (kind === 'folder') {
      records.push({ path: relative, kind: 'folder' });
      const listing = await adapter.list(path);
      const children = [...listing.folders.map(path => [path, 'folder']), ...listing.files.map(path => [path, 'file'])].sort(([a], [b]) => a.localeCompare(b));
      for (const [child, type] of children) {
        if (parentPath(child) !== path) throw new SyncError(LOCAL_PATH_STALE);
        await visit(child, type);
      }
      const after = await adapter.list(path);
      if (JSON.stringify([listing.folders.slice().sort(), listing.files.slice().sort()]) !== JSON.stringify([after.folders.slice().sort(), after.files.slice().sort()])) throw new SyncError(LOCAL_PATH_STALE);
    } else {
      const bytes = await adapter.readBinary(path);
      await guard();
      if (/\.md$/i.test(path) && !editorMatches(app, path, new TextDecoder().decode(bytes))) throw new SyncError('Save the open editor before publication.');
      records.push({ path: relative, kind: 'file', hash: await digest(bytes) });
      const after = await adapter.stat(path);
      if (!after || after.type !== 'file' || stat.size !== after.size || stat.mtime !== after.mtime) throw new SyncError(LOCAL_PATH_STALE);
    }
  };
  await visit(source, 'folder');
  return records.sort((a, b) => a.path.localeCompare(b.path));
}
// Seal live indexed state across asynchronous proof reads. The final comparison is
// synchronous, so a late host edit cannot slip between the check and Vault.write.
function indexedPathState(app, roots) {
  const relevant = path => !roots || typeof path === 'string' && roots.some(root => freshOverlap(root,path));
  const entries = [], visit = item => {
    entries.push([item.path, Array.isArray(item.children) ? 'folder' : 'file', item.stat?.mtime, item.stat?.size]);
    for (const child of item.children ?? []) if (relevant(child.path)) visit(child);
  };
  visit(app.vault.getRoot());
  const editors = app.workspace.getLeavesOfType('markdown').filter(({view}) => relevant(view.file?.path))
    .map(({view}) => [view.file?.path, view.editor?.getValue()]);
  return JSON.stringify([entries.sort(([a], [b]) => a.localeCompare(b)), editors]);
}
function assertPathJobWrite(app, client, profile, job, planState, indexedState, jobState) {
  client.config.checkLocalPathWrite?.();
  if (JSON.stringify(job) !== jobState || profile.localPathOperation !== job || JSON.stringify(job.plan) !== planState || job.unexpectedRenames?.length ||
      JSON.stringify(localPathBase(profile)) !== job.plan.beforeState || pathSettingsProof(client.config) !== job.settingsProof) throw stalePathChange('The saved folder-change record or its connection settings changed during validation. Keep the recovery records.');
  if (indexedState !== indexedPathState(app)) throw stalePathChange('PC files or open editors changed during validation. Save your editors, pause other edits, then choose Review saved change.');
  for (const [kind, entries] of [['page', profile.pages], ['folder', profile.folders]]) for (const [key, entry] of Object.entries(entries)) pathOwner(client, profile, kind, key, entry);
  for (const row of job.plan.rows) {
    assertLocalPathOwnership(client.config, row.from, row.kind === 'page' ? 'page' : 'folder');
    assertLocalPathOwnership(client.config, row.to, row.kind === 'page' ? 'page' : 'folder');
  }
}
// Compare canonical spellings, but keep the exact path for projection and disk I/O.
function linkPathIndex(files) {
  const paths = new Map();
  for (const file of files) {
    const key = file.normalize('NFC');
    if (paths.has(key)) throw new SyncError('A local link is ambiguous. Review its target before moving.');
    paths.set(key, file);
  }
  return paths;
}
function projectedLinkTarget(target, path, paths, normalize = value => value) {
  let decoded;
  try { decoded = decodeURIComponent(target.split('#', 1)[0]); } catch { throw new SyncError('A local link cannot be verified. Save or fix the link before moving.'); }
  if (!decoded) return normalize(path);
  const clean = value => {
    const parts = [];
    for (const part of value.split('/')) { if (part === '..') { if (!parts.length) return null; parts.pop(); } else if (part && part !== '.') parts.push(part); }
    return normalize(parts.join('/'));
  };
  // Wiki targets omit .md even when a numbered title contains a dot.
  const alternatives = value => value ? [value, ...(/\.md$/i.test(value) ? [] : [value + '.md'])] : [];
  const relative = clean(parentPath(path) + '/' + decoded), absolute = clean(decoded.replace(/^\//, ''));
  const candidates = [...new Set([...alternatives(relative), ...alternatives(absolute)].filter(value => paths.has(value)))];
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) throw new SyncError('A local link is ambiguous. Review its target before moving.');
  if (decoded.startsWith('.') || decoded.startsWith('/')) return null;
  const names = alternatives(absolute);
  const suffix = [...paths.keys()].filter(value => names.some(name => value === name || value.endsWith('/' + name)));
  if (suffix.length > 1) throw new SyncError('A local link is ambiguous. Review its target before moving.');
  return suffix[0] ?? null;
}
function manifestLinkTarget(target, path, index) {
  const key = projectedLinkTarget(target, path, index, value => value.normalize('NFC'));
  return index.get(key);
}
function cachedLinkDestination(cache, decoded, path) {
  // A different target is evidence of a conflict. Retry only a cache miss.
  for (const spelling of new Set([decoded, decoded.normalize('NFC'), decoded.normalize('NFD')])) {
    const actual = cache.getFirstLinkpathDest(spelling, path);
    if (actual) return actual;
  }
  return null;
}
// Compare every source note, including inbound links from notes that stay put.
// No external note body is read and no body is rewritten.
async function pathLinkProof(app, source, manifest, project, guard = () => {}, readProject = path => path) {
  const files = manifest.filter(item => item.kind === 'file').map(item => source + item.path);
  const before = linkPathIndex(files), after = linkPathIndex(files.map(project)), proof = [];
  for (const path of files.filter(path => /\.md$/i.test(path))) {
    await guard();
    const file = app.vault.getFileByPath(readProject(path));
    const physicalPath = readProject(path);
    const text = file ? await app.vault.read(file) : new TextDecoder().decode(await app.vault.adapter.readBinary(physicalPath)); await guard();
    if (!editorMatches(app, physicalPath, text)) throw new SyncError('Save the open editor before publication.');
    const references = []; markdownLines(text, reference => references.push(reference));
    for (const reference of references) {
      if (/^[a-z][a-z+.-]*:/i.test(reference.target) || reference.target.startsWith('//')) continue;
      let anchor; try { anchor = decodeURIComponent(reference.target.split('#').slice(1).join('#')); } catch { throw new SyncError('A local link cannot be verified. Save or fix the link before moving.'); }
      const from = manifestLinkTarget(reference.target, path, before), to = manifestLinkTarget(reference.target, project(path), after);
      if (!file) throw new SyncError('A local link cannot be verified. Save or fix the link before moving.');
      if (readProject(path) === path && from) {
        let decoded; try { decoded = decodeURIComponent(reference.target.split('#', 1)[0]); } catch { throw new SyncError(LOCAL_PATH_STALE); }
        const actual = decoded ? cachedLinkDestination(app.metadataCache, decoded, path) : file;
        if (!actual || before.get(actual.path.normalize('NFC')) !== from) throw new SyncError('A local link cannot be verified. Save or fix the link before moving.');
      }
      if (!from || !to || project(from) !== to) throw new SyncError('Moving {path} would change a link target: {link}. Fix the link or restore its folder before retrying.', { path, link: reference.target });
      proof.push([path, reference.target, from, project(path), to, anchor]);
    }
  }
  return proof;
}
async function pathRemoteProof(client) {
  reportReview(client, { phase: 'catalog' });
  const catalog = await client.catalog(), trails = contentTrails(catalog, client.config.folderId), proof = [];
  reportReview(client, { phase: 'pathMetadata', done: 0, total: trails.size });
  for (const [id, trail] of [...trails].sort(([a], [b]) => a.localeCompare(b))) {
    const item = trail.at(-1);
    if (item.spaceId !== undefined && String(item.spaceId) !== client.spaceId) throw new SyncError(LOCAL_PATH_STALE);
    const current = item.type === 'page' ? await client.page(id) : await client.get(API + '/folders/' + id);
    confirmParent(item.type, current, { id }, String(item.parentId), item.title, client.spaceId);
    proof.push([id, item.type, item.title, String(item.parentId), client.spaceId,
      item.type === 'folder' ? await client.folderNameProperty(id) : null]);
    await client.check?.();
    reportReview(client, { phase: 'pathMetadata', done: proof.length, total: trails.size, current: item.title });
  }
  return { catalog, trails, proof };
}
function pathSlot(slots, path, id) {
  const fold = syncPathFold(path), prior = slots.get(fold);
  if (prior && prior !== id) throw new SyncError('A file or folder already uses that name.');
  slots.set(fold, id);
}
async function prepareStructureRecovery(app, client, profile) {
  if (profile.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  if (profile.localPathOperation) return reviewLocalPathResume(app, client, profile);
  pathJobReady(profile);
  const config = client.config, target = publicationTarget(config), before = localPathBase(profile), beforeHash = await digest(JSON.stringify(before));
  const scope = syncExclusionGuard(config), guard = async () => { scope(); await client.check?.(); scope(); };
  await guard();
  const { catalog, trails, proof: remoteProof } = await pathRemoteProof(client);
  reportReview(client, { phase: 'local', current: config.source });
  const manifest = await localPathManifest(app, config.source, guard);
  const names = new Map(), blocked = [], rows = [], next = structuredClone(before), moves = [], slots = new Map(), comparisons = [];
  const folderNames = async trail => {
    const result = [];
    for (const item of trail.filter(item => item.type === 'folder')) {
      if (!names.has(String(item.id))) {
        const owned = Object.entries(profile.folders).filter(([, entry]) => entry.id === String(item.id));
        if (owned.length !== 1) throw new SyncError('This item has ambiguous ownership.');
        pathOwner(client, profile, 'folder', owned[0][0], owned[0][1]);
        names.set(String(item.id), await recoverableFolderName(client, item, owned[0][1]));
      }
      result.push({ id: String(item.id), ...names.get(String(item.id)) });
    }
    return result;
  };
  for (const [kind, entries] of [['folder', profile.folders], ['page', profile.pages]]) {
    for (const [key, entry] of Object.entries(entries)) {
      const from = key.slice(kind === 'page' ? 5 : 4), row = { key: kind + ':' + entry.id, kind, id: entry.id, from, to: from, action: 'identity-only' };
      try {
        if (!visibleSourcePath(from, config.source)) throw new SyncError(LOCAL_PATH_STALE);
        pathOwner(client, profile, kind, key, entry);
        const trail = trails.get(entry.id), item = trail?.at(-1);
        if (!item || item.type !== (entry.remoteKind ?? kind)) throw new SyncError('The linked item is unavailable in this Confluence folder. Review its connection.');
        const logical = await folderNames(trail);
        const to = config.source + '/' + trail.map(part => kind==='page' && String(part.id)===entry.id ?
          mappedPageName(entry,part) : workingComponent(logical.find(name => name.id === String(part.id))?.localName ?? part.title)).join('/') + (kind === 'page' ? '.md' : '');
        row.to = to; assertLocalPathOwnership(config, to, kind);
        assertSyncIncluded(config, from + (kind === 'folder' ? '/' : '')); assertSyncIncluded(config, to + (kind === 'folder' ? '/' : ''));
        assertRemoteSyncIncluded(config, entry.id, trail, profile, logical);
        pathSlot(slots, to, kind + ':' + entry.id); workingDestination(app.vault, to, kind === 'folder');
        const newKey = (kind === 'page' ? 'file:' : 'dir:') + to;
        if (entries[newKey] && newKey !== key) throw new SyncError('The destination note already has a mapping.');
        const newEntry = { ...structuredClone(entry), title: item.title, parent: String(item.parentId) };
        if (kind === 'folder' && item.type === 'folder') {
          const name = logical.find(name => name.id === entry.id);
          Object.assign(newEntry, { localName: name.localName, nameProof: name.proof });
          if (name.recoveredName) newEntry.recoveredName = name.recoveredName;
          else if (!entry.recoveredName) delete newEntry.recoveredName;
          comparisons.push(folderNameComparison(to, item, name));
        }
        if (kind === 'page' && to !== from) {
          const file = app.vault.getFileByPath(from), destination = app.vault.getAbstractFileByPath(to);
          if (file && destination) throw new SyncError('Both old and new paths exist. Keep both and review their connection.');
          if (app.vault.getAbstractFileByPath(from) && !file) throw new SyncError('A file or folder already uses that name.');
          if (destination) {
            if (!app.vault.getFileByPath(to) || !entry.sourceHash || await digest(await app.vault.read(destination)) !== entry.sourceHash) throw new SyncError('An already moved note has no exact ownership proof. Restore its old path before retrying.');
            const projected = { ...profile, pages: { ...profile.pages, ['file:' + to]: entry } };
            const tree = await preparedNotes(app, config, guard, new Set([to]), projected), note = tree.notes.find(note => note.path === to);
            const baseline = entry.migratedInputHash ?? entry.inputHash;
            if (!note || note.problem || !baseline || note.inputHash !== baseline) throw new SyncError('An already moved note has no exact ownership proof. Restore its old path before retrying.');
            row.action = 'relink-existing';
          } else if (file) {
            const text = await app.vault.read(file); if (!editorMatches(app, from, text)) throw new SyncError('Save the open editor before publication.');
            const hash = await digest(text); moves.push({ kind: 'page', id: entry.id, from, to, hash, done: false }); row.action = 'move';
            row.localEdits = hash !== entry.sourceHash;
          } else row.action = 'relink-missing';
        } else if (to !== from || item.title !== entry.title || String(item.parentId) !== entry.parent || JSON.stringify(newEntry) !== JSON.stringify(entry)) row.action = 'relink';
        else row.action = 'unchanged';
        delete next[kind === 'page' ? 'pages' : 'folders'][key]; next[kind === 'page' ? 'pages' : 'folders'][newKey] = newEntry;
        rows.push(row);
      } catch (error) { if (error.name === 'AbortError') throw error; row.action = 'blocked'; row.reason = localizedError(error, config.language); blocked.push(row.reason); rows.push(row); }
    }
  }
  const project = path => moves.find(move => move.from === path)?.to ?? path;
  let links = [];
  try { if (manifest && moves.length) links = await pathLinkProof(app, config.source, manifest, project, guard); }
  catch (error) { if (error.name === 'AbortError') throw error; blocked.push(localizedError(error, config.language)); }
  await guard();
  if (beforeHash !== await digest(JSON.stringify(localPathBase(profile)))) throw new SyncError(LOCAL_PATH_STALE);
  const result = { schema: 1, kind: 'structure', context: config.connectionContext ?? null, target, fromSource: config.source, toSource: config.source, beforeHash, beforeState: JSON.stringify(before), settingsProof: pathSettingsProof(config),
    rows, blocked, comparisons, manifest, moves, links, remoteProof, next, exclusionKey: syncExclusionKey(config) };
  result.fingerprint = await digest(JSON.stringify(result)); return result;
}
async function mappingPathBackup(app, config, record, check) {
  const ticket = record.ticket, path = config.inbox + '/Mappings/' + ticket + '.json', text = JSON.stringify(record, null, 2) + '\n';
  if (vaultPath(path) !== path || pathIn(path, config.source)) throw new SyncError(LOCAL_PATH_STALE);
  assertLocalPathOwnership(config, path);
  const settingsState = pathSettingsProof(config);
  const beforeCreate = destination => { config.checkLocalPathWrite?.(); if (pathSettingsProof(config) !== settingsState) throw new SyncError(LOCAL_PATH_STALE); assertLocalPathOwnership(config, destination, 'folder'); };
  await makeVaultFolders(app.vault, parentPath(path), config.inbox, check, beforeCreate); await check();
  beforeCreate(path);
  await app.vault.create(path, text); await check();
  const file = app.vault.getFileByPath(path);
  if (!file || await app.vault.read(file) !== text) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
  return { path, hash: await digest(text) };
}
async function verifyPathBackup(app, config, job) {
  if (typeof job.backup?.path !== 'string' || vaultPath(job.backup.path) !== job.backup.path || !job.backup.path.startsWith(config.inbox + '/Mappings/') || pathIn(job.backup.path, config.source)) throw new SyncError(LOCAL_PATH_STALE);
  const file = app.vault.getFileByPath(job.backup.path), text = file && await app.vault.read(file);
  if (!text || await digest(text) !== job.backup.hash) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
  let record; try { record = JSON.parse(text); } catch { throw new SyncError(LOCAL_PATH_STALE); }
  if (record.schema !== 'confluence-local-paths/v1' || record.ticket !== job.ticket || record.target !== job.target || record.plan.fingerprint !== job.plan.fingerprint ||
      JSON.stringify(record.plan) !== JSON.stringify(job.plan) || await digest(JSON.stringify(record.profile)) !== job.plan.beforeHash) throw new SyncError(LOCAL_PATH_STALE);
  return record;
}
async function validatePathJob(app, client, profile, job, check = () => {}) {
  await check(); await client.check?.();
  if (job.unexpectedRenames?.length || job.kind !== job.plan.kind || !['prepared','files','committing'].includes(job.phase) || job.schema !== 1 || !/^[a-f0-9-]{36}$/.test(job.ticket)) throw stalePathChange('The saved folder-change record or an unexpected rename differs from its plan. Keep the recovery records and original files.');
  if (job.target !== publicationTarget(client.config) || job.settingsProof !== pathSettingsProof(client.config)) throw stalePathChange('Connection settings differ from the saved folder-change plan. Keep the plan; do not create another connection to bypass it.');
  if (await digest(JSON.stringify(localPathBase(profile))) !== job.plan.beforeHash) throw stalePathChange('Local document connections differ from the saved plan. Keep both paths and the recovery records.');
  for (const [kind, entries] of [['page', profile.pages], ['folder', profile.folders]]) for (const [key, entry] of Object.entries(entries)) pathOwner(client, profile, kind, key, entry);
  await verifyPathBackup(app, client.config, job);
  const remote = await pathRemoteProof(client);
  if (JSON.stringify(remote.proof) !== JSON.stringify(job.plan.remoteProof)) throw stalePathChange('Confluence folder names, locations or name metadata differ from the saved plan. Keep the recovery records; this plan cannot be continued unchanged.');
  await check(); await client.check?.();
  return remote;
}
async function reviewLocalPathResume(app, client, profile) {
  const job = profile.localPathOperation; if (!job) throw new SyncError(LOCAL_PATH_STALE);
  await validatePathJob(app, client, profile, job);
  if (job.kind === 'structure') await structureJobState(app, client, job, () => client.check?.());
  return { ...structuredClone(job.plan), resume: true, backup: job.backup.path, ticket: job.ticket };
}
async function structureJobState(app, client, job, check) {
  reportReview(client, { phase: 'local', current: job.plan.fromSource });
  const moves = job.plan.moves, located = new Map();
  for (const move of moves) {
    const from = app.vault.getFileByPath(move.from), to = app.vault.getFileByPath(move.to);
    if (Boolean(from) === Boolean(to)) throw new SyncError('Both or neither move paths exist. Keep the files and review the interrupted change.');
    const file = from ?? to, text = await app.vault.read(file);
    if (await digest(text) !== move.hash || !editorMatches(app, file.path, text)) throw new SyncError('A note changed during the interrupted move. Keep it and restore its reviewed bytes before continuing.');
    located.set(move.from, file.path);
  }
  const current = await localPathManifest(app, job.plan.fromSource, check), original = job.plan.manifest;
  if (Boolean(current) !== Boolean(original)) throw new SyncError(LOCAL_PATH_STALE);
  if (current) {
    const expectedFiles = original.filter(item => item.kind === 'file').map(item => ({ ...item, path: (located.get(job.plan.fromSource + item.path) ?? job.plan.fromSource + item.path).slice(job.plan.fromSource.length) })).sort((a, b) => a.path.localeCompare(b.path));
    if (JSON.stringify(current.filter(item => item.kind === 'file')) !== JSON.stringify(expectedFiles)) throw new SyncError(LOCAL_PATH_STALE);
    const allowed = new Set(original.filter(item => item.kind === 'folder').map(item => job.plan.fromSource + item.path));
    for (const move of moves) for (const dir of [...ancestors(move.to, job.plan.fromSource), parentPath(move.to)]) allowed.add(dir);
    if (current.some(item => item.kind === 'folder' && !allowed.has(job.plan.fromSource + item.path))) throw new SyncError(LOCAL_PATH_STALE);
    if (moves.length) {
      const project = path => moves.find(move => move.from === path)?.to ?? path;
      const links = await pathLinkProof(app, job.plan.fromSource, original, project, check, path => located.get(path) ?? path);
      if (JSON.stringify(links) !== JSON.stringify(job.plan.links)) throw new SyncError(LOCAL_PATH_STALE);
    }
  }
  return located;
}
async function applyStructureRecovery(app, client, profile, save, review, check = () => {}) {
  if (profile.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  const guard = async () => { await check(); await client.check?.(); if (pathSettingsProof(client.config) !== review.settingsProof) throw new SyncError(LOCAL_PATH_STALE); };
  await guard();
  let job = profile.localPathOperation;
  if (!job) {
    const fresh = await prepareStructureRecovery(app, client, profile);
    if (fresh.fingerprint !== review.fingerprint || fresh.blocked.length || !fresh.rows.some(row => row.action !== 'unchanged')) throw new SyncError(LOCAL_PATH_STALE);
    reportReview(client, { phase: 'pathBackup' });
    const ticket = crypto.randomUUID(), backup = await mappingPathBackup(app, client.config,
      { schema: 'confluence-local-paths/v1', ticket, target: fresh.target, profile: localPathBase(profile), plan: fresh }, guard);
    if ((await prepareStructureRecovery(app, client, profile)).fingerprint !== fresh.fingerprint) throw new SyncError(LOCAL_PATH_STALE);
    job = { schema: 1, ticket, kind: 'structure', target: fresh.target, settingsProof: fresh.settingsProof, phase: 'prepared', backup, plan: fresh };
    profile.localPathOperation = job;
    await save(); // A failed/unknown save leaves an intent, never grants a filesystem write.
  } else if (job.kind !== 'structure' || job.plan.fingerprint !== review.fingerprint) throw new SyncError(LOCAL_PATH_STALE);
  await validatePathJob(app, client, profile, job, guard);
  job.phase = 'files'; await save();
  for (const move of job.plan.moves) {
    await validatePathJob(app, client, profile, job, guard);
    let located = await structureJobState(app, client, job, guard);
    if (located.get(move.from) === move.to) continue;
    const planState = JSON.stringify(job.plan); let indexedState, jobState;
    const finalWrite = path => { assertPathJobWrite(app, client, profile, job, planState, indexedState, jobState); assertLocalPathOwnership(client.config, path, 'folder'); };
    const boundary = async () => { indexedState = indexedPathState(app); jobState = JSON.stringify(job); await validatePathJob(app, client, profile, job, guard); await structureJobState(app, client, job, guard); };
    await makeVaultFolders(app.vault, parentPath(move.to), client.config.source, boundary, finalWrite);
    await boundary(); workingDestination(app.vault, move.to);
    if (app.vault.getAbstractFileByPath(move.to)) throw new SyncError(LOCAL_PATH_STALE);
    finalWrite(move.to);
    reportReview(client, { phase: 'pathChange', current: move.to });
    client.config.expectedPathRename?.(move.from, move.to, job.ticket);
    try { await app.vault.rename(app.vault.getFileByPath(move.from), move.to); } finally { client.config.finishPathRename?.(job.ticket); }
    await boundary(); await save();
  }
  await validatePathJob(app, client, profile, job, guard); await structureJobState(app, client, job, guard);
  job.phase = 'committing'; await save(); await validatePathJob(app, client, profile, job, guard); await structureJobState(app, client, job, guard);
  reportReview(client, { phase: 'pathCommit' });
  const next = structuredClone(job.plan.next);
  for (const entry of Object.values(next.folders)) if (entry.recoveredName && !entry.recoveredName.ticket) entry.recoveredName.ticket = job.ticket;
  next.lastLocalPathOperation = { ticket: job.ticket, kind: job.kind, backup: job.backup, completedAt: new Date().toISOString() };
  const pending = structuredClone(profile); replacePathRecord(profile, next);
  try { await save(); } catch (error) { replacePathRecord(profile, pending); throw error; }
  return { count: job.plan.rows.filter(row => row.action !== 'unchanged').length, backup: job.backup.path };
}
function transferProfile(profile, from, to) {
  const next = structuredClone(profile);
  for (const group of ['pages', 'folders', ...(next.pageTitles?['pageTitles']:[])]) {
    const prefix = group === 'folders' ? 'dir:' : 'file:', entries = {};
    for (const [key, entry] of Object.entries(next[group] ?? {})) {
      if (!key.startsWith(prefix + from + '/')) throw new SyncError(LOCAL_PATH_STALE);
      entries[prefix + to + key.slice(prefix.length + from.length)] = entry;
    }
    next[group] = entries;
  }
  delete next.localPathOperation; delete next.movedTo;
  return next;
}
function rootDataProof(data, target) {
  const settings = connectionSettings(data.settings); settings.autoCheck = settings.autoPublish = false;
  return JSON.stringify([data.activeConnectionId, settings, localPathBase(data.profiles[target] ?? {})]);
}
function rootTransferScopes(data, config, to) {
  const from = config.source, affected = [];
  configuredFolders(to, config.inbox);
  if (syncPathFold(from) === syncPathFold(to) || pathIn(syncPathFold(from), syncPathFold(to)) || pathIn(syncPathFold(to), syncPathFold(from))) throw new SyncError('Choose a different folder outside the current source tree.');
  for (const [id, connection] of Object.entries(data.connections ?? {})) {
    if (id === data.activeConnectionId) continue;
    const source = vaultPath(connection.settings.source), inbox = vaultPath(connection.settings.inbox);
    if ([source, inbox].some(path => [from, to].some(root => pathIn(syncPathFold(root), syncPathFold(path)) || pathIn(syncPathFold(path), syncPathFold(root))))) affected.push(connection.name);
  }
  for (const root of [from, to, config.inbox]) if (physicalPathOwners(data.profiles, root, 'folder').some(owner => owner.target !== publicationTarget(config))) throw new SyncError('Another connection owns this local path: {path}. Choose a separate folder or resolve its saved links.', { path: root });
  if (affected.length) throw new SyncError('Other saved connections use these folders: {names}. Choose a separate folder or move those connections separately.', { names: [...new Set(affected)].join(', ') });
}
async function prepareRootTransfer(app, client, profile, data, destination, mode = 'move') {
  if (profile.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  if (profile.localPathOperation) {
    if (profile.localPathOperation.kind !== 'root') throw new SyncError(LOCAL_PATH_PENDING);
    await validateRootTransfer(app, client, profile, data, profile.localPathOperation);
    return { ...structuredClone(profile.localPathOperation.plan), resume: true, backup: profile.localPathOperation.backup.path };
  }
  pathJobReady(profile);
  const config = client.config, from = config.source, to = vaultPath(destination), target = publicationTarget(config), newTarget = publicationTarget({ ...config, source: to });
  const blocked = [], beforeHash = await digest(JSON.stringify(profile)), dataProof = await digest(rootDataProof(data, target)), guard = async () => { await client.check?.(); if (dataProof !== await digest(rootDataProof(data, target))) throw new SyncError(LOCAL_PATH_STALE); };
  let manifest = null, links = [], next = transferProfile(profile, from, to), inputRebases = [];
  const { proof: remoteProof } = await pathRemoteProof(client);
  reportReview(client, { phase: 'local', current: from });
  try {
    to.split('/').forEach(workingComponent);
    rootTransferScopes(data, config, to);
    if (!['move', 'reconnect', 'missing'].includes(mode)) throw new SyncError(LOCAL_PATH_STALE);
    if (data.profiles[newTarget]?.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
    if (data.profiles[newTarget] && (Object.keys(data.profiles[newTarget].pages ?? {}).length || Object.keys(data.profiles[newTarget].folders ?? {}).length || data.profiles[newTarget].localPathOperation)) throw new SyncError('The destination already has a saved source profile. Choose another folder.');
    for (const [kind, entries] of [['page', profile.pages], ['folder', profile.folders]]) for (const [key, entry] of Object.entries(entries)) pathOwner(client, profile, kind, key, entry);
    workingDestination(app.vault, to, true);
    const oldRoot = app.vault.getAbstractFileByPath(from), newRoot = app.vault.getAbstractFileByPath(to);
    if (mode === 'move') {
      if (!oldRoot || !Array.isArray(oldRoot.children) || newRoot) throw new SyncError('Move needs the current folder and an absent destination. Choose its parent and a new folder name.');
      manifest = await localPathManifest(app, from, guard);
      links = await pathLinkProof(app, from, manifest, path => to + path.slice(from.length), guard);
    } else {
      if (oldRoot) throw new SyncError('The old source still exists. Use Move current folder instead.');
      if (mode === 'missing') {
        if (newRoot && (!Array.isArray(newRoot.children) || newRoot.children.length)) throw new SyncError('Choose an empty or absent destination for a missing source.');
      } else {
        if (!newRoot || !Array.isArray(newRoot.children)) throw new SyncError('Choose the existing folder that was moved.');
        manifest = await localPathManifest(app, to, guard);
        const owned = Object.entries(profile.pages);
        if (!owned.length) throw new SyncError('The moved folder has no exact ownership proof. Restore its old path and use Move current folder.');
        const allowed = new Set();
        const projectedConfig = { ...config, source: to }, tree = await preparedNotes(app, projectedConfig, guard, undefined, next);
        for (const [key, entry] of owned) {
          const path = to + key.slice(5 + from.length), note = tree.notes.find(note => note.path === path);
          if (!note || note.problem || note.sourceHash !== entry.sourceHash) throw new SyncError('The moved folder has no exact ownership proof. Restore its old path and use Move current folder.');
          const baseline = entry.migratedInputHash ?? entry.inputHash;
          const oldAssets = Array.from(note.assets, ([path, asset]) => [from + path.slice(to.length), asset.hash]).sort(([a], [b]) => a.localeCompare(b));
          if (!baseline || baseline !== await publicationInputHash(note.sourceHash, oldAssets, note.diagrams)) throw new SyncError('The moved folder has no exact ownership proof. Restore its old path and use Move current folder.');
          allowed.add(path); for (const path of note.assets.keys()) allowed.add(path);
          inputRebases.push({ key: 'file:' + path, inputHash: note.inputHash });
        }
        if (manifest.some(item => item.kind === 'file' && !allowed.has(to + item.path))) throw new SyncError('Unowned files prevent proving this moved copy. Restore its old path and use Move current folder.');
        links = await pathLinkProof(app, from, manifest, path => to + path.slice(from.length), guard, path => to + path.slice(from.length));
      }
    }
    if (mode === 'move') {
      // Only equivalent old input hashes may be rebased. Edited notes keep the old baseline.
      const tree = await preparedNotes(app, config, guard, undefined, profile);
      for (const note of tree.notes) {
        const entry = profile.pages['file:' + note.path], baseline = entry?.migratedInputHash ?? entry?.inputHash;
        if (!note.problem && baseline && baseline === note.inputHash) {
          const assets = Array.from(note.assets, ([path, asset]) => [to + path.slice(from.length), asset.hash]).sort(([a], [b]) => a.localeCompare(b));
          inputRebases.push({ key: 'file:' + to + note.path.slice(from.length), inputHash: await publicationInputHash(note.sourceHash, assets, note.diagrams) });
        }
      }
    }
    for (const rebase of inputRebases) next.pages[rebase.key].migratedInputHash = rebase.inputHash;
  } catch (error) { if (error.name === 'AbortError') throw error; blocked.push(localizedError(error, config.language)); }
  await guard();
  const result = { schema: 1, kind: 'root', context: config.connectionContext ?? null, target, newTarget, fromSource: from, toSource: to, mode, beforeHash, dataProof,
    settingsProof: pathSettingsProof(config), beforeState: JSON.stringify(profile), dataState: rootDataProof(data, target), destinationState: JSON.stringify(data.profiles[newTarget] ?? null), remoteProof, manifest, links, inputRebases, next, blocked,
    destinationHash: await digest(JSON.stringify(data.profiles[newTarget] ?? null)), rows: [{ kind: 'root', from, to, action: mode }], comparisons: [], moves: [], exclusionKey: syncExclusionKey(config) };
  result.fingerprint = await digest(JSON.stringify(result)); return result;
}
async function rootTransferState(app, client, job, check) {
  const plan = job.plan, from = app.vault.getAbstractFileByPath(plan.fromSource), to = app.vault.getAbstractFileByPath(plan.toSource);
  let currentSource;
  if (plan.mode === 'move') {
    if (Boolean(from) === Boolean(to)) throw new SyncError('Both or neither move paths exist. Keep the files and review the interrupted change.');
    currentSource = from ? plan.fromSource : plan.toSource;
  } else {
    if (from) throw new SyncError(LOCAL_PATH_STALE);
    currentSource = plan.toSource;
  }
  reportReview(client, { phase: 'local', current: currentSource });
  const current = await localPathManifest(app, currentSource, check);
  if (plan.mode === 'missing') { if (current?.some(item => item.path)) throw new SyncError(LOCAL_PATH_STALE); }
  else if (JSON.stringify(current) !== JSON.stringify(plan.manifest)) throw new SyncError('The source tree changed. Keep all files and review the interrupted folder change.');
  if (plan.manifest) {
    const links = await pathLinkProof(app, plan.fromSource, plan.manifest, path => plan.toSource + path.slice(plan.fromSource.length), check,
      path => currentSource + path.slice(plan.fromSource.length));
    if (JSON.stringify(links) !== JSON.stringify(plan.links)) throw new SyncError(LOCAL_PATH_STALE);
  }
  return currentSource;
}
async function validateRootTransfer(app, client, profile, data, job, check = () => {}) {
  await validatePathJob(app, client, profile, job, check);
  if (await digest(rootDataProof(data, job.target)) !== job.plan.dataProof) throw stalePathChange('Sync settings or connection records differ from the saved folder-change plan. Keep the recovery records.');
  if (await digest(JSON.stringify(data.profiles[job.plan.newTarget] ?? null)) !== job.plan.destinationHash) throw stalePathChange('The destination folder now has different saved connections. Keep both folders and review their ownership.');
  rootTransferScopes(data, client.config, job.plan.toSource);
  workingDestination(app.vault, job.plan.toSource, true);
  await rootTransferState(app, client, job, check);
}
async function applyRootTransfer(plugin, client, profile, save, review, check = () => {}) {
  if (profile.folderNameOperation) throw new SyncError(FOLDER_NAMES_PENDING);
  const { app, data } = plugin, config = client.config;
  const guard = async () => { await check(); await client.check?.(); if (pathSettingsProof(config) !== review.settingsProof) throw new SyncError(LOCAL_PATH_STALE); };
  await guard();
  let job = profile.localPathOperation;
  if (!job) {
    const fresh = await prepareRootTransfer(app, client, profile, data, review.toSource, review.mode);
    if (fresh.fingerprint !== review.fingerprint || fresh.blocked.length) throw new SyncError(LOCAL_PATH_STALE);
    reportReview(client, { phase: 'pathBackup' });
    const ticket = crypto.randomUUID(), backup = await mappingPathBackup(app, config,
      { schema: 'confluence-local-paths/v1', ticket, target: fresh.target, profile: localPathBase(profile), settings: structuredClone(data.settings), connection: structuredClone(data.connections?.[data.activeConnectionId]), plan: fresh }, guard);
    if ((await prepareRootTransfer(app, client, profile, data, review.toSource, review.mode)).fingerprint !== fresh.fingerprint) throw new SyncError(LOCAL_PATH_STALE);
    job = { schema: 1, ticket, kind: 'root', target: fresh.target, settingsProof: fresh.settingsProof, phase: 'prepared', backup, plan: fresh };
    profile.localPathOperation = job; await save();
  } else if (job.kind !== 'root' || job.plan.fingerprint !== review.fingerprint) throw new SyncError(LOCAL_PATH_STALE);
  await validateRootTransfer(app, client, profile, data, job, guard);
  job.phase = 'files'; await save();
  const planState = JSON.stringify(job.plan); let indexedState, jobState;
  const boundary = async () => { indexedState = indexedPathState(app); jobState = JSON.stringify(job); await validateRootTransfer(app, client, profile, data, job, guard); };
  const finalWrite = path => {
    assertPathJobWrite(app, client, profile, job, planState, indexedState, jobState);
    if (rootDataProof(data, job.target) !== job.plan.dataState || JSON.stringify(data.profiles[job.plan.newTarget] ?? null) !== job.plan.destinationState) throw new SyncError(LOCAL_PATH_STALE);
    rootTransferScopes(data, config, job.plan.toSource); assertLocalPathOwnership(config, path, 'folder');
  };
  await boundary();
  if (job.plan.mode === 'move' && app.vault.getFolderByPath(job.plan.fromSource)) {
    if (parentPath(job.plan.toSource)) await makeVaultFolders(app.vault, parentPath(job.plan.toSource), parentPath(job.plan.toSource), boundary, finalWrite);
    await boundary();
    if (app.vault.getAbstractFileByPath(job.plan.toSource)) throw new SyncError(LOCAL_PATH_STALE);
    finalWrite(job.plan.toSource);
    reportReview(client, { phase: 'pathChange', current: job.plan.toSource });
    config.expectedPathRename?.(job.plan.fromSource, job.plan.toSource, job.ticket);
    try { await app.vault.rename(app.vault.getFolderByPath(job.plan.fromSource), job.plan.toSource); } finally { config.finishPathRename?.(job.ticket); }
  } else if (job.plan.mode === 'missing') {
    reportReview(client, { phase: 'pathChange', current: job.plan.toSource });
    await makeVaultFolders(app.vault, job.plan.toSource, job.plan.toSource, boundary, finalWrite);
  }
  await boundary(); job.phase = 'committing'; await save(); await boundary();
  reportReview(client, { phase: 'pathCommit' });
  const pendingData = { profiles: structuredClone(data.profiles), settings: structuredClone(data.settings), connections: structuredClone(data.connections) };
  const next = structuredClone(job.plan.next);
  next.lastLocalPathOperation = { ticket: job.ticket, kind: 'root', backup: job.backup, completedAt: new Date().toISOString() };
  data.profiles[job.plan.newTarget] = next;
  data.profiles[job.target] = { pages: {}, folders: {}, imports: structuredClone(profile.imports ?? {}), movedTo: job.plan.newTarget,
    lastLocalPathOperation: { ticket: job.ticket, kind: 'root', backup: job.backup, completedAt: next.lastLocalPathOperation.completedAt } };
  data.settings = { ...data.settings, source: job.plan.toSource, autoCheck: false, autoPublish: false };
  syncActiveConnection(data);
  plugin.connectionSaving = true; plugin.automatic?.clearTimers();
  try { await save(); }
  catch (error) { Object.assign(data, pendingData); throw error; }
  finally { plugin.connectionSaving = false; }
  plugin.connectionEpoch = (plugin.connectionEpoch ?? 0) + 1;
  plugin.automatic?.configure();
  return { count: Object.keys(next.pages).length, backup: job.backup.path };
}
const FOLDER_INCOMING_STATUSES = ['New remote folder', 'Resume folder import'];
async function reviewWorkingFolders(app, client, profile, catalog, unavailable) {
  const config = client.config, target = publicationTarget(config), trails = contentTrails(catalog, config.folderId), rows = [], slots = new Map(), cache = new Map();
  const excludedFolders = excludedFolderPrefixes(config);
  const children = new Set([...trails.values()].flatMap(trail => trail.slice(0, -1).map(item => String(item.id))));
  const root = workingDestination(app.vault, config.source, true);
  if (!root || profile.workingRootImport) {
    const row = { key: 'folder:root', kind: 'folder', id: config.folderId, path: config.source, title: config.source.split('/').at(-1), remoteKind: 'root', dependencies: [], ancestors: [], nameProofs: [], status: profile.workingRootImport ? 'Resume folder import' : 'New remote folder', entryHash: await digest(JSON.stringify(profile.workingRootImport ?? null)) };
    row.fingerprint = await digest(JSON.stringify(row)); rows.push(row);
  }
  const candidates = [...trails].filter(([id,trail]) =>
    (trail.at(-1).type === 'folder' || children.has(id)) &&
    !isSyncExcluded(config, config.source + '/' + trail.map(part => part.title).join('/') + '/'));
  // Gather remote evidence concurrently. Keep path reservation and all
  // conflict decisions in catalog order, regardless of response timing.
  const evidence = await mapConcurrent(candidates,async ([id,trail])=>{
    const item = trail.at(-1);
    const row = { key: 'folder:' + id, kind: 'folder', id, title: item.title, parent: String(item.parentId), remoteKind: item.type, status: 'Conflict', dependencies: [], ancestors: [] };
    try {
      row.nameProofs = await logicalTrailNames(client, trail, cache, excludedFolders);
      if (!row.nameProofs || remoteSyncExcluded(config, id, trail, profile, row.nameProofs)) return null;
      for (const ancestor of trail) {
        if (ancestor.type==='page' && unavailable?.has(String(ancestor.id))) {
          row.blockedBy=String(ancestor.id);
          throw unavailable.get(row.blockedBy);
        }
        const current = ancestor.type === 'page' ? await client.page(String(ancestor.id)) : await client.get(API + '/folders/' + ancestor.id);
        if (ancestor.type==='folder' && current?.type!=='folder' &&
            row.nameProofs.some(name=>name.id===String(ancestor.id) && name.proof?.ignored)) throw new SyncError(FOLDER_NAME_STALE);
        confirmParent(ancestor.type, current, { id: String(ancestor.id) }, String(ancestor.parentId), ancestor.title, client.spaceId);
      }
      return {row,trail,item};
    } catch(error) {
      if(error.name==='AbortError')throw error;
      return {row,trail,item,error};
    }
  });
  const ownersById=syncMappingsById(profile.folders);
  for(const result of evidence){
    if(!result)continue;
    const {row,trail,item,error}=result,id=row.id;
    try {
      if(error)throw error;
      row.path = config.source + '/' + namedLogicalTrail(trail, row.nameProofs).map(part => workingComponent(part.title)).join('/');
      if (isSyncExcluded(config, row.path + '/')) continue;
      assertLocalPathOwnership(config, row.path, 'folder');
      assertSyncIncluded(config, row.path + '/'); workingDestination(app.vault, row.path, true);
      pathSlot(slots, row.path, id);
      for (let index = 0; index < trail.length; index++) {
        const ancestor = trail[index], path = config.source + '/' + namedLogicalTrail(trail.slice(0, index + 1), row.nameProofs).map(part => workingComponent(part.title)).join('/');
        row.ancestors.push({ id: String(ancestor.id), title: ancestor.title, parent: String(ancestor.parentId), remoteKind: ancestor.type, path });
        assertSyncIncluded(config, path + '/');
        if (index < trail.length - 1) row.dependencies.push('folder:' + ancestor.id);
        if (ancestor.type === 'page') row.dependencies.push('page:' + ancestor.id);
      }
      const key = 'dir:' + row.path, previous = profile.retiredFolders?.[key];
      if (previous?.id === id && item.type === 'folder') {
        checkPreviousFolder(client,profile,key,item,row.nameProofs.find(name => name.id === id));
        if (app.vault.getAbstractFileByPath(row.path)) throw new SyncError('A file or folder already uses that name.');
        row.previousFolder = true;
        row.status = 'Unchanged';
        row.reason = 'Previous folder kept in Confluence. Review cleanup separately after moving documents.';
        row.fingerprint = await digest(JSON.stringify(row)); rows.push(row);
        continue;
      }
      if (row.ancestors.some(parent => profile.retiredFolders?.['dir:' + parent.path]?.id === parent.id))
        throw new SyncError(PREVIOUS_FOLDER_HELD);
      const prior = profile.folders[key], owners = ownersById.get(String(id)) ?? [];
      if (owners.length > 1 || owners.some(([key]) => key !== 'dir:' + row.path) || prior && prior.id !== id) throw new SyncError('Use folder and document connection recovery before importing this hierarchy.');
      const all = config.folderOwners?.(id);
      if (all && all.some(owner => owner.target !== target || owner.path !== 'dir:' + row.path || owner.retired)) throw new SyncError('This item has ambiguous ownership.');
      if (prior && (prior.title !== item.title || prior.parent !== String(item.parentId) || mappingInterrupted(prior) && !prior.workingFolderImport || prior.nameIntent || prior.structureMove)) throw new SyncError(LOCAL_PATH_PENDING);
      if (prior?.workingFolderImport && (prior.workingFolderImport.target !== target || prior.workingFolderImport.path !== row.path || prior.workingFolderImport.id !== id ||
          JSON.stringify(prior.workingFolderImport.identity) !== JSON.stringify(row.ancestors) || JSON.stringify(prior.workingFolderImport.nameProofs) !== JSON.stringify(row.nameProofs))) throw new SyncError(LOCAL_PATH_STALE);
      row.entryHash = await digest(JSON.stringify(prior ?? null));
      row.reuse = Boolean(app.vault.getFolderByPath(row.path));
      row.status = prior?.workingFolderImport ? 'Resume folder import' : prior && row.reuse ? 'Unchanged' : 'New remote folder';
      row.mapping = { id, title: item.title, parent: String(item.parentId), remoteKind: item.type,
        ...(item.type === 'folder' ? { localName: row.nameProofs.find(name => name.id === id)?.localName ?? item.title, nameProof: row.nameProofs.find(name => name.id === id)?.proof ?? null } : {}) };
      const pageParents = row.ancestors.filter(ancestor => ancestor.remoteKind === 'page' && !folderPageDependency(profile, ancestor.id, config.source, ancestor));
      if (pageParents.length) row.reason = translate(config.language ?? 'en', 'Also select parent document: {path}', { path: pageParents.map(parent => parent.path + '.md').join(', ') });
      row.comparison = item.type === 'folder' ? folderNameComparison(row.path, item, row.nameProofs.find(name => name.id === id)) : null;
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      if (error.blockingFolder) row.blockingFolder = error.blockingFolder;
      row.reason = localizedError(error, config.language);
    }
    row.fingerprint = await digest(JSON.stringify(row)); rows.push(row);
  }
  // A collision invalidates every claimant, not only whichever happened to be last.
  const destinations=uniqueSyncRows(rows.filter(row=>row.path),row=>syncPathFold(row.path));
  for (const row of rows) if (row.path && !destinations.get(syncPathFold(row.path))) {
    row.status = 'Conflict'; row.reason = 'A file or folder already uses that name.'; row.fingerprint = await digest(JSON.stringify(row));
  }
  return rows;
}
function folderPageDependency(profile, id, source, expected) {
  const owners = Object.entries(profile.pages).filter(([key, entry]) => key.startsWith('file:' + source + '/') && entry.id === id && !mappingInterrupted(entry));
  return owners.length === 1 && (!expected || owners[0][0] === 'file:' + expected.path + '.md' && owners[0][1].title === expected.title && owners[0][1].parent === expected.parent);
}
function folderDependencyReady(profile, row, id, source) { return folderPageDependency(profile, id, source, row.ancestors.find(item => item.id === id)); }

async function applyWorkingFolderRow(app, client, profile, save, approved, check) {
  const config = client.config, isRoot = approved.remoteKind === 'root', key = 'dir:' + approved.path;
  const getIntent = () => isRoot ? profile.workingRootImport : profile.folders[key]?.workingFolderImport;
  const guard = async (remote=true) => {
    await client.check?.(); await check(); assertNoLocalPathJob(profile);
    assertLocalPathOwnership(config, approved.path, 'folder');
    workingDestination(app.vault, approved.path, true);
    if (remote && !isRoot && !FRESH_WRITES.has(client)) {
      assertSyncIncluded(config, approved.path + '/');
      const trails = contentTrails(await client.catalog(), config.folderId), trail = trails.get(approved.id);
      if (!trail || JSON.stringify(trail.map(item => [String(item.id), item.type, item.title, String(item.parentId)])) !== JSON.stringify(approved.ancestors.map(item => [item.id, item.remoteKind, item.title, item.parent]))) throw new SyncError(LOCAL_PATH_STALE);
      await checkWorkingAncestors(client, approved.ancestors, approved.nameProofs);
    }
    if (!isRoot) {
      assertSyncIncluded(config, approved.path + '/');
      const owners = config.folderOwners?.(approved.id);
      if (owners?.some(owner => owner.target !== publicationTarget(config) || owner.path !== key || owner.retired)) throw new SyncError(LOCAL_PATH_STALE);
      if (approved.ancestors.some(a => a.remoteKind === 'page' && !folderPageDependency(profile, a.id, config.source, a))) throw new SyncError(LOCAL_PATH_STALE);
    }
    workingDestination(app.vault, approved.path, true);
    await client.check?.(); await check();
  };
  await guard();
  let intent = getIntent();
  if (!intent) {
    const existing = app.vault.getFolderByPath(approved.path), ticket = crypto.randomUUID();
    intent = { ticket, target: publicationTarget(config), path: approved.path, id: approved.id, identity: approved.ancestors, nameProofs: approved.nameProofs,
      reuse: Boolean(existing), phase: 'prepared' };
    if (isRoot) profile.workingRootImport = intent;
    else profile.folders[key] = { ...profile.folders[key], ...approved.mapping, workingFolderImport: intent };
    await save();
  } else {
    if (!/^[a-f0-9-]{36}$/.test(intent.ticket) || intent.target !== publicationTarget(config) || intent.path !== approved.path || intent.id !== approved.id ||
        JSON.stringify(intent.identity) !== JSON.stringify(approved.ancestors) || JSON.stringify(intent.nameProofs) !== JSON.stringify(approved.nameProofs)) throw new SyncError(LOCAL_PATH_STALE);
    await save();
  }
  const readIndex = FRESH_WRITES.get(client)?.readIndex ?? (() => indexedPathState(app));
  const fingerprint = JSON.stringify(intent), settingsState = pathSettingsProof(config); let indexedState;
  const finalWrite = path => {
    FRESH_WRITES.get(client)?.local();
    config.checkLocalPathWrite?.(); assertNoLocalPathJob(profile);
    assertLocalPathOwnership(config, approved.path, 'folder'); assertLocalPathOwnership(config, path, 'folder');
    if (getIntent() !== intent || pathSettingsProof(config) !== settingsState || readIndex() !== indexedState) throw new SyncError(LOCAL_PATH_STALE);
    if (!isRoot) {
      const owners = config.folderOwners?.(approved.id);
      if (owners?.some(owner => owner.target !== publicationTarget(config) || owner.path !== key || owner.retired)) throw new SyncError(LOCAL_PATH_STALE);
      if (approved.ancestors.some(ancestor => ancestor.remoteKind === 'page' && !folderPageDependency(profile, ancestor.id, config.source, ancestor))) throw new SyncError(LOCAL_PATH_STALE);
      assertSyncIncluded(config, approved.path + '/');
    }
  };
  const boundary = async () => { indexedState = readIndex(); await guard(); if (JSON.stringify(getIntent()) !== fingerprint) throw new SyncError(LOCAL_PATH_STALE); };
  // This intermediate step can only prepare the creation journal. Both
  // creating and committing still require a fresh hierarchy and alias check.
  indexedState = readIndex();
  await guard(false);
  if (JSON.stringify(getIntent()) !== fingerprint) throw new SyncError(LOCAL_PATH_STALE);
  const existing = app.vault.getFolderByPath(approved.path);
  if (!intent.reuse && existing && (intent.phase !== 'creating' || existing.children.length)) throw new SyncError('The folder appeared or changed during import. Keep it and review its connection.');
  if (!existing) {
    if (parentPath(approved.path) && !app.vault.getFolderByPath(parentPath(approved.path))) {
      // Only the source container may scaffold its vault parents. Descendant ancestors are separate reviewed rows.
      if (!isRoot) throw new SyncError('Import the parent folder first.');
      await makeVaultFolders(app.vault, parentPath(approved.path), parentPath(approved.path), boundary, finalWrite,
        async () => { await FRESH_WRITES.get(client)?.fence(approved); });
      await boundary();
    }
    intent.phase = 'creating'; await save(); indexedState = readIndex(); await guard();
    if (getIntent() !== intent || app.vault.getAbstractFileByPath(approved.path)) throw new SyncError(LOCAL_PATH_STALE);
    if (JSON.stringify(intent) !== JSON.stringify({ ...JSON.parse(fingerprint), phase: 'creating' })) throw new SyncError(LOCAL_PATH_STALE);
    reportReview(client,{phase:'imports',current:approved.path,total:null});
    await FRESH_WRITES.get(client)?.fence(approved);
    finalWrite(approved.path);
    await app.vault.createFolder(approved.path);
  }
  await guard();
  if (getIntent() !== intent || !app.vault.getFolderByPath(approved.path)) throw new SyncError(LOCAL_PATH_STALE);
  const pending = isRoot ? structuredClone(profile.workingRootImport) : structuredClone(profile.folders[key]);
  if (isRoot) { delete profile.workingRootImport; config.freshRootComplete?.(); } else delete profile.folders[key].workingFolderImport;
  try { await save(); } catch (error) { if (isRoot) profile.workingRootImport = pending; else profile.folders[key] = pending; throw error; }
  await FRESH_WRITES.get(client)?.committed(approved);
}
