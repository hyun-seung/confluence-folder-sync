function newVaultFolderPath(parent, name) {
  const leaf = normalized(name.trim());
  if (!leaf || /[\\/:*?"<>|\x00-\x1f]/.test(leaf) || /[. ]$/.test(leaf) || leaf.startsWith(".") ||
      /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(leaf)) {
    throw new SyncError("Enter a single visible folder name without path separators or reserved filename characters.");
  }
  return vaultPath((parent ? vaultPath(parent) + "/" : "") + leaf);
}

async function createVaultFolder(plugin, path, validate, check) {
  return plugin.exclusive(async () => {
    await check();
    path = vaultPath(path);
    await validate(path);
    await check();
    const parent = parentPath(path);
    if (parent && !plugin.app.vault.getFolderByPath(parent)) throw new SyncError("The parent folder is unavailable. Refresh the folder list.");
    if (plugin.app.vault.getAbstractFileByPath(path)) throw new SyncError("A file or folder already uses that name.");
    await plugin.app.vault.createFolder(path);
    await check();
    return path;
  });
}

class VaultFolderPicker extends ConnectionScopedModal {
  constructor(plugin, value, validate, choose, parentCheck = () => {}) {
    super(plugin);
    this.selected = value;
    this.validate = validate;
    this.choose = choose;
    this.parentCheck = parentCheck;
    this.t = (message, values) => plugin.t(message, values);
  }

  onOpen() { this.opened = true; this.contentEl.addClass("cfs-folder-picker"); this.render(); }
  onClose() { this.opened = false; this.contentEl.empty(); }
  guard() {
    this.checkConnection();
    this.parentCheck();
    if (!this.opened) { const error = new Error(); error.name = "AbortError"; throw error; }
  }

  render() {
    const { contentEl, t } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Choose or create a vault folder") });
    contentEl.createEl("p", { text: t("Current vault: {name}", { name: this.app.vault.getName?.() || "Vault" }) });
    contentEl.createEl("p", { text: t("Select a folder in the tree, then use it. To add a folder, select its parent or the vault root and enter a new folder name.") });
    const paths = visibleVaultFolders(this.app.vault, this.selected);
    if (!paths.includes(this.selected)) this.selected = "";
    const tree = contentEl.createDiv({ cls: "cfs-folder-tree" });
    const root = new Setting(tree).setName(t("Vault root (for creating a folder)"));
    root.addButton(button => button.setButtonText(t("Select root")).setDisabled(this.busy)
      .onClick(() => { this.selected = ""; this.render(); }));
    const branches = new Map([["", tree.createEl("ul")]]);
    for (const path of paths) {
      const parent = parentPath(path);
      const branch = branches.get(parent) ?? branches.get("");
      const item = branch.createEl("li");
      const button = item.createEl("button", { text: path.split("/").at(-1),
        attr: { type: "button", "aria-pressed": String(path === this.selected), "data-folder-path": path } });
      button.disabled = Boolean(this.busy);
      button.addEventListener("click", () => { this.selected = path; this.render(); });
      branches.set(path, item.createEl("ul"));
    }
    contentEl.createEl("p", { text: t("Selected folder: {path}", { path: this.selected || t("Vault root (for creating a folder)") }) });
    new Setting(contentEl).setName(t("New folder name")).addText(input => input.setValue(this.name ?? "")
      .setDisabled(this.busy).onChange(value => { this.name = value; }));
    contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Example: 📥 Confluence. Creates one folder inside the selected parent; it does not create notes. Created folders remain if you cancel setup.") });
    new Setting(contentEl).addButton(button => button.setButtonText(t("Create folder here")).setDisabled(this.busy)
      .onClick(() => this.create()));
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status" } });
    new Setting(contentEl)
      .addButton(button => button.setButtonText(t("Cancel")).onClick(() => this.close()))
      .addButton(button => button.setButtonText(t("Use selected folder")).setCta().setDisabled(this.busy || !this.selected)
        .onClick(() => this.use()));
  }

  async create() {
    if (this.busy) return;
    this.busy = true;
    this.status = null;
    try {
      this.guard();
      const path = newVaultFolderPath(this.selected, this.name ?? "");
      this.render();
      this.selected = await createVaultFolder(this.plugin, path, this.validate, () => this.guard());
      this.name = "";
      this.status = this.t("Folder created. Select Use selected folder to fill the setting.");
    } catch (error) {
      this.status = error instanceof SyncError ? localizedError(error, this.plugin.language) :
        this.t("Could not create the folder. Check the name, connection state and local write access.");
    } finally {
      this.busy = false;
      if (this.opened) this.render();
    }
  }

  async use() {
    if (this.busy || !this.selected) return;
    this.busy = true;
    try {
      this.guard();
      if (!this.app.vault.getFolderByPath(this.selected)) throw new SyncError("The parent folder is unavailable. Refresh the folder list.");
      await this.validate(this.selected);
      this.guard();
      if (await this.choose(this.selected) !== false) this.close();
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      this.busy = false;
      if (this.opened) this.render();
    }
  }
}
