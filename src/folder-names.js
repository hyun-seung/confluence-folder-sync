const FOLDER_NAME_KEY = 'confluence-folder-sync.logical-folder-name';
const FOLDER_NAME_STALE = 'Folder names or their links changed. Review the folder structure again.';
// Only temporary reset clients may resolve stale metadata without a local owner.
const REBUILD_NAME_READS = new WeakSet();
const PREVIOUS_FOLDER_CHANGED = 'The previous folder or its saved name changed in Confluence. Check the folder ID and path before moving documents.';
const PREVIOUS_FOLDER_HELD = 'This document is still in a previous Confluence folder. Check the move before importing it.';
function mappedFolderOwners(profiles, config, id) {
  const owners = [];
  for (const [target,profile] of Object.entries(profiles)) {
    if (mappingProfileKey(target)?.[0] !== config.origin) continue;
    for (const [path, entry] of Object.entries(profile.folders ?? {}))
      if (entry.id === id) owners.push({target,path});
    for (const [path, entry] of Object.entries(profile.retiredFolders ?? {}))
      if (entry.id === id) owners.push({target,path,retired:true});
  }
  return owners;
}
function folderNameOwnerFor(profiles, config, id) {
  const owners = config.folderOwners(id), owner = owners[0];
  if (!owner) return null;
  const group = owner.retired ? 'retiredFolders' : 'folders';
  return { ...owner, unique:owners.length === 1, entry:profiles[owner.target]?.[group]?.[owner.path] };
}

// A retired link can prove the source of a move, never a new download target.
function checkPreviousFolder(client, profile, key, remote, name) {
  const entry = profile.retiredFolders?.[key], config = client.config;
  const id = String(remote.id), owners = config.folderOwners?.(id);
  if (!entry || entry.id !== id || entry.remoteKind === 'page' || remote.type !== 'folder' ||
      mappingInterrupted(entry) || entry.nameIntent || profile.folders[key] ||
      Object.values(profile.folders).some(other => other.id === id) ||
      Object.values(profile.retiredFolders).filter(other => other.id === id).length !== 1 ||
      owners && (owners.length !== 1 || owners[0].target !== publicationTarget(config) ||
        owners[0].path !== key || !owners[0].retired)) throw new SyncError('This item has ambiguous ownership.');
  const path = key.slice(4);
  assertLocalPathOwnership(config,path,'folder');
  assertSyncIncluded(config,path + '/');
  guardMappedPath(profile,path);
  if (entry.title !== remote.title || entry.parent !== String(remote.parentId) ||
      name.localName !== folderLocalName(path) ||
      JSON.stringify(entry.nameProof ?? null) !== JSON.stringify(name.proof)) throw new SyncError(PREVIOUS_FOLDER_CHANGED);
}
const TITLE_ONLY_WARNING = 'Some folders use current Confluence names. Use Check changes to review folder links and upload selected documents. Automatic uploads, whole-folder publication and remote cleanup remain disabled.';
function usesCurrentFolderTitles(profile) {
  return [profile?.folders,profile?.retiredFolders].some(entries=>
    Object.values(entries??{}).some(entry=>entry?.nameProof?.ignored));
}
function folderLocalName(path) { return workingComponent(normalized(path.split('/').at(-1))); }
function folderActualTitle(profile, path) { return (profile.folders['dir:' + path] ?? profile.retiredFolders?.['dir:' + path])?.title ?? normalized(path.split('/').at(-1)); }
function folderNameValue(client, remote, localName) {
  return { schema: 'confluence-folder-sync/folder-name/v1', rootId: client.config.folderId,
    folderId: numericId(remote.id), spaceId: client.spaceId, parentId: numericId(remote.parentId), remoteTitle: remote.title, localName: workingComponent(localName) };
}
function folderNameIdentityValue(client, remote, value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).sort().join() !== 'folderId,localName,parentId,remoteTitle,rootId,schema,spaceId' ||
      value.schema !== 'confluence-folder-sync/folder-name/v1' || value.rootId !== client.config.folderId || value.folderId !== String(remote.id) ||
      value.spaceId !== client.spaceId || typeof value.remoteTitle !== 'string' || typeof value.parentId !== 'string') throw new SyncError(FOLDER_NAME_STALE);
  numericId(value.parentId); workingComponent(value.localName);
  return value;
}
function validFolderNameValue(client, remote, value) {
  folderNameIdentityValue(client, remote, value);
  if (value.parentId !== String(remote.parentId) || value.remoteTitle !== remote.title) {
    const error = new SyncError(FOLDER_NAME_STALE);
    // A stale alias may only exclude a moved branch. It never authorizes an import.
    if (value.remoteTitle === remote.title) error.exclusionName = value.localName;
    throw error;
  }
  return folderNameValue(client, remote, value.localName);
}
function folderPropertyProof(property) {
  if (!property || property.key !== FOLDER_NAME_KEY || !Number.isInteger(property.version?.number) || property.version.number < 1) throw new SyncError(FOLDER_NAME_STALE);
  return { id: numericId(property.id), version: property.version.number, value: structuredClone(property.value) };
}
function folderRecoveryIdentity(client, remote) {
  return [client.config.origin, client.config.folderId, client.spaceId, numericId(remote.id), String(remote.parentId), remote.title];
}
function folderNameOwnedValue(client, remote, proof, entry) {
  if (!entry?.nameProof || JSON.stringify(proof) !== JSON.stringify(entry.nameProof)) throw new SyncError(FOLDER_NAME_STALE);
  return folderNameIdentityValue(client, remote, proof.value);
}
async function folderNameReceipt(client, remote, proof, localName) {
  return { propertyHash: await digest(JSON.stringify(proof)), identityHash: await digest(JSON.stringify(folderRecoveryIdentity(client, remote))), localName };
}
// An invalid alias never identifies a folder. Pin the observed property to
// detect changes, but never copy its untrusted value into a path or journal.
async function currentFolderTitle(client, remote, property) {
  if (property?.key!==FOLDER_NAME_KEY) throw new SyncError(FOLDER_NAME_STALE);
  const id=numericId(property.id), value=property.value;
  const ignored=value?.rootId!=null && value.rootId!==client.config.folderId ? 'root' :
    value?.spaceId!=null && value.spaceId!==client.spaceId ? 'space' :
    value?.folderId!=null && value.folderId!==String(remote.id) ? 'folder' : 'format';
  const localName=workingComponent(remote.title);
  const fingerprint=await digest(JSON.stringify([id,property.version?.number,value]));
  const result={localName,proof:{ignored,fingerprint}};
  // An old alias can only narrow the scope of a download.
  if (typeof value?.localName==='string' && value.localName!==localName)
    Object.defineProperty(result,'exclusionName',{value:value.localName});
  return result;
}
async function rebuildFolderName(client, remote, property) {
  let proof, value;
  try {
    proof = folderPropertyProof(property);
    value = folderNameIdentityValue(client, remote, proof.value);
    if (!value.remoteTitle.trim()) throw new SyncError(FOLDER_NAME_STALE);
  } catch {
    if (REBUILD_NAME_READS.has(client.config)) return currentFolderTitle(client,remote,property);
    throw new SyncError('Cannot verify the folder name metadata. Check the connection root and the Confluence folder ID.');
  }
  // A move alone does not invalidate an intentional local alias.
  return { localName: value.remoteTitle === remote.title ? value.localName : workingComponent(remote.title), proof };
}
async function readFolderName(client, remote) {
  const property = await client.folderNameProperty(numericId(remote.id));
  await client.check?.();
  if (!property) return { localName: remote.title, proof: null };
  if (REBUILD_NAME_READS.has(client.config)) return rebuildFolderName(client, remote, property);
  try {
    const proof = folderPropertyProof(property);
    return { localName: validFolderNameValue(client, remote, property.value).localName, proof };
  }
  catch (error) {
    const owner = client.config.folderNameOwner?.(String(remote.id));
    const recovered = owner?.entry?.recoveredName;
    if (!recovered || !owner.unique || owner.target !== publicationTarget(client.config)) {
      // A fully excluded folder has no installed receipt. Keep pruning it on
      // subsequent reads without granting authority to import its contents.
      const alias = property.value?.localName;
      if (!owner && property.key === FOLDER_NAME_KEY && typeof alias === 'string' && alias && !/[\\/]/.test(alias))
        error.exclusionName = alias;
      throw error;
    }
    const titleOnly=owner.entry.nameProof?.ignored ? await currentFolderTitle(client,remote,property) : null;
    if (owner.retired && (owner.entry.id !== String(remote.id) || owner.entry.parent !== String(remote.parentId) ||
        owner.entry.title !== remote.title || mappingInterrupted(owner.entry) || owner.entry.nameIntent ||
        recovered.localName !== folderLocalName(owner.path.slice(4)))) throw new SyncError(PREVIOUS_FOLDER_CHANGED);
    const proof=titleOnly?.proof??folderPropertyProof(property);
    if (titleOnly) {
      if (recovered.localName!==titleOnly.localName || owner.entry.localName!==titleOnly.localName ||
          owner.entry.id!==String(remote.id) || owner.entry.parent!==String(remote.parentId) ||
          owner.entry.title!==remote.title) throw error;
    } else folderNameOwnedValue(client, remote, proof, owner.entry);
    if (recovered.propertyHash !== await digest(JSON.stringify(proof)) ||
        recovered.identityHash !== await digest(JSON.stringify(folderRecoveryIdentity(client, remote))) ||
        !/^[a-f0-9-]{36}$/.test(recovered.ticket)) throw error;
    const currentOwner = client.config.folderNameOwner?.(String(remote.id));
    if (!currentOwner?.unique || currentOwner.target !== owner.target || currentOwner.path !== owner.path || currentOwner.retired !== owner.retired ||
        JSON.stringify(currentOwner.entry?.recoveredName) !== JSON.stringify(recovered) || JSON.stringify(currentOwner.entry?.nameProof) !== JSON.stringify(proof)) throw error;
    return titleOnly??{ localName: workingComponent(recovered.localName), proof };
  }
}
async function recoverableFolderName(client, remote, entry) {
  try { return { ...(await readFolderName(client, remote)), recoveredName: null }; }
  catch (error) {
    const property = await client.folderNameProperty(numericId(remote.id)); await client.check?.();
    const proof = folderPropertyProof(property); folderNameOwnedValue(client, remote, proof, entry);
    const {localName} = await rebuildFolderName(client, remote, property);
    return { localName, proof, recoveredName: await folderNameReceipt(client, remote, proof, localName) };
  }
}
function folderNameComparison(path, remote, name) {
  const localName = name?.localName ?? folderLocalName(path), actualTitle = remote.title;
  const alias = actualTitle.startsWith(localName + ' — ') && Boolean(name?.proof);
  const prefix = /^\d{2}(?:-\d{2})+[. ]/.test(actualTitle);
  return { localPath: path, localName, actualTitle, expectedAlias: alias ? actualTitle : null,
    reason: localName === actualTitle ? 'Same folder name' : alias ? 'Intentional duplicate alias' : prefix ? 'Old cumulative prefix' : 'Different Confluence folder name' };
}
function excludedFolderPrefixes(config) {
  return new Set(syncExclusionRules(config).filter(rule => rule.endsWith('/')).map(syncPathFold));
}
function matchesAliasExclusion(rules, components, folder) {
  return rules.some(parts => parts.length === components.length + Number(folder) &&
    (!folder || parts.at(-1) === '') && components.every((choices,i) => choices.includes(parts[i])));
}
async function logicalTrailNames(client, trail, cache = new Map(), excludedFolders = null) {
  const names = [];
  const components = [];
  let aliasRules;
  let prefix = '';
  for (const [index, item] of trail.entries()) {
    let title = item.title;
    let oldName;
    if (item.type === 'folder') {
      const id = numericId(item.id);
      if (!cache.has(id)) cache.set(id, readFolderName(client, item));
      let name;
      try { name = await cache.get(id); }
      catch (error) {
        if (error.exclusionName && excludedFolders?.has(syncPathFold(prefix + error.exclusionName + '/'))) return null;
        if (error.exclusionName && aliasRules && matchesAliasExclusion(aliasRules,
            [...components, [syncPathFold(error.exclusionName)]], true)) return null;
        if (error.template === FOLDER_NAME_STALE && client.config.folderNameOwner?.(id)?.retired)
          throw new SyncError(PREVIOUS_FOLDER_CHANGED);
        if (REBUILD_NAME_READS.has(client.config) && error.name!=='AbortError') {
          const blocked=new SyncError('Cannot verify folder {title} [{id}]. {reason}',{
            title:item.title,id,reason:localizedError(error,client.config.language??'en')});
          blocked.blockingFolder=id;
          throw blocked;
        }
        throw error;
      }
      if (name.exclusionName && excludedFolders && client.config.excludedPaths) {
        oldName = name.exclusionName;
        aliasRules ??= syncExclusionRules(client.config).map(rule => syncPathFold(rule).split('/'));
      }
      names.push({ id, title, parentId: String(item.parentId), ...name });
      title = name.localName;
    }
    // Resolve aliases one component at a time, before reading any excluded children.
    const folder = item.type === 'folder' || index < trail.length - 1;
    if (excludedFolders?.size && folder) {
      prefix += title + '/';
      if (excludedFolders.has(syncPathFold(prefix))) return null;
    }
    // Match old aliases as individual components only. A single excluded note
    // must not hide its siblings, even under multiple renamed directories.
    if (excludedFolders && client.config.excludedPaths) {
      components.push([title + (folder ? '' : '.md'), ...(oldName ? [oldName] : [])].map(syncPathFold));
      if (aliasRules && matchesAliasExclusion(aliasRules, components, folder)) return null;
    }
  }
  return names;
}
function namedLogicalTrail(trail, names = []) {
  return trail.map(item => ({ ...item, title: names.find(name => name.id === String(item.id))?.localName ?? item.title }));
}
async function checkLogicalNames(client, names = []) {
  client = client instanceof ReviewReads ? client.client : client;
  const verified = await mapConcurrent(names, async approved => {
    const remote = await client.get(API + '/folders/' + approved.id);
    confirmParent('folder', remote, { id: approved.id }, approved.parentId, approved.title, client.spaceId);
    const fresh = await readFolderName(client, remote);
    if (JSON.stringify(fresh) !== JSON.stringify({ localName: approved.localName, proof: approved.proof })) throw new SyncError(FOLDER_NAME_STALE);
    return [approved.id, remote];
  });
  return new Map(verified);
}

// A direct folder read proves both its display name and its parent. Share
// that response only within this one check, never across a save or a write.
async function checkWorkingAncestors(client, ancestors, names) {
  const raw = client instanceof ReviewReads ? client.client : client;
  const verified = await checkLogicalNames(raw, names);
  for (const ancestor of ancestors) {
    const remote = ancestor.remoteKind === 'page' ? await raw.page(ancestor.id) : verified.get(ancestor.id);
    if (!remote) throw new SyncError(FOLDER_NAME_STALE);
    confirmParent(ancestor.remoteKind, remote, ancestor, ancestor.parent, ancestor.title, raw.spaceId);
  }
}
async function prepareLogicalPageRead(client, page, profile) {
  const id = numericId(page.id);
  const trail = String(page.parentId) === client.config.folderId ? [{ ...page, type: 'page' }] : pageTrails(await client.catalog(), client.config.folderId).get(id);
  if (!trail) throw new SyncError('The selected page is unavailable in this folder.');
  const nameProofs = await logicalTrailNames(client, trail);
  await checkLogicalNames(client, nameProofs);
  assertRemoteSyncIncluded(client.config, id, trail, profile, nameProofs);
  return { nameProofs, exclusionTrail: trail };
}
async function checkReviewedLogicalRead(client, review, profile) {
  assertLocalPathWritersReady(profile);
  if (profile?.linkRepair) throw new SyncError(LINK_REPAIR_STALE);
  if (review.workingAncestors) await checkWorkingAncestors(client,review.workingAncestors,review.nameProofs);
  else await checkLogicalNames(client, review.nameProofs);
  assertRemoteSyncIncluded(client.config, review.id, review.exclusionTrail, profile, review.nameProofs);
}
async function folderNamingPlan(app, client, profile, tree, catalog) {
  const paths = tree.hierarchy ?? tree.folders;
  const noteTitles = tree.namingNotes ?? tree.notes.map(note => note.title);
  const all = new Map(catalog), names = {}, issues = [], reserved = new Set(noteTitles.map(name => normalized(name).toLowerCase()));
  const pending = paths.filter(path => !(profile.folders['dir:' + path]?.id || profile.retiredFolders?.['dir:' + path]?.id));
  for (const path of paths) {
    const entry = profile.folders['dir:' + path] ?? profile.retiredFolders?.['dir:' + path];
    if (entry?.id) names[path] = { localName: folderLocalName(path), title: entry.title ?? folderLocalName(path), id: entry.id };
  }
  const candidates = async (titles, affected) => {
    if (!titles.length || client.readOnly === true) return true;
    try { for (const item of await client.contentTitles([...new Set(titles)])) all.set(String(item.id), item); return true; }
    catch (error) {
      if (error.name === 'AbortError') throw error;
      issues.push({ paths: affected, template: 'Existing names could not be checked for {paths}. {reason}', values: { paths: affected.join('\n'), reason: localizedError(error, client.config.language) } });
      return false;
    }
  };
  const initialNamesKnown = await candidates(pending.map(path => folderLocalName(path)), pending);
  for (const item of all.values()) reserved.add(normalized(item.title).toLowerCase());
  const counts = new Map(); for (const path of paths) { const key = folderLocalName(path).toLowerCase(); counts.set(key, (counts.get(key) ?? 0) + 1); }
  for (const path of pending) {
    const entry = profile.folders['dir:' + path] ?? profile.retiredFolders?.['dir:' + path];
    const localName = folderLocalName(path);
    let title = entry?.creatingTitle ?? localName;
    if (!entry?.creating && (counts.get(localName.toLowerCase()) > 1 || reserved.has(title.toLowerCase()))) {
      const bounded = (text, bytes) => { let result = ''; for (const char of text) { if (new TextEncoder().encode(result + char).byteLength > bytes) break; result += char; } return result; };
      const stem = bounded(localName, 130);
      const parent = bounded(normalized(parentPath(path).split('/').at(-1)), 60);
      title = stem + ' — ' + parent;
      if (initialNamesKnown) await candidates([title], [path]);
      for (const item of all.values()) reserved.add(normalized(item.title).toLowerCase());
      if (reserved.has(title.toLowerCase())) {
        const hash = (await digest(path.slice(client.config.source.length + 1))).slice(0, 12);
        title += ' [' + hash + ']'; if (initialNamesKnown) await candidates([title], [path]);
        for (const item of all.values()) reserved.add(normalized(item.title).toLowerCase());
      }
      if (reserved.has(title.toLowerCase())) issues.push({ paths: [path], template: 'A generated Confluence folder name is already used. Review its existing connection.', values: {} });
    }
    names[path] = { localName, title, id: null }; reserved.add(title.toLowerCase());
  }
  tree.folderNames = names;
  if (issues.length) throw publicationNamespaceError(issues);
  return names;
}
async function reviewFolderName(client, remote, entry, localName, catalog) {
  if (entry?.remoteKind === 'page') return { proof: null, needsWrite: false };
  if (entry?.nameProof?.ignored) {
    if (entry.id !== String(remote.id) || localName !== entry.localName) throw new SyncError(FOLDER_NAME_STALE);
    await requireConfirmedAlias(client,entry,catalog);
    return {proof:entry.nameProof,needsWrite:false};
  }
  const current = await readFolderName(client, remote), desired = folderNameValue(client, remote, localName);
  const same = JSON.stringify(current.proof?.value) === JSON.stringify(desired);
  const intent = entry?.nameIntent;
  if (intent && (JSON.stringify(intent.desired) !== JSON.stringify(desired) || !same && JSON.stringify(current.proof) !== JSON.stringify(intent.before))) throw new SyncError(FOLDER_NAME_STALE);
  if (!intent && entry?.nameProof && JSON.stringify(entry.nameProof) !== JSON.stringify(current.proof)) throw new SyncError(FOLDER_NAME_STALE);
  if (!same && current.proof && !entry?.nameProof && !intent) throw new SyncError(FOLDER_NAME_STALE);
  return { proof: current.proof, needsWrite: !same || Boolean(intent), desired };
}
async function publishFolderName(client, entry, remote, localName, save, check, approved) {
  if (entry.remoteKind === 'page') return;
  const current = await reviewFolderName(client, remote, entry, localName);
  if (approved && JSON.stringify(current.proof) !== JSON.stringify(approved.proof)) throw new SyncError(FOLDER_NAME_STALE);
  await check();
  if (!current.needsWrite) { entry.localName = localName; return; }
  const prior = entry.nameIntent;
  entry.nameIntent ??= { before: current.proof, desired: current.desired };
  await save(); await check();
  const actual = await client.get(API + '/folders/' + entry.id);
  confirmParent('folder', actual, entry, remote.parentId, remote.title, client.spaceId);
  authorityTrail(await client.catalog(), entry.id, client.config.folderId);
  const fresh = await readFolderName(client, actual);
  const desiredExists = JSON.stringify(fresh.proof?.value) === JSON.stringify(current.desired);
  if (!desiredExists) {
    if (JSON.stringify(fresh.proof) !== JSON.stringify(entry.nameIntent.before)) throw new SyncError(FOLDER_NAME_STALE);
    await check();
    await client.writeFolderName(entry.id, fresh.proof, current.desired);
  }
  await check();
  const written = await readFolderName(client, remote);
  if (JSON.stringify(written.proof?.value) !== JSON.stringify(current.desired)) throw new SyncError(FOLDER_NAME_STALE);
  const oldProof = entry.nameProof;
  entry.nameProof = written.proof; entry.localName = localName; delete entry.nameIntent;
  const recoveredName = entry.recoveredName; delete entry.recoveredName;
  try { await save(); } catch (error) { entry.nameIntent = prior ?? { before: current.proof, desired: current.desired }; if (recoveredName) entry.recoveredName = recoveredName; if (oldProof) entry.nameProof = oldProof; else delete entry.nameProof; throw error; }
}
async function projectMissingLogicalLinks(app, client, profile, catalog) {
  const next = structuredClone(profile), changes = [], remote = await remotePages(client, catalog, profile), folderMoves = new Map(), pageMoves = [];
  for (const [key, entry] of Object.entries(profile.pages)) {
    if (!key.startsWith('file:' + client.config.source + '/') || !remote.pages.has(entry.id)) continue;
    const from = key.slice(5), trail = remote.trails.get(entry.id), names = remote.logicalNames.get(entry.id) ?? [];
    if (remote.nameErrors.has(entry.id)) continue; // Normal incoming rows show the branch error.
    if (!names.some(name => name.proof)) continue;
    const to = client.config.source + '/' + namedLogicalTrail(trail, names).map(item => String(item.id)===entry.id ? mappedPageName(entry,item) : workingComponent(item.title)).join('/') + '.md';
    if (from === to) continue;
    const currentPage = remote.pages.get(entry.id);
    if (currentPage.title !== entry.title || String(currentPage.parentId) !== entry.parent) throw new SyncError(FOLDER_NAME_STALE);
    if (app.vault.getAbstractFileByPath(from) || app.vault.getAbstractFileByPath(to) || profile.pages['file:' + to] || mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove) throw new SyncError('Keep existing local files and review their folder links before reloading original names.');
    if (Object.values(profile.pages).filter(item => item.id === entry.id).length !== 1 || (client.config.workingOwners?.(entry.id) ?? []).some(owner => owner.target !== publicationTarget(client.config) || (owner.path ?? owner.key) !== key)) throw new SyncError('This item has ambiguous ownership.');
    workingDestination(app.vault, to); assertSyncIncluded(client.config, to);
    let path = client.config.source;
    for (const ancestor of trail.slice(0, -1)) {
      path += '/' + workingComponent(names.find(name => name.id === String(ancestor.id))?.localName ?? ancestor.title);
      const owners = Object.entries(profile.folders).filter(([, item]) => item.id === String(ancestor.id));
      if (owners.length !== 1) throw new SyncError('This item has ambiguous ownership.');
      const [oldKey, folder] = owners[0];
      const expectedParent = folder.parent ?? (parentPath(oldKey.slice(4)) === client.config.source ? client.config.folderId : profile.folders['dir:' + parentPath(oldKey.slice(4))]?.id);
      if ((folder.title ?? folderLocalName(oldKey.slice(4))) !== ancestor.title || expectedParent !== String(ancestor.parentId)) throw new SyncError(FOLDER_NAME_STALE);
      if ((client.config.folderOwners?.(folder.id) ?? []).some(owner => owner.target !== publicationTarget(client.config) || owner.path !== oldKey || owner.retired) || folder.creating || folder.nameIntent || folder.structureMove || folder.trashPending) throw new SyncError('This item has ambiguous ownership.');
      if (oldKey !== 'dir:' + path && (app.vault.getAbstractFileByPath(oldKey.slice(4)) || profile.folders['dir:' + path])) throw new SyncError('Keep existing local files and review their folder links before reloading original names.');
      if (folderMoves.has(oldKey) && folderMoves.get(oldKey).to !== path) throw new SyncError(FOLDER_NAME_STALE);
      workingDestination(app.vault, path, true); assertSyncIncluded(client.config, path + '/');
      const actual = ancestor.type === 'page' ? await client.page(folder.id) : await client.get(API + '/folders/' + folder.id);
      confirmParent(ancestor.type, actual, folder, String(ancestor.parentId), ancestor.title, client.spaceId);
      folderMoves.set(oldKey, { to: path, entry: { ...structuredClone(folder), title: ancestor.title, parent: String(ancestor.parentId), ...(ancestor.type === 'folder' ? { localName: names.find(name => name.id === String(ancestor.id))?.localName ?? ancestor.title, nameProof: names.find(name => name.id === String(ancestor.id))?.proof ?? null } : {}) } });
    }
    await checkLogicalNames(client, names);
    pageMoves.push({ key, from, to, entry });
  }
  const destinations = new Map();
  for (const [key, move] of folderMoves) {
    if (destinations.has(syncPathFold(move.to)) && destinations.get(syncPathFold(move.to)) !== move.entry.id) throw new SyncError(FOLDER_NAME_STALE);
    destinations.set(syncPathFold(move.to), move.entry.id);
    if (key === 'dir:' + move.to) continue;
    delete next.folders[key]; next.folders['dir:' + move.to] = move.entry;
    changes.push({ kind: 'folder-path', path: key.slice(4), to: move.to, entry: structuredClone(profile.folders[key]) });
  }
  for (const move of pageMoves) {
    if (destinations.has(syncPathFold(move.to))) throw new SyncError(FOLDER_NAME_STALE);
    destinations.set(syncPathFold(move.to), move.entry.id);
    delete next.pages[move.key]; next.pages['file:' + move.to] = structuredClone(move.entry);
    changes.push({ kind: 'page-path', path: move.from, to: move.to, entry: structuredClone(move.entry) });
  }
  return { next, changes };
}
