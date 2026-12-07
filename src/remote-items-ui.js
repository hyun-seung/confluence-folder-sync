function renderRemoteItemsEntry(host, plugin, busy = false, beforeOpen = () => {}) {
  const pending = activePathProfile(plugin)?.remoteTrash || activePathProfile(plugin)?.remoteLinkReleasePending;
  new Setting(host).setName(plugin.t('Confluence items'))
    .setDesc(plugin.t('Browse Confluence without downloading. Review selected items before moving them to trash.'))
    .addButton(button => button.setButtonText(plugin.t(pending ? 'Check interrupted Confluence cleanup' : 'Manage Confluence items'))
      .setDisabled(busy).onClick(() => {
        try { beforeOpen(); if (requireConnectionEntry(plugin)) new RemoteItemsModal(plugin).open(); }
        catch (error) { new Notice(localizedError(error, plugin.language)); }
      }));
}

class RemoteItemsModal extends ConnectionScopedModal {
  constructor(plugin) {
    super(plugin); this.plugin = plugin; this.t = (key, values) => plugin.t(key, values);
    this.selected = new Set(); this.query = ''; this.acknowledged = false;
  }
  onOpen() {
    this.opened = true; this.cancelled = false;
    if (!requireConnectionEntry(this.plugin, this)) return;
    this.contentEl.addClass('cfs-remote-items'); this.modalEl.addClass('cfs-remote-items-modal'); this.render();
  }
  onClose() { this.opened = false; this.cancelled = true; stopReviewProgress(this); this.contentEl.empty(); }
  guard() {
    assertRemoteConnection(this.plugin, this);
    if (!this.opened || this.cancelled || this.plugin.unloaded) {
      const error = new SyncError('The operation was cancelled. Completed changes are preserved.');
      error.name = 'AbortError'; throw error;
    }
  }
  pending() { return activePathProfile(this.plugin)?.remoteTrash; }
  visibleRows() {
    const query = this.query.normalize('NFC').toLocaleLowerCase();
    return (this.review?.rows ?? []).filter(row => (row.path + '\n' + row.id).normalize('NFC').toLocaleLowerCase().includes(query));
  }
  render() {
    const { contentEl, t } = this; contentEl.empty();
    contentEl.createEl('h2', { text: t('Confluence items') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' });
    body.createEl('p', { text: this.plugin.data.settings.folderUrl, cls: 'cfs-sync-context' });
    body.createEl('p', { text: t('Items absent from this PC are kept unless you explicitly select them for trash.'), cls: 'cfs-field-hint' });
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    mountReviewProgress(this, body);
    const pending = this.pending();
    if (pending) {
      body.createEl('p', { text: t('Interrupted Confluence cleanup is saved. Check its result before starting another operation.') });
      for (const row of pending.rows ?? []) body.createEl('p', { text: row.path + ' · ' + t('Remote trash state: {state}', { state: t(row.state) }), cls: 'cfs-field-hint' });
      new Setting(body).addButton(button => button.setButtonText(t('Check cleanup result')).setDisabled(this.busy).onClick(() => this.reconcile()))
        .addButton(button => button.setButtonText(t('Finish this cleanup')).setDisabled(this.busy || (pending.rows ?? []).some(row => row.state === 'started')).onClick(() => this.finish()));
      body.createEl('p', { text: t('Checking never repeats a delete. An unknown result or a 404 remains pending.'), cls: 'cfs-field-hint' });
    } else {
      renderRemovedRemoteLinksEntry(body, this.plugin, this.busy, () => { this.checkConnection(); this.close(); });
      new Setting(body).addButton(button => button.setButtonText(t('Load Confluence items')).setDisabled(this.busy).onClick(() => this.load()));
      if (this.review) {
        if (!this.review.rows.length) body.createEl('p', { text: t('No visible Confluence items in this folder.') });
        new Setting(body).addText(input => input.setValue(this.query).setPlaceholder(t('Title or folder'))
          .setDisabled(this.busy).onChange(value => { this.query = value; this.renderRows(); })
          .inputEl.setAttribute('aria-label', t('Search Confluence items')))
          .addButton(button => button.setButtonText(t('Clear selection')).setDisabled(this.busy).onClick(() => {
            this.selected.clear(); this.invalidatePlan(); this.renderRows();
          }));
        this.rowsEl = body.createDiv({ cls: 'cfs-remote-rows' }); this.renderRows();
      }
      this.planEl = body.createDiv({ cls: 'cfs-remote-plan' }); this.renderPlan();
    }
    const footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    this.summaryEl = footer.createEl('p', { attr: { role: 'status', 'aria-live': 'polite' } });
    new Setting(footer)
      .addButton(button => button.setButtonText(t(this.busy ? 'Cancel' : 'Close')).onClick(() => {
        if (this.busy) { this.cancelled = true; this.status = t('Stopping reads; waiting for any active write…'); this.render(); }
        else this.close();
      }))
      .addButton(button => { this.importButton = button; button.setButtonText(t('Review selected imports')).onClick(() => this.importSelection()); })
      .addButton(button => { this.prepareButton = button; button.setButtonText(t('Review selected trash')).onClick(() => this.prepare()); });
    this.updateSummary();
  }
  invalidatePlan() { this.plan = null; this.acknowledged = false; this.renderPlan(); this.updateSummary(); }
  renderRows() {
    if (!this.rowsEl) return;
    const { t } = this; this.rowsEl.empty();
    for (const row of this.visibleRows()) {
      const item = this.rowsEl.createDiv({ cls: 'cfs-remote-row' });
      const setting = new Setting(item).setName(row.path)
        .setDesc(t(row.kind === 'folder' ? 'Folder' : row.kind === 'page' ? 'Page' : 'Unsupported content') + ' · ID ' + row.id +
          ' · ' + t(row.localPaths?.length ? 'Linked on this PC' : 'Not linked on this PC') +
          (row.reason ? '\n' + t(row.reason) : ''));
      setting.addToggle(toggle => {
        toggle.toggleEl?.setAttribute('aria-label', t('Select remote item {id}', { id: row.id }));
        toggle.setValue(this.selected.has(row.id)).setDisabled(this.busy || !row.selectable).onChange(value => {
          value ? this.selected.add(row.id) : this.selected.delete(row.id); this.invalidatePlan();
        });
      });
    }
    this.updateSummary();
  }
  renderPlan() {
    if (!this.planEl) return;
    this.planEl.empty(); this.commitButton = null;
    if (!this.plan) return;
    const { t } = this;
    this.planEl.createEl('h3', { text: t('Review selected trash') });
    this.planEl.createEl('p', { text: t('Only the items below will be requested. Local files and their links are kept. Backups contain page text and attachment lists, not attachment files.') });
    for (const row of this.plan.rows) {
      this.planEl.createEl('p', { text: row.path + ' · ' + t(row.kind === 'folder' ? 'Folder' : 'Page') + ' · ID ' + row.id });
      for (const path of row.localPaths ?? []) this.planEl.createEl('p', { text: t('Local copy kept: {path}', { path }), cls: 'cfs-field-hint' });
    }
    new Setting(this.planEl).setName(t('I reviewed these shared items and have permission to remove them.'))
      .setDesc(t('Confluence only returns items you can view. Changes after the last check cannot be locked against deletion. Check with collaborators before continuing.'))
      .addToggle(toggle => { toggle.toggleEl?.setAttribute('aria-label', t('Confirm shared-content cleanup'));
        toggle.setValue(this.acknowledged).setDisabled(this.busy).onChange(value => { this.acknowledged = value; this.commitButton?.setDisabled(this.busy || !value); }); });
    new Setting(this.planEl).addButton(button => {
      this.commitButton = button; button.setButtonText(t('Back up and move to trash')).setDisabled(this.busy || !this.acknowledged).onClick(() => this.commit());
    });
  }
  updateSummary() {
    const pending = Boolean(this.pending()), unavailable = this.busy || pending || !this.review || !this.selected.size;
    if (this.summaryEl) this.summaryEl.textContent = this.t('Remote selection: {count} · hidden by filters: {hidden}', {
      count: this.selected.size, hidden: [...this.selected].filter(id => !this.visibleRows().some(row => row.id === id)).length,
    });
    this.prepareButton?.setDisabled(unavailable || this.plugin.data.settings.connectionMode === 'read-only');
    this.importButton?.setDisabled(unavailable);
  }
  async run(action, task, options = {}) {
    if (this.busy || !this.opened) return;
    this.busy = true; this.cancelled = false; this.status = ''; startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const opts = { remoteItems: true, check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); }, ...options };
      const result = await (options.mutation ? this.plugin.operation(action, task, opts) : this.plugin.withConnection(task, opts));
      return result;
    } catch (error) { this.status = localizedError(error, this.plugin.language); return null; }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async load() {
    if (this.busy) return;
    this.review = null; this.selected.clear(); this.plan = null; this.acknowledged = false;
    const review = await this.run('Load Confluence items', ({ client, profile }) => reviewRemoteItems(this.app, client, profile), { readOnly: true });
    if (review) { this.review = review; this.render(); }
  }
  async prepare() {
    if (this.busy) return;
    if (!this.review || !this.selected.size) return;
    this.plan = null; this.acknowledged = false;
    const plan = await this.run('Review selected trash', ({ client, profile }) => prepareRemoteTrash(this.app, client, profile, this.review, [...this.selected]), { readOnly: true });
    if (plan) { this.plan = plan; this.render(); }
  }
  async commit() {
    if (this.busy || !this.plan || !this.acknowledged) return;
    try {
      this.guard(); const plan = this.plan;
      const summary = this.plugin.data.settings.folderUrl + '\n' + plan.rows.map(row => row.path + ' · ID ' + row.id).join('\n');
      if (!await this.plugin.confirm(this.t('Move selected Confluence items to trash?'), summary, this.t('Back up and move to trash'))) return;
      this.guard(); if (this.plan !== plan || !this.acknowledged) return;
      const result = await this.run('Move selected Confluence items to trash', ({ client, profile, save }) => applyRemoteTrash(this.app, client, profile, save, plan, { check: () => this.guard() }), { mutation: true });
      this.plan = null; this.review = null; this.selected.clear(); this.acknowledged = false;
      if (result) this.status = this.t('Trashed {count} · Remaining {remaining}', { count: result.trashed, remaining: result.remaining.length });
      if (this.opened) this.render();
    } catch (error) { this.status = localizedError(error, this.plugin.language); if (this.opened) this.render(); }
  }
  async reconcile() {
    const result = await this.run('Check cleanup result', ({ client, profile, save }) => reconcileRemoteTrash(this.app, client, profile, save, { check: () => this.guard() }), { readOnly: true });
    if (result) { this.status = this.t('Cleanup result checked. Unknown items remain pending.'); this.render(); }
  }
  async finish() {
    if (this.busy) return;
    if (!await this.plugin.confirm(this.t('Finish this cleanup'), this.t('Keep confirmed trash results and backups. Remaining items require a new selection and confirmation.'), this.t('Finish this cleanup'))) return;
    const result = await this.run('Finish this cleanup', ({ client, profile, save }) => finishRemoteTrash(this.app, client, profile, save));
    if (result !== null) { this.review = null; this.selected.clear(); this.status = this.t('Cleanup finished. Load Confluence items for a new review.'); this.render(); }
  }
  importSelection() {
    if (this.busy || this.pending() || !this.review || !this.selected.size) return;
    try {
      this.guard(); const ids = [...this.selected]; this.close();
      const panel = new SyncChangesModal(this.plugin, { importIds: ids }); panel.open(); void panel.load();
    } catch (error) { new Notice(localizedError(error, this.plugin.language)); }
  }
}
