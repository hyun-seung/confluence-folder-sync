function renderAccessHelp(owner,host,failure,details=true) {
  if (!failure || !Object.hasOwn(ACCESS_OPERATIONS,failure.operation) || ![401,403].includes(failure.status)) return;
  const plugin=owner.plugin,t=plugin.t.bind(plugin),context=connectionContext(plugin);
  const box=host.createDiv({cls:'cfs-access-remediation'});
  box.createEl('h3',{text:t('Resolve access for {operation}',{operation:t(ACCESS_OPERATIONS[failure.operation][0])})});
  box.createEl('p',{text:t('HTTP {status} · The account and token must both permit this operation.',{status:failure.status})});
  if (failure.permissionCheck)box.createEl('p',{text:t(pageEditCheckText(failure.permissionCheck))});
  const steps=box.createEl('ol');for (const step of accessNextSteps(failure.operation,failure.status)) steps.createEl('li',{text:t(step)});
  box.createEl('p',{text:ACCESS_OPERATION_SCOPES[failure.operation].join(', ')});
  const links=box.createDiv({cls:'cfs-attention-actions'});
  for (const [key,label] of [['tokens','Manage Atlassian tokens'],['space','Space access guide'],['page','Page editing access guide']])
    links.createEl('a',{text:t(label),attr:{href:ACCESS_HELP[key],target:'_blank',rel:'noopener noreferrer'}});
  const actions=new Setting(box);
  const guard=()=>{assertConnection(plugin,context);if(!owner.opened || owner.busy)throw new SyncError(CONNECTION_STALE);};
  if(details) actions.addButton(button=>button.setButtonText(t('Open access details')).setDisabled(owner.busy).onClick(()=>{
    try {guard();new AccessModal(plugin).open();}catch(error){new Notice(localizedError(error,plugin.language));}
  }));
  actions.addButton(button=>button.setButtonText(t('Copy access request')).setDisabled(owner.busy).onClick(async()=>{
    try {
      guard();const text=accessRequestText(failure,plugin.language);
      await navigator.clipboard.writeText(text);new Notice(t('Access request copied. Add the affected page and account before sending it to your administrator.'));
    }catch(error){new Notice(localizedError(error,plugin.language));}
  }));
}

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
    body.createEl('p',{text:t(manualUploadState(plugin.data.settings))});
    body.createEl('p',{text:t('Automatic uploads remain off unless you enable them separately. Read checks do not grant or verify Confluence write access.')});
    new Setting(body).setName(t('Use manual uploads')).setDesc(t('Controls this plugin only. It does not change Confluence account or token permissions.'))
      .addToggle(toggle=>toggle.setValue(plugin.data.settings.downloadOnly!==true).setDisabled(this.busy).onChange(async value=>{
        try {
          this.checkConnection();if(this.busy || !this.opened)return;
          const saved=await plugin.configure('downloadOnly',!value,this.connectionContext);
          if(saved){this.connectionContext=connectionContext(plugin);this.render();}
          else this.render();
        }catch(error){this.status=localizedError(error,plugin.language);if(this.opened)this.render();}
      }));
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
        if (evidence.status === 401 || evidence.status === 403) renderAccessHelp(this,body,{operation,status:evidence.status,permissionCheck:evidence.permissionCheck},false);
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
