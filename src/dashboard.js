function versionCaption(entry,t) {
  return ['v'+entry.number,teamAuthor(entry)||t('Editor unavailable'),reviewVersionTime(entry)].filter(Boolean).join(' · ');
}

function openNoteTimeline(modal,row) {
  if (!modal.opened || modal.busy || !/^\d+$/.test(row.id) || row.kind==='folder') return;
  try {
    activateRemoteConnection(modal.plugin,modal);
    const dialog=new SyncDashboard(modal.plugin,{versionsOnly:true});
    dialog.historyPage=String(row.id);
    dialog.pageId=dialog.historyPage;
    dialog.open();
    return dialog.loadVersions();
  } catch(error) {new Notice(localizedError(error,modal.plugin.language));}
}

class SyncDashboard extends ConnectionScopedModal {
  constructor(plugin, {versionsOnly=false}={}) {
    super(plugin);
    this.versionsOnly = versionsOnly;
    this.plugin = plugin; resetContentBackupChoice(this);
    this.t = (message, values) => plugin.t(message, values);
    this.pages = [];
    this.versions = [];
    this.status = "";
  }

  onOpen() {
    resetContentBackupChoice(this); this.opened = true;
    this.contentEl.addClass("cfs-dashboard");
    this.render();
    this.contentEl.querySelector(".mod-cta")?.focus();
  }

  onClose() {
    this.opened = false;
    stopReviewProgress(this);
    this.contentEl.empty();
  }

  connectionChanged() {
    if (!this.opened) return;
    this.connectionContext=connectionContext(this.plugin);
    // A page or diff selected in one space must never follow a switch.
    if (this.historyPage) { this.close(); return; }
    this.pages=[]; this.versions=[]; this.pageId=''; this.filter=''; this.status='';
    this.before=this.after=this.difference=this.review=this.backup=null;
    this.pageDropdown=this.applyButton=null;
    this.changeSelection=new Set();
    this.advancedOpen=false;
    resetContentBackupChoice(this);
    this.render();
  }

  render() {
    const { contentEl, t } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: this.versionsOnly ? t("Page versions and snapshots") : "Confluence Folder Sync" });
    const action = callback => () => {
      try { this.checkConnection(); return callback(); }
      catch (error) { this.status = localizedError(error, this.plugin.language); if (this.opened) this.render(); }
    };
    const ready = connectionReadiness(this.plugin).ready;
    const button = (label, callback, disabled = false) => component =>
      component.setButtonText(t(label)).setDisabled(this.busy || disabled).onClick(action(callback));
    if (this.versionsOnly) {
      if (this.status) contentEl.createEl('p',{text:this.status,attr:{role:'status'}});
      mountReviewProgress(this,contentEl);
      if (!ready || this.connectionContext!==connectionContext(this.plugin)) {
        contentEl.createEl('p',{text:t(CONNECTION_STALE)}); return;
      }
      if (this.historyPage) {
        if (!this.versions.length) new Setting(contentEl).addButton(button('Load versions',()=>this.loadVersions()));
        return this.renderTimeline(contentEl,button);
      }
      return this.renderVersions(contentEl,button);
    }
    renderConnectionSelector(contentEl, this.plugin, () => this.connectionChanged(), () => this.checkConnection(), () => this.busy);
    const profile=activePathProfile(this.plugin),pendingNames=Boolean(profile?.folderNameOperation),pendingPaths=Boolean(profile?.localPathOperation),pendingReload=Boolean(profile?.reconnect);
    const renderReload=container=>new Setting(container).setName(t('Reload from Confluence')).setDesc(t('Use after deleting local copies or when the remote folder was rebuilt.')).addButton(button=>button.setButtonText(t(pendingReload?'Continue folder reload':'Review reload')).setDisabled(this.busy||pendingNames||freshActive(this.plugin)).onClick(action(()=>{this.close();new ReloadConfluenceModal(this.plugin).open();})));
    if(pendingNames){renderFolderNameEntry(contentEl,this.plugin,this.busy,()=>{this.checkConnection();this.close();});contentEl.createEl('p',{cls:'cfs-field-hint',text:t(FOLDER_NAMES_PENDING)});}
    if (this.plugin.data.folderRebuild) {
      renderFreshFolderEntry(contentEl, this.plugin, this.busy, () => this.close()); return;
    }
    const pendingRemote=Boolean(profile?.remoteTrash || profile?.remoteLinkReleasePending);
    const openRemote=()=>{this.checkConnection();this.close();};
    if (ready && pendingRemote) renderRemoteItemsEntry(contentEl,this.plugin,this.busy,openRemote);
    if (ready) {
      const openReview=target=>action(()=>{
        if (!requireConnectionEntry(this.plugin,this)) return;
        this.close(); void openSyncChanges(this.plugin,{target});
      });
      const sync=new Setting(contentEl).setName(t(this.plugin.data.settings.downloadOnly ? "Download only" : "Working folder sync"))
        .setDesc(t("Working folder: {path}", { path: this.plugin.data.settings.source }))
        .addButton(button => button.setButtonText(t("Open working-folder sync")).setCta().setDisabled(this.busy).onClick(openReview()));
      if (hasSyncChangesWorkspace(this.plugin)) sync.addButton(button=>button.setButtonText(t('Open in separate window'))
        .setDisabled(this.busy).onClick(openReview('window')));
      if(freshActive(this.plugin))renderFreshFolderEntry(contentEl,this.plugin,this.busy,()=>{this.checkConnection();this.close();});
      if(pendingReload)renderReload(contentEl);
    } else renderConnectFirst(contentEl, this.plugin, action(() => { this.close(); openConnectionSetup(this.plugin); }));
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status", "aria-live": "polite" } });
    mountReviewProgress(this, contentEl);
    if (this.plugin.automaticStatus) contentEl.createEl("p", { text: this.plugin.automaticStatus });
    if(profile?.localFolderCleanup)renderLocalFolderCleanupEntry(contentEl,this.plugin,this.busy,()=>{this.checkConnection();this.close();});
    if(pendingPaths)renderLocalPathEntries(contentEl, this.plugin, this.busy, () => { this.checkConnection(); this.close(); });
    const advanced = contentEl.createEl("details", { cls: "cfs-advanced" });
    advanced.open = Boolean(this.advancedOpen);
    advanced.addEventListener("toggle", () => { if (contentEl.contains(advanced)) this.advancedOpen = advanced.open; });
    advanced.createEl("summary", { text: t("Advanced tools") });
    const toolsEl = advanced.createDiv();
    if (ready) new Setting(toolsEl).setName(t("Connection setup and diagnostics"))
      .addButton(button("Open setup wizard",()=>{this.close();openConnectionSetup(this.plugin);}));
    if (ready && !pendingRemote && !this.plugin.data.settings.downloadOnly)
      renderRemoteItemsEntry(toolsEl,this.plugin,this.busy,openRemote);
    new Setting(toolsEl).setName(t("Activity and backups"))
      .addButton(button("Open history", () => { this.close(); new HistoryModal(this.plugin).open(); }));
    if(ready)renderSyncRecoveryTools(this,toolsEl,{pendingReload,pendingPaths,pendingNames,pendingFresh:freshActive(this.plugin)});
    new Setting(toolsEl).setName(t("Connections and recovery"))
      .addButton(button("Manage connections", () => { this.close(); new MappingModal(this.plugin).open(); }));
    if (ready && !pendingNames) {
      if (!this.plugin.data.settings.downloadOnly) new Setting(toolsEl).setName(t("Apply local folder structure")).setDesc(t("Move linked pages and review old empty folders.")).addButton(button("Review folder structure", () => { if (!requireConnectionEntry(this.plugin, this)) return; this.close(); new StructureModal(this.plugin).open(); }));
      this.renderVersions(toolsEl,button);
    }
  }

  renderVersions(toolsEl,button) {
    const {t}=this;
    new Setting(toolsEl).setName(t("Backup copies"))
      .setDesc(t("Copy destination: {path}/Snapshots", { path: this.plugin.data.settings.inbox }))
      .addButton(button("Download snapshot", () => this.saveSnapshot()))
      .addButton(button("Download text-only snapshot", () => this.saveSnapshot(undefined, "text-only")));
    toolsEl.createEl("p", { cls: "cfs-field-hint", text: t("Backup copies do not update working notes or page links.") });
    renderHelp(toolsEl, t, "Attachments and formatting", [
      "Use working-folder sync to download editable notes. Snapshots keep separate copies; including attachments saves files locally, while body and links only keeps source links.",
      "If attachment downloads are restricted, use body and links only.",
    ]);
    new Setting(toolsEl).setName(t("Page versions"))
      .addButton(button("Load pages", () => this.loadPages()));
    if (!this.pages.length) return;
    const selectPage = new Setting(toolsEl).setName(t("Confluence page"));
    selectPage.addDropdown(dropdown => {
      this.pageDropdown = dropdown;
      dropdown.selectEl.setAttribute("aria-label", t("Confluence page"));
      dropdown.setDisabled(this.busy);
      this.filterPages(this.filter ?? "");
      dropdown.onChange(value => {
        this.pageId = value;
        this.versions = [];
        this.difference = null;
        this.review = null; resetContentBackupChoice(this);
        this.backup = null;
        this.render();
      });
    });
    new Setting(toolsEl).setName(t("Filter pages"))
      .addText(input => input.setValue(this.filter ?? "").setPlaceholder(t("Title or folder"))
        .setDisabled(this.busy).onChange(value => this.filterPages(value)));
    new Setting(toolsEl).setName(t("Selected page"))
      .setDesc(t("Copy destination: {path}/Snapshots", { path: this.plugin.data.settings.inbox }))
      .addButton(button("Load versions", () => this.loadVersions(), !this.pageId))
      .addButton(button("Review local application", () => this.loadReview(), !this.pageId))
      .addButton(button("Download latest copy", () => this.saveSnapshot(this.pageId), !this.pageId))
      .addButton(button("Download text-only copy", () => this.saveSnapshot(this.pageId, "text-only"), !this.pageId));
    if (!this.plugin.data.settings.downloadOnly) new Setting(toolsEl).setName(t("Conflict resolution"))
      .addButton(button("Resolve text conflict", () => this.resolveConflict(), !this.pageId));
    this.renderTimeline(toolsEl,button);
  }

  renderTimeline(toolsEl,button) {
    const {t}=this;
    if (this.versions.length > 1) {
      const version = (field, name) => dropdown => {
        dropdown.setDisabled(this.busy);
        dropdown.selectEl.setAttribute("aria-label", name);
        for (const entry of this.versions) {
          dropdown.addOption(String(entry.number),versionCaption(entry,t));
        }
        dropdown.setValue(String(this[field])).onChange(value => { this[field] = Number(value); });
      };
      new Setting(toolsEl).setName(t("Compare versions"))
        .addDropdown(version("before", t("Base version")))
        .addDropdown(version("after", t("Comparison version")))
        .addButton(button("Compare", () => this.compareVersions()));
    }
    if (this.difference) {
      toolsEl.createEl("h3", { text: this.difference.title });
      this.renderDiff(toolsEl, this.difference.text.split("\n"), t("Version differences"));
    }
    if (this.versions.length) {
      const list=toolsEl.createDiv({cls:'cfs-version-list'});
      teamPagedList(list,this.versions,t,(host,entry)=>{
        const item=host.createDiv({cls:'cfs-team-rule'});
        item.createSpan({text:versionCaption(entry,t)});
        const previous=this.previousVersions.get(entry.number);
        if (previous) resolutionButton(item,t('Compare with v{version}',{version:previous}),()=>{
          if (!this.opened || this.busy || !list.contains(item) || this.connectionContext!==connectionContext(this.plugin)) return;
          this.before=previous; this.after=entry.number;
          return this.compareVersions();
        }).disabled=Boolean(this.busy);
      });
    }
    if (this.review?.hunks.length) {
      const { path, baseVersion, version, hunks } = this.review;
      toolsEl.createEl("h3", { text: t("Apply selected changes to {path}", { path }) });
      toolsEl.createEl("p", { text: "Confluence v" + baseVersion + " → v" + version });
      for (const [index, hunk] of hunks.entries()) {
        const label = t("Change {number}", { number: index + 1 });
        new Setting(toolsEl).setName(label).setDesc(hunk.at === null ?
          t("The local context is missing or ambiguous.") : t("Local line {number}", { number: hunk.at + 1 }))
          .addToggle(toggle => toggle.setDisabled(this.busy || hunk.at === null)
            .setValue(this.changeSelection.has(index)).onChange(enabled => {
              if (enabled) this.changeSelection.add(index);
              else this.changeSelection.delete(index);
              this.applyButton?.setDisabled(this.changeSelection.size === 0);
            }));
        this.renderDiff(toolsEl, [
          ...hunk.remove.map(line => "-" + line), ...hunk.insert.map(line => "+" + line),
        ], label);
      }
      renderContentBackupChoice(this, toolsEl);
      new Setting(toolsEl).addButton(component => {
        this.applyButton = component;
        button("Apply selected changes", () => this.applyReview(), !this.changeSelection.size)(component);
      });
    }
    if (this.backup) {
      new Setting(toolsEl).setName(t("Backup saved"))
        .addButton(button("Open backup", async () => {
          const file = this.app.vault.getFileByPath(this.backup);
          if (file) await this.app.workspace.getLeaf("tab").openFile(file);
          this.close();
        }));
    }
  }

  renderDiff(parent, lines, label) {
    const diff = parent.createEl("pre", { cls: "cfs-diff", attr: { tabindex: "0", "aria-label": label } });
    for (const line of lines) {
      const cls = line.startsWith("+") ? "cfs-added" : line.startsWith("-") ? "cfs-removed" : "";
      diff.createSpan({ text: line + "\n", cls });
    }
  }

  filterPages(text) {
    this.filter = text;
    const term = normalized(text.trim()).toLowerCase();
    const dropdown = this.pageDropdown;
    dropdown.selectEl.replaceChildren();
    dropdown.addOption("", this.t("Choose a page"));
    for (const page of this.pages) {
      if (normalized(page.label).toLowerCase().includes(term) || page.id === this.pageId) {
        dropdown.addOption(page.id, page.label);
      }
    }
    dropdown.setValue(this.pageId ?? "");
  }

  async perform(message, task) {
    if (this.busy || !this.opened) return;
    this.busy = true;
    this.status = this.t(message);
    startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this);
      if (this.historyPage) {
        const check=()=>{this.checkConnection();if(!this.opened)throw new SyncError(CONNECTION_STALE);};
        await this.plugin.withConnection(modalProgressTask(this,task),modalProgressOptions(this,{readOnly:true,ephemeralProfile:true,check}));
      } else await this.plugin.operation(message, modalProgressTask(this, task), modalProgressOptions(this));
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }

  loadPages() {
    return this.perform("Loading Confluence pages…", async ({ client, folder }) => {
      const remote = await remotePages(client, await client.catalog());
      this.pages = Array.from(remote.trails, ([id, trail]) => ({
        id, label: trail.map(node => node.title).join(" / "),
      })).sort((a, b) => a.label.localeCompare(b.label));
      if (!remote.pages.has(this.pageId)) {
        this.pageId = "";
        this.versions = [];
        this.difference = null;
        this.review = null; resetContentBackupChoice(this);
      }
      this.status = this.t("{folder} · {count} pages", { folder: folder.title, count: this.pages.length });
    });
  }

  selected(message, task) {
    const id = this.pageId;
    return this.perform(message, async ({ client, profile }) => {
      const catalog=await client.catalog();
      const trail=this.historyPage && pageTrails(catalog,client.config.folderId).get(id);
      const remote=await remotePages(client,this.historyPage ?
        new Map((trail??[]).map(item=>[String(item.id),item])) : catalog,profile);
      if (remote.nameErrors.has(id)) throw remote.nameErrors.get(id);
      const page = remote.pages.get(id);
      if (!page) throw new Error("The selected page is no longer in this Confluence folder.");
      await task(client, page, profile);
    });
  }

  loadVersions() {
    return this.selected("Loading page versions…", async (client, page) => {
      const current = page.version;
      const versions = new Map([[current.number, current]]);
      for (const entry of await client.pageVersions(page.id)) {
        if (Number.isSafeInteger(entry.number) && entry.number > 0) versions.set(entry.number, {...versions.get(entry.number),...entry});
      }
      this.versions = Array.from(versions.values()).sort((a, b) => b.number - a.number);
      this.previousVersions=new Map(this.versions.map((entry,index)=>[entry.number,this.versions[index+1]?.number]));
      this.after = this.versions[0].number;
      this.before = this.versions[1]?.number;
      this.difference = null;
      this.status = this.t("{title} · {count} available versions", { title: page.title, count: this.versions.length });
    });
  }

  compareVersions() {
    const before = this.before;
    const after = this.after;
    return this.selected("Comparing page versions…", async (client, page) => {
      if (before === after) throw new Error("Choose two different versions.");
      const url = client.pageUrl(page.id);
      const [oldBody, newBody] = await mapConcurrent([before, after], version => checkedBody(client, page, version));
      const diff = diffLines(await fromStorage(oldBody, url), await fromStorage(newBody, url));
      this.difference = { title: page.title + " · v" + before + " → v" + after,
        text: diff || this.t("No converted Markdown body difference.") };
      this.status = this.t("Version comparison complete.");
    });
  }

  loadReview() {
    return this.selected("Finding changes that match the local note…", async (client, page, profile) => {
      resetContentBackupChoice(this); this.review = null;
      this.backup = null;
      this.review = await prepareLocalReview(this.app, client, profile, page);
      this.changeSelection = new Set();
      const total = this.review.hunks.length;
      const available = this.review.hunks.filter(hunk => hunk.at !== null).length;
      this.status = total ? this.t("{available} of {total} changes match the local note.", { available, total }) :
        this.t("No incoming body changes.");
    });
  }

  resolveConflict() {
    return this.selected("Loading conflict versions…", async (client, page, profile) => {
      const review = await prepareConflict(this.app, client, profile, page);
      if (!this.opened) return;
      this.close();
      new ConflictModal(this.plugin, review).open();
    });
  }

  applyReview() {
    const review = this.review;
    const selection = Array.from(this.changeSelection);
    return this.selected("Checking the selected changes…", async (client, page, profile) => {
      if (!this.opened) return;
      const policy = reviewedContentBackup(this);
      const approved = await this.plugin.confirm(this.t("Apply selected changes"),
        this.t("Apply {count} changes to {path}?", { count: selection.length, path: review.path }) + "\n" + contentBackupConfirmation(this, policy),
        this.t("Apply changes"));
      if (!approved || !this.opened) {
        this.status = this.t("Application cancelled.");
        return;
      }
      const result = await applyLocalReview(this.app, client, profile, page, review, selection,
        receipt => this.plugin.recordBackup(receipt), policy);
      this.review = null;
      this.changeSelection = new Set();
      this.backup = result.backup; resetContentBackupChoice(this);
      this.status = this.t("{count} changes applied to the local note.", { count: result.count });
    });
  }

  saveSnapshot(id, mode = "full") {
    return this.perform(mode === "text-only" ? "Preparing a text-only Confluence snapshot…" : "Preparing the current Confluence snapshot…", async ({ client, folder }) => {
      const remote = await remotePages(client, await client.catalog());
      if (!this.opened) return;
      if (!id) {
        if (!remote.pages.size) throw new Error("The selected folder contains no pages.");
        const approved = await this.plugin.confirm(
          this.t(mode === "text-only" ? "Download text-only snapshot" : "Download Confluence snapshot"),
          this.t(mode === "text-only" ? "Save {count} pages from {folder} as text-only copies under {inbox}? Images and attachment files will not be downloaded; existing notes and page links are retained." :
            "Save the current versions of {count} pages from {folder} in a new snapshot under {inbox}?",
            { count: remote.pages.size, folder: folder.title, inbox: client.config.inbox }),
          this.t(mode === "text-only" ? "Download text-only snapshot" : "Download snapshot"),
        );
        if (!approved || !this.opened) {
          this.status = this.t("Snapshot cancelled.");
          return;
        }
      }
      const result = await downloadSnapshot(this.app.vault, client, remote, id, mode, () => {
        this.checkConnection();
        if (!this.opened) {
          const error = new Error(this.t("Snapshot cancelled."));
          error.name = "AbortError";
          throw error;
        }
      });
      if (!this.opened) return;
      this.checkConnection();
      this.status = result.summary;
      await this.app.workspace.getLeaf("tab").openFile(result.file);
      if (this.opened) this.close();
      new Notice(result.summary);
    });
  }
}

