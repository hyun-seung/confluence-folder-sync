async function prepareConflict(app, client, profile, page) {
  const reads = client instanceof ReviewReads ? client : new ReviewReads(client);
  const exclusionKey = syncExclusionKey(client.config), scope = syncExclusionGuard(client.config, exclusionKey);
  const { path, entry } = mappedSource(profile, numericId(page.id), client.config.source);
  scope(); assertSyncIncluded(client.config, path);
  if (entry.pending || entry.creating || !entry.bodyHash) {
    throw new Error("The link has an unfinished publish. Resolve it before reviewing edits.");
  }
  if (page.title !== entry.title || String(page.parentId) !== entry.parent) {
    throw new Error("Resolve page moves or title changes before resolving text.");
  }
  const file = app.vault.getFileByPath(path);
  if (!file) throw new SyncError("The linked local Markdown file is unavailable: {path}", { path });
  const original = await app.vault.read(file);
  scope(); assertSyncIncluded(client.config, path);
  const logical = await prepareLogicalPageRead(reads, page, profile);
  const latest = await checkedBody(reads, page, undefined, logical.exclusionTrail);
  await checkReviewedLogicalRead(client, { id: String(page.id), ...logical }, profile);
  const replacement = entry.syncContentReview;
  // A version number belongs to its original page ID. Never fetch an old
  // baseline version from a replacement page that happens to reuse that number.
  const prior = replacement ? null : await checkedBody(reads, page, entry.version, logical.exclusionTrail);
  const url = client.pageUrl(page.id);
  await checkReviewedLogicalRead(client, { id: String(page.id), ...logical }, profile);
  const files = await client.attachments(page.id);
  const imageRecords = conversionImageRecords(files);
  const baseImages = page.version.number === entry.version ? imageRecords : entry.importImages ?? [];
  scope(); assertSyncIncluded(client.config, path);
  await checkReviewedLogicalRead(client, { id: String(page.id), ...logical }, profile);
  const base = replacement ? replacement.baseText ?? '' : await fromStorage(prior, url, new Map(), Boolean(entry.workingCopy), baseImages);
  const remote = await fromStorage(latest, url, new Map(), Boolean(entry.workingCopy), imageRecords);
  const inventory = attachmentInventory(files);
  const draft = replacement ? null : await verifiedMergeDraft(entry,prior,base,original,remote,inventory);
  return { ...logical, id: String(page.id), exclusionKey, path, original, local: original, base, draft,
    baseAvailable: !replacement || typeof replacement.baseText === 'string',
    connectionReviewHash: await digest(JSON.stringify(replacement ?? null)),
    remote, version: page.version.number, baseVersion: entry.version,
    title: page.title, parent: String(page.parentId), bodyHash: await digest(latest),
    inventory, imageRecords,
    target: publicationTarget(client.config) };
}

async function resolveConflict(app, client, profile, save, review, text, recordBackup, options = {}, verifyLocalInputs, failures) {
  const policy = contentBackupPolicy(options);
  assertNoLocalPathJob(profile);
  if (pendingFolderImports(profile) || profile.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
  if (profile.linkRepair) throw new SyncError(LINK_REPAIR_STALE);
  const scope = syncExclusionGuard(client.config, review.exclusionKey ?? "", review.path); scope();
  if (review.target !== publicationTarget(client.config) || typeof text !== "string") {
    throw new Error("The Confluence page or destination changed. Review the latest version again.");
  }
  const { path, entry } = mappedSource(profile, review.id, client.config.source);
  if (review.connectionReviewHash !== undefined && await digest(JSON.stringify(entry.syncContentReview ?? null)) !== review.connectionReviewHash) throw new SyncError('The document connection changed. Review the content again.');
  if (path !== review.path || entry.version !== review.baseVersion || entry.pending || entry.creating) {
    throw new Error("The Confluence page or its link changed. Review the latest version again.");
  }
  const file = app.vault.getFileByPath(path);
  if (!file || await app.vault.read(file) !== review.original || !editorMatches(app, path, review.original)) {
    throw new Error("The local note changed after review. Review it again.");
  }
  let exclusionTrail = review.exclusionTrail;
  const checkRemote = async () => {
    scope();
    await checkReviewedLogicalRead(client, review, profile);
    if (syncExclusionKey(client.config)) {
      if (!exclusionTrail) {
        exclusionTrail = pageTrails(await client.catalog(), client.config.folderId).get(review.id);
        scope();
        if (!exclusionTrail) throw new Error("The selected page is unavailable in this folder.");
      }
      assertRemoteSyncIncluded(client.config, review.id, exclusionTrail, profile, review.nameProofs);
    }
    const page = await client.page(review.id, undefined, true);
    scope();
    await checkReviewedLogicalRead(client, review, profile);
    const files = await client.attachments(review.id);
    scope();
    if (String(page.id) !== review.id || page.status !== "current" || String(page.spaceId) !== client.spaceId || page.title !== review.title ||
        String(page.parentId) !== review.parent || page.version.number !== review.version ||
        await digest(page.body?.storage?.value ?? "") !== review.bodyHash ||
        JSON.stringify(attachmentInventory(files)) !== JSON.stringify(review.inventory) ||
        review.imageRecords && JSON.stringify(conversionImageRecords(files)) !== JSON.stringify(review.imageRecords)) {
      throw new Error("The Confluence page changed. Review the conflict again.");
    }
    await checkReviewedLogicalRead(client, review, profile);
  };
  await checkRemote();
  await client.check?.();
  scope();
  const copied = await saveNoteBackup(app, client.config, path, review.original, text, recordBackup, policy);
  const backup = copied?.backup ?? null;
  await checkRemote();
  await client.check?.();
  scope();
  const localInputsGuard = await verifyLocalInputs?.(false);
  const replace = current => {
    localInputsGuard?.();
    scope();
    if (current !== review.original || file.path !== path || !editorMatches(app, path, current)) {
      throw new Error("The local note changed while applying the selection. No local change was applied.");
    }
    return text;
  };
  try { await app.vault.process(file, replace); }
  catch (error) {
    // A lost write response or a changed editor is not a known failed write.
    if (!failures || error.name==='AbortError' || error instanceof SyncError) throw error;
    await client.check?.(); scope(); localInputsGuard?.();
    if (app.vault.getFileByPath(path)!==file || file.path!==path ||
        await app.vault.read(file)!==review.original || !editorMatches(app,path,review.original) ||
        await digest(await app.vault.adapter.readBinary(path))!==await digest(review.original)) throw error;
    await client.check?.(); scope(); localInputsGuard?.();
    failures.add(review.id);
    return;
  }
  const priorEntry = structuredClone(entry);
  entry.version = review.version;
  entry.bodyHash = review.bodyHash;
  delete entry.outputHash;
  entry.sourceHash = await digest(review.remote);
  entry.remoteAttachments = review.inventory;
  if (review.imageRecords) entry.importImages = review.imageRecords;
  entry.requiresReview = true;
  delete entry.syncContentReview;
  delete entry.migratedInputHash;
  delete entry.inputHash;
  try {
    if (text === review.remote) {
      const tree = await preparedNotes(app, client.config, () => client.check?.(), new Set([path]), profile);
      const note = tree.notes.find(item => item.path === path);
      if (!note || note.sourceHash !== await digest(text) || file.path !== path || !editorMatches(app, path, text)) {
        throw new Error("The local note changed after review. Review it again.");
      }
      entry.migratedInputHash = note.inputHash;
      entry.sourceHash = note.sourceHash;
      if (entry.workingCopy) entry.importFormatRevision = IMPORT_FORMAT_REVISION;
    }
    await client.check?.();
    await verifyLocalInputs?.(true);
    scope(); await save();
  } catch (error) {
    for (const key of Object.keys(entry)) delete entry[key];
    Object.assign(entry, priorEntry);
    throw error;
  }
  return { backup, path, afterHash: await digest(text) };
}

// A successful local save and its later upload review are separate operations.
// Recheck the saved file and connection on both sides of the fresh remote read.
async function prepareResolutionPublication(plugin, conflict, saved, expectedContext, check = () => {}, options = {}) {
  const exclusionKey = syncExclusionKey(plugin.data.settings);
  const guard = () => {
    assertSyncExclusionKey(plugin.data.settings, exclusionKey); assertSyncIncluded(plugin.data.settings, conflict.path);
    check(); assertConnection(plugin, expectedContext);
  };
  const unchanged = async () => {
    guard();
    const file = plugin.app.vault.getFileByPath(conflict.path);
    const stale = () => { throw new Error("The saved note changed. Check changes again before uploading."); };
    if (saved.path !== conflict.path || !file || file.path !== conflict.path) stale();
    const revision = () => JSON.stringify([file.stat?.mtime ?? null, file.stat?.ctime ?? null, file.stat?.size ?? null]);
    const stamp = revision();
    const stable = () => {
      guard();
      if (plugin.app.vault.getFileByPath(conflict.path) !== file || file.path !== conflict.path || revision() !== stamp) stale();
    };
    const text = await plugin.app.vault.read(file); stable();
    const hash = await digest(text); stable();
    if (hash !== saved.afterHash || !editorMatches(plugin.app, conflict.path, text)) stale();
    // Re-read after the asynchronous hash, including adapters whose revision
    // metadata has not caught up with an external file edit yet.
    const latest = await plugin.app.vault.read(file); stable();
    if (latest !== text || !editorMatches(plugin.app, conflict.path, latest)) stale();
    return () => { stable(); if (!editorMatches(plugin.app, conflict.path, text)) stale(); };
  };
  (await unchanged())();
  const review = await plugin.preparePublication(options);
  guard();
  const checkSaved = await unchanged();
  checkSaved();
  if (review.target !== conflict.target || (review.connectionContext ?? null) !== expectedContext) {
    throw new Error("The publication destination changed. Refresh the review.");
  }
  const rows = review.rows.filter(row => row.path === saved.path);
  if (rows.length !== 1 || String(rows[0].id) !== conflict.id || rows[0].recovery) {
    throw new Error("The Confluence page or its link changed. Review the latest version again.");
  }
  return { review, row: rows[0], checkSaved };
}

class ConflictModal extends ConnectionScopedModal {
  constructor(plugin, review) {
    super(plugin);
    this.plugin = plugin; resetContentBackupChoice(this);
    this.review = review;
    this.text = review.original;
    this.mergeModel = markdownMergeModel(review.local, review.remote);
    this.mergeChoices = new Map();
    this.t = (message, values) => plugin.t(message, values);
  }

  onOpen() {
    if (!this.savedResult) resetContentBackupChoice(this);
    this.opened = true;
    this.modalEl.classList.add("cfs-conflict-modal");
    this.contentEl.addClass("cfs-conflict");
    this.render();
  }

  onClose() {
    this.opened = false;
    stopReviewProgress(this); this.modalEl.classList.remove("cfs-conflict-modal");
    this.contentEl.empty();
  }

  render() {
    const { contentEl, t, review } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Compare both versions") });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: review.path + " · Confluence v" + review.baseVersion + " → v" + review.version });
    mountReviewProgress(this, contentEl);
    const middle = contentEl.createDiv({ cls: "cfs-conflict-scroll" });
    if (this.savedResult) {
      middle.createEl("p", { text: t("Saved on this PC. Open the upload review when ready.") });
      if (this.status) middle.createEl("p", { text: this.status, attr: { role: "status" } });
      const actions = new Setting(contentEl);
      actions.settingEl.addClass("cfs-conflict-actions");
      actions.addButton(button => button.setButtonText(t("Open upload review")).setCta()
        .setDisabled(this.busy).onClick(() => this.apply(true)));
      return;
    }
    this.mergeButtons = [];
    if (this.mergeModel.supported && this.mergeModel.changes) this.renderMerge(middle);
    else {
      renderTextDiff(middle, review.local, review.remote, t, {document:{plugin:this.plugin,path:review.path}});
      if (!this.mergeModel.supported) middle.createEl("p", { cls: "cfs-field-hint", text: t("Section selection is unavailable for this document. Choose a whole version or edit the draft.") });
    }
    const baseline = middle.createEl("details", { cls: "cfs-conflict-baseline" });
    baseline.createEl("summary", { text: t("Previous baseline") });
    if (this.review.baseAvailable === false) baseline.createEl('p', { text: t('The previous page body is unavailable. Compare the local and current Confluence text; no historical version from the replacement page is used.') });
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
    this.manualHint = middle.createEl("p", { cls: "cfs-field-hint", text: t("You are editing the draft directly. Fill with a whole version to use section selection again.") });
    const choices = new Setting(middle).setName(t("Resolution text"))
      .addButton(button => button.setButtonText(t("Use local text")).setDisabled(this.busy)
        .onClick(() => this.chooseWhole("local")))
      .addButton(button => button.setButtonText(t("Use Confluence text")).setDisabled(this.busy)
        .onClick(() => this.chooseWhole("remote")));
    choices.settingEl.addClass('cfs-draft-choices');
    choices.setDesc(t('Save to apply the draft to this PC.'));
    this.wholeChoices = choices.settingEl.querySelectorAll('button');
    this.draftStatus = middle.createDiv({cls:'cfs-draft-status',attr:{role:'status'}});
    const editor = this.editor = middle.createEl("textarea", { cls: "cfs-resolution", attr: { "aria-label": t("Resolution text") } });
    if (typeof review.draft === 'string' && this.mergeModel.supported) {
      const comparison=middle.createEl('details',{cls:'cfs-draft-preview'});
      comparison.createEl('summary',{text:t('Compare PC note with suggested merge')});
      comparison.addEventListener('toggle',()=>{
        if (comparison.open && !comparison.querySelector('.cfs-text-diff'))
          renderTextDiff(comparison,review.local,review.draft,t,{rightLabel:'Suggested merge'});
      });
      choices.addButton(button=>(this.mergeDraftButton=button).setButtonText(t('Merge separate edits')).setDisabled(this.busy)
        .onClick(()=>{
          if (this.busy || this.savedResult || this.manualDraft) return;
          this.text = editor.value = review.draft;
          this.manualDraft = true; this.updateMergeControls();
          this.manualHint.textContent = t('Combined draft ready. Review it before saving.');
          editor.focus();
        }));
    }
    editor.value = this.text;
    editor.disabled = Boolean(this.busy);
    editor.addEventListener("input", () => {
      this.text = editor.value;
      this.manualHint.textContent = t("You are editing the draft directly. Fill with a whole version to use section selection again.");
      this.manualDraft = this.mergeModel.supported && this.text !== composeMarkdownMerge(this.mergeModel, this.mergeChoices);
      this.updateMergeControls();
    });
    if (this.status) middle.createEl("p", { text: this.status, attr: { role: "status" } });
    renderContentBackupChoice(this, contentEl);
    const actions = new Setting(contentEl);
    actions.settingEl.addClass("cfs-conflict-actions");
    actions.setDesc(t("Upload review checks the latest version again."))
      .addButton(button => button.setButtonText(t("Save resolution locally")).setCta()
        .setDisabled(this.busy).onClick(() => this.apply()))
      .addButton(button => button.setButtonText(t("Save and review upload"))
        .setDisabled(this.busy).onClick(() => this.apply(true)));
    this.updateMergeControls();
  }


  chooseWhole(side) {
    if (this.busy || this.savedResult) return;
    this.mergeChoices = new Map(this.mergeModel.segments.filter(segment => segment.type === "change").map(segment => [segment.index, side]));
    this.text = this.review[side]; this.manualDraft = false;
    this.editor.value = this.text; this.updateMergeControls();
  }

  chooseSection(index, side) {
    if (this.busy || this.savedResult || this.manualDraft || !this.mergeModel.supported) return;
    this.mergeChoices.set(index, side);
    this.text = composeMarkdownMerge(this.mergeModel, this.mergeChoices);
    this.editor.value = this.text; this.updateMergeControls();
  }

  updateMergeControls() {
    this.mergeDraftButton?.setDisabled(Boolean(this.busy || this.savedResult || this.manualDraft));
    for (const { button, index, side } of this.mergeButtons ?? []) {
      button.disabled = Boolean(this.busy || this.savedResult || this.manualDraft);
      button.setAttribute("aria-pressed", String((this.mergeChoices.get(index) ?? "local") === side));
    }
    if (this.manualHint) this.manualHint.hidden = !this.manualDraft;
    if (this.draftStatus) {
      const local = this.text === this.review.local, remote = this.text === this.review.remote;
      this.wholeChoices[0].setAttribute('aria-pressed',String(local));
      this.wholeChoices[1].setAttribute('aria-pressed',String(remote));
      const label = local ? 'Draft matches the PC note' : remote ? 'Draft matches Confluence' :
        !this.manualDraft || this.text === this.review.draft ? 'Combined draft' : 'Custom draft';
      this.draftStatus.textContent = this.t(label);
    }
  }

  renderMerge(parent) {
    const { t } = this;
    const root = parent.createDiv({ cls: "cfs-merge-review" });
    const toolbar = root.createDiv({ cls: "cfs-diff-toolbar" });
    const previous = toolbar.createEl("button", { text: t("Previous difference"), attr: { type: "button" } });
    const position = toolbar.createSpan({ cls: "cfs-diff-position", attr: { role: "status", "aria-live": "polite" } });
    const next = toolbar.createEl("button", { text: t("Next difference"), attr: { type: "button" } });
    root.createEl("p", { cls: "cfs-field-hint", text: t("Sections keep paragraphs, tables and code blocks together.") });
    const headers = root.createDiv({ cls: "cfs-diff-columns" });
    for (const label of ["PC note", "Confluence"]) headers.createEl("h3", { cls: "cfs-diff-header", text: t(label) });
    const regions = [], wordBudget = { cells: TEXT_DIFF_LIMITS.totalWordCells, parts: TEXT_DIFF_LIMITS.wordParts };
    const document={plugin:this.plugin,path:this.review.path};
    for (const segment of this.mergeModel.segments) {
      if (segment.type === "context") { renderTextDiff(root, segment.local, segment.remote, t, { compact: true, wordBudget }); continue; }
      const region = root.createDiv({ cls: "cfs-merge-region", attr: { tabindex: "-1", role: "group", "data-merge-section": String(segment.index),
        "aria-label": t("Section {index} of {count}", { index: segment.index + 1, count: this.mergeModel.changes }) } });
      regions.push(region);
      const choices = region.createDiv({ cls: "cfs-merge-choices" });
      choices.createSpan({ text: t("Section {index}", { index: segment.index + 1 }) });
      for (const [side, label] of [["local", "Use PC section"], ["remote", "Use Confluence section"]]) {
        const button = choices.createEl("button", { text: t(label), attr: { type: "button", "data-merge-side": side,
          "aria-label": t("{side} for section {index}", { side: t(side === "local" ? "PC note" : "Confluence"), index: segment.index + 1 }) } });
        button.addEventListener("click", () => this.chooseSection(segment.index, side));
        this.mergeButtons.push({ button, index: segment.index, side });
      }
      renderTextDiff(region, segment.local, segment.remote, t, { compact: true, wordBudget, document });
    }
    const navigate = (step, focus) => {
      this.mergeActive = Math.max(0, Math.min(regions.length - 1, (this.mergeActive ?? 0) + step));
      regions.forEach((region, index) => region.classList.toggle("cfs-merge-active", index === this.mergeActive));
      position.textContent = t("Section {index} of {count}", { index: this.mergeActive + 1, count: regions.length });
      previous.disabled = this.mergeActive === 0; next.disabled = this.mergeActive === regions.length - 1;
      if (focus) { regions[this.mergeActive].focus({ preventScroll: true }); regions[this.mergeActive].scrollIntoView?.({ block: "nearest" }); }
    };
    previous.addEventListener("click", () => navigate(-1, true)); next.addEventListener("click", () => navigate(1, true));
    navigate(0, false);
  }

  async apply(reviewUpload = false) {
    if (this.busy || !this.opened) return;
    this.busy = true;
    this.render();
    try {
      this.checkConnection();
      const policy = reviewedContentBackup(this);
      if ((!this.savedResult && !await this.plugin.confirm(this.t("Save resolution locally"),
        this.t("Save {path} and accept Confluence v{version} as the new baseline?",
          { path: this.review.path, version: this.review.version }) + "\n" + contentBackupConfirmation(this, policy), this.t("Apply changes"))) || !this.opened) return;
      this.checkConnection(); startReviewProgress(this); this.render();
      const result = this.savedResult ??= await this.plugin.operation("Resolve text conflict", modalProgressTask(this, ({ client, profile, save }) =>
        resolveConflict(this.app, client, profile, save, this.review, this.text, receipt => this.plugin.recordBackup(receipt), policy)), modalProgressOptions(this));
      if (reviewUpload) {
        const prepared = await prepareResolutionPublication(this.plugin, this.review, result, this.connectionContext, () => {
          if (!this.opened) { const error = new Error("The operation was cancelled. Completed changes are preserved."); error.name = "AbortError"; throw error; }
        }, modalProgressOptions(this));
        if (!this.opened) return result;
        this.checkConnection();
        prepared.checkSaved();
        if (prepared.row.status === "Unchanged") {
          this.close(); new Notice(this.t("Saved on this PC. Confluence already matches; no upload is needed.")); return result;
        }
        const panel = this.uploadPanel = new PublicationModal(this.plugin, prepared.review, { scopePath: this.review.path, scopeId: this.review.id,
          selectedPaths: prepared.row.status === "Changed" && !prepared.row.dependencies.length ? [this.review.path] : [] });
        this.close(); panel.open(); return result;
      }
      this.status = this.t("Resolution saved. Review publication to upload your chosen text.");
      this.close();
      new Notice(this.status);
      return result;
    } catch (error) {
      this.status = (this.savedResult ? this.t("Saved locally. Could not open upload review.") + " " : "") + localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }
}
