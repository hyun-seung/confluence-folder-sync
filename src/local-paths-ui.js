function ownedSetupSource(plugin, draft) {
  try {
    const active = confluenceTarget(plugin.data.settings.folderUrl), proposed = confluenceTarget(draft.folderUrl);
    const profile = activePathProfile(plugin);
    return active.origin === proposed.origin && active.folderId === proposed.folderId && Boolean(Object.keys(profile?.pages ?? {}).length || Object.keys(profile?.folders ?? {}).length);
  } catch { return false; }
}
function activePathProfile(plugin) {
  try { return plugin.data.profiles[publicationTarget(validatedConfig(plugin.data.settings))]; } catch { return null; }
}
function renderLocalPathEntries(container, plugin, busy = false, before = () => {}) {
  const t = (key, values) => plugin.t(key, values), pending = activePathProfile(plugin)?.localPathOperation;
  new Setting(container).setName(t(pending ? 'Continue interrupted folder change' : 'Folder and document connection recovery'))
    .setDesc(t(pending ? 'Completed moves are kept. Continue only the saved plan.' : 'Follow existing Confluence IDs after a title or parent change. Local edits are kept.'))
    .addButton(button => button.setButtonText(t(pending ? 'Continue interrupted folder change' : 'Review connection recovery')).setDisabled(busy || Boolean(activePathProfile(plugin)?.folderNameOperation)).onClick(() => {
      before(); new (pending?.kind === 'root' ? RootTransferModal : StructureRecoveryModal)(plugin).open();
    }));
  if (!pending) new Setting(container).setName(t('Move or reconnect PC folder')).setDesc(t('Review a new local path before changing this connection.'))
    .addButton(button => button.setButtonText(t('Review PC folder change')).setDisabled(busy || Boolean(activePathProfile(plugin)?.folderNameOperation)).onClick(() => { before(); new RootTransferModal(plugin).open(); }));
}
class LocalPathsModal extends ConnectionScopedModal {
  constructor(plugin, kind, destination) {
    super(plugin); this.kind = kind; this.destination = destination ?? ''; this.mode = 'move'; this.t = (key, values) => plugin.t(key, values);
  }
  onOpen() {
    this.opened = true; this.contentEl.addClass('cfs-local-paths'); this.contentEl.addClass('cfs-management');
    const job = activePathProfile(this.plugin)?.localPathOperation;
    if (job?.kind === 'root') { this.kind = 'root'; this.mode = job.plan.mode; this.destination = job.plan.toSource; }
    this.render();
  }
  onClose() { this.opened = false; stopReviewProgress(this); this.contentEl.empty(); }
  guard() { this.checkConnection(); if (!this.opened || this.plugin.unloaded) { const error = new Error('The operation was cancelled. Completed changes are preserved.'); error.name = 'AbortError'; throw error; } }
  render() {
    const { contentEl, t } = this, root = this.kind === 'root', pending = activePathProfile(this.plugin)?.localPathOperation;
    contentEl.empty(); contentEl.createEl('h2', { text: t(root ? 'Move or reconnect PC folder' : 'Folder and document connection recovery') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' }), footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    const settings = this.plugin.data.settings;
    body.createEl('p', { cls: 'cfs-path-pair', text: t('PC: {path}', { path: settings.source }) });
    let remote; try { const config = validatedConfig(settings); remote = new URL(config.origin).hostname + ' / ' + config.folderId; } catch { remote = settings.folderUrl; }
    body.createEl('p', { cls: 'cfs-path-pair', text: '↔ Confluence: ' + remote });
    body.createEl('p', { text: t('Only local paths and connection records change. Note bytes and previous comparison baselines are kept. Confluence is never modified.') });
    if (this.completed && this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    mountReviewProgress(this, body);
    if (root && !this.completed) {
      let fields = body;
      if (this.review) {
        body.createEl('p', { cls: 'cfs-path-pair', text: t('New PC folder: {path}', { path: this.review.toSource }) });
        fields = body.createEl('details'); fields.createEl('summary', { text: t('Destination options') });
      }
      new Setting(fields).setName(t('Folder change')).addDropdown(dropdown => dropdown
        .addOption('move', t('Move current folder')).addOption('reconnect', t('Reconnect already moved folder')).addOption('missing', t('Choose new path for missing source'))
        .setValue(this.mode).setDisabled(this.busy || Boolean(pending)).onChange(value => { this.mode = value; this.review = null; this.render(); }));
      fields.createEl('p', { cls: 'cfs-field-hint', text: t(this.mode === 'move' ? 'Choose an existing parent and a new folder name, or enter a destination that does not exist yet.' : this.mode === 'reconnect' ? 'Choose the existing moved folder. Exact ownership proof is required.' : 'Choose an empty or absent PC folder, then import from Confluence after reconnecting.') });
      if (this.mode === 'move') {
        new Setting(fields).setName(t('Destination parent')).setDesc(this.parent ?? t('Vault root'))
          .addButton(button => button.setButtonText(t('Choose parent folder')).setDisabled(this.busy || Boolean(pending)).onClick(() => this.pick(true)));
        new Setting(fields).setName(t('New folder name')).addText(input => {
          input.inputEl.setAttribute('aria-label', t('New folder name'));
          input.setValue(this.basename ?? '').setDisabled(this.busy || Boolean(pending)).onChange(value => {
            this.basename = value; this.review = null;
            try { this.destination = newVaultFolderPath(this.parent ?? '', value); this.destinationInput?.setValue(this.destination); } catch { this.destination = ''; }
          });
        });
      }
      new Setting(fields).setName(t('New PC folder path')).addText(input => {
        this.destinationInput = input; input.inputEl.setAttribute('aria-label', t('New PC folder path'));
        input.setValue(this.destination).setDisabled(this.busy || Boolean(pending)).onChange(value => { this.destination = value; this.review = null; });
      }).addButton(button => button.setButtonText(t(this.mode === 'move' ? 'Choose parent folder' : 'Choose folder')).setDisabled(this.busy || Boolean(pending)).onClick(() => this.pick(this.mode === 'move')));
    }
    if (pending) body.createEl('p', { text: t('Completed moves are kept. Continue only the saved plan.'), attr: { role: 'status' } });
    if (this.status && !this.completed) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    if (this.review) {
      body.createEl('p', { cls: 'cfs-field-hint', text: t('Connection records are saved automatically for interrupted changes. This does not copy your document files.') });
      const review = this.review, moved = review.rows.filter(row => row.action === 'move').length, relink = review.rows.filter(row => ['relink', 'relink-missing', 'relink-existing', 'identity-only'].includes(row.action)).length;
      body.createEl('p', { text: t('Move: {move} · Relink: {relink} · Needs attention: {blocked}', { move: root && review.mode === 'move' ? 1 : moved, relink, blocked: review.blocked.length }) });
      body.createEl('p', { cls: 'cfs-field-hint', text: t('Connection and path backup: {path}', { path: review.backup ?? settings.inbox + '/Mappings/<ticket>.json' }) });
      body.createEl('p', { cls: 'cfs-field-hint', text: t('This backup records paths and connection metadata; it is not a full file archive.') });
      for (const row of review.rows) {
        const item = body.createDiv({ cls: 'cfs-path-row' });
        item.createEl('p', { text: row.from + ' → ' + row.to });
        item.createEl('p', { cls: 'cfs-field-hint', text: t(row.action) + (row.localEdits ? ' · ' + t('Local edits kept') : '') + (row.reason ? ' · ' + row.reason : '') });
      }
      for (const reason of review.blocked) body.createEl('p', { cls: 'cfs-name-alert', text: reason, attr: { role: 'alert' } });
      if (review.blocked.length) body.createEl('p', { cls: 'cfs-field-hint', text: t('Keep both paths and fix the listed link or ownership issue, then review again. For an unproved moved copy, restore its old path and use Move current folder.') });
      if (review.comparisons.length) {
        const names = body.createEl('details'); names.createEl('summary', { text: t('Local and actual Confluence folder names') });
        for (const name of review.comparisons) {
          names.createEl('p', { text: name.localPath + ' ↔ ' + name.actualTitle });
          names.createEl('p', { cls: 'cfs-field-hint', text: t(name.reason) });
        }
        names.createEl('p', { cls: 'cfs-field-hint', text: t('Old prefixes and intentional duplicate aliases are shown as actual Confluence titles. This action does not rename remote folders.') });
      }
    }
    new Setting(footer).addButton(button => button.setButtonText(t('Cancel')).setDisabled(this.busy).onClick(() => this.close()))
      .addButton(button => button.setButtonText(t(pending ? 'Review saved change' : 'Review folder change')).setDisabled(this.busy).onClick(() => this.load()))
      .addButton(button => button.setButtonText(t(pending ? 'Continue interrupted folder change' : 'Apply folder change')).setCta()
        .setDisabled(this.busy || !this.review || Boolean(this.review.blocked.length) || !root && !pending && this.review.rows.every(row => row.action === 'unchanged')).onClick(() => this.apply()));
  }
  pick(parent) {
    try {
      this.guard(); const picker = new VaultFolderPicker(this.plugin, parent ? this.parent ?? '' : this.destination, async path => { this.guard(); if (!parent) configuredFolders(path, this.plugin.data.settings.inbox); }, path => {
        this.guard(); if (parent) { this.parent = path; if (this.basename) this.destination = newVaultFolderPath(path, this.basename); }
        else this.destination = path;
        this.review = null; this.render();
      }, () => this.guard());
      picker.selectOnly = true; picker.allowRoot = parent; picker.open();
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); }
  }
  async load() {
    if (this.busy || !this.opened) return; this.busy = true; this.status = ''; startReviewProgress(this); this.render();
    try {
      this.guard(); this.review = await this.plugin.withConnection(modalProgressTask(this, ({ client, profile }) => this.kind === 'root' ?
        prepareRootTransfer(this.app, client, profile, this.plugin.data, this.destination, this.mode) : prepareStructureRecovery(this.app, client, profile)), modalProgressOptions(this, { localPaths: true, check: () => this.guard() })); this.status = '';
    } catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language) + (error.pathChangeReason ? "\n" + this.t(error.pathChangeReason) : ""); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async apply() {
    if (this.busy || !this.review || this.review.blocked.length) return;
    const review = this.review; this.busy = true; this.render();
    try {
      this.guard();
      if (!await this.plugin.confirm(this.t('Apply folder change'), this.t('Keep note bytes and local edits, back up connection records and apply only these reviewed paths? Automatic checking and uploads will be off.'), this.t('Apply changes'))) return;
      this.guard(); startReviewProgress(this); this.render();
      const result = await this.plugin.operation('Folder connection change', modalProgressTask(this, ({ client, profile, save }) => this.kind === 'root' ?
        applyRootTransfer(this.plugin, client, profile, save, review, () => this.guard()) : applyStructureRecovery(this.app, client, profile, save, review, () => this.guard())), modalProgressOptions(this, { localPaths: true, check: () => this.guard() }));
      this.connectionContext = connectionContext(this.plugin); this.review = null;
      this.status = this.t('Folder connection updated. Check document changes next. Backup: {path}', { path: result.backup });
      this.completed = true; this.plugin.data.settings.autoCheck = this.plugin.data.settings.autoPublish = false; await this.plugin.persist(); this.plugin.automatic?.configure();
    } catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language) + (error.pathChangeReason ? "\n" + this.t(error.pathChangeReason) : ""); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
}
class RootTransferModal extends LocalPathsModal { constructor(plugin, destination) { super(plugin, 'root', destination); } }
class StructureRecoveryModal extends LocalPathsModal { constructor(plugin) { super(plugin, 'structure'); } }
