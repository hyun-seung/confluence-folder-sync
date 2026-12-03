// Exclusion selection reads source names only; note contents are never needed.
function exclusionSourceEntries(app, source) {
  const root = app.vault.getFolderByPath(source);
  if (!root) return [];
  const result = [], stack = [root], seen = new Set([source]);
  while (stack.length) {
    const folder = stack.pop();
    if (folder.path !== source && !folder.path.startsWith(source + "/")) throw new Error("The source folder hierarchy changed. Reload the review.");
    for (const item of folder.children ?? []) {
      if (typeof item?.path !== "string" || parentPath(item.path) !== folder.path || seen.has(item.path)) throw new Error("The source folder hierarchy changed. Reload the review.");
      seen.add(item.path);
      if (seen.size > 10000) throw new SyncError("The source file list is too large. Narrow the working folder.");
      if (item.path.split("/").at(-1).startsWith(".")) continue;
      const directory = Array.isArray(item.children);
      const relative = item.path.slice(source.length + 1) + (directory ? "/" : "");
      let selectable = false;
      try { selectable = syncPathFold(canonicalSyncExclusions(relative)) === syncPathFold(relative); } catch { /* Keep metadata for parent-folder preview counts. */ }
      result.push({ path: item.path, rule: relative, directory, selectable });
      if (directory) stack.push(item);
    }
  }
  return result.sort((a, b) => a.rule.localeCompare(b.rule));
}

function localSyncExclusionPreview(plugin, text) {
  const rules = canonicalSyncExclusions(text), source = vaultPath(plugin.data.settings.source);
  const config = { source, excludedPaths: rules };
  const entries = exclusionSourceEntries(plugin.app, source).filter(entry => isSyncExcluded(config, entry.path));
  let profile;
  try { profile = plugin.data.profiles[publicationTarget(validatedConfig(plugin.data.settings))]; } catch { /* Local configuration can be reviewed before connecting. */ }
  const mapped = Object.entries(profile?.pages ?? {}).filter(([key]) => key.startsWith("file:" + source + "/") && isSyncExcluded(config, key.slice(5)))
    .map(([key, entry]) => [key.slice(5), entry.id ?? null]).sort(([a], [b]) => a.localeCompare(b));
  return { rules, source, baseRules: canonicalSyncExclusions(plugin.data.settings.excludedPaths ?? ""), entries, mapped,
    localSignature: JSON.stringify([source, rules, entries.map(entry => [entry.path, entry.directory]), mapped]) };
}

async function saveSyncExclusions(plugin, text, preview, expected, check = () => {}) {
  return plugin.exclusive(async () => {
    const pathProfile = activePathProfile(plugin); assertNoLocalPathJob(pathProfile);
    if (pendingFolderImports(pathProfile) || pathProfile?.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
    const guard = () => { assertFreshConnectionWrite(plugin);assertConnection(plugin, expected);check();assertFreshConnectionWrite(plugin); };
    guard();
    const rules = canonicalSyncExclusions(text), current = localSyncExclusionPreview(plugin, rules);
    if (!preview || preview.rules !== rules || preview.baseRules !== current.baseRules || preview.localSignature !== current.localSignature) {
      throw new SyncError("The exclusion preview changed. Preview the list again before saving.");
    }
    if (rules === current.baseRules) return false;
    const settings = plugin.data.settings, book = plugin.data.connections, id = plugin.data.activeConnectionId;
    const active = book?.[id], prior = settings.excludedPaths ?? "", previousConnection = active ? structuredClone(active.settings) : null;
    settings.excludedPaths = rules; settings.autoPublish = false;
    plugin.connectionEpoch = (plugin.connectionEpoch ?? 0) + 1;
    try {
      await plugin.persist();
      if (plugin.unloaded || plugin.data.settings !== settings || plugin.data.connections !== book || plugin.data.activeConnectionId !== id) {
        throw new SyncError(CONNECTION_STALE);
      }
    } catch {
      if (plugin.data.settings !== settings || plugin.data.connections !== book || plugin.data.activeConnectionId !== id || book?.[id] !== active) {
        throw new SyncError("The exclusion save outcome is uncertain. Reopen the settings and check this connection.");
      }
      settings.excludedPaths = prior; settings.autoPublish = false;
      if (active) active.settings = { ...previousConnection, autoPublish: false };
      try { await plugin.persist(); }
      catch { throw new SyncError("The exclusion save outcome is uncertain. Reopen the settings and check this connection."); }
      const error = new SyncError("The previous exclusion rules were restored. Automatic uploads stay off.");
      error.exclusionRolledBack = true; throw error;
    } finally { plugin.automatic?.configure(); }
    return true;
  });
}

class SyncExclusionsModal extends ConnectionScopedModal {
  constructor(plugin, onSaved = () => {}) {
    super(plugin); this.onSaved = onSaved; this.t = (key, values) => plugin.t(key, values);
    this.source = vaultPath(plugin.data.settings.source);
    this.draft = new Set(syncExclusionRules(plugin.data.settings));
    this.manualKind = "folder"; this.query = "";
  }
  onOpen() {
    this.opened = true; this.modalEl.addClass("cfs-exclusions-modal"); this.contentEl.addClass("cfs-exclusions");
    try { this.candidates = exclusionSourceEntries(this.app, this.source); } catch (error) { this.candidates = []; this.status = localizedError(error, this.plugin.language); }
    this.render();
  }
  onClose() { this.opened = false; this.cancelled = true; stopReviewProgress(this); this.contentEl.empty(); }
  guard() {
    this.checkConnection();
    if (!this.opened || this.cancelled || this.plugin.unloaded) { const error = new Error("The operation was cancelled. Completed changes are preserved."); error.name = "AbortError"; throw error; }
    if (vaultPath(this.plugin.data.settings.source) !== this.source) throw new SyncError(CONNECTION_STALE);
  }
  rulesText() { return canonicalSyncExclusions([...this.draft].join("\n")); }
  changed() { return this.rulesText() !== canonicalSyncExclusions(this.plugin.data.settings.excludedPaths ?? ""); }
  add(rule) {
    if (this.busy) return;
    try {
      this.guard(); const value = canonicalSyncExclusions([...this.draft, rule].join("\n"));
      this.draft = new Set(syncExclusionRules({ excludedPaths: value })); this.preview = null; this.status = ""; this.render();
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.render(); }
  }
  render() {
    const { contentEl, t } = this; contentEl.empty();
    contentEl.createEl("h2", { text: t("Sync exclusions") });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Working folder: {path}", { path: this.source }) });
    mountReviewProgress(this, contentEl);
    const scroll = contentEl.createDiv({ cls: "cfs-exclusions-scroll" });
    scroll.createEl("p", { cls: "cfs-field-hint", text: t("Excluded items and their document links are kept. Folder rules include all children.") });
    if (this.status) scroll.createEl("p", { text: this.status, attr: { role: "status", "aria-live": "polite" } });
    new Setting(scroll).setName(t("Find a file or folder")).addText(input => {
      input.inputEl.setAttribute("aria-label", t("Find a file or folder"));
      input.setValue(this.query).setDisabled(this.busy).onChange(value => { this.query = value; this.renderChoices(); });
    });
    this.choicesEl = scroll.createDiv({ cls: "cfs-exclusion-choices" }); this.renderChoices();
    if (this.candidates.some(item => !item.selectable)) scroll.createEl("p", {cls:"cfs-field-hint", text:t("Some names cannot be selected exactly. Rename them or choose their parent folder.")});
    const manual = scroll.createEl("details", { cls: "cfs-exclusion-manual" });
    manual.createEl("summary", { text: t("Enter a path manually") });
    let kind = this.manualKind, path = this.manualPath ?? "";
    new Setting(manual).setName(t("Item type")).addDropdown(dropdown => dropdown.addOption("folder", t("Folder")).addOption("file", t("File"))
      .setValue(kind).setDisabled(this.busy).onChange(value => { kind = this.manualKind = value; }));
    new Setting(manual).setName(t("Path to exclude")).addTextArea(input => {
      input.inputEl.setAttribute("aria-label", t("Path to exclude")); input.inputEl.rows = 2;
      input.setValue(path).setDisabled(this.busy).onChange(value => { path = this.manualPath = value; });
    }).addButton(button => button.setButtonText(t("Add exclusion")).setDisabled(this.busy).onClick(() => {
      if (/[\r\n]/.test(path)) { this.status = t("Enter one path at a time."); this.render(); return; }
      if (!path.trim()) { this.status = t("Enter a relative file or folder path."); this.render(); return; }
      this.add(kind === "folder" ? path.replace(/\/$/, "") + "/" : path);
    }));
    manual.createEl("p", { cls: "cfs-field-hint", text: t("Examples: Personal/ · Draft.md · relative to the working folder. Emoji and spaces are allowed.") });
    const rules = scroll.createDiv({ cls: "cfs-exclusion-rules" });
    rules.createEl("h3", { text: t("Exclusion rules ({count})", { count: this.draft.size }) });
    if (!this.draft.size) rules.createEl("p", { cls: "cfs-field-hint", text: t("No items are excluded.") });
    for (const rule of this.draft) new Setting(rules).setName(rule).addButton(button => button.setButtonText(t("Remove"))
      .setDisabled(this.busy).onClick(() => { this.draft.delete(rule); this.preview = null; this.status = ""; this.render(); }));
    new Setting(scroll).addButton(button => button.setButtonText(t("Preview exclusions")).setDisabled(this.busy).onClick(() => this.loadPreview()));
    if (this.preview) this.renderPreview(scroll);
    scroll.createEl("p", { cls: "cfs-field-hint", text: t("An excluded attachment blocks notes that reference it from uploading. Saving rules turns automatic uploads off.") });
    const footer = contentEl.createDiv({ cls: "cfs-exclusions-footer" });
    new Setting(footer).addButton(button => button.setButtonText(t("Close")).onClick(() => this.close()))
      .addButton(button => {
        this.saveButton = button; button.setButtonText(t("Save exclusion rules")).setCta()
          .setDisabled(this.busy || !this.preview || !this.changed()).onClick(() => this.save());
      });
  }
  renderChoices() {
    if (!this.choicesEl) return;
    const { t } = this; this.choicesEl.empty();
    const query = normalized(this.query).toLowerCase().trim();
    const options = this.candidates.filter(item => item.selectable && normalized(item.rule).toLowerCase().includes(query) && !isSyncExcluded({source:this.source,excludedPaths:this.rulesText()}, item.path + (item.directory ? "/" : "")));
    let chosen = options[0]?.rule ?? "", chosenLabel;
    new Setting(this.choicesEl).setName(t("Source files and folders")).addDropdown(dropdown => {
      dropdown.selectEl.setAttribute("aria-label", t("Source files and folders"));
      if (!options.length) dropdown.addOption("", t("No matching items"));
      for (const item of options.slice(0, 100)) dropdown.addOption(item.rule, (item.directory ? t("Folder") : t("File")) + " · " + item.rule);
      dropdown.setValue(chosen).setDisabled(this.busy || !options.length).onChange(value => { chosen = value; dropdown.selectEl.title = value; if (chosenLabel) { chosenLabel.textContent = value; chosenLabel.hidden = value.length <= 36; } });
      dropdown.selectEl.title = chosen;
    }).addButton(button => button.setButtonText(t("Add exclusion")).setDisabled(this.busy || !options.length).onClick(() => this.add(chosen)));
    chosenLabel = this.choicesEl.createEl("p", {cls:"cfs-field-hint cfs-exclusion-path",text:chosen}); chosenLabel.hidden = chosen.length <= 36;
    if (options.length > 100) this.choicesEl.createEl("p", { cls: "cfs-field-hint", text: t("Showing the first 100 matches. Search to narrow the list.") });
  }
  renderPreview(container) {
    const { t, preview } = this;
    const section = container.createDiv({ cls: "cfs-exclusion-preview" }); this.previewEl = section;
    section.createEl("h3", { text: t("Items excluded now") });
    const files = preview.entries.filter(item => !item.directory);
    section.createEl("p", { text: t("PC files: {count}", { count: files.length }) + " · " + (preview.remote ?
      t("Confluence pages: {count}", { count: preview.remote.length }) : t("Linked pages: {count}", { count: new Set(preview.mapped.map(item => item[1]).filter(Boolean)).size })) });
    if (preview.remoteError) section.createEl("p", { cls: "cfs-field-hint", text: t("Only the PC list was checked. Connect to Confluence to check its current list too.") });
    const groups = [[t("PC"), files.map(item => item.rule)], [t("Confluence"), (preview.remote ?? []).map(item => item.path)]];
    for (const [label, paths] of groups) {
      if (!paths.length) continue;
      section.createEl("strong", { text: label });
      const list = section.createEl("ul");
      for (const path of paths.slice(0, 100)) list.createEl("li", { text: path });
      if (paths.length > 100) section.createEl("p", { cls: "cfs-field-hint", text: t("Showing the first 100 matches. The counts include all matches.") });
    }
    if (!files.length && !preview.remote?.length) section.createEl("p", { cls: "cfs-field-hint", text: t("No current items match. These rules also apply to future matching documents.") });
  }
  async loadPreview() {
    if (this.busy) return;
    this.busy = true; this.cancelled = false; this.preview = null; this.status = ""; startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard(); const text = this.rulesText(); let preview = localSyncExclusionPreview(this.plugin, text);
      try { preview.remote = await this.plugin.previewSyncExclusions(text, this.connectionContext, () => this.guard(), modalProgressOptions(this)); }
      catch { this.guard(); preview = { ...localSyncExclusionPreview(this.plugin, text), remoteError: true }; }
      this.guard(); this.preview = preview;
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) { this.render(); if (this.preview) this.previewEl?.scrollIntoView({block:"nearest"}); } }
  }
  async save() {
    if (this.busy || !this.preview) return;
    this.busy = true; startReviewProgress(this); this.progressLocalOnly = true; this.scanProgress.report({ phase: "pathCommit" }); this.render();
    try {
      this.guard(); const changed = await saveSyncExclusions(this.plugin, this.rulesText(), this.preview, this.connectionContext, () => this.guard());
      if (changed) this.onSaved(); this.close();
    } catch (error) {
      if (error.exclusionRolledBack) this.connectionContext = connectionContext(this.plugin);
      this.preview = null; this.status = localizedError(error, this.plugin.language);
    } finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }
}
