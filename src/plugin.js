const DEFAULT_SETTINGS = {
  folderUrl: "", source: "Confluence source", inbox: "Confluence backups",
  email: "", secretId: "", allowPublish: false, language: "auto",
  autoCheck: false, autoPublish: false, autoMinutes: 5,
  mermaidMode: "code",
  connectionMode: "publisher", excludedPaths: "", downloadOnly: false, downloadHtml: false,
};

class Confirmation extends Modal {
  constructor(app, title, summary, buttonLabel, cancelLabel, accept, renderOptions) {
    super(app);
    this.title = title;
    this.summary = summary;
    this.buttonLabel = buttonLabel;
    this.cancelLabel = cancelLabel;
    this.accept = accept;
    this.renderOptions = renderOptions;
    this.confirmed = false;
  }

  onOpen() {
    this.contentEl.createEl("h2", { text: this.title });
    this.contentEl.createEl("p", { cls: "cfs-confirmation-summary", text: this.summary });
    const options=this.renderOptions && this.contentEl.createDiv({cls:'cfs-confirm-options'});
    new Setting(this.contentEl)
      .addButton(button => button.setButtonText(this.cancelLabel).onClick(() => this.close()))
      .addButton(button => {
        button.setButtonText(this.buttonLabel).setCta().onClick(() => {
          this.confirmed = true;
          this.close();
        });
        this.renderOptions?.(options,button);
      });
  }

  onClose() {
    this.contentEl.empty();
    this.accept(this.confirmed);
  }
}

class SyncSettings extends PluginSettingTab {
  constructor(plugin) {
    super(plugin.app, plugin);
    this.plugin = plugin;
  }

  display() {
    const { containerEl, plugin } = this;
    containerEl.empty();
    containerEl.addClass("cfs-settings");
    const settings = plugin.data.settings;
    const connectionLock = freshConnectionWriteReason(plugin);
    if(connectionLock){
      containerEl.createEl("p",{text:plugin.t(connectionLock),attr:{role:"status"}});
      renderConnectionSelector(containerEl,plugin,()=>this.display());
      new Setting(containerEl).setName(plugin.t("Source vault folder")).addDropdown(d=>d.addOption(settings.source,settings.source).setValue(settings.source).setDisabled(true));
      renderFreshFolderEntry(containerEl,plugin);
      for(const select of containerEl.querySelectorAll('select'))select.disabled=true;return;
    }
    const t = (message, values) => plugin.t(message, values);
    let context = connectionContext(plugin);
    const configure = (key, value, expected = context) => {
      try {
        assertConnection(plugin, expected);
        const pending = plugin.configure(key, value, expected);
        context = connectionContext(plugin);
        return Promise.resolve(pending).then(saved => { if (!saved) this.display(); else refreshEntry(); return saved; });
      } catch (error) { new Notice(localizedError(error, plugin.language)); this.display(); return Promise.resolve(false); }
    };
    const action = callback => () => {
      try { assertConnection(plugin, context); return callback(); }
      catch (error) { new Notice(localizedError(error, plugin.language)); }
    };
    renderConnectionSelector(containerEl, plugin, () => this.display(), () => assertConnection(plugin, context));
    const ready = connectionReadiness(plugin).ready;
    const entryEl = containerEl.createDiv();
    const refreshEntry = () => {
      entryEl.empty();
      if (!connectionReadiness(plugin).ready) renderConnectFirst(entryEl, plugin, action(() => openConnectionSetup(plugin, () => this.display())));
      else new Setting(entryEl).setName(t("Connection setup and diagnostics"))
        .setDesc(t("Connection details are complete. Read access is checked when you connect."))
        .addButton(button => button.setButtonText(t("Open setup wizard")).onClick(action(() => openConnectionSetup(plugin, () => this.display()))));
    };
    refreshEntry();
    if (usesCurrentFolderTitles(activePathProfile(plugin))) containerEl.createEl('p',{text:t(TITLE_ONLY_WARNING)});
    if (ready) new Setting(containerEl).setName(t("Connection and access")).addButton(button => button.setButtonText(t("Open access details")).onClick(action(() => requireConnectionEntry(plugin) && new AccessModal(plugin).open())));
    new Setting(containerEl).setName(t('Download only'))
      .setDesc(t('Use Confluence as the source. Uploads are disabled. Scheduled downloads are optional.'))
      .addToggle(toggle => toggle.setValue(settings.downloadOnly === true).onChange(async enabled => {
        await configure('downloadOnly', enabled); this.display();
      }));
    if (ready) new Setting(containerEl).setName(t('Download offline HTML with guides'))
      .setDesc(t('Save one verified HTML attachment beside its guide. Open it manually from the guide only if you trust the publisher.'))
      .addToggle(toggle=>toggle.setValue(settings.downloadHtml===true).onChange(async enabled=>{
        await configure('downloadHtml',enabled); this.display();
      }));
    if (ready) new Setting(containerEl).setName(t('PC text backups'))
      .setDesc(t('Choose when to save PC text before downloading. Manual mode also skips automatic copies during conflict resolution. Stashes, trash and remote replacements still require backups.'))
      .addDropdown(input=>input.addOption('standard',t('Keep existing defaults')).addOption('edits',t('Only PC edits'))
        .addOption('manual',t('Back up manually')).setValue(pcBackupMode(plugin)).onChange(async mode=>{
          input.setDisabled(true);
          try {
            if (mode!=='standard' && !await plugin.confirm(t('PC text backups'),
                t(mode==='manual'?'Skip optional PC restore copies on this connection, including local edits? You can still make a backup before replacing text.':
                'Skip restore copies for unchanged PC files during manual and scheduled downloads? Local edits still get a backup.'),t('Apply changes'))) return;
            await setPCBackupMode(plugin,context,mode);
          } catch(error) {new Notice(localizedError(error,plugin.language));}
          finally {this.display();}
        }));
    if (ready && !settings.downloadOnly) {
      const profile=activePathProfile(plugin);
      const advanced=containerEl.createEl('details',{cls:'cfs-settings-tools'});
      advanced.createEl('summary',{text:t('Confluence management and full publication')});
      advanced.open=Boolean(profile?.remoteTrash || profile?.remoteLinkReleasePending);
      renderRemoteItemsEntry(advanced,plugin,false,()=>assertConnection(plugin,context));
      new Setting(advanced).setName(t("Apply local folder structure")).setDesc(t("Move linked pages and review old empty folders."))
        .addButton(button=>button.setButtonText(t("Review folder structure")).onClick(action(()=>requireConnectionEntry(plugin) && new StructureModal(plugin).open())));
      new Setting(advanced).setName(t("Publish entire folder from this PC")).setDesc(t("Advanced · manual review and backup before replacing remote edits."))
        .addButton(button=>button.setButtonText(t("Review whole folder")).onClick(action(()=>requireConnectionEntry(plugin) && new AuthoritativeModal(plugin).open())));
    }
    new Setting(containerEl).setName(t("Language"))
      .setDesc(t("Choose the plugin language."))
      .addDropdown(dropdown => dropdown.addOption("auto", t("Follow Obsidian"))
        .addOption("en", "English").addOption("ko", "한국어").setValue(settings.language)
        .onChange(async value => {
          await configure("language", value);
          this.display();
        }));
    const text = (name, description, property, placeholder) => {
      renderConnectionText(containerEl, t, name, property, settings[property], value => configure(property, value));
    };
    text("Confluence folder URL", "Copy the URL of a folder from the Confluence sidebar.", "folderUrl", "https://example.atlassian.net/wiki/spaces/DOC/folder/1234");
    text("Atlassian email", "Use the account that issued the Confluence Cloud token.", "email", "name@example.com");
    new Setting(containerEl).setName(t("Confluence API token")).setDesc(t("Select a scoped Atlassian API token stored in Obsidian."))
      .addComponent(el => new SecretComponent(plugin.app, el).setValue(settings.secretId)
        .onChange(value => configure("secretId", value ?? "")));
    renderTokenHelp(containerEl, t);
    renderWorkspaceFolders(containerEl, plugin, t, () => plugin.data.settings, configure, false,
      () => assertConnection(plugin, context));
    new Setting(containerEl).setName(t("Sync exclusions"))
      .setDesc(t("Excluded rules: {count}", {count: syncExclusionRules(settings).length}))
      .addButton(button => button.setButtonText(t("Choose exclusions")).onClick(action(() => new SyncExclusionsModal(plugin, () => this.display()).open())));
    if (!settings.downloadOnly) new Setting(containerEl).setName(t("Mermaid publication"))
      .setDesc(t(settings.mermaidMode === "image" ? "Render PNG locally with source retained. Image mode needs manual review." :
        "Publish Mermaid source code without rendering images."))
      .addDropdown(dropdown => dropdown.addOption("code", t("Source code"))
        .addOption("image", t("Local image and source")).setValue(settings.mermaidMode)
        .onChange(async value => { await configure("mermaidMode", value); this.display(); }));
    new Setting(containerEl).setName(t("Connection")).addButton(button => button.setButtonText(t("Test connection"))
      .onClick(action(() => plugin.run("connect"))));
    if (ready) void renderCheckSchedule(containerEl,plugin);
    if (settings.downloadOnly) {
      if (ready) new Setting(containerEl).setName(t('Automatic downloads'))
        .setDesc(t('Check on startup and at this interval. Keep local edits for review.'))
        .addDropdown(dropdown=>{
          dropdown.addOption('0',t('Off'));
          for (const minutes of [5,15,30,60]) dropdown.addOption(String(minutes),t('{minutes} minutes',{minutes}));
          dropdown.setValue(String(configuredDownloadInterval(plugin))).onChange(async value=>{
            try { await setDownloadInterval(plugin,Number(value),context); }
            catch(error){ new Notice(localizedError(error,plugin.language)); }
            this.display();
          });
        });
      if (ready) renderDownloadPause(containerEl,plugin,context,()=>this.display());
      return;
    }
    new Setting(containerEl).setName(t("Automatic checks"))
      .setDesc(t("Check after source changes and at the selected interval while Obsidian is open. No automatic imports or deletions."))
      .addToggle(toggle => toggle.setValue(settings.autoCheck).onChange(async enabled => {
        if (enabled && !requireConnectionEntry(plugin)) { this.display(); return; }
        await configure("autoCheck", enabled);
        this.display();
      }));
    new Setting(containerEl).setName(t("Check interval"))
      .addDropdown(dropdown => dropdown.addOption("5", t("5 minutes")).addOption("15", t("15 minutes"))
        .addOption("60", t("60 minutes")).setValue(String(settings.autoMinutes)).setDisabled(!settings.autoCheck)
        .onChange(value => configure("autoMinutes", Number(value))));
    new Setting(containerEl).setName(t("Automatic publication"))
      .setDesc(t("Upload edits to linked pages only. New notes, moves and conflicts require manual review."))
      .addToggle(toggle => toggle.setValue(settings.autoPublish).setDisabled(!settings.autoCheck)
        .onChange(async enabled => { await plugin.configureAutomaticPublication(enabled, context); this.display(); }));
  }
}

function loadPluginData(stored = {}) {
  // The same normalization is used for startup and read-back verification.
  // Only absent stores get defaults. Never replace a malformed store with an
  // empty one that could then be persisted by an unrelated settings change.
  if (!plainRecord(stored) || stored.profiles!==undefined && !plainRecord(stored.profiles) ||
      ['history','backups','mappingBackups'].some(key=>stored[key]!==undefined && !Array.isArray(stored[key])) ||
      stored.freshPersistence!==undefined && stored.freshPersistence!==1)
    throw new SyncError('Saved sync records could not be read. Keep the current data file and check the plugin version or a backup.');
  const data={...stored,...loadConnections(stored),profiles:stored.profiles??{},
    history:stored.history??[],backups:stored.backups??[],mappingBackups:stored.mappingBackups??[]};
  data.settings.autoCheck=data.settings.autoCheck===true;
  data.settings.autoPublish=automaticPublicationEnabled(data.settings);
  return data;
}

class ConfluenceFolderSync extends Plugin {
  async onload() {
    mermaidRenderers.set(this.app, new LocalMermaid());
    const stored = await this.loadData() ?? {};
    this.connectionEpoch = (this.connectionEpoch ?? 0) + 1;
    try { this.data = loadPluginData(stored); }
    catch (error) {
      new Notice(localizedError(error,stored.settings?.language??'auto'),12000);
      throw error;
    }
    if (stored.freshPersistence === 1) { this.confirmedFreshData=structuredClone(stored); this.freshBaseConfirmed=true; }
    this.saving = Promise.resolve();
    this.renameEvents = [];
    this.expectedPathRenames = [];
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
      const own = this.expectedPathRenames.findIndex(event => event.from === oldPath && event.to === file.path);
      if (own !== -1) { this.expectedPathRenames.splice(own, 1); return; }
      this.renameEvents.push({ oldPath, newPath: file.path });
      if (!this.running) void this.applyRenames().catch(error =>
        new Notice(localizedError(error, this.language), 12000));
    }));
    this.addSettingTab(new SyncSettings(this));
    const openDashboard = () => openSyncHome(this);
    this.ribbon = this.addRibbonIcon("arrow-right-left", this.t("Open Confluence sync dashboard"), openDashboard);
    registerSyncChangesWorkspace(this);
    registerPathReview(this);
    registerExplorerHints(this);
    this.commandDefinitions = [
      { id: "dashboard", name: "Open sync dashboard", callback: openDashboard },
      { id: "structure", name: "Apply local folder structure", callback: () => { if (this.data.settings.downloadOnly) return openSyncChanges(this); if (requireConnectionEntry(this)) new StructureModal(this).open(); } },
      { id: "workspace", name: "Working folder sync", callback: () => openSyncChanges(this) },
      { id: "review-active-note", name: "Show last Confluence review for active note", checkCallback: checking => reviewActiveNote(this,checking) },
      { id: "workspace-window", name: "Open sync changes in separate window", callback: () => openSyncChanges(this, { target: 'window' }) },
      { id: "remote-items", name: "Manage Confluence items", callback: () => { if (requireConnectionEntry(this)) new RemoteItemsModal(this).open(); } },
      { id: "setup", name: "Connection setup and diagnostics", callback: () => openConnectionSetup(this) },
      { id: "saved-connections", name: "Saved connections and templates", callback: () => new ConnectionsModal(this).open() },
      { id: "connections", name: "Connections and recovery", callback: () => new MappingModal(this).open() },
      { id: "history", name: "Activity and backups", callback: () => new HistoryModal(this).open() },
      { id: "publish", name: "Publish vault folder to Confluence", callback: () => this.run("publish") },
      { id: "preview", name: "Preview Confluence changes", callback: () => this.run("preview") },
      { id: "import", name: "Import new Confluence pages", callback: () => this.run("import") },
    ];
    this.registerCommands();
    this.automatic = new AutomaticSync(this);
    for (const event of ["create", "modify", "delete"]) {
      this.registerEvent(this.app.vault.on(event, file => { this.automatic.changed(file); noteLocalActivity(this,file); }));
    }
    this.registerEvent(this.app.vault.on("rename", (file, oldPath) => { this.automatic.changed(file, oldPath); noteLocalActivity(this,file,oldPath); }));
    if (this.app.workspace.on) this.registerEvent(this.app.workspace.on('file-open',file=>{
      clearTimeout(this.teamOpenTimer);
      if (file?.extension==='md') this.teamOpenTimer=setTimeout(()=>void checkTeamFile(this,file),450);
    }));
    this.register(()=>clearTimeout(this.teamOpenTimer));
    this.register(() => this.automatic.dispose());
    this.app.workspace.onLayoutReady(() => this.automatic.configure());
  }

  get language() {
    return syncLanguage(this.data.settings.language, typeof getLanguage === "function" ? getLanguage() : "en");
  }

  onunload() {
    localSyntaxCaches.delete(this.app);
    this.reviewTextCache?.clear(); this.reviewTextCache = null;
    this.unloaded = true;
    disposeSyncChangesWorkspace(this);
    this.connectionEpoch++;
    this.automatic?.dispose();
    mermaidRenderers.get(this.app)?.dispose();
  }

  t(message, values) {
    return translate(this.language, message, values);
  }

  registerCommands() {
    for (const command of this.commandDefinitions) {
      if (this.commandsRegistered) this.removeCommand(command.id);
      this.addCommand({ ...command, name: this.t(command.name) });
    }
    this.commandsRegistered = true;
    this.ribbon.setAttribute("aria-label", this.t("Open Confluence sync dashboard"));
  }

  persist() {
    this.explorerHints?.schedule();
    freshAssertReady(this);
    syncActiveConnection(this.data);
    const snapshot = structuredClone(this.data), storageEpoch=this.storageEpoch??0;
    const guarded=snapshot.freshPersistence===1||this.freshSavingScopes>0;
    const saved = this.saving.catch(() => {}).then(() => { freshAssertReady(this); if(storageEpoch!==(this.storageEpoch??0))throw new SyncError(FRESH_REFRESH);return guarded ? freshPersist(this, snapshot) : this.saveData(snapshot); });
    this.saving = saved;
    return saved;
  }

  rememberSyncReviewMode(incomingOnly, check) { return rememberSyncReviewMode(this, incomingOnly, check); }

  applyRenames() {
    freshAssertReady(this);
    if (this.applyingRenames) return this.applyingRenames;
    if (this.data.folderRebuild) return Promise.resolve();
    if (!this.renameEvents.length) return Promise.resolve();
    this.applyingRenames = (async () => {
      while (this.renameEvents.length) {
        const event = this.renameEvents[0];
        // Keep external events queued while recovery owns these mappings. The
        // recovery reconciles physical paths first; replay after it completes.
        if (Object.entries(this.data.profiles).some(([key, profile]) => {
          const source = mappingProfileKey(key)?.[2];
          return profile.syncRecovery && source && [event.oldPath, event.newPath].some(path => pathIn(path, source) || pathIn(source, path));
        })) return;
        let previous;
        try {
          if (freshPending(this.data)) throw new SyncError(FRESH_PENDING);
          if (cleanupPending(this.data)) throw new SyncError(CLEANUP_PENDING);
          const retirementFence=await prepareRenameRetirements(this,event);
          const retired=retirementFence();
          previous=structuredClone(this.data.profiles);
          for (const [key, profile] of Object.entries(this.data.profiles)) {
            if(retired.has(key) || this.retiredRenameTargets?.get(event)?.has(key))continue;
            // A configured-root rename is transferred explicitly in management,
            // preserving the old baseline and folder ownership until confirmation.
            const sourceRoot = mappingProfileKey(key)?.[2];
            if (profile.folderNameOperation && sourceRoot && [event.oldPath,event.newPath].some(path => pathIn(path,sourceRoot) || pathIn(sourceRoot,path))) {
              profile.folderNameOperation.lastRenameEvent = event; continue;
            }
            if (profile.localPathOperation && sourceRoot && (pathIn(event.oldPath, sourceRoot) || pathIn(event.newPath, sourceRoot) || pathIn(event.oldPath, profile.localPathOperation.plan.toSource) || pathIn(event.newPath, profile.localPathOperation.plan.toSource))) {
              (profile.localPathOperation.unexpectedRenames ??= []).push(event); continue;
            }
            if (sourceRoot && pathIn(sourceRoot, event.oldPath)) continue;
            try {
              rekeySource(profile, event.oldPath, event.newPath);
            } catch (error) {
              if (error.code !== "RENAME_COLLISION") throw error;
              profile.renameConflicts ??= [];
              profile.renameConflicts = profile.renameConflicts.filter(item => item.to !== event.oldPath);
              profile.renameConflicts.push({ from: error.from, to: event.newPath });
              new Notice(localizedError(error, this.language), 12000);
            }
          }
          await this.persist();
          if(this.renameEvents[0]!==event)throw new SyncError(RENAME_RECOVERY);
          this.renameEvents.shift();
        } catch (error) {
          if (previous && !this.data.freshPersistence && !this.freshSavingScopes && !this.persistenceHold) this.data.profiles = previous;
          throw error;
        }
      }
    })().finally(() => { this.applyingRenames = null; });
    return this.applyingRenames;
  }

  async configure(key, value, expected = connectionContext(this)) {
    try { assertConnection(this, expected); } catch (error) { new Notice(localizedError(error, this.language)); return false; }
    if (this.setupSaving || this.connectionSaving || this.configurationSaving) {
      new Notice(this.t("Wait until connection settings finish saving."));
      return false;
    }
    if (this.running) { new Notice(this.t("A Confluence command is already running in this vault.")); return false; }
    if (freshConnectionWriteReason(this)) { new Notice(this.t(freshConnectionWriteReason(this))); return false; }
    const pathProfile = activePathProfile(this);
    if ((pathProfile?.pageOrder || pathProfile?.syncRecovery || pathProfile?.remoteTrash || pathProfile?.remoteLinkReleasePending) && key !== 'language' &&
        !(['autoCheck', 'autoPublish'].includes(key) && value === false)) {
      new Notice(this.t(pathProfile?.pageOrder ? PAGE_ORDER_PENDING : pathProfile?.syncRecovery ?
        'Open Import / upload to continue the interrupted location change or reset from Confluence.' :
        'Check interrupted Confluence cleanup before syncing or changing this connection.')); return false;
    }
    if (pathProfile?.folderNameOperation) { new Notice(this.t(FOLDER_NAMES_PENDING)); return false; }
    if (pathProfile?.localPathOperation || pendingFolderImports(pathProfile) || pathProfile?.workingRootImport) { new Notice(this.t(LOCAL_PATH_PENDING)); return false; }
    if (key === 'source' && value !== this.data.settings.source && (Object.keys(pathProfile?.pages ?? {}).length || Object.keys(pathProfile?.folders ?? {}).length)) {
      new RootTransferModal(this, value).open(); return false;
    }
    if (key === "excludedPaths") return false; // Changes require their own reviewed save.
    if ((!CONNECTION_KEYS.includes(key) && key !== "language") || typeof value !== typeof DEFAULT_SETTINGS[key]) return false;
    if (this.data.settings.downloadOnly && value && ['autoCheck','autoPublish','allowPublish'].includes(key)) return false;
    if ((key === "connectionMode" && !["publisher", "read-only"].includes(value)) ||
        (key === "allowPublish" && value && this.data.settings.connectionMode === "read-only") ||
        (key === "autoPublish" && value && !this.data.settings.autoCheck)) return false;
    if (this.data.freshFolderImport && ["source","inbox"].includes(key)) { try { checkConnectionScopes(this.data,{...this.data.settings,[key]:value}); } catch(error) { new Notice(localizedError(error,this.language)); return false; } }
    const previous = { ...this.data.settings };
    const active = this.data.connections?.[this.data.activeConnectionId];
    const previousActive = active?.settings;
    // Stop queued checks before a new unattended-write consent reaches memory.
    this.configurationSaving = true;
    this.automatic?.clearTimers?.();
    if (key === "autoPublish" && value) {
      this.data.settings.allowPublish = true;
      this.data.settings.connectionMode = "publisher";
    }
    this.data.settings[key] = value;
    if (key==='downloadOnly' || (this.data.downloadSchedule && !downloadInterval(this))) delete this.data.downloadSchedule;
    if (key === 'downloadOnly' && value) {
      this.data.settings.autoCheck = this.data.settings.autoPublish = this.data.settings.allowPublish = false;
    }
    if (CONNECTION_KEYS.includes(key)) this.connectionEpoch = (this.connectionEpoch ?? 0) + 1;
    if (this.data.settings.connectionMode === "read-only") this.data.settings.allowPublish = this.data.settings.autoPublish = false;
    if (["folderUrl", "source", "inbox", "email", "secretId", "mermaidMode", "connectionMode"].includes(key) ||
        (key === "allowPublish" && !value) || (key === "autoCheck" && !value)) {
      this.data.settings.autoPublish = false;
    }
    try {
      await this.persist();
      if (key === "language") this.registerCommands();
      return true;
    } catch {
      Object.assign(this.data.settings, previous);
      if (active) active.settings = previousActive;
      new Notice(this.t("Confluence Folder Sync could not save the settings."));
      return false;
    } finally {
      this.configurationSaving = false;
      this.automatic?.configure();
    }
  }

  async configureAutomaticPublication(enabled, expected = connectionContext(this)) {
    if (typeof enabled !== "boolean") return false;
    const check = () => {
      assertConnection(this, expected);
      assertFreshConnectionWrite(this);
      assertLocalPathWritersReady(activePathProfile(this));
      if (this.setupSaving || this.connectionSaving || this.configurationSaving || this.running || this.unloaded) throw new SyncError("Wait until connection settings finish saving.");
    };
    try {
      check();
      if (enabled) {
        if (usesCurrentFolderTitles(activePathProfile(this))) throw new SyncError(TITLE_ONLY_WARNING);
        if (!requireConnectionEntry(this)) return false;
        if (!this.data.settings.autoCheck) throw new SyncError("Enable automatic checks before automatic uploads.");
        const config = validatedConfig(this.data.settings);
        if (!await this.confirm(this.t("Enable automatic publication"),
          this.t("Automatically update linked pages from {source} at {destination} while Obsidian is open?",
            { source: config.source, destination: new URL(config.origin).hostname + " / " + config.folderId }),
          this.t("Enable automatic publication"))) return false;
      }
      check();
      return await this.configure("autoPublish", enabled, expected);
    } catch (error) { new Notice(localizedError(error, this.language)); return false; }
  }

  configureNoteMermaid(path, mode, expected = connectionContext(this), confirmedCode = false, check = () => {}, expectedId) {
    return saveNoteMermaidPreference(this, path, mode, expected, confirmedCode, check, expectedId);
  }

  confirm(title, summary, button, renderOptions) {
    return new Promise(resolve => new Confirmation(this.app, title, summary, button, this.t("Cancel"), resolve, renderOptions).open());
  }

  testSetup(draft, check, options = {}) {
    return this.exclusive(() => verifySetup(this.app, draft,
      (config, token, guard) => new ConfluenceCloud(config, token, requestUrl, { readOnly: true, check: guard, activity: options.onActivity }), check));
  }

  saveSetup(draft, verified, baseline, check) {
    return this.exclusive(async () => {
      assertFreshConnectionWrite(this);
      const profile = activePathProfile(this);
      assertNoLocalPathJob(profile);
      if (pendingFolderImports(profile) || profile?.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
      if (draft.source !== this.data.settings.source && ownedSetupSource(this, draft)) throw new SyncError('Use Move or reconnect PC folder to change an owned source.');
      checkConnectionScopes(this.data, { ...this.data.settings, ...draft });
      const result = await commitSetup(this, draft, verified, baseline, async (...args)=>{assertFreshConnectionWrite(this);await check?.(...args);assertFreshConnectionWrite(this);});
      this.connectionEpoch = (this.connectionEpoch ?? 0) + 1;
      return result;
    });
  }

  async exclusive(task, options = {}) {
    const context = connectionContext(this);
    if (this.persistenceHold) await freshReconcile(this);
    if (this.unloaded) throw new Error("The plugin is disabled. Reopen it before continuing.");
    if (this.configurationSaving) throw new SyncError("Wait until connection settings finish saving.");
    if (this.running) throw new Error("A Confluence command is already running in this vault.");
    if(options.fresh)this.freshSavingScopes=(this.freshSavingScopes??0)+1;
    try {
      if(options.fresh){
        await this.saving.catch(()=>{});
        assertConnection(this,context);
        if(this.running)throw new Error("A Confluence command is already running in this vault.");
        await freshValidateBase(this);
      }
      // A reset snapshots the actual tree. Pending cleanup and fresh downloads
      // lock the old mappings, so leave their queued events for commit/restore.
      const renamesLocked = () => options.rebuild && (cleanupPending(this.data) || freshPending(this.data));
      if (!renamesLocked()) await this.applyRenames();
      assertConnection(this, context);
      if (this.running) throw new Error("A Confluence command is already running in this vault.");
      this.running = true;
      try {
        await this.saving.catch(async error => { if (this.data.freshPersistence || options.fresh) { await freshReconcile(this); return; } return this.persist(); });
        freshAssertReady(this);
        assertConnection(this, context);
        return await task();
      } finally {
        try { if(!this.persistenceHold && !renamesLocked())await this.applyRenames(); } finally { this.running = false; }
      }
    } finally {if(options.fresh)this.freshSavingScopes--;}
  }

  withConnection(task, options = {}) {
    if (!connectionReadiness(this).ready) return Promise.reject(new SyncError("Connect Confluence before reviewing documents."));
    const reset = options.rebuild === true && options.fresh === true && options.readOnly === true && options.ephemeralProfile === true;
    return this.exclusive(async () => {
      if (!connectionReadiness(this).ready) throw new SyncError("Connect Confluence before reviewing documents.");
      if (this.data.folderRebuild && !reset) throw new SyncError(REBUILD_PENDING);
      if (freshPending(this.data) && (!options.fresh || options.latestCleanup)) throw new SyncError(FRESH_PENDING);
      const config = validatedConfig({ ...this.data.settings, language: this.language });
      const key = publicationTarget(config);
      if (!options.localCleanup && cleanupPending(this.data) &&
          (!reset || cleanupPending({profiles:freshOwnerProfiles(this.data.profiles,key)}))) throw new SyncError(CLEANUP_PENDING);
      checkConnectionScopes(this.data, config);
      const context = connectionContext(this);
      config.connectionContext = context;
      config.connectionId = this.data.activeConnectionId;
      const teamRules=readTeamRules(this);
      if (teamRules.length) config.folderRules=structuredClone(teamRules);
      config.checkPreparation = () => {
        assertConnection(this, context);
        if (this.unloaded) {
          const error = new Error("The operation was cancelled. Completed changes are preserved.");
          error.name = "AbortError";
          throw error;
        }
      };
      const token = this.app.secretStorage.getSecret(config.secretId);
      const access = accessSession(this);
      if (!token) throw new Error("Choose a valid token in the plugin settings.");
      const titleOnly = usesCurrentFolderTitles(this.data.profiles[key]);
      const client = new ConfluenceCloud(config, token, requestUrl, {
        readOnly: options.readOnly === true || config.downloadOnly === true || (titleOnly && options.reviewedUpload !== true),
        readOnlyReason: titleOnly ? TITLE_ONLY_WARNING : undefined,
        requests: this.requestQueue ??= new RequestQueue(),
        activity: options.onActivity,
        evidence: (operation, status, details) => observeAccess(this, access, operation, status, details),
        check: () => {
          options.check?.();
          assertConnection(this, context);
          if (this.app.secretStorage.getSecret(config.secretId) !== token) { accessSession(this); throw new SyncError(CONNECTION_STALE); }
          if (this.unloaded) {
            const error = new Error("The operation was cancelled. Completed changes are preserved.");
            error.name = "AbortError";
            throw error;
          }
        },
        onWait: milliseconds => {
          options.onActivity?.({ type: "retry", milliseconds });
          new Notice(this.t("Confluence is busy. Waiting {seconds} seconds before retrying a read.", { seconds: Math.ceil(milliseconds / 1000) }), 5000);
        },
      });
      if (this.reviewTextContext !== context) { localSyntaxCaches.delete(this.app);this.reviewTextCache?.clear(); this.reviewTextCache = new ReviewTextCache(); this.reviewTextContext = context; }
      client.reviewTextCache = this.reviewTextCache;
      const checkLocalPathWrite = () => {
        options.check?.(); config.checkPreparation();
        if (pathSettingsProof({ ...validatedConfig({ ...this.data.settings, language: this.language }), connectionId: config.connectionId }) !== pathSettingsProof(config) || this.app.secretStorage.getSecret(config.secretId) !== token) throw new SyncError(CONNECTION_STALE);
      };
      const folder = await client.connect();
      const profile = this.data.profiles[key] ?? { folders: {}, pages: {}, imports: {} };
      const remotePeers = Object.entries(this.data.profiles).filter(([peer, candidate]) => peer !== key &&
        mappingProfileKey(peer)?.[0] === config.origin && (candidate.pageOrder || candidate.syncRecovery || candidate.remoteTrash || candidate.remoteLinkReleasePending));
      const pendingIds = candidate => [...(candidate.syncRecovery?.plan?.rows ?? candidate.syncRecovery?.rows ?? candidate.remoteTrash?.rows ?? candidate.remoteLinkReleasePending?.entries ?? []).flatMap(row => [row.id, row.oldId, row.entry?.id].filter(Boolean).map(String)), ...(candidate.pageOrder?.parents ?? []).flatMap(parent => [parent.plan.parent.id, ...parent.plan.trail.map(item => item.id), ...parent.plan.notes.map(item => item.id)])];
      config.pendingRemoteItem = id => remotePeers.some(([, candidate]) => pendingIds(candidate).includes(String(id)));
      if (remotePeers.some(([peer, candidate]) => mappingProfileKey(peer)?.[1] === config.folderId || pendingIds(candidate).includes(config.folderId))) {
        throw new SyncError('Another saved connection has an interrupted operation for this Confluence target. Return to that connection and check its saved result.');
      }
      if (!options.ephemeralProfile) this.data.profiles[key] = profile;
      config.verifyRemoteTrashPersistence = async job => {
        await this.saving;
        const stored = await this.loadData();
        if (JSON.stringify(stored?.profiles?.[key]?.remoteTrash ?? null) !== JSON.stringify(job ?? null)) {
          throw new SyncError('The Confluence cleanup record could not be verified. No further delete was started.');
        }
        checkLocalPathWrite();
      };
      config.verifyRemoteLinkPersistence = async expected => {
        await this.saving;
        const stored = await this.loadData();
        if (JSON.stringify(stored?.profiles?.[key]) !== JSON.stringify(expected)) {
          throw new SyncError('The local link release record could not be verified. Check the pending release before publishing.');
        }
        checkLocalPathWrite();
      };
      config.verifySyncRecoveryPersistence = async expected => {
        await this.saving;
        const stored = await this.loadData();
        if (JSON.stringify(stored?.profiles?.[key]) !== JSON.stringify(expected)) throw new SyncError('The connection recovery record could not be verified. Check the saved recovery before continuing.');
        checkLocalPathWrite();
      };
      config.verifyPageOrderPersistence = async expected => {
        await this.saving;
        const stored = await this.loadData();
        if (JSON.stringify(stored?.profiles?.[key]) !== JSON.stringify(expected)) throw new SyncError('The page order record could not be verified. Check the saved result before continuing.');
        checkLocalPathWrite();
      };
      if (!reset) {
        if (profile.pageOrder && !options.pageOrder) throw new SyncError(PAGE_ORDER_PENDING);
        if (profile.syncRecovery && !options.syncRecovery) throw new SyncError('Continue the saved connection and location changes before syncing or editing this connection.');
        if (profile.remoteLinkReleasePending && !options.remoteItems) throw new SyncError('Check the pending local link release before syncing or changing this connection.');
        if (profile.remoteTrash && !options.remoteItems) throw new SyncError('Check interrupted Confluence cleanup before syncing or changing this connection.');
      }
      config.checkLocalPathWrite = () => { checkLocalPathWrite(); if (!options.ephemeralProfile && this.data.profiles[key] !== profile) throw new SyncError(CONNECTION_STALE); };
      if(options.localCleanup || options.latestCleanup && options.readOnly)config.prepareCleanupPersistence=()=>{config.checkLocalPathWrite();if(!options.fresh||!this.freshBaseConfirmed||!this.freshSavingScopes)throw new SyncError(FRESH_HOLD);this.data.freshPersistence=1;};
      config.workingOwners = id => mappingOwners(this.data.profiles, config, id);
      // Projected clients replace workingOwners and therefore cannot inherit this snapshot.
      config.workingOwners.reviewSnapshot = () => reviewMappingOwners(() => this.data.profiles, config);
      config.folderOwners = id => mappedFolderOwners(this.data.profiles,config,id);
      config.localPathOwners = (path, kind) => physicalPathOwners(this.data.profiles, path, kind);
      config.localPathConnections = path => Object.entries(this.data.connections ?? {}).filter(([id, entry]) => id !== config.connectionId && [entry.settings.source, entry.settings.inbox].some(value => {
        try { const root = syncPathFold(vaultPath(value)), candidate = syncPathFold(path); return pathIn(candidate, root) || pathIn(root, candidate); } catch { return false; }
      })).map(([id, entry]) => ({ id, name: entry.name }));
      config.folderNameOwner = id => folderNameOwnerFor(this.data.profiles, config, id);
      config.expectedPathRename = (from, to, ticket) => {
        const job = profile.localPathOperation;
        if (!job || job.ticket !== ticket) throw new SyncError(LOCAL_PATH_STALE);
        const paths = job.kind === 'root' ? (job.plan.manifest ?? []).map(item => from + item.path) : [from];
        this.expectedPathRenames.push(...paths.map(path => ({ from: path, to: to + path.slice(from.length), ticket })));
      };
      config.finishPathRename = ticket => { this.expectedPathRenames = this.expectedPathRenames.filter(event => event.ticket !== ticket); };
      config.expectedSyncRename = (from, to, ticket) => {
        const job = profile.syncRecovery;
        if (!job || (job.ticket ?? job.id) !== ticket) throw new SyncError('The saved connection recovery changed. Review it again.');
        this.expectedPathRenames.push({ from, to, ticket });
      };
      config.finishSyncRename = ticket => { this.expectedPathRenames = this.expectedPathRenames.filter(event => event.ticket !== ticket); };
      if (profile.folderNameOperation && !options.folderNames && (!options.fresh || options.latestCleanup)) throw new SyncError(FOLDER_NAMES_PENDING);
      if (profile.localPathOperation && !options.localPaths && (!options.fresh || options.latestCleanup)) throw new SyncError(LOCAL_PATH_PENDING);
      config.exclusionMappedPaths = id => Object.entries(profile.pages).filter(([key, entry]) =>
        key.startsWith("file:" + config.source + "/") && String(entry.id) === String(id)).map(([key]) => key.slice(5));
      if (profile.movedTo && !options.management) throw new Error("This source profile was migrated. Use its destination source or migrate it back.");
      return task({ client, folder, config, profile, save: () => this.persist() });
    }, {fresh:Boolean(options.fresh),rebuild:reset});
  }

  async previewFreshFolder(destination, options = {}) {
    options.check?.();
    if (freshSameSourceDestination(this, destination)) return Promise.resolve({ sameSource: true, destination: this.data.settings.source, context: connectionContext(this) });
    return this.withConnection(({client}) => { client.reviewProgress=options.onProgress; return prepareFreshFolder(this,client,destination); }, {...options,fresh:true,ephemeralProfile:true});
  }

  async downloadFreshFolder(preview, acknowledge, options = {}) {
    let result = await this.withConnection(({client}) => { client.reviewProgress=options.onProgress; return preview ? startFreshFolder(this,client,preview,acknowledge,options.check) : resumeFreshFolder(this,client,options.check); }, {...options,fresh:true,ephemeralProfile:true});
    if (result?.handoff) { options.onHandoff?.(); result=await this.downloadFreshFolder(null,false,options); }
    return result;
  }

  endFreshFolder() { return this.exclusive(() => finishFreshFolder(this,this.data.freshFolderImport?.phase === "prepared" ? "cancelled" : "finished-partial")); }

  async recordOperation(action, task, bookmark) {
    if (this.explorerHints?.owner===this) reviewExplorer(this,[]);
    if (this.syncSummary?.context===connectionContext(this)) {
      this.syncSummary=null;
      updateSyncTaskStatus(this);
    }
    const item = { id: crypto.randomUUID(), time: new Date().toISOString(), action, status: "Running",
      connectionId: this.data.activeConnectionId ?? "default" };
    if (bookmark) {
      bookmark.scope=await bookmarkScope(this);
      for (const prior of this.data.history) if (prior.connectionId===item.connectionId) delete prior.reviewBookmark;
      item.reviewBookmark=bookmark;
    }
    this.data.history.push(item);
    this.data.history = this.data.history.slice(-100);
    await this.persist();
    try {
      const result = await task();
      item.status = "Succeeded";
      delete item.reviewBookmark;
      if (typeof result === "number") item.count = result;
      if (Array.isArray(result?.remoteBackupPaths)) item.remoteBackupPaths = result.remoteBackupPaths.slice(-500);
      if (result && typeof result.trashed === 'number' && typeof result.published !== 'number') {
        item.trashed = result.trashed; item.cleanupRemaining = result.remaining?.length ?? 0;
        if (item.cleanupRemaining) item.status = 'Partial cleanup';
      }
      if (result && typeof result.updated === 'number') {
        item.count = result.updated; item.recoveryRemaining = result.remaining?.length ?? 0;
        if (item.recoveryRemaining || result.verified === false) item.status = 'Partial connection recovery';
        if (Array.isArray(result.backupPaths)) item.remoteBackupPaths = result.backupPaths;
      }
      if (result && typeof result.published === "number") { item.count = result.published; item.remoteBackupPaths = result.backupPaths.slice(-500); item.trashed = result.trashed; item.cleanupRemaining = result.remaining.length; if (result.remaining.length) item.status = "Partial cleanup"; if (result.publicationError) { item.status = "Partial publication"; item.error = result.publicationError; item.publicationRemaining = result.publicationRemaining.length; } }
      return result;
    } catch (error) {
      item.status = error?.name === "AbortError" ? "Cancelled" : "Failed";
      item.error = localizedError(error, this.language).slice(0, 600);
      throw error;
    } finally {
      item.finished = new Date().toISOString();
      if (!this.unloaded) await this.persist();
    }
  }

  operation(action, task, options) {
    return this.withConnection(context => this.recordOperation(action, () => task(context), options?.reviewBookmark), options);
  }

  async recordBackup(receipt) {
    this.data.backups.push(receipt);
    this.data.backups = retainedRestoreCopies(this.data.backups);
    await this.persist();
  }

  preparePublication(options = {}) {
    return this.withConnection(async ({ client, profile }) => {
      const previous = client.reviewProgress; client.reviewProgress = options.onProgress;
      try {
        const tree = await preparedNotes(this.app, client.config, () => client.check?.(), undefined, profile, undefined, options.onProgress);
        return await publicationReview(this.app, client, profile, tree, await client.catalog());
      } finally { client.reviewProgress = previous; }
    }, options);
  }

  previewSyncExclusions(text, expected = connectionContext(this), check = () => {}, options = {}) {
    return this.withConnection(async ({client, profile}) => {
      assertConnection(this, expected); check();
      const previous = client.check;
      client.check = async () => { await previous?.(); assertConnection(this, expected); check(); };
      try {
        const config = { ...client.config, excludedPaths: canonicalSyncExclusions(text) };
        const trails = pageTrails(await client.catalog(), config.folderId);
        await client.check();
        return [...trails].filter(([id, trail]) => remoteSyncExcluded(config, id, trail, profile)).map(([id, trail]) =>
          ({id, path: trail.map(item => item.title).join(" / ")}));
      } finally { client.check = previous; }
    }, { ...options, ephemeralProfile: true });
  }

  preparePublicationPreview(review, path, check, options = {}) {
    return this.withConnection(({ client, profile }) => preparePublicationPreview(this.app, client, profile, review, path, check), options);
  }

  async run(action) {
    if (!requireConnectionEntry(this)) return;
    if (action === 'publish') {
      const context=connectionContext(this);
      const panel=await openSyncChanges(this);
      if (panel && context===connectionContext(this)) await panel.reviewUploads();
      return;
    }
    const progress = new Notice(this.t("Connecting to Confluence…"), 0);
    try {
      await this.operation(action === "preview" ? "Preview changes" :
        action === "import" ? "Import new pages" : "Test connection", async ({ client, folder, config, profile, save }) => {
        if (action === "connect") {
          new Notice(this.t("Connected to Confluence folder {title} ({id}).", { title: folder.title, id: config.folderId }));
          return;
        }
        const catalog = await client.catalog();
        const result = await incoming(this.app, client, catalog, profile, save, action === "import");
        await this.app.workspace.getLeaf("tab").openFile(result.file);
        new Notice(result.summary);
      }, { readOnly: action === "connect" });
    } catch (error) {
      const message = localizedError(error, this.language);
      new Notice("Confluence Folder Sync: " + message, 12000);
    } finally {
      progress.hide();
    }
  }
}

module.exports = ConfluenceFolderSync;

