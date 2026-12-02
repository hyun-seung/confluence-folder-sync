class AuthoritativeModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.plugin = plugin; this.t = (key, values) => plugin.t(key, values); this.selected = new Set(); this.cleanupSelected = new Set(); this.cleanupEnabled = false; this.query = ''; this.folder = ''; this.forceRepublish = false; }
  onOpen() { this.opened = true; this.cancelled = false; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass('cfs-authoritative'); this.render(); }
  onClose() { this.opened = false; this.cancelled = true; stopReviewProgress(this); this.contentEl.empty(); }
  guard() {
    assertRemoteConnection(this.plugin, this);
    if (!this.opened || this.cancelled || this.plugin.unloaded) { const error = new SyncError('The operation was cancelled. Completed changes are preserved.'); error.name = 'AbortError'; throw error; }
  }
  canPublish() { return this.plugin.data.settings.allowPublish && this.plugin.data.settings.connectionMode !== 'read-only'; }
  render() {
    const { contentEl, t } = this; contentEl.empty();
    contentEl.createEl('h2', { text: t('Publish entire folder from this PC') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' });
    body.createEl('p', { text: this.review ? this.review.source + ' → ' + this.review.destination : this.plugin.data.settings.source + ' → ' + this.plugin.data.settings.folderUrl });
    body.createEl('p', { cls: 'cfs-field-hint', text: t('Replace owned linked pages with the current PC content. Original local notes are never modified.') });
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    mountReviewProgress(this, body);
    new Setting(body).addButton(button => button.setButtonText(t('Repair local folder links')).setDisabled(this.busy).onClick(() => { this.close(); new LocalLinkRepairModal(this.plugin).open(); }));
    if (this.review) {
      body.createEl('p', { text: t('New {new} · Replace {replace} · Unchanged {same} · Blocked {blocked}', { new: this.review.rows.filter(row => row.status === 'New').length, replace: this.review.rows.filter(row => row.status === 'Changed').length, same: this.review.rows.filter(row => row.status === 'Unchanged').length, blocked: this.review.rows.filter(row => row.status === 'Conflict').length }) });
      body.createEl('p', { cls: 'cfs-field-hint', text: t('Blocked and unchecked items are omitted. Include required linked notes together.') });
      if (this.review.nameIssue) body.createEl("p", { cls: "cfs-name-alert", text: this.review.nameIssue, attr: { role: "alert" } });
      const folderRows = this.review.folderRows ?? [];
      new Setting(body).setName(t('Folder structure'))
        .setDesc(t('Folder changes: {count}. Includes empty folders; documents stay unchanged.', { count: folderRows.filter(row => row.needsWrite).length }))
        .addButton(button => button.setButtonText(t('Apply folder structure only')).setDisabled(this.busy || !this.canPublish() || !folderRows.some(row => row.needsWrite) || folderRows.some(row => row.status === 'Conflict')).onClick(() => this.createFolders()));
      const aliases = folderRows.filter(row => row.title !== row.localName && row.status !== 'Conflict');
      if (aliases.length) { const names = body.createEl('details', { cls: 'cfs-folder-aliases' }); names.createEl('summary', { text: t('Confluence folder names: {count}', { count: aliases.length }) }); names.createEl('p', { cls: 'cfs-field-hint', text: t('Folder names are distinguished in Confluence only. Downloads restore the local names.') }); for (const row of aliases) names.createEl('p', { cls: 'cfs-field-hint', text: row.path + ' → Confluence: ' + row.title }); }
      for (const row of folderRows.filter(row => row.status === 'Conflict' && row.reason !== this.review.nameIssue)) body.createEl('p', { cls: 'cfs-field-hint', text: row.path + ' · ' + row.reason });
      if (this.review.rows.some(row => row.previousPublication)) body.createEl('p', { cls: 'cfs-field-hint', text: t('After an interruption, check the previous publication first. This reads Confluence only; current content needs a new review and approval.') });
      new Setting(body).setName(t('Force republish unchanged documents'))
        .setDesc(t('Off by default. Rechecks and backs up every selected linked page before sending it again.'))
        .addToggle(toggle => { toggle.toggleEl?.setAttribute('aria-label', t('Force republish unchanged documents'));
          toggle.setValue(this.forceRepublish).setDisabled(this.busy).onChange(async value => { this.forceRepublish = value; await this.load(); }); });
      new Setting(body).addText(input => {
        input.inputEl.setAttribute('aria-label', t('Search documents'));
        input.setValue(this.query).setPlaceholder(t('Title or folder')).setDisabled(this.busy).onChange(value => { this.query = value; this.renderRows(); });
      }).addDropdown(dropdown => {
        dropdown.selectEl.setAttribute('aria-label', t('Filter by folder'));
        dropdown.addOption('', t('All folders'));
        for (const folder of [...new Set(this.review.rows.map(row => parentPath(row.path)))].sort()) dropdown.addOption(folder, folder);
        dropdown.setValue(this.folder).setDisabled(this.busy).onChange(value => { this.folder = value; this.renderRows(); });
      });
      new Setting(body).addButton(button => button.setButtonText(t('Select visible changes')).setDisabled(this.busy).onClick(() => {
        for (const row of this.visibleRows()) if (this.eligible(row)) this.selected.add(row.path);
        this.renderRows();
      })).addButton(button => button.setButtonText(t('Clear visible selection')).setDisabled(this.busy).onClick(() => {
        for (const row of this.visibleRows()) this.selected.delete(row.path);
        this.renderRows();
      }));
      this.rowsEl = body.createDiv({ cls: 'cfs-authority-rows' });
      this.renderRows();
      new Setting(body).setName(t('Also clean up linked notes deleted on this PC')).setDesc(t('Optional · manual only · moves reviewed owned items to trash. Unrelated pages are kept.'))
        .addToggle(toggle => { toggle.toggleEl?.setAttribute('aria-label', t('Also clean up linked notes deleted on this PC')); toggle.setValue(this.cleanupEnabled).setDisabled(this.busy).onChange(value => { this.cleanupEnabled = value; this.cleanupSelected = new Set(value ? this.review.cleanup.filter(row => row.status === 'Trash').map(row => row.key) : []); this.render(); }); });
      if (this.cleanupEnabled) {
        if (!this.review.cleanup.length) body.createEl('p', { cls: 'cfs-field-hint', text: t('No eligible missing local mappings.') });
        for (const row of this.review.cleanup) {
          const setting = new Setting(body).setName(row.path).setDesc(t(row.status === 'Trash' ? 'Move to trash' : 'Blocked') + ' · ' + t(row.kind === 'page' ? 'Page' : 'Folder') + (row.reason ? ' · ' + row.reason : ''));
          setting.addToggle(toggle => { toggle.toggleEl?.setAttribute('aria-label', row.path); toggle.setValue(this.cleanupSelected.has(row.key)).setDisabled(this.busy || row.status !== 'Trash').onChange(value => { value ? this.cleanupSelected.add(row.key) : this.cleanupSelected.delete(row.key); this.updateSelection(); }); });
          if (row.reason && row.status === 'Conflict') setting.addButton(button => button.setButtonText(t('Recover pending cleanup')).setDisabled(this.busy).onClick(() => this.recover(row.key)));
        }
      }
    }
    const help = body.createEl('details'); help.createEl('summary', { text: t('Backups and operation scope') });
    help.createEl('p', { text: t('Storage bodies and attachment inventories are saved outside the source folder before overwrite or trash. Attachment binaries are not archived. Cleanup never permanently purges content; nonempty folders need another review after page cleanup.') });
    help.createEl('p', { cls: 'cfs-field-hint', text: this.plugin.data.settings.inbox + '/Remote backups/' });
    if (this.result) {
      for (const path of this.result.backupPaths) help.createEl('p', { cls: 'cfs-field-hint', text: path });
      for (const path of this.result.publicationRemaining ?? []) body.createEl('p', { text: path + ' · ' + t('Publication unfinished') });
      for (const item of this.result.remaining) body.createEl('p', { text: item.path + ' · ' + item.reason });
    }
    const footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    if (!this.canPublish()) { footer.createEl('p', { cls: 'cfs-field-hint', text: t('Choose Import and upload in plugin settings, then reopen this review.') }); new Setting(footer).addButton(button => button.setButtonText(t('Open plugin settings')).setDisabled(this.busy).onClick(() => { this.close(); this.app.setting?.open(); this.app.setting?.openTabById(this.plugin.manifest.id); })); }
    this.selectionEl = footer.createEl('p', { cls: 'cfs-field-hint', attr: { role: 'status', 'aria-live': 'polite' } });
    new Setting(footer).addButton(button => button.setButtonText(t(this.busy ? 'Cancel' : 'Close')).onClick(() => { if (this.busy) { this.cancelled = true; this.status = t('Stopping reads; waiting for any active write…'); this.render(); } else this.close(); }))
      .addButton(button => button.setButtonText(t('Review whole folder')).setDisabled(this.busy).onClick(() => this.load()))
      .addButton(button => { this.publishButton = button; button.setButtonText(t('Back up and publish')).setCta().onClick(() => this.publish()); });
    this.updateSelection();
  }
  eligible(row) { return ['New', 'Changed'].includes(row.status); }
  visibleRows() {
    const query = normalized(this.query).trim().toLowerCase();
    return (this.review?.rows ?? []).filter(row => (!this.folder || pathIn(row.path, this.folder)) &&
      normalized(row.path + '\n' + row.title).toLowerCase().includes(query));
  }
  updateSelection() {
    const selected = this.review?.rows.filter(row => this.eligible(row) && this.selected.has(row.path)).length ?? 0;
    if (this.selectionEl) this.selectionEl.textContent = this.t('Visible {visible}/{total} · Selected {selected}', { visible: this.visibleRows().length, total: this.review?.rows.length ?? 0, selected });
    this.publishButton?.setDisabled(this.busy || !this.review || !this.canPublish() || !(selected || this.cleanupEnabled && this.cleanupSelected.size));
  }
  renderRows() {
    if (!this.rowsEl || !this.review) return;
    const { t } = this; this.rowsEl.empty();
    const rows = this.visibleRows();
    if (!rows.length) this.rowsEl.createEl('p', { text: t('No documents match this view.') });
    for (const row of rows) {
      const setting = new Setting(this.rowsEl).setName(row.path).setDesc(t(row.forceRepublish ? 'Force republish' : row.status === 'Changed' ? 'Replace' : row.status) +
        (row.id ? ' · Confluence ' + row.id + ' · v' + row.version : '') + (row.reason ? ' · ' + row.reason : ''));
      setting.addToggle(toggle => { toggle.toggleEl?.setAttribute('aria-label', row.path);
        toggle.setValue(this.selected.has(row.path)).setDisabled(this.busy || !this.eligible(row)).onChange(value => {
          value ? this.selected.add(row.path) : this.selected.delete(row.path); this.updateSelection();
        }); });
      if (row.previousPublication) setting.settingEl.addClass('cfs-authority-interrupted');
      if (row.previousPublication) setting.addButton(button => button.setButtonText(t('Check previous publication')).setDisabled(this.busy).onClick(() => this.recoverPublication(row)));
    }
    this.updateSelection();
  }
  async load() {
    if (this.busy || !this.opened) return; this.busy = true; this.cancelled = false; this.review = null; this.status = ''; startReviewProgress(this); this.render();
    try { activateRemoteConnection(this.plugin, this); this.guard(); this.review = await this.plugin.withConnection(({ client, profile }) => authoritativeReview(this.app, client, profile,
      event => { this.scanProgress?.report(event); updateReviewProgress(this); }, { forceRepublish: this.forceRepublish }), { ephemeralProfile: true,
        check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); },
      }); this.guard(); this.selected = new Set(this.review.rows.filter(row => ['New', 'Changed'].includes(row.status)).map(row => row.path)); this.cleanupEnabled = false; this.cleanupSelected.clear(); this.result = null; this.status = ''; if (this.review.nameIssue) new Notice(this.review.nameIssue, 12000); }
    catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async publish() {
    if (this.busy || !this.opened || !this.review) return; this.busy = true; this.cancelled = false; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard(); const paths = [...this.selected], cleanup = this.cleanupEnabled ? [...this.cleanupSelected] : [];
      const summary = this.review.source + ' → ' + this.review.destination + '\n' + this.t('Publish {count} notes and move {trash} items to trash?', { count: paths.length, trash: cleanup.length }) + '\n' + this.review.rows.filter(row => paths.includes(row.path)).map(row => this.t(row.forceRepublish ? 'Force republish' : row.status === 'New' ? 'New' : 'Replace') + ' · ' + row.path).join('\n') + (cleanup.length ? '\n' + this.t('Move to trash') + ':\n' + this.review.cleanup.filter(row => cleanup.includes(row.key)).map(row => row.path).join('\n') : '');
      if (!await this.plugin.confirm(this.t('Publish entire folder from this PC'), summary, this.t('Back up and publish'))) return;
      this.guard(); startReviewProgress(this); this.render();
      this.result = await this.plugin.operation('Publish entire folder from this PC', ({ client, profile, save }) => publishAuthoritative(this.app, client, profile, save, this.review, paths, cleanup, { check: () => this.guard(), stage: event => { this.scanProgress?.report(event); updateReviewProgress(this); }, progress: (done, total, path) => { this.status = this.t('Publishing {done}/{total}: {path}', { done, total, path }); updateReviewProgress(this); } }), { check: () => this.guard(), onActivity: event => { this.scanProgress?.network(event); updateReviewProgress(this); } });
      this.status = this.t('Published {published} · Trashed {trashed} · Cleanup remaining {remaining}', { published: this.result.published, trashed: this.result.trashed, remaining: this.result.remaining.length });
      if (this.result.journalUncertain) this.status += '\n' + this.t('The cleanup journal could not be saved. Inspect the pending operation before retrying.');
      if (this.result.publicationError) this.status += '\n' + this.result.publicationError + '\n' + this.t('Publication unfinished: {count}', { count: this.result.publicationRemaining.length });
      this.review = null; this.selected.clear(); this.cleanupSelected.clear(); this.cleanupEnabled = false;
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.review = null; }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
  async createFolders() {
    if (this.busy || !this.opened || !this.review) return;
    this.busy = true; this.cancelled = false;
    const review = this.review, paths = (review.folderRows ?? []).filter(row => row.needsWrite).map(row => row.path);
    this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      if (!await this.plugin.confirm(this.t('Apply folder structure only'), this.t('Apply {count} folder changes in Confluence? Document bodies stay unchanged.', { count: paths.length }) + '\n' + review.destination + '\n' + paths.join('\n'), this.t('Create folders'))) return;
      this.guard();
      const count = await this.plugin.operation('Apply folder structure only', ({ client, profile, save }) => publishFolderStructure(this.app, client, profile, save, review, () => this.guard()), { check: () => this.guard() });
      this.review = null; this.status = this.t('Updated {count} folders and names. Review the whole folder again.', { count });
    } catch (error) { this.review = null; this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async recoverPublication(row) {
    if (this.busy || !this.opened) return; this.busy = true; this.cancelled = false; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      await this.plugin.operation('Check previous publication', ({ client, profile, save }) => recoverAuthoritativePublication(this.app, client, profile, save, row.path,
        { id: row.id, mappingHash: row.previousMappingHash }, { check: () => this.guard() }));
      this.review = null; this.selected.clear(); this.cleanupSelected.clear(); this.cleanupEnabled = false;
      this.status = this.t('Previous publication checked without remote writes. Review the current folder and confirm publication again.');
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async recover(key) {
    if (this.busy || !this.opened) return; this.busy = true; this.render();
    try { activateRemoteConnection(this.plugin, this); this.guard(); await this.plugin.operation('Recover pending cleanup', ({ client, profile, save }) => recoverAuthoritativeTrash(this.app, client, profile, save, key)); this.review = null; this.status = this.t('Recovery checked. Review the whole folder again.'); }
    catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
}
