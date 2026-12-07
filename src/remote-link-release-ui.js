function renderRemovedRemoteLinksEntry(host, plugin, busy = false, beforeOpen = () => {}) {
  const profile = activePathProfile(plugin);
  if (!profile?.remoteLinkReleasePending && !removedLinkEntries(profile ?? {}).length) return;
  new Setting(host).setName(plugin.t('Local copies of removed Confluence items'))
    .setDesc(plugin.t('Keep local copies, or release confirmed old links before reviewing a new manual publication.'))
    .addButton(button => button.setButtonText(plugin.t(profile?.remoteLinkReleasePending ? 'Check interrupted link release' : 'Review removed-item links'))
      .setDisabled(busy || Boolean(profile?.remoteTrash)).onClick(() => {
        try { beforeOpen(); new RemovedRemoteLinksModal(plugin).open(); }
        catch (error) { new Notice(localizedError(error, plugin.language)); }
      }));
}
class RemovedRemoteLinksModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.t = (message, values) => plugin.t(message, values); this.selected = new Set(); }
  onOpen() { this.opened = true; this.cancelled = false; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass('cfs-removed-links'); this.render(); }
  onClose() { this.opened = false; this.cancelled = true; this.contentEl.empty(); }
  guard() {
    assertRemoteConnection(this.plugin, this);
    if (!this.opened || this.cancelled || this.plugin.unloaded) { const error = new SyncError('The operation was cancelled. Completed changes are preserved.'); error.name = 'AbortError'; throw error; }
  }
  render() {
    const { contentEl, t } = this; contentEl.empty();
    contentEl.createEl('h2', { text: t('Local copies of removed Confluence items') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' });
    body.createEl('p', { text: t('Local text is kept. Releasing a link does not delete Confluence content or publish anything.') });
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    const pending = activePathProfile(this.plugin)?.remoteLinkReleasePending;
    if (pending) {
      body.createEl('p', { text: t('A local link release is interrupted. Check the saved result before continuing.') });
      new Setting(body).addButton(button => button.setButtonText(t('Check link release result')).setDisabled(this.busy).onClick(() => this.reconcile()))
        .addButton(button => button.setButtonText(t('Cancel prepared link release')).setDisabled(this.busy).onClick(() => this.cancel()));
    } else {
      new Setting(body).addButton(button => button.setButtonText(t('Load removed-item links')).setDisabled(this.busy).onClick(() => this.load()));
      for (const row of this.review?.rows ?? []) {
        new Setting(body).setName(row.path).setDesc('ID ' + row.id + ' · ' + t(row.action === 'restore' ? 'Restored in Confluence' : 'Confirmed removed link') + (row.reason ? '\n' + row.reason : ''))
          .addToggle(toggle => {
            toggle.toggleEl?.setAttribute('aria-label', t('Select local link {path}', { path: row.path }));
            toggle.setValue(this.selected.has(row.key)).setDisabled(this.busy || !row.selectable).onChange(value => {
              value ? this.selected.add(row.key) : this.selected.delete(row.key); this.updateActions();
            });
          });
      }
      if (this.review && !this.review.rows.length) body.createEl('p', { text: t('No confirmed removed-item links need release.') });
      body.createEl('p', { text: t('After release, the normal change review can offer these local notes as new documents. A separate manual publication confirmation is required; automatic publication never creates them.'), cls: 'cfs-field-hint' });
    }
    const footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    new Setting(footer).addButton(button => button.setButtonText(t(this.busy ? 'Cancel' : 'Keep local copies')).onClick(() => {
      if (this.busy) { this.cancelled = true; this.status = t('Stopping reads; waiting for any active write…'); this.render(); } else this.close();
    })).addButton(button => {
      this.releaseButton = button; button.setButtonText(t('Release selected old links')).onClick(() => this.release('release'));
    }).addButton(button => {
      this.restoreButton = button; button.setButtonText(t('Accept restored links')).onClick(() => this.release('restore'));
    });
    this.updateActions();
    if (this.result?.released || this.result?.restored) new Setting(footer).addButton(button => button.setButtonText(t('Review publication')).setDisabled(this.busy).onClick(() => {
      try { this.guard(); this.close(); const panel = new SyncChangesModal(this.plugin); panel.open(); void panel.load(); }
      catch (error) { new Notice(localizedError(error, this.plugin.language)); }
    }));
  }
  updateActions() {
    const rows = (this.review?.rows ?? []).filter(row => this.selected.has(row.key));
    const blocked = this.busy || Boolean(activePathProfile(this.plugin)?.remoteLinkReleasePending) || !rows.length;
    this.releaseButton?.setDisabled(blocked || rows.some(row => row.action !== 'release'));
    this.restoreButton?.setDisabled(blocked || rows.some(row => row.action !== 'restore'));
  }
  async run(title, task, recorded = false) {
    if (this.busy || !this.opened) return null;
    this.busy = true; this.cancelled = false; this.status = ''; this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const options = { remoteItems: true, readOnly: true, check: () => this.guard() };
      return await (recorded ? this.plugin.operation(title, task, options) : this.plugin.withConnection(task, options));
    } catch (error) { this.status = localizedError(error, this.plugin.language); return null; }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async load() {
    this.review = null; this.selected.clear();
    const review = await this.run('Load removed-item links', ({ client, profile }) => reviewRemovedRemoteLinks(this.app, client, profile));
    if (review) { this.review = review; this.render(); }
  }
  async release(mode = 'release') {
    if (this.busy || !this.review || !this.selected.size) return;
    try {
      this.guard(); const review = this.review, keys = [...this.selected];
      const paths = review.rows.filter(row => keys.includes(row.key)).map(row => row.path + ' · ID ' + row.id).join('\n');
      const title = mode === 'restore' ? 'Accept restored links' : 'Release selected old links';
      const message = mode === 'restore' ? 'Accept the restored Confluence IDs while keeping the previous comparison baselines? Local text is kept, and independent edits still require normal conflict review.' : 'Keep local files and archive these old links? New publication will need a separate review.';
      if (!await this.plugin.confirm(this.t(title), this.t(message) + '\n' + paths, this.t(title))) return;
      this.guard(); if (this.review !== review || JSON.stringify([...this.selected]) !== JSON.stringify(keys)) return;
      const result = await this.run(title, ({ client, profile, save }) => (mode === 'restore' ? restoreRemovedRemoteLinks : applyRemovedRemoteLinks)(this.app, client, profile, save, review, keys), true);
      if (result) { this.result = result; this.review = null; this.selected.clear(); this.status = this.resultText(result); this.render(); }
    } catch (error) { this.status = localizedError(error, this.plugin.language); if (this.opened) this.render(); }
  }
  async reconcile() {
    const result = await this.run('Check link release result', ({ client, profile, save }) => reconcileRemovedRemoteLinks(this.app, client, profile, save), true);
    if (result) { this.result = result; this.review = null; this.selected.clear(); this.status = this.resultText(result); this.render(); }
  }
  resultText(result) {
    return result.restored ? this.t('Accepted {count} restored links. Previous comparison baselines and local files are kept.', { count: result.restored }) : this.t('Released {count} old links. Local files are kept.', { count: result.released });
  }
  async cancel() {
    if (this.busy) return;
    try {
      this.guard();
      if (!await this.plugin.confirm(this.t('Cancel prepared link release'), this.t('Keep the original local links? An already committed release must be checked first.'), this.t('Cancel prepared link release'))) return;
      this.guard();
      const result = await this.run('Cancel prepared link release', ({ client, profile, save }) => cancelRemovedRemoteLinks(this.app, client, profile, save), true);
      if (result) { this.review = null; this.selected.clear(); this.status = this.t('Prepared link release cancelled. Original links and local files are kept.'); this.render(); }
    } catch (error) { this.status = localizedError(error, this.plugin.language); if (this.opened) this.render(); }
  }
}
