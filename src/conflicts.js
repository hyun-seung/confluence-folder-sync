async function prepareConflict(app, client, profile, page) {
  const { path, entry } = mappedSource(profile, numericId(page.id), client.config.source);
  if (entry.pending || entry.creating || !entry.bodyHash) {
    throw new Error("The link has an unfinished publish. Resolve it before reviewing edits.");
  }
  if (page.title !== entry.title || String(page.parentId) !== entry.parent) {
    throw new Error("Resolve page moves or title changes before resolving text.");
  }
  const file = app.vault.getFileByPath(path);
  if (!file) throw new SyncError("The linked local Markdown file is unavailable: {path}", { path });
  const original = await app.vault.read(file);
  const latest = await checkedBody(client, page);
  const prior = await checkedBody(client, page, entry.version);
  const url = client.pageUrl(page.id);
  const files = await client.attachments(page.id);
  const imageRecords = conversionImageRecords(files);
  const baseImages = page.version.number === entry.version ? imageRecords : entry.importImages ?? [];
  return { id: String(page.id), path, original, local: original, base: await fromStorage(prior, url, new Map(), Boolean(entry.workingCopy), baseImages),
    remote: await fromStorage(latest, url, new Map(), Boolean(entry.workingCopy), imageRecords), version: page.version.number, baseVersion: entry.version,
    title: page.title, parent: String(page.parentId), bodyHash: await digest(latest),
    inventory: attachmentInventory(files), imageRecords,
    target: publicationTarget(client.config) };
}

async function resolveConflict(app, client, profile, save, review, text, recordBackup) {
  if (review.target !== publicationTarget(client.config) || typeof text !== "string") {
    throw new Error("The Confluence page or destination changed. Review the latest version again.");
  }
  const { path, entry } = mappedSource(profile, review.id, client.config.source);
  if (path !== review.path || entry.version !== review.baseVersion || entry.pending || entry.creating) {
    throw new Error("The Confluence page or its link changed. Review the latest version again.");
  }
  const file = app.vault.getFileByPath(path);
  if (!file || await app.vault.read(file) !== review.original || !editorMatches(app, path, review.original)) {
    throw new Error("The local note changed after review. Review it again.");
  }
  const checkRemote = async () => {
    const page = await client.page(review.id, undefined, true);
    const files = await client.attachments(review.id);
    if (String(page.id) !== review.id || page.status !== "current" || String(page.spaceId) !== client.spaceId || page.title !== review.title ||
        String(page.parentId) !== review.parent || page.version.number !== review.version ||
        await digest(page.body?.storage?.value ?? "") !== review.bodyHash ||
        JSON.stringify(attachmentInventory(files)) !== JSON.stringify(review.inventory) ||
        review.imageRecords && JSON.stringify(conversionImageRecords(files)) !== JSON.stringify(review.imageRecords)) {
      throw new Error("The Confluence page changed. Review the conflict again.");
    }
  };
  await checkRemote();
  await client.check?.();
  const { backup } = await saveNoteBackup(app, client.config, path, review.original, text, recordBackup);
  await checkRemote();
  await client.check?.();
  await app.vault.process(file, current => {
    if (current !== review.original || file.path !== path || !editorMatches(app, path, current)) {
      throw new Error("The local note changed while applying the selection. No local change was applied.");
    }
    return text;
  });
  const priorEntry = structuredClone(entry);
  entry.version = review.version;
  entry.bodyHash = review.bodyHash;
  delete entry.outputHash;
  entry.sourceHash = await digest(review.remote);
  entry.remoteAttachments = review.inventory;
  if (review.imageRecords) entry.importImages = review.imageRecords;
  entry.requiresReview = true;
  delete entry.migratedInputHash;
  delete entry.inputHash;
  try {
    if (text === review.remote) {
      const tree = await preparedNotes(app, client.config, () => client.check?.(), undefined, profile);
      const note = tree.notes.find(item => item.path === path);
      if (!note || note.sourceHash !== await digest(text) || file.path !== path || !editorMatches(app, path, text)) {
        throw new Error("The local note changed after review. Review it again.");
      }
      entry.migratedInputHash = note.inputHash;
      entry.sourceHash = note.sourceHash;
      if (entry.workingCopy) entry.importFormatRevision = IMPORT_FORMAT_REVISION;
    }
    await client.check?.();
    await save();
  } catch (error) {
    for (const key of Object.keys(entry)) delete entry[key];
    Object.assign(entry, priorEntry);
    throw error;
  }
  return { backup, path, afterHash: await digest(text) };
}

class ConflictModal extends ConnectionScopedModal {
  constructor(plugin, review) {
    super(plugin);
    this.plugin = plugin;
    this.review = review;
    this.text = review.original;
    this.t = (message, values) => plugin.t(message, values);
  }

  onOpen() {
    this.opened = true;
    this.modalEl.classList.add("cfs-conflict-modal");
    this.contentEl.addClass("cfs-conflict");
    this.render();
  }

  onClose() {
    this.opened = false;
    this.modalEl.classList.remove("cfs-conflict-modal");
    this.contentEl.empty();
  }

  render() {
    const { contentEl, t, review } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Compare both versions") });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: review.path + " · Confluence v" + review.baseVersion + " → v" + review.version });
    const middle = contentEl.createDiv({ cls: "cfs-conflict-scroll" });
    renderTextDiff(middle, review.local, review.remote, t);
    const baseline = middle.createEl("details", { cls: "cfs-conflict-baseline" });
    baseline.createEl("summary", { text: t("Previous baseline") });
    let baselineLoaded = false;
    baseline.addEventListener("toggle", () => {
      if (!baseline.open || baselineLoaded) return;
      baselineLoaded = true;
      baseline.createEl("pre", { text: textDiffPreview(review.base), attr: { tabindex: "0", "aria-label": t("Previous baseline") } });
      const baselineLines = textDiffClip(review.base, TEXT_DIFF_LIMITS.previewCharacters).split(/\r\n|\n|\r/);
      if (review.base.length > TEXT_DIFF_LIMITS.previewCharacters || baselineLines.length > TEXT_DIFF_LIMITS.previewLines ||
          baselineLines.some(line => line.length > TEXT_DIFF_LIMITS.wordCharacters)) {
        baseline.createEl("p", { cls: "cfs-field-hint", text: t("Large baseline: showing a limited preview.") });
      }
    });
    let editor;
    const chooseText = text => { this.text = text; editor.value = text; };
    new Setting(middle).setName(t("Resolution text"))
      .addButton(button => button.setButtonText(t("Use local text")).setDisabled(this.busy)
        .onClick(() => chooseText(review.local)))
      .addButton(button => button.setButtonText(t("Use Confluence text")).setDisabled(this.busy)
        .onClick(() => chooseText(review.remote)));
    editor = middle.createEl("textarea", { cls: "cfs-resolution", attr: { "aria-label": t("Resolution text") } });
    editor.value = this.text;
    editor.disabled = Boolean(this.busy);
    editor.addEventListener("input", () => { this.text = editor.value; });
    if (this.status) middle.createEl("p", { text: this.status, attr: { role: "status" } });
    const actions = new Setting(contentEl);
    actions.settingEl.addClass("cfs-conflict-actions");
    actions.setDesc(t("Existing notes are backed up. Upload separately to update Confluence."))
      .addButton(button => button.setButtonText(t("Save resolution locally")).setCta()
        .setDisabled(this.busy).onClick(() => this.apply()));
  }

  async apply() {
    if (this.busy) return;
    this.busy = true;
    this.render();
    try {
      this.checkConnection();
      if (!await this.plugin.confirm(this.t("Save resolution locally"),
        this.t("Back up {path}, save the reviewed text, and accept Confluence v{version} as the new baseline?",
          { path: this.review.path, version: this.review.version }), this.t("Apply changes")) || !this.opened) return;
      this.checkConnection();
      const result = await this.plugin.operation("Resolve text conflict", ({ client, profile, save }) =>
        resolveConflict(this.app, client, profile, save, this.review, this.text, receipt => this.plugin.recordBackup(receipt)));
      this.status = this.t("Resolution saved. Review publication to upload your chosen text.");
      this.close();
      new Notice(this.status);
      return result;
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      this.busy = false;
      if (this.opened) this.render();
    }
  }
}
