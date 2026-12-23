const ALIAS_REASONS = {root:'Different root folder',space:'Different space',folder:'Different folder ID',format:'Invalid alias metadata'};
const ALIAS_REVIEW = 'Review folder links in Check changes before uploading documents in this folder.';
const ALIAS_BLOCKED = 'Cannot verify the folder ID, location or saved alias. Check access and the connection root.';
const ALIAS_CONFIRM = 'Confirm folder links on this PC';
const ALIAS_EXPLAIN = 'Only local connection records will change. Files and Confluence stay untouched. Review uploads separately.';

function fallbackFolders(profile) {
  return ['folders','retiredFolders'].flatMap(group => Object.entries(profile[group] ?? {})
    .filter(([, entry]) => entry?.nameProof?.ignored).map(([key,entry]) => ({group,key,entry})));
}

// The saved alias never grants ownership. Bind a local acknowledgement to the
// reset receipt and the complete live chain, including every mapped parent.
async function verifyAliasLink(client, entry, catalog) {
  const config = client.config, owner = config.folderNameOwner?.(entry.id);
  const requireLink = ok => { if (!ok) throw new SyncError(ALIAS_BLOCKED); };
  requireLink(owner?.unique && owner.target === publicationTarget(config) && freshEqual(owner.entry,entry));
  const path = owner.path.slice(4), paths = [...ancestors(path,config.source),path];
  requireLink(visibleSourcePath(path,config.source));
  await freshRootProof(client);
  const trail = authorityTrail(catalog ?? await client.catalog(),entry.id,config.folderId);
  requireLink(trail.length === paths.length);
  const chain = [];
  let remote;
  for (const [index,item] of trail.entries()) {
    const id = numericId(item.id), link = config.folderNameOwner(id), mapped = link?.entry;
    requireLink(link?.unique && link.target === owner.target && link.path === 'dir:' + paths[index] &&
      item.type === 'folder' && mapped.remoteKind !== 'page' && !mappingInterrupted(mapped) &&
      !mapped.nameIntent && !mapped.structureMove && !mapped.remoteRemoved && !config.pendingRemoteItem?.(id) &&
      !config.workingOwners?.(id)?.length && mapped.parent === String(item.parentId) && mapped.title === item.title);
    assertLocalPathOwnership(config,paths[index],'folder');
    assertSyncIncluded(config,paths[index] + '/');
    remote = await client.get(API + '/folders/' + id);
    requireLink(remote?.type === 'folder');
    confirmParent('folder',remote,mapped,mapped.parent,mapped.title,client.spaceId);
    if (id !== entry.id) {
      const name = await readFolderName(client,remote);
      requireLink(name.localName === folderLocalName(paths[index]) && freshEqual(name.proof,mapped.nameProof ?? null));
    }
    chain.push([id,mapped.parent,mapped.title,mapped.nameProof ?? null]);
  }
  const receipt = entry.recoveredName, localName = folderLocalName(path);
  const expected = await folderNameReceipt(client,remote,entry.nameProof,localName);
  requireLink(receipt && /^[a-f0-9-]{36}$/.test(receipt.ticket) && receipt.propertyHash === expected.propertyHash &&
    receipt.identityHash === expected.identityHash && receipt.localName === localName &&
    entry.localName === localName && workingComponent(remote.title) === localName);
  const property = await client.folderNameProperty(entry.id);
  const proof = property === null ? null : folderPropertyProof(property);
  const stamp = await digest(JSON.stringify([publicationTarget(config),config.connectionId,receipt.ticket,expected,chain]));
  if (!proof || proof.value?.rootId === config.folderId) {
    requireLink(!proof || validFolderNameValue(client,remote,proof.value).localName === localName);
    return {mode:'restore',stamp,proof};
  }
  // Only a different root is tolerated. Never write or adopt that root's alias.
  requireLink(entry.nameProof.ignored === 'root' && typeof proof.value?.rootId === 'string');
  const rootId = numericId(proof.value.rootId);
  const value = folderNameIdentityValue({config:{folderId:rootId},spaceId:client.spaceId},remote,proof.value);
  requireLink(value.parentId === entry.parent && value.remoteTitle.trim() &&
    freshEqual((await currentFolderTitle(client,remote,property)).proof,entry.nameProof));
  return {mode:receipt.confirmed === stamp ? 'confirmed' : 'verify',stamp};
}

async function requireConfirmedAlias(client,entry,catalog) {
  if (!entry.recoveredName?.confirmed || (await verifyAliasLink(client,entry,catalog)).mode !== 'confirmed') {
    const error = new SyncError(ALIAS_REVIEW);
    error.publicationBlocker = 'alias-unconfirmed';
    throw error;
  }
}

function aliasReviewScope(config,profile) {
  return JSON.stringify([pathSettingsProof(config),config.connectionContext,profile]);
}
async function reviewAliasLinks(app,client,profile) {
  const config = client.config;
  const scope = await digest(aliasReviewScope(config,profile)), catalog = await client.catalog();
  const rows = await mapConcurrent(fallbackFolders(profile),async ({group,key,entry}) => {
    const path = key.slice(4), row = {group,key,path,id:entry.id,reason:ALIAS_REASONS[entry.nameProof.ignored] ?? ALIAS_REASONS.format};
    try {
      await client.check?.();
      guardMappedPath(profile,path);
      const local = app.vault.getAbstractFileByPath(path);
      if (group === 'folders' ? !app.vault.getFolderByPath(path) : local) throw new SyncError(ALIAS_BLOCKED);
      return {...row,...await verifyAliasLink(client,entry,catalog)};
    } catch (error) {
      if (error.name === 'AbortError') throw error;
      return {...row,mode:'blocked',status:error instanceof ApiError ? error.status : null};
    }
  });
  return {scope,rows};
}

function actionableAliasLinks(plan) {
  return plan.rows.filter(row => row.mode === 'verify' || row.mode === 'restore');
}

async function confirmAliasLinks(app,client,profile,save,plan) {
  if (client.config.downloadOnly || !client.config.verifySyncRecoveryPersistence) throw new SyncError(ALIAS_BLOCKED);
  await assertSyncIndexReady(app,client.config,() => client.check?.());
  const before = aliasReviewScope(client.config,profile);
  const current = await reviewAliasLinks(app,new ReviewReads(client),profile);
  const rows = actionableAliasLinks(current);
  if (!rows.length || !freshEqual(current,plan)) throw new SyncError(FOLDER_NAME_STALE);
  await client.check?.();
  client.config.checkLocalPathWrite?.();
  if (before !== aliasReviewScope(client.config,profile)) throw new SyncError(FOLDER_NAME_STALE);
  const previous = [];
  for (const {group,key,mode,proof,stamp} of rows) {
    const entry = profile[group][key];
    previous.push([entry,structuredClone(entry)]);
    if (mode === 'restore') {
      entry.nameProof = proof;
      delete entry.recoveredName;
    } else entry.recoveredName.confirmed = stamp;
  }
  const expected = structuredClone(profile);
  try { await syncRecoveryPersist(client,profile,save); }
  catch (error) {
    // A lost save response can still leave a complete, durable approval.
    try { if (await client.config.verifySyncRecoveryPersistence(expected) !== false) return; } catch {}
    for (const [entry,before] of previous) replacePathRecord(entry,before);
    throw error;
  }
}

function aliasRowText(row,t) {
  const labels = {verify:'Can use the current folder name',restore:'Saved alias corrected or removed',confirmed:'Folder link confirmed',blocked:ALIAS_BLOCKED};
  return row.path + ' [' + row.id + '] · ' + t(row.reason) + ' · ' + t(labels[row.mode]) +
    (row.status ? ' (HTTP ' + row.status + ')' : '');
}
function renderAliasLinks(modal,container,plan,t) {
  const rows = actionableAliasLinks(plan);
  const details = container.createEl('details');
  const blocked = plan.rows.filter(row => row.mode === 'blocked').length;
  details.createEl('summary',{text:t('Folder links · {ready} ready to confirm · {confirmed} confirmed · {blocked} blocked',
    {ready:rows.length,confirmed:plan.rows.length-rows.length-blocked,blocked})});
  details.createEl('p',{text:t(TITLE_ONLY_WARNING)});
  for (const row of plan.rows) details.createEl('p',{text:aliasRowText(row,t)});
  if (rows.length) new Setting(container).setDesc(t(ALIAS_EXPLAIN)).addButton(button =>
    button.setButtonText(t(ALIAS_CONFIRM)).setDisabled(modal.busy).onClick(() => applyAliasLinks(modal,plan)));
}
async function applyAliasLinks(modal,plan) {
  if (modal.busy || !modal.opened || modal.review?.aliasLinks !== plan) return;
  const t = modal.t, rows = actionableAliasLinks(plan);
  modal.busy = true; modal.cancelled = false; modal.render();
  try {
    activateRemoteConnection(modal.plugin,modal); modal.guard();
    const message = [t(ALIAS_EXPLAIN),...rows.map(row => aliasRowText(row,t))].join('\n');
    if (!await confirmSyncTask(modal,t(ALIAS_CONFIRM),message,t(ALIAS_CONFIRM))) return;
    modal.guard();
    await modal.plugin.operation(ALIAS_CONFIRM,({client,profile,save}) =>
      confirmAliasLinks(modal.app,client,profile,save,plan),{readOnly:true,check:() => modal.guard()});
    modal.guard();
  } catch (error) {
    modal.review = null; modal.selected.clear(); modal.status = localizedError(error,modal.plugin.language);
    return;
  } finally { modal.busy = false; if (modal.opened) modal.render(); }
  await modal.load(false);
}
