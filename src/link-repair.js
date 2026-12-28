const LINK_REPAIR_STALE = 'Local paths or their Confluence links changed. Preview local link repair again.';
async function prepareLocalLinkRepair(app, client, profile, manual = {}) {
  assertLocalPathWritersReady(profile);
  const config = client.config, target = publicationTarget(config), context = config.connectionContext ?? null;
  const scope = syncExclusionGuard(config), base = structuredClone(profile); delete base.linkRepair;
  const before = await digest(JSON.stringify(base)); scope();
  if (profile.reconnect || profile.renameConflicts?.length || profile.movedTo || Object.keys(profile.retiredFolders ?? {}).length) throw new SyncError('Finish pending moves or downloads before repairing local links.');
  const root = app.vault.getFolderByPath(config.source);
  if (!root) throw new SyncError('Create or choose the current local folder before repairing its links.');
  const files = sourceMarkdownFiles(root, config.source, config), folders = sourceFolderPaths(root, config.source, config), catalog = await client.catalog();
  const next = structuredClone(base), changes = [], blocked = [], locals = [], remoteProofs = [], choices = [], reservations = [];
  const inertReservation = entry => entry && Object.keys(entry).length === 1 && typeof entry.ticket === 'string' && /^[a-f0-9-]{36}$/.test(entry.ticket);
  const byTitle = new Map(), folderTargets = new Map(), pathTargets = new Map(), pageTargets = new Map();
  reportReview(client, { phase: 'local', done: 0, total: files.length });
  for (const file of files) {
    await client.check?.(); scope();
    const title = sourcePageTitle(profile,file), list = byTitle.get(title) ?? [];
    list.push(file.path); byTitle.set(title, list);
    const text = await app.vault.read(file); if (!editorMatches(app, file.path, text)) throw new SyncError('Save the open editor before publication.');
    locals.push([file.path, await digest(text)]); reportReview(client, { phase: 'local', done: locals.length, total: files.length, current: file.path });
  }
  const identity = (kind, key, entry) => ({ title: entry.title ?? normalized(key.slice(kind === 'page' ? 5 : 4).split('/').at(-1)), parent: entry.parent ?? (parentPath(key.slice(kind === 'page' ? 5 : 4)) === config.source ? config.folderId : profile.folders['dir:' + parentPath(key.slice(kind === 'page' ? 5 : 4))]?.id) });
  const verifyOwner = (kind, key, entry) => {
    const own = kind === 'page' ? profile.pages : profile.folders;
    if (!entry.id || Object.values(own).filter(item => item.id === entry.id).length !== 1 || mappingInterrupted(entry) || entry.nameIntent || entry.renamedFrom || entry.structureMove) throw new SyncError('This item has ambiguous ownership.');
    const owners = (kind === 'page' ? config.workingOwners : config.folderOwners)?.(entry.id);
    if (owners && (owners.length !== 1 || owners[0].target !== target || (owners[0].path ?? owners[0].key) !== key || owners[0].retired)) throw new SyncError('This item has ambiguous ownership.');
    const listed = catalog.get(entry.id);
    const trail = authorityTrail(catalog, entry.id, config.folderId);
    assertRemoteSyncIncluded(config, entry.id, trail, profile);
    const expected = identity(kind, key, entry);
    if (!listed || listed.type !== (entry.remoteKind ?? kind) || normalized(listed.title) !== expected.title || String(listed.parentId) !== expected.parent) throw new SyncError(LINK_REPAIR_STALE);
    return trail;
  };
  reportReview(client, { phase: 'incoming', done: 0, total: Object.keys(profile.pages).length });
  for (const [key, entry] of Object.entries(profile.pages)) {
    await client.check?.(); scope(); reportReview(client, { phase: 'incoming', done: remoteProofs.length, total: Object.keys(profile.pages).length, current: key.slice(5) });
    if (!key.startsWith('file:' + config.source + '/')) continue;
    const from = key.slice(5);
    if (isSyncExcluded(config, from)) { blocked.push(from); continue; }
    try {
      const trail = verifyOwner('page', key, entry);
      const exists = app.vault.getFileByPath(from);
      const candidates = byTitle.get(entry.title) ?? [];
      const picked = manual[from];
      if (!exists && (picked || candidates.length !== 1)) choices.push({ from, to: picked ?? '', options: files.filter(file => !profile.pages['file:' + file.path]).map(file => file.path) });
      const to = exists ? from : picked && files.some(file => file.path === picked) && !profile.pages['file:' + picked] ? picked : candidates.length === 1 && !profile.pages['file:' + candidates[0]] ? candidates[0] : null;
      if (!to || !visibleSourcePath(to, config.source) || isSyncExcluded(config, to) || app.vault.getAbstractFileByPath(from) && !exists) throw new SyncError(LINK_REPAIR_STALE);
      workingDestination(app.vault, to);
      if (pageTargets.has(syncPathFold(to)) && pageTargets.get(syncPathFold(to)) !== entry.id) throw new SyncError(LINK_REPAIR_STALE);
      pageTargets.set(syncPathFold(to), entry.id);
      const localParents = ancestors(to, config.source);
      if (localParents.length !== trail.length - 1) throw new SyncError(LINK_REPAIR_STALE);
      for (let index = 0; index < localParents.length; index++) {
        const parent = trail[index], path = localParents[index];
        const owned = Object.entries(profile.folders).filter(([, item]) => item.id === String(parent.id));
        if (owned.length !== 1) throw new SyncError('This item has ambiguous ownership.');
        verifyOwner('folder', owned[0][0], owned[0][1]);
        if (folderTargets.has(String(parent.id)) && folderTargets.get(String(parent.id)) !== path || pathTargets.has(syncPathFold(path)) && pathTargets.get(syncPathFold(path)) !== String(parent.id)) throw new SyncError(LINK_REPAIR_STALE);
        folderTargets.set(String(parent.id), path); pathTargets.set(syncPathFold(path), String(parent.id));
      }
      const remote = await client.page(entry.id);
      confirmParent('page', remote, entry, entry.parent, entry.title, client.spaceId);
      remoteProofs.push({ kind: 'page', id: entry.id, parent: entry.parent, title: entry.title });
      if (to !== from) {
        delete next.pages[key]; next.pages['file:' + to] = { ...structuredClone(entry), repairedFrom: from, ...(normalized(to.split('/').at(-1).replace(/\.md$/i, '')) !== entry.title ? { renamedFrom: from } : {}) };
        changes.push({ kind: 'page', from, to, id: entry.id });
      }
    } catch (error) { if (error.name === 'AbortError') throw error; blocked.push(from + ' · ' + localizedError(error, config.language)); }
  }
  for (const [key, entry] of Object.entries(profile.folders)) {
    if (!key.startsWith('dir:' + config.source + '/') || !entry.id) continue;
    const from = key.slice(4), to = folderTargets.get(entry.id) ?? (app.vault.getFolderByPath(from) ? from : null);
    try {
      verifyOwner('folder', key, entry);
      if (!to || !folders.includes(to) || isSyncExcluded(config, to + '/') || to !== from && (app.vault.getAbstractFileByPath(from) || profile.folders['dir:' + to] && !inertReservation(profile.folders['dir:' + to]))) throw new SyncError(LINK_REPAIR_STALE);
      workingDestination(app.vault, to, true);
      const remote = entry.remoteKind === 'page' ? await client.page(entry.id) : await client.get(API + '/folders/' + entry.id);
      const expected = identity('folder', key, entry);
      confirmParent(entry.remoteKind ?? 'folder', remote, entry, expected.parent, expected.title, client.spaceId);
      remoteProofs.push({ kind: entry.remoteKind ?? 'folder', id: entry.id, parent: expected.parent, title: expected.title });
      if (to !== from || !entry.title || !entry.parent) {
        if (to !== from && profile.folders['dir:' + to]) reservations.push({ key: 'dir:' + to, entry: structuredClone(profile.folders['dir:' + to]) });
        delete next.folders[key]; next.folders['dir:' + to] = { ...structuredClone(entry), title: expected.title, parent: expected.parent, localName: folderLocalName(to), repairedFrom: from };
        changes.push({ kind: 'folder', from, to, id: entry.id });
      }
    } catch (error) { if (error.name === 'AbortError') throw error; blocked.push(from + ' · ' + localizedError(error, config.language)); }
  }
  // No two records can acquire the same local destination, including Unicode/case variants.
  for (const entries of [next.pages, next.folders]) {
    const seen = new Set(); for (const key of Object.keys(entries)) { const folded = syncPathFold(key); if (seen.has(folded)) throw new SyncError(LINK_REPAIR_STALE); seen.add(folded); }
  }
  scope(); await client.check?.();
  const latestBase = structuredClone(profile); delete latestBase.linkRepair;
  if (before !== await digest(JSON.stringify(latestBase))) throw new SyncError(LINK_REPAIR_STALE);
  const result = { target, context, exclusionKey: syncExclusionKey(config), before, changes, blocked, choices, reservations, manual: structuredClone(manual), locals, folders, remoteProofs, next };
  result.fingerprint = await digest(JSON.stringify(result));
  if (profile.linkRepair && (profile.linkRepair.state !== 'prepared' || profile.linkRepair.target !== target || profile.linkRepair.before !== before || profile.linkRepair.plan !== result.fingerprint)) throw new SyncError(LINK_REPAIR_STALE);
  return result;
}
async function applyLocalLinkRepair(app, client, profile, save, review, check = () => {}) {
  const guard = async () => { await client.check?.(); await check(); assertSyncExclusionKey(client.config, review.exclusionKey); if (publicationTarget(client.config) !== review.target || (client.config.connectionContext ?? null) !== review.context) throw new SyncError(LINK_REPAIR_STALE); };
  await guard();
  let fresh = await prepareLocalLinkRepair(app, client, profile, review.manual);
  if (fresh.fingerprint !== review.fingerprint || fresh.blocked.length || !fresh.changes.length) throw new SyncError(LINK_REPAIR_STALE);
  const original = structuredClone(profile), originalBase = structuredClone(profile); delete originalBase.linkRepair;
  const ticket = profile.linkRepair?.ticket ?? crypto.randomUUID();
  const path = profile.linkRepair?.backup.path ?? client.config.inbox + '/Mappings/' + ticket + '.json';
  if (!path.startsWith(client.config.inbox + '/Mappings/') || vaultPath(path) !== path || pathIn(path, client.config.source)) throw new SyncError(LINK_REPAIR_STALE);
  const text = JSON.stringify({ schema: 'confluence-local-link-repair/v1', target: review.target, fingerprint: review.fingerprint, profile: originalBase }, null, 2) + '\n';
  if (!profile.linkRepair) {
    await makeVaultFolders(app.vault, parentPath(path), client.config.inbox, guard); await guard();
    await app.vault.create(path, text); await guard();
  }
  const backup = app.vault.getFileByPath(path);
  if (!backup || await app.vault.read(backup) !== text || profile.linkRepair && profile.linkRepair.backup.hash !== await digest(text)) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
  fresh = await prepareLocalLinkRepair(app, client, profile, review.manual);
  if (fresh.fingerprint !== review.fingerprint) throw new SyncError(LINK_REPAIR_STALE);
  await guard();
  // A durable prepared marker makes a lost commit response distinguishable on restart.
  const journal = profile.linkRepair ?? { state: 'prepared', ticket, target: review.target, before: review.before, plan: review.fingerprint, backup: { path, hash: await digest(text) } };
  profile.linkRepair = journal;
  try { await save(); } catch (error) { for (const key of Object.keys(profile)) delete profile[key]; Object.assign(profile, original); throw error; }
  await guard();
  fresh = await prepareLocalLinkRepair(app, client, profile, review.manual);
  if (fresh.fingerprint !== review.fingerprint) throw new SyncError(LINK_REPAIR_STALE);
  const next = fresh.next;
  next.lastLinkRepair = { state: 'complete', ticket, backup: { path, hash: await digest(text) }, before: review.before, changes: review.changes, reservations: fresh.reservations };
  const after = await digest(JSON.stringify(next)); next.lastLinkRepair.after = after;
  for (const key of Object.keys(profile)) delete profile[key]; Object.assign(profile, next);
  try { await save(); }
  catch (error) { for (const key of Object.keys(profile)) delete profile[key]; Object.assign(profile, originalBase, { linkRepair: journal }); throw error; }
  return { count: fresh.changes.length, backup: path };
}
class LocalLinkRepairModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.plugin = plugin; this.manual = {}; this.t = (key, values) => plugin.t(key, values); }
  onOpen() { this.opened = true; this.cancelled = false; this.contentEl.addClass('cfs-management'); this.contentEl.addClass('cfs-link-repair'); this.render(); }
  onClose() { this.opened = false; stopReviewProgress(this); this.contentEl.empty(); }
  render() {
    const { contentEl, t } = this; contentEl.empty(); contentEl.createEl('h2', { text: t('Repair local folder links') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' }), footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    body.createEl('p', { cls: 'cfs-field-hint', text: t('Match missing links to current local paths. Notes, Confluence pages and comparison baselines stay unchanged.') });
    mountReviewProgress(this, body);
    if (this.busy) new Setting(footer).addButton(button => button.setButtonText(t('Cancel')).onClick(() => { this.cancelled = true; }));
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status' } });
    new Setting(body).addButton(button => button.setButtonText(t('Preview local link repair')).setDisabled(this.busy).onClick(() => this.load()));
    if (!this.review) return;
    for (const choice of this.review.choices) new Setting(body).setName(choice.from).addDropdown(dropdown => { dropdown.selectEl.setAttribute('aria-label', choice.from); dropdown.addOption('', t('Choose an item')); for (const path of choice.options) dropdown.addOption(path, path); dropdown.setValue(this.manual[choice.from] ?? '').setDisabled(this.busy).onChange(value => { if (value) this.manual[choice.from] = value; else delete this.manual[choice.from]; this.review = null; this.render(); }); });
    for (const choice of this.review.choices) if (this.manual[choice.from]) body.createEl('p', { cls: 'cfs-field-hint', text: this.manual[choice.from] });
    const rows = body.createDiv({ cls: 'cfs-management-rows' });
    for (const row of this.review.changes) new Setting(rows).setName(row.from + ' → ' + row.to).setDesc('Confluence ' + row.id);
    for (const reason of this.review.blocked) rows.createEl('p', { text: reason, cls: 'cfs-name-alert' });
    if (this.review.blocked.length) rows.createEl('p', { cls: 'cfs-field-hint', text: t('Some paths are ambiguous. Use Connections and recovery to review them individually.') });
    new Setting(footer).setName(t('Links to repair: {count}', { count: this.review.changes.length })).addButton(button => button.setButtonText(t('Apply local link repair')).setCta().setDisabled(this.busy || !this.review.changes.length || Boolean(this.review.blocked.length)).onClick(() => this.apply()));
  }
  async perform(task) { if (this.busy || !this.opened) return; this.busy = true; this.cancelled = false; startReviewProgress(this); this.render(); try { activateRemoteConnection(this.plugin, this); await task(); } catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language); } finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); } }
  guard() { assertRemoteConnection(this.plugin, this); if (!this.opened || this.cancelled || this.plugin.unloaded) { const error = new SyncError(CONNECTION_STALE); error.name = 'AbortError'; throw error; } }
  load() { return this.perform(async () => { await this.plugin.withConnection(async ({ client, profile }) => { const previous = client.reviewProgress; client.reviewProgress = event => { this.scanProgress?.report(event); updateReviewProgress(this); }; try { this.review = await prepareLocalLinkRepair(this.app, client, profile, this.manual); } finally { client.reviewProgress = previous; } }, { management: true, check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } }); this.status = ''; }); }
  apply() { return this.perform(async () => { const review = this.review; if (!await this.plugin.confirm(this.t('Apply local link repair'), this.t('Back up and apply these local links? No documents will be changed.'), this.t('Apply'))) return; this.guard(); this.plugin.data.settings.autoPublish = false; const result = await this.plugin.operation('Apply local link repair', ({ client, profile, save }) => applyLocalLinkRepair(this.app, client, profile, save, review, () => this.guard()), { management: true }); this.plugin.automatic?.configure(); this.review = null; this.status = this.t('Repaired {count} links. Backup: {path}', { count: result.count, path: result.backup }); }); }
}
