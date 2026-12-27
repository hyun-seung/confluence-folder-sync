// A content-copy choice belongs to one reviewed operation, never a global mode.
function contentBackupPolicy(options = {}) {
  if (!plainRecord(options) || Object.keys(options).some(key => key !== "contentBackup") || options.contentBackup !== undefined && typeof options.contentBackup !== "boolean") throw new Error("Unknown local backup policy; review again");
  return Object.freeze({ contentBackup: options.contentBackup !== false });
}
function resetContentBackupChoice(owner, pendingReload) {
  const policy = contentBackupPolicy(pendingReload ? { contentBackup: pendingReload.contentBackup } : {});
  owner.contentBackup = policy.contentBackup; owner.noCopyAcknowledged = false;
}
function renderContentBackupChoice(owner, parent, needed = true) {
  if (!needed) return;
  const t = owner.t;
  new Setting(parent).setName(t("Keep a restore copy before replacing PC text"))
    .addToggle(toggle => toggle.setValue(owner.contentBackup !== false).setDisabled(owner.busy).onChange(value => { owner.contentBackup = value; owner.noCopyAcknowledged = false; owner.render(); }));
  if (owner.contentBackup === false) new Setting(parent).setName(t("I accept replacing PC text without a restore copy"))
    .addToggle(toggle => toggle.setValue(Boolean(owner.noCopyAcknowledged)).setDisabled(owner.busy).onChange(value => { owner.noCopyAcknowledged = value; }));
}
function reviewedContentBackup(owner) {
  if (owner.contentBackup === false && !owner.noCopyAcknowledged) throw new Error("Confirm that no restore copy will be kept before continuing.");
  return contentBackupPolicy({ contentBackup: owner.contentBackup !== false });
}
function contentBackupConfirmation(owner, policy) {
  return owner.t(policy.contentBackup ? "A restore copy of replaced PC text will be saved." : "PC text will be replaced without a restore copy.");
}

async function saveNoteBackup(app, config, path, original, after, record = async () => {}, options = {}) {
  if (!path.startsWith(config.source + "/") || vaultPath(path) !== path) {
    throw new Error("The linked note is outside the configured source folder.");
  }
  const policy = contentBackupPolicy(options);
  if (!policy.contentBackup) return null;
  const stamp = new Date().toISOString().replace(/[:.]/g, "-") + " " + crypto.randomUUID().slice(0, 8);
  const backup = config.inbox + "/Backups/" + stamp + "/" + path.slice(config.source.length + 1);
  await makeVaultFolders(app.vault, parentPath(backup), config.inbox);
  await app.vault.create(backup, original);
  const receipt = { id: crypto.randomUUID(), time: new Date().toISOString(), path, backup,
    backupHash: await digest(original), afterHash: await digest(after), target: publicationTarget(config), connectionId: config.connectionId ?? "default" };
  await record(receipt);
  return receipt;
}

function checkNoteReceipt(config,receipt) {
  if ((receipt.connectionId??'default')!==(config.connectionId??'default') ||
      receipt.target !== publicationTarget(config) || vaultPath(receipt.path) !== receipt.path ||
      !receipt.path.startsWith(config.source + "/") || vaultPath(receipt.backup) !== receipt.backup ||
      !receipt.backup.startsWith(config.inbox + "/Backups/")) {
    throw new Error("This backup belongs to another source or destination.");
  }
}

async function compareNoteBackup(app,config,receipt,check=()=>{}) {
  check(); checkNoteReceipt(config,receipt);
  const file = app.vault.getFileByPath(receipt.path);
  const backup = app.vault.getFileByPath(receipt.backup);
  if (!file || !backup || file.extension !== "md") throw new Error("The note or backup is unavailable.");
  const original = await app.vault.read(file);
  check();
  const text = await app.vault.read(backup);
  const [backupHash,afterHash]=await Promise.all([digest(text),digest(original)]);
  check();
  if (backup.path!==receipt.backup || backupHash!==receipt.backupHash || !editorMatches(app,receipt.backup,text))
    throw new Error("The backup contents changed. Open it for manual review.");
  if (file.path!==receipt.path || !editorMatches(app,receipt.path,original))
    throw new Error("The note changed after this backup. Open the backup and review it manually.");
  return {file,original,text,canRestore:afterHash===receipt.afterHash};
}

async function restoreNoteBackup(app, config, receipt, record, options = {}, check=()=>{}) {
  const policy = contentBackupPolicy(options);
  const {file,original,text,canRestore}=await compareNoteBackup(app,config,receipt,check);
  if (!canRestore) {
    throw new Error("The note changed after this backup. Open the backup and review it manually.");
  }
  check();
  const recovery = await saveNoteBackup(app, config, file.path, original, text, record, policy);
  check();
  const backup=app.vault.getFileByPath(receipt.backup);
  if (!backup || await app.vault.read(backup)!==text || backup.path!==receipt.backup || !editorMatches(app,receipt.backup,text))
    throw new Error("The backup contents changed. Open it for manual review.");
  check();
  await app.vault.process(file, current => {
    check();
    if (file.path !== receipt.path || current !== original || !editorMatches(app, receipt.path, current)) {
      throw new Error("The local note changed while applying the selection. No local change was applied.");
    }
    return text;
  });
  return recovery;
}

function stoppedDownloadFiles(plugin) {
  const data=plugin.data, vault=plugin.app.vault;
  if (freshPending(data) || cleanupPending(data)) return [];
  const target=publicationTarget(validatedConfig(data.settings));
  const files=[];
  for (const record of data.stoppedDownloads??[]) {
    if (record.connectionId!==data.activeConnectionId || record.target!==target ||
        !/^[a-f0-9-]{36}$/.test(record.ticket)) continue;
    const root='CFS-stage-'+record.ticket;
    if (physicalPathOwners(data.profiles,root,'folder').length ||
        Object.values(data.connections).some(c=>[c.settings.source,c.settings.inbox].some(path=>path && freshOverlap(root,path)))) continue;
    for (const {path,hash} of record.files) {
      if (!path.startsWith(root+'/') || !/\.md$/i.test(path) || vaultPath(path)!==path) continue;
      try { cleanupRelativePath(path); } catch { continue; }
      const file=vault.getFileByPath(path);
      if (file) files.push({path,hash,root,file});
    }
  }
  return files;
}

async function checkedTemporaryFile(plugin,item,check) {
  const {vault}=plugin.app,{file,path,hash}=item;
  await rebuildPathCheck(vault,path);
  const stamp=JSON.stringify(file.stat),text=await vault.read(file);
  const valid=await digest(text)===hash && await digest(await vault.adapter.readBinary(path))===hash;
  check();
  return valid && file.path===path && vault.getFileByPath(path)===file && stamp===JSON.stringify(file.stat) &&
    editorMatches(plugin.app,path,text) && /^---\nconfluence-sync-import: [a-f0-9-]{36}\n---\n/.test(text);
}
async function trashStoppedDownloads(plugin,items,check) {
  return plugin.exclusive(async()=>{
    const approved=stoppedDownloadFiles(plugin);
    for (const item of items) {
      check();
      await freshValidateBase(plugin);
      if (!approved.some(row=>row.file===item.file&&row.path===item.path&&row.hash===item.hash) ||
          !await checkedTemporaryFile(plugin,item,check)) throw new SyncError(LOCAL_PATH_STALE);
      check();
      await plugin.app.vault.trash(item.file,false);
    }
    return items.length;
  },{fresh:true});
}

function renderDownloadStorage(modal,host) {
  const {plugin,t}=modal, {vault}=plugin.app;
  const section=host.createEl('details');
  section.createEl('summary',{text:t('Previous folders and temporary files')});
  section.addEventListener('toggle',async()=>{
    if (!section.open || section.dataset.loaded) return;
    section.dataset.loaded='true';
    const check=()=>{modal.checkConnection(); if (!modal.opened || !section.open) throw new SyncError(CONNECTION_STALE);};
    try {
      const config=validatedConfig(plugin.data.settings);
      const size=item=>item.children ? item.children.reduce((n,c)=>n+size(c),0) : item.stat?.size??0;
      const inbox=vault.getFolderByPath(config.inbox);
      const previous=(inbox?.children??[]).filter(item=>item.children && /^Previous-[a-f0-9-]{36}$/.test(item.name));
      const backups=vault.getFolderByPath(config.inbox+'/Backups');
      const bytes=previous.reduce((n,item)=>n+size(item),backups?size(backups):0);
      section.createEl('p',{text:t('Indexed backups and previous folders · {size} MB',{size:(bytes/1048576).toFixed(2)})});
      for(const folder of previous){
        const group=section.createEl('details');
        group.createEl('summary',{text:folder.path});
        const list=item=>item.children?item.children.forEach(list):group.createEl('p',{text:item.path});
        list(folder);
      }
      const selected=new Set();
      section.createEl('p',{text:t('Only unchanged temporary downloads can be selected. Edited files and previous folders are kept.')});
      for (const item of stoppedDownloadFiles(plugin)) {
        const eligible=await checkedTemporaryFile(plugin,item,check);
        new Setting(section).setName(item.path).setDesc(t('{size} KB',{size:Math.ceil((item.file.stat?.size??0)/1024)}))
          .addToggle(toggle=>toggle.setValue(false).setDisabled(!eligible).onChange(on=>on?selected.add(item):selected.delete(item)));
      }
      if (!section.querySelector('.setting-item')) return;
      new Setting(section).addButton(button=>button.setButtonText(t('Trash selected temporary files')).onClick(async()=>{
        if (modal.busy||!selected.size) return;
        const items=[...selected],label=t('Trash selected temporary files');
        modal.busy=true;
        try {
          check();
          if (!await plugin.confirm(label,items.map(item=>item.path).join('\n'),label)) return;
          const count=await trashStoppedDownloads(plugin,items,check);
          modal.status=t('Temporary files moved to trash · {count}',{count});
        } catch(error){modal.status=localizedError(error,plugin.language);}
        finally {modal.busy=false;if(modal.opened)modal.render();}
      }));
    } catch(error){section.createEl('p',{text:localizedError(error,plugin.language)});}
  });
}

function connectionBackups(plugin,path) {
  const id=plugin.data.activeConnectionId??'default';
  return (plugin.data.backups??[]).filter(item=>(item.connectionId??'default')===id &&
    (!path || item.path===path)).reverse();
}

function historyBackupConfig(plugin) {
  const {source,inbox,folderUrl}=plugin.data.settings;
  const config={...configuredFolders(source,inbox),...confluenceTarget(folderUrl),connectionId:plugin.data.activeConnectionId??'default'};
  checkConnectionScopes(plugin.data,config);
  return config;
}

class HistoryModal extends ConnectionScopedModal {
  constructor(plugin,path=null,onRestored=null) {
    super(plugin);
    this.path=path; this.onRestored=onRestored; this.query='';
    this.plugin = plugin; resetContentBackupChoice(this);
    this.t = (message, values) => plugin.t(message, values);
  }

  onOpen() {
    resetContentBackupChoice(this); this.opened = true; this.contentEl.addClass("cfs-history");
    this.render();
  }

  render() {
    const { contentEl, plugin, t } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Activity and backups") });
    if (!this.path) renderDownloadStorage(this,contentEl);
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status" } });
    mountReviewProgress(this, contentEl);
    if (!this.path) this.renderActivity();
    const backups=connectionBackups(plugin,this.path);
    if (backups.some(item=>item.stash)) {
      resolutionButton(contentEl,t(this.stashed?'All restore copies':'Stashes'),()=>{this.stashed=!this.stashed;this.render();});
    }
    const receipts=this.stashed?backups.filter(item=>item.stash):backups;
    contentEl.createEl("h3", { text: t("Local note backups") });
    if (this.path) contentEl.createEl('p',{text:this.path,cls:'cfs-field-hint'});
    if (!receipts.length) { contentEl.createEl('p',{text:t('No recorded backups yet.')}); return; }
    renderContentBackupChoice(this,contentEl);
    if (!this.path) new Setting(contentEl).setName(t('Find a backup by path')).addText(input=>{
      input.inputEl.setAttribute('aria-label',t('Find a backup by path'));
      input.setValue(this.query).setDisabled(this.busy).onChange(value=>{this.query=value; this.renderBackups(receipts);});
    });
    this.list=contentEl.createDiv({cls:'cfs-backup-list'});
    this.renderBackups(receipts);
  }

  renderActivity() {
    const {contentEl,plugin,t}=this;
    contentEl.createEl("h3", { text: t("Recent operations") });
    for (const item of plugin.data.history.filter(item => (item.connectionId ?? "default") === (plugin.data.activeConnectionId ?? "default")).slice().reverse().slice(0, 30)) {
      const result = item.status === "Running" && !plugin.running ? "Interrupted" : item.status;
      new Setting(contentEl).setName(t(item.action) + " · " + t(result))
        .setDesc(item.time + (item.cleanupRemaining !== undefined ? " · " + t("Published {published} · Trashed {trashed} · Cleanup remaining {remaining}", { published: item.count, trashed: item.trashed, remaining: item.cleanupRemaining }) : item.error ? " · " + item.error : item.count !== undefined ? " · " + item.count : ""));
    }
    if (!plugin.data.history.length) contentEl.createEl("p", { text: t("No recorded operations yet.") });
    const remote = plugin.data.history.filter(item => (item.connectionId ?? "default") === (plugin.data.activeConnectionId ?? "default") && item.remoteBackupPaths?.length).slice(-10).reverse();
    if (remote.length) {
      contentEl.createEl("h3", { text: t("Remote page backups") });
      for (const item of remote) {
        const details = contentEl.createEl("details"); details.createEl("summary", { text: item.time + " · " + item.remoteBackupPaths.length });
        for (const path of item.remoteBackupPaths) new Setting(details).setName(path).addButton(button => button.setButtonText(t("Open backup")).onClick(async () => { const file = this.app.vault.getFileByPath(path); if (file) await this.app.workspace.getLeaf("tab").openFile(file); }));
      }
    }
  }

  renderBackups(receipts,limit=30) {
    const {list,plugin,t}=this;
    list.empty();
    const query=syncPathFold(this.query.trim());
    const matches=receipts.filter(item=>!query || syncPathFold(item.path).includes(query));
    if (!matches.length) list.createEl('p',{text:t('No documents match this view.')});
    for (const receipt of matches.slice(0,limit)) {
      const item=list.createDiv();
      let restore;
      if (receipt.stash) {
        item.createEl('strong',{text:t('Stashes')+' · Confluence v'+receipt.stash.version});
        if (receipt.stash.draft) {
          const draft={...receipt,backup:receipt.stash.draft,backupHash:receipt.stash.hash,mergeCopy:true};
          const bar=item.createDiv({cls:'cfs-resolution-buttons'});
          const preview=resolutionButton(bar,t('Preview combined draft'),()=>this.compare(draft,item,apply));
          let apply;new Setting(bar).addButton(b=>{apply=b;b.setButtonText(t('Apply combined draft')).setDisabled(true).onClick(()=>this.restore(draft));});
          preview.disabled=!!this.busy;
        }
      }
      new Setting(item).setName(this.path?receipt.time:receipt.path).setDesc(this.path?'':receipt.time)
        .addButton(button=>button.setButtonText(t('Compare backup')).setDisabled(this.busy)
          .onClick(()=>this.compare(receipt,item,restore)))
        .addButton(button => button.setButtonText(t("Open backup")).onClick(async () => {
          try { this.checkConnection();checkNoteReceipt(historyBackupConfig(plugin),receipt); }
          catch(error){ this.status=localizedError(error,plugin.language);this.render();return; }
          const file = this.app.vault.getFileByPath(receipt.backup);
          if (file) await this.app.workspace.getLeaf("tab").openFile(file);
          this.close();
        }))
        .addButton(button => (restore=button).setButtonText(t("Restore backup")).setDisabled(this.busy || plugin.running)
          .onClick(() => this.restore(receipt)));
    }
    if (limit<matches.length) new Setting(list).addButton(button=>button.setButtonText(t('More backups ({count})',{count:matches.length-limit}))
      .onClick(()=>this.renderBackups(receipts,limit+30)));
  }

  async compare(receipt,item,restore) {
    if (this.busy || !this.opened) return;
    this.list.querySelector('.cfs-backup-preview')?.remove();
    const host=item.createDiv({cls:'cfs-backup-preview',attr:{role:'region','aria-label':this.t('Compare backup')}});
    const check=()=>{
      this.checkConnection();
      if (!this.opened || !this.contentEl.contains(host)) throw new Error(CONNECTION_STALE);
    };
    try {
      check();
      const config=historyBackupConfig(this.plugin);
      const {original,text,canRestore}=await compareNoteBackup(this.app,config,receipt,check);
      check();
      restore.setDisabled(!canRestore || this.plugin.running);
      if (!canRestore) host.createEl('p',{text:this.t('This note has newer edits. Compare or open the backup to copy the parts you need.')});
      renderTextDiff(host,original,text,this.t,{rightLabel:'Local backup'});
    } catch(error) {
      if (!this.opened || !this.contentEl.contains(host)) return;
      restore.setDisabled(true);
      host.createEl('p',{text:localizedError(error,this.plugin.language),attr:{role:'alert'}});
    }
  }

  async restore(receipt) {
    if (this.busy || this.opened === false) return;
    receipt={...receipt};
    this.busy = true;
    this.render();
    try {
      this.checkConnection();
      const policy = receipt.stash?contentBackupPolicy():reviewedContentBackup(this);
      if (!await this.plugin.confirm(this.t("Restore backup"),
        this.t(receipt.mergeCopy?'Apply the combined draft to {path}?':receipt.stash?'Replace {path} with the full stashed text?':'Restore {path}?', { path: receipt.path }) + (receipt.time?'\n'+receipt.time:'') + "\n" + contentBackupConfirmation(this, policy),
        this.t("Restore backup"))) return;
      if (this.opened===false) return;
      this.checkConnection(); startReviewProgress(this); this.progressLocalOnly = true; this.scanProgress.report({ phase: "backups" }); this.render();
      await this.plugin.exclusive(() => this.plugin.recordOperation("Restore backup", () => {
        const config = validatedConfig(this.plugin.data.settings);
        config.connectionId = this.plugin.data.activeConnectionId ?? "default";
        checkConnectionScopes(this.plugin.data, config);
        const profile=this.plugin.data.profiles[publicationTarget(config)] ?? {};
        guardMappedPath(profile,receipt.path);
        if (receipt.stash) {
          const entry=profile.pages?.['file:'+receipt.path];
          if (!receipt.stash.pageId || entry?.id!==receipt.stash.pageId || mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove)
            throw new SyncError(RESOLUTION_STALE);
          assertSyncIncluded(config,receipt.path);
        }
        return restoreNoteBackup(this.app, config, receipt, item => this.plugin.recordBackup(item), policy,()=>this.checkConnection());
      }));
      this.onRestored?.();
      this.status = this.t("Backup restored locally.");
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false; resetContentBackupChoice(this);
      if (this.opened) this.render();
    }
  }

  onClose() {
    this.opened = false; stopReviewProgress(this); this.contentEl.empty();
  }
}
