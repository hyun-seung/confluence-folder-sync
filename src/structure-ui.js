class StructureModal extends ConnectionScopedModal {
  constructor(plugin) {
    super(plugin); this.plugin = plugin; this.t = (key, values) => plugin.t(key, values);
    this.selected = new Set(); this.cleanupSelected = new Set(); this.cleanupMode = false;
  }
  onOpen() { this.opened = true; this.cancelled = false; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass('cfs-structure'); this.render(); }
  onClose() { this.opened = false; this.cancelled = true; stopReviewProgress(this); this.contentEl.empty(); }
  guard() { assertRemoteConnection(this.plugin, this); }
  canPublish() { return this.plugin.data.settings.allowPublish && this.plugin.data.settings.connectionMode !== 'read-only'; }
  render() {
    const { contentEl: el, t } = this; el.empty();
    el.createEl('h2', { text: t('Apply local folder structure') });
    const body = el.createDiv({ cls: 'cfs-advanced-body' });
    body.createEl('p', { cls: 'cfs-structure-target', text: this.review ? this.review.source + ' → ' + this.review.destination : this.plugin.data.settings.source + ' → ' + this.plugin.data.settings.folderUrl });
    body.createEl('p', { cls: 'cfs-field-hint', text: t('Keep page links and history while following local folders. Local originals stay unchanged.') });
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    mountReviewProgress(this, body);
    if (this.review || this.result) new Setting(body).addButton(button => button.setButtonText(t('Review document moves')).setDisabled(this.busy).onClick(() => this.load(false)))
      .addButton(button => button.setButtonText(t('Review old empty folders')).setDisabled(this.busy).onClick(() => this.load(true)));
    if (this.review) {
      body.createEl('h3', { text: t(this.cleanupMode ? 'Old empty folders' : 'Documents to apply') });
      if (this.cleanupMode) body.createEl('p', { cls: 'cfs-field-hint', text: t('Only linked empty folders are offered. Apply document moves first; review again to clean up newly empty parents.') });
      new Setting(body).addButton(button => button.setButtonText(t('Select eligible changes')).setDisabled(this.busy).onClick(() => {
        for (const row of this.activeRows()) if (this.eligible(row)) this.activeSelection().add(this.rowKey(row)); this.render();
      })).addButton(button => button.setButtonText(t('Clear selection')).setDisabled(this.busy).onClick(() => { this.activeSelection().clear(); this.render(); }));
      this.folderList = body.createDiv(); this.renderFolders();
      const rows = body.createDiv({ cls: 'cfs-structure-rows' });
      if (!this.activeRows().length) rows.createEl('p', { text: t('No changes to apply.') });
      for (const row of this.activeRows()) {
        const name = this.cleanupMode ? row.path : row.title;
        const setting = new Setting(rows).setName(name).setDesc('');
        const detail = setting.descEl ?? setting.settingEl.children[1];
        if (!this.cleanupMode && row.move) detail.createEl('div', { cls: 'cfs-structure-path', text: row.from + ' → ' + row.path });
        else detail.createEl('div', { cls: 'cfs-structure-path', text: row.path });
        detail.createEl('div', { text: this.describe(row) });
        setting.addToggle(toggle => {
          toggle.toggleEl?.setAttribute('aria-label', row.path);
          toggle.setValue(this.activeSelection().has(this.rowKey(row))).setDisabled(this.busy || !this.eligible(row)).onChange(value => {
            value ? this.activeSelection().add(this.rowKey(row)) : this.activeSelection().delete(this.rowKey(row)); this.updateSelection(); this.renderFolders();
          });
        });
        if (this.cleanupMode && this.plugin.data.profiles?.[this.review.target]?.retiredFolders?.[row.key]?.trashPending) setting.addButton(button => button.setButtonText(t('Recover pending cleanup')).setDisabled(this.busy).onClick(() => this.recover(row.key)));
      }
    }
    const help = body.createEl('details'); help.createEl('summary', { text: t('Backups and operation scope') });
    help.createEl('p', { text: t('Selected linked pages are backed up before updates. Backups contain storage text and attachment lists, not attachment files. The top folder and unrelated content are kept. Missing local notes are not deleted remotely.') });
    help.createEl('p', { text: t('Move imported parent notes and their child folders together inside a containing folder. Moves made while the plugin was off need connection recovery first.') });
    if (this.result) for (const path of this.result.backupPaths) help.createEl('p', { cls: 'cfs-structure-path', text: path });
    const footer = el.createDiv({ cls: 'cfs-advanced-footer' });
    if (!this.canPublish()) new Setting(footer).setName(t('This connection allows imports only. Choose Import and upload in settings.')).addButton(button => button.setButtonText(t('Open plugin settings')).setDisabled(this.busy).onClick(() => { this.close(); this.app.setting?.open(); this.app.setting?.openTabById(this.plugin.manifest.id); }));
    this.selectionEl = footer.createEl('p', { cls: 'cfs-field-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    new Setting(footer).addButton(button => button.setButtonText(t(this.busy ? 'Cancel' : 'Close')).onClick(() => { if (this.busy) { this.cancelled = true; this.status = t('Stopping reads; waiting for any active write…'); this.render(); } else this.close(); }))
      .addButton(button => button.setButtonText(t('Review folder structure')).setDisabled(this.busy).onClick(() => this.load(false)))
      .addButton(button => { this.applyButton = button; button.setButtonText(t(this.cleanupMode ? 'Move selected folders to trash' : 'Back up and apply')).setCta().onClick(() => this.apply()); });
    this.updateSelection();
  }
  activeRows() { return this.cleanupMode ? this.review?.cleanup ?? [] : (this.review?.rows ?? []).filter(row => row.status !== 'Unchanged'); }
  activeSelection() { return this.cleanupMode ? this.cleanupSelected : this.selected; }
  rowKey(row) { return this.cleanupMode ? row.key : row.path; }
  eligible(row) { return this.cleanupMode ? row.status === 'Trash' : ['New', 'Changed'].includes(row.status); }
  describe(row) {
    if (row.status === 'Conflict') return this.t('Blocked') + ' · ' + row.reason;
    if (this.cleanupMode) return this.t('Move to trash');
    const labels = [];
    if (row.status === 'New') labels.push(this.t('New'));
    else { if (row.move) labels.push(this.t('Move document')); if (row.content) labels.push(this.t('Update content')); if (!labels.length) labels.push(this.t('Complete pending changes')); }
    if (row.dependencies.length) labels.push(this.t('Also select: {paths}', { paths: row.dependencies.join(', ') }));
    return labels.join(' · ');
  }
  renderFolders() {
    if (!this.folderList) return; this.folderList.empty();
    if (this.cleanupMode || !this.review) return;
    const folders = this.review.folders.filter(path => [...this.selected].some(note => pathIn(note, path)));
    if (folders.length) {
      this.folderList.createEl('h4', { text: this.t('Folders to create') });
      for (const path of folders) this.folderList.createEl('div', { cls: 'cfs-field-hint cfs-structure-path', text: path });
    }
  }
  updateSelection() {
    const count = this.activeSelection().size;
    if (this.selectionEl) this.selectionEl.textContent = this.t(this.cleanupMode ? 'Selected folders: {count}' : 'Selected notes: {count}', { count });
    this.applyButton?.setDisabled(this.busy || !this.review || !this.canPublish() || !count);
  }
  async load(cleanup = false) {
    if (this.busy || !this.opened) return; this.busy = true; this.cancelled = false; this.review = null; this.status = ''; startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      this.review = await this.plugin.withConnection(({ client, profile }) => structureReview(this.app, client, profile, event => { this.scanProgress?.report(event); updateReviewProgress(this); }), { ephemeralProfile: true, check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } });
      this.guard(); this.cleanupMode = cleanup; this.selected = new Set(cleanup ? [] : this.review.rows.filter(row => this.eligible(row) && row.status !== 'Trash').map(row => row.path)); this.cleanupSelected.clear(); this.result = null;
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.review = null; }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async apply() {
    if (this.busy || !this.opened || !this.review || !this.activeSelection().size) return;
    this.busy = true; this.cancelled = false; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const paths = this.cleanupMode ? [] : [...this.selected], cleanup = this.cleanupMode ? [...this.cleanupSelected] : [];
      const summary = this.review.source + ' → ' + this.review.destination + '\n' + this.activeRows().filter(row => this.activeSelection().has(this.rowKey(row))).map(row => (row.move ? row.from + ' → ' : '') + row.path + ' · ' + this.describe(row)).join('\n');
      if (!await this.plugin.confirm(this.t('Apply local folder structure'), summary, this.t(this.cleanupMode ? 'Move selected folders to trash' : 'Back up and apply'))) return;
      this.guard(); startReviewProgress(this); this.render();
      this.result = await this.plugin.operation('Apply local folder structure', ({ client, profile, save }) => applyStructure(this.app, client, profile, save, this.review, paths, cleanup,
        { check: () => this.guard(), stage: event => { this.scanProgress?.report(event); updateReviewProgress(this); } }), { check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } });
      this.status = this.t('Applied {count} documents · Trashed {folders} folders', { count: this.result.published, folders: this.result.trashed });
      if (this.result.publicationError) this.status += '\n' + this.result.publicationError;
      for (const item of this.result.remaining) this.status += '\n' + item.path + ' · ' + item.reason;
      this.review = null; this.selected.clear(); this.cleanupSelected.clear();
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.review = null; }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async recover(key) {
    if (this.busy || !this.opened) return; this.busy = true; this.cancelled = false; startReviewProgress(this); this.render();
    try { activateRemoteConnection(this.plugin, this); this.guard(); await this.plugin.operation('Recover pending cleanup', ({ client, profile, save }) => recoverStructureTrash(this.app, client, profile, save, key), modalProgressOptions(this, { check: () => this.guard() })); this.review = null; this.status = this.t('Recovery checked. Review the whole folder again.'); }
    catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
}
