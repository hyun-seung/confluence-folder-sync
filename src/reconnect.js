const RELOAD_STALE = 'The connection, local files or Confluence changed. Review Reload from Confluence again.';
const RELOAD_ELIGIBLE = ['New remote page', 'Remote changes', 'Resume download', 'Formatting update', 'Restore missing local note'];

async function prepareConfluenceReload(app, client, profile) {
  assertLocalPathWritersReady(profile);
  await client.check?.();
  const config = client.config, target = publicationTarget(config), context = config.connectionContext ?? null, scope = syncExclusionGuard(config, syncExclusionKey(config));
  scope();
  reportReview(client, { phase: 'catalog' });
  const catalog = await client.catalog(); scope();
  const beforeHash = await digest(JSON.stringify(profile));
  const projected = await projectMissingLogicalLinks(app, client, profile, catalog), next = projected.next, changes = projected.changes;
  if (profile.linkRepair) throw new SyncError(LINK_REPAIR_STALE);
  if (profile.movedTo || profile.renameConflicts?.length) throw new SyncError('Finish or recover pending changes before reloading from Confluence.');
  if (next.reconnect && (next.reconnect.target !== target || next.reconnect.state !== 'pending')) throw new SyncError(RELOAD_STALE);
  for (const [kind, entries] of [['page', next.pages], ['folder', next.folders]]) {
    for (const [key, entry] of Object.entries(entries)) {
      await client.check?.(); scope();
      const path = key.slice(kind === 'page' ? 5 : 4);
      if (!visibleSourcePath(path, config.source) || isSyncExcluded(config, path + (kind === 'folder' ? '/' : '')) || catalog.has(entry.id)) continue;
      if (mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove) throw new SyncError('Finish or recover pending changes before reloading from Confluence.');
      const owners = (kind === 'page' ? config.workingOwners : config.folderOwners)?.(entry.id) ?? [];
      if (entry.id && owners.some(owner => owner.target !== target || (owner.path ?? owner.key) !== key)) throw new SyncError('This item has ambiguous ownership.');
      // Never disconnect a still-current item merely because it moved out of the root.
      if (entry.id) {
        try {
          const remote = kind === 'page' ? await client.page(entry.id, undefined, true) : await client.get(API + '/folders/' + entry.id);
          if (remote?.status === 'current') throw new SyncError('An old linked item is still current outside this folder. Review its move before reloading.');
          if (remote && remote.status !== 'trashed' && remote.status !== 'deleted') throw new SyncError(RELOAD_STALE);
        } catch (error) { if (!(error instanceof ApiError && error.status === 404)) throw error; }
      }
      await client.check?.(); scope();
      changes.push({ kind, key, path, entry: structuredClone(entry) }); delete entries[key];
    }
  }
  let incoming = await reviewWorkingFolder(app, client, next);
  const writes = { ...(next.reconnect?.writes ?? {}) };
  // Only a path previously owned by a retired mapping may be deliberately replaced.
  // Unrelated occupied files remain conflicts in the normal working-folder review.
  for (const row of incoming.rows) {
    const old = changes.find(change => change.kind === 'page' && change.path === row.path);
    if (row.blocker !== 'occupied-local-path' || !old) continue;
    const file = app.vault.getFileByPath(row.path);
    if (!file || !editorMatches(app, row.path, await app.vault.read(file))) throw new SyncError(RELOAD_STALE);
    const sourceHash = await digest(await app.vault.read(file));
    next.pages['file:' + row.path] = { id: row.id, title: row.title, parent: row.parent, version: 0,
      sourceHash, bodyHash: '', remoteAttachments: [], workingCopy: true, requiresReview: true };
  }
  // A crash after a backed-up local write but before baseline persistence can resume
  // only when the exact reviewed intended text and remote version are still present.
  for (const [path, intent] of Object.entries(writes)) {
    const file = app.vault.getFileByPath(path), entry = next.pages['file:' + path];
    if (!file || !entry || entry.workingImport) continue;
    const hash = await digest(await app.vault.read(file));
    if (hash !== intent.before && hash !== intent.after) throw new SyncError('A local note changed during the interrupted reload. Keep it and review the conflict before resuming.');
    if (hash === intent.after) {
      const remote = await client.page(entry.id, undefined, true);
      if (remote.version.number !== intent.version || await digest(remote.body.storage.value) !== intent.bodyHash) throw new SyncError(RELOAD_STALE);
      entry.sourceHash = hash;
    }
  }
  incoming = await reviewWorkingFolder(app, client, next);
  for (const row of incoming.rows.filter(row => row.original !== null && RELOAD_ELIGIBLE.includes(row.status))) {
    writes[row.path] = { before: await digest(row.original), after: await digest(row.remote), version: row.version, bodyHash: row.bodyHash };
  }
  const rows = incoming.rows.map(row => ({ id: row.id, title: row.title, path: row.path, status: row.status, reason: row.reason,
    overwrite: row.original !== null && RELOAD_ELIGIBLE.includes(row.status), fingerprint: row.fingerprint }));
  await client.check?.();
  scope();
  if (publicationTarget(config) !== target || (config.connectionContext ?? null) !== context || await digest(JSON.stringify(profile)) !== beforeHash) throw new SyncError(RELOAD_STALE);
  const fingerprint = await digest(JSON.stringify([target, config.connectionContext ?? null, syncExclusionKey(config), beforeHash, changes, rows, writes]));
  return { target, context: config.connectionContext ?? null, exclusionKey: syncExclusionKey(config), beforeHash,
    changes, rows, writes, next, incoming, fingerprint };
}

async function applyConfluenceReload(app, client, profile, save, review, recordBackup, check = () => {}, options = {}) {
  const policy = contentBackupPolicy(options);
  if (profile.reconnect && (!plainRecord(profile.reconnect) || Object.keys(profile.reconnect).some(key => !["state","target","ticket","backup","writes","contentBackup"].includes(key)) || profile.reconnect.contentBackup !== undefined && typeof profile.reconnect.contentBackup !== "boolean" || (profile.reconnect.contentBackup !== false) !== policy.contentBackup)) throw new SyncError(RELOAD_STALE);
  const scope = syncExclusionGuard(client.config, review.exclusionKey); scope();
  await check(); await client.check?.();
  const fresh = await prepareConfluenceReload(app, client, profile);
  if (fresh.fingerprint !== review.fingerprint) throw new SyncError(RELOAD_STALE);
  const selected = fresh.rows.filter(row => RELOAD_ELIGIBLE.includes(row.status));
  if (!selected.length && !fresh.changes.length && !profile.reconnect) throw new SyncError('No documents or old links need reloading.');
  scope();
  const original = structuredClone(profile), ticket = profile.reconnect?.ticket ?? crypto.randomUUID();
  let backup = profile.reconnect?.backup;
  if (!backup) {
    reportReview(client, { phase: 'pathBackup' });
    const path = client.config.inbox + '/Mappings/' + ticket + '.json', text = JSON.stringify({ schema: 'confluence-reload-links/v1', target: fresh.target, profile: original }, null, 2) + '\n';
    await makeVaultFolders(app.vault, parentPath(path), client.config.inbox, check);
    await check(); await client.check?.(); await app.vault.create(path, text);
    const file = app.vault.getFileByPath(path);
    if (!file || await app.vault.read(file) !== text) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
    backup = { path, hash: await digest(text) };
  }
  if (typeof backup.path !== 'string' || vaultPath(backup.path) !== backup.path || pathIn(backup.path, client.config.source)) throw new SyncError(RELOAD_STALE);
  const backupFile = app.vault.getFileByPath(backup.path);
  if (!backup.path.startsWith(client.config.inbox + '/Mappings/') || !backupFile || await digest(await app.vault.read(backupFile)) !== backup.hash) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
  let backupRecord;
  try { backupRecord = JSON.parse(await app.vault.read(backupFile)); } catch { throw new SyncError(RELOAD_STALE); }
  if (backupRecord.schema !== 'confluence-reload-links/v1' || backupRecord.target !== fresh.target || !backupRecord.profile?.pages || !backupRecord.profile?.folders) throw new SyncError(RELOAD_STALE);
  await check(); await client.check?.();
  scope();
  if (await digest(JSON.stringify(profile)) !== fresh.beforeHash) throw new SyncError(RELOAD_STALE);
  const journal = { state: 'pending', target: fresh.target, ticket, backup, writes: fresh.writes, contentBackup: policy.contentBackup };
  for (const key of Object.keys(profile)) delete profile[key];
  Object.assign(profile, fresh.next, { reconnect: journal });
  try { await save(); }
  catch (error) { for (const key of Object.keys(profile)) delete profile[key]; Object.assign(profile, original); throw error; }
  // Ownership is durable before the first editable note is written. No remote
  // mutation method is called here; the existing import journal handles resumes.
  const current = await reviewWorkingFolder(app, client, profile), approved = fresh.incoming;
  const ids = selected.map(row => row.id);
  if (current.target !== approved.target || current.context !== approved.context || current.exclusionKey !== approved.exclusionKey ||
      ids.some(id => {
        const row = current.rows.find(row => row.id === id), prior = approved.rows.find(row => row.id === id);
        return !row || !prior || !RELOAD_ELIGIBLE.includes(row.status) || row.fingerprint !== prior.fingerprint;
      })) throw new SyncError(RELOAD_STALE);
  // Backup/storage waits are not a new approval. The working importer must keep
  // revalidating against the originally reviewed row proof, never the fresh read.
  const count = ids.length ? await applyWorkingFolder(app, client, profile, save, approved, ids, recordBackup, check, undefined, policy) : 0;
  await check(); await client.check?.();
  profile.lastReconnect = { ticket, target: fresh.target, backup, completedAt: new Date().toISOString(), count };
  delete profile.reconnect;
  try { await save(); } catch (error) { profile.reconnect = journal; throw error; }
  return count;
}

class ReloadConfluenceModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.plugin = plugin; resetContentBackupChoice(this,activePathProfile(plugin)?.reconnect); this.t = (key, values) => plugin.t(key, values); }
  onOpen() { resetContentBackupChoice(this,activePathProfile(this.plugin)?.reconnect); this.opened = true; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass('cfs-reload'); this.render(); }
  onClose() { this.opened = false; stopReviewProgress(this); this.contentEl.empty(); }
  guard() { assertRemoteConnection(this.plugin, this); if (!this.opened || this.plugin.unloaded) throw new SyncError(RELOAD_STALE); }
  render() {
    const { contentEl, t } = this; contentEl.empty(); contentEl.createEl('h2', { text: t('Reload from Confluence') });
    contentEl.createEl('p', { text: t('Rebuild old links in this working folder, then download current Confluence documents. Unrelated files and old local files are kept. Confluence is never modified.') });
    contentEl.createEl('p', { cls: 'cfs-field-hint', text: this.plugin.data.settings.source });
    if (this.status) contentEl.createEl('p', { text: this.status, attr: { role: 'status' } });
    mountReviewProgress(this, contentEl);
    if (this.review) {
      contentEl.createEl('p', { text: t('Old links: {links} · Download: {notes} · Back up and replace: {replace}', { links: this.review.changes.length, notes: this.review.rows.filter(row => RELOAD_ELIGIBLE.includes(row.status)).length, replace: this.review.rows.filter(row => row.overwrite).length }) });
      const rows = contentEl.createDiv({ cls: 'cfs-reload-rows' });
      for (const row of this.review.rows) rows.createEl('p', { text: t(row.status) + ' · ' + (row.path ?? row.title ?? row.id) + (row.reason ? ' · ' + row.reason : '') });
    }
    if(this.review)renderContentBackupChoice(this,contentEl,this.review.rows.some(row=>this.app.vault.getFileByPath(row.path)));
    renderLocalPathEntries(contentEl, this.plugin, this.busy, () => { this.guard(); this.close(); });
    new Setting(contentEl).addButton(button => button.setButtonText(t('Review reload')).setDisabled(this.busy).onClick(() => this.load()))
      .addButton(button => button.setButtonText(t('Reload from Confluence')).setCta().setDisabled(this.busy || !this.review).onClick(() => this.apply()));
  }
  async load() {
    if (this.busy || !this.opened) return; resetContentBackupChoice(this,activePathProfile(this.plugin)?.reconnect); this.busy = true; startReviewProgress(this); this.render();
    try { activateRemoteConnection(this.plugin, this); this.guard(); this.review = await this.plugin.withConnection(modalProgressTask(this, ({ client, profile }) => prepareConfluenceReload(this.app, client, profile)), modalProgressOptions(this, { check: () => this.guard() })); this.status = ''; }
    catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if(!this.review)resetContentBackupChoice(this,activePathProfile(this.plugin)?.reconnect); if (this.opened) this.render(); }
  }
  async apply() {
    if (this.busy || !this.review) return; this.busy = true; const review = this.review; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const pending=activePathProfile(this.plugin)?.reconnect;
      const policy=reviewedContentBackup(this);
      if(pending && (pending.contentBackup!==false)!==policy.contentBackup)throw new SyncError(RELOAD_STALE);
      if (!await this.plugin.confirm(this.t('Reload from Confluence'), this.t('Download reviewed documents into {source}? Unrelated files and old files are kept. Connection recovery records are saved. No Confluence content is changed.', { source: this.plugin.data.settings.source }) + '\n' + contentBackupConfirmation(this,policy), this.t('Reload from Confluence'))) return;
      this.guard(); startReviewProgress(this); this.render();
      const count = await this.plugin.operation('Reload from Confluence', modalProgressTask(this, ({ client, profile, save }) => applyConfluenceReload(this.app, client, profile, save, review, receipt => this.plugin.recordBackup(receipt), () => this.guard(),policy)), modalProgressOptions(this, { check: () => this.guard() }));
      this.review = null; this.status = this.t('Reloaded {count} documents. Check changes again.', { count });
    } catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if(!this.review)resetContentBackupChoice(this,activePathProfile(this.plugin)?.reconnect); if (this.opened) this.render(); }
  }
}
