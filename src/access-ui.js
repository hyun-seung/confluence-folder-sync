class AccessModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.plugin = plugin; this.t = (key, values) => plugin.t(key, values); }
  onOpen() {
    this.opened = true; this.cancelled = false; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass('cfs-access'); this.render();
    this.poll = setInterval(() => { if (this.opened && !this.busy && this.session !== accessSession(this.plugin)) this.render(); }, 1000);
  }
  onClose() { this.opened = false; clearInterval(this.poll); stopReviewProgress(this); this.contentEl.empty(); }
  render() {
    const { contentEl, plugin, t } = this; contentEl.empty(); const currentSession = accessSession(plugin); if (this.session && this.session !== currentSession) this.status = ''; this.session = currentSession;
    const state = accessSnapshot(plugin);
    contentEl.createEl('h2', { text: t('Connection and access') });
    const body = contentEl.createDiv({ cls: 'cfs-advanced-body' });
    body.createEl('p', { text: t('Obsidian stored-secret name: {name} · {presence}', { name: state.secretId || t('None'), presence: t(state.present ? 'Stored' : 'Unavailable') }) });
    body.createEl('p', { cls: 'cfs-field-hint', text: plugin.data.settings.folderUrl });
    body.createEl('p', { cls: 'cfs-field-hint', text: t('Atlassian account: {email}', { email: plugin.data.settings.email }) });
    if (this.status) body.createEl('p', { text: this.status, attr: { role: 'status', 'aria-live': 'polite' } });
    mountReviewProgress(this, body);
    for (const [group, label] of [['read', 'Read'], ['publish', 'Publish'], ['trash', 'Move to trash (optional)']]) {
      const heading = new Setting(body).setName(t(label));
      const evidence = Object.keys(state.operations).some(operation => ACCESS_OPERATIONS[operation][1] === group);
      heading.setDesc(t(group !== 'read' && evidence ? 'See actual requests below' : group === 'read' && state.read?.complete ? 'Verified read for this connection' : group === 'read' && state.read ? 'Folder checked; page and attachment checks unverified' : 'Unverified'));
      for (const [operation, evidence] of Object.entries(state.operations).filter(([op]) => ACCESS_OPERATIONS[op][1] === group)) {
        const success = evidence.status >= 200 && evidence.status < 300;
        body.createEl('p', { cls: 'cfs-access-evidence', text: t(ACCESS_OPERATIONS[operation][0]) + ' · ' + t(success ? 'Last actual success' : evidence.status === 401 || evidence.status === 403 ? 'Last actual request denied' : 'Last actual request failed') + (evidence.status ? ' · HTTP ' + evidence.status : '') });
        if (evidence.status === 401 || evidence.status === 403) body.createEl('p', { cls: 'cfs-field-hint', text: accessDeniedText(operation, evidence.status, plugin.language) });
      }
    }
    body.createEl('p', { cls: 'cfs-field-hint', text: t('API tokens are opaque. Check issued scopes and expiry in Atlassian. Account permissions and token scopes are different; no write or delete probes are sent.') });
    const help = body.createEl('details'); help.createEl('summary', { text: t('Required scopes by operation') });
    for (const [group, label] of [['read', 'Read'], ['publish', 'Publish (in addition to read)'], ['trash', 'Move to trash (optional)']]) {
      help.createEl('h3', { text: t(label) }); help.createEl('p', { cls: 'cfs-scope-list', text: ACCESS_SCOPES[group].join('\n') });
    }
    const footer = contentEl.createDiv({ cls: 'cfs-advanced-footer' });
    footer.createEl('a', { text: t('Manage Atlassian tokens'), attr: { href: 'https://id.atlassian.com/manage-profile/security/api-tokens', target: '_blank', rel: 'noopener noreferrer' } });
    new Setting(footer).addButton(button => button.setButtonText(t('Check read access')).setDisabled(this.busy).onClick(() => this.verify()))
      .addButton(button => button.setButtonText(t('Close')).setDisabled(this.busy).onClick(() => this.close()));
  }
  async verify() {
    if (this.busy || !this.opened) return; this.busy = true; startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this); const session = accessSession(this.plugin);
      const result = await this.plugin.withConnection(modalProgressTask(this, ({ client }) => verifyAccess(client, () => { this.checkConnection(); if (!this.opened || accessSession(this.plugin) !== session) throw new SyncError(CONNECTION_STALE); })), modalProgressOptions(this, { ephemeralProfile: true, readOnly: true }));
      if (accessSession(this.plugin) === session) session.read = result;
      this.status = this.t(result.complete ? 'Verified read for this connection' : 'Folder checked; page and attachment checks unverified');
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
}
