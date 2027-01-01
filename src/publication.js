function publicationTarget(config) {
  return JSON.stringify([config.origin, config.folderId, config.source]);
}

function attachmentsConflict(entry, note, files) {
  if (!entry.remoteAttachments) return false;
  const desired = new Map(publicationAssets(note).map(asset => [asset.name, asset]));
  const raw = new Map(files.map(file => [file.title, file]));
  return attachmentDiff(entry.remoteAttachments, attachmentInventory(files)).some(change => {
    const asset = desired.get(change.title);
    const intent = entry.uploadIntents?.[change.title];
    const file = raw.get(change.title);
    // A known content-addressed upload may have succeeded before a prior request
    // was interrupted. Existing/deleted/edited remote versions still conflict.
    const hash = intent?.hash ?? asset?.hash;
    const size = intent?.size ?? asset?.data.byteLength;
    return change.kind !== "Added" || !hash || change.version !== 1 ||
      file?.comment !== hash || file?.fileSize !== size;
  });
}

function selectionTree(tree, paths, options = {}) {
  const selected = new Set(paths);
  const notes = tree.notes.filter(note => selected.has(note.path));
  const folders = new Set(notes.flatMap(note => ancestors(note.path, tree.source)));
  // A formerly partial selection must not grow when unselected notes disappear.
  const wholeFolder = options.wholeFolder ?? notes.length === tree.notes.length;
  return { ...tree, notes, folders: tree.folders.filter(path => wholeFolder || folders.has(path)) };
}

// Only an explicit opt-out changes publication eligibility. Keep the local comparison intact.
function checkPublicationOptOut(note) {
  if (typeof note.original!=='string') return;
  const text=note.original.replace(/^\uFEFF/,'').replace(/\r\n?/g,'\n');
  const front=text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/);
  const properties=front?.[1]??(/^---[ \t]*\n/.test(text)?text:'');
  if (/^[ \t]*["']?confluence-sync-publish["']?[ \t]*:[ \t]*["']?false["']?[ \t]*(?:#.*)?$/im.test(properties) ||
      /<!--[ \t]*cfs:local-only[ \t]*-->/i.test(text)) {
    const error=new SyncError('This note is marked local only. Keep it on this PC or review its publication flag.');
    error.publicationBlocker='local-only';
    throw error;
  }
}

// A renderer can produce different PNG bytes for the same Markdown on
// another PC. This is a review hint only. Links may also have changed.
function reviewDiagramOutput(note,entry,row) {
  return Boolean(row.status==='Changed' && !row.move && !row.renamedFrom && !row.recovery &&
    entry?.id && !mappingInterrupted(entry) && !entry.structureMove && !entry.requiresReview &&
    entry.inputHash && entry.inputHash!==note.inputHash && entry.sourceHash && entry.sourceHash===note.sourceHash &&
    note.diagrams?.size && !note.assets?.size &&
    entry.remoteAttachments?.some(item=>/^cfs-[a-f0-9]{24}-mermaid\.png$/.test(item.title)));
}

async function publicationReview(app, client, profile, tree, catalog, options = {}) {
  const exclusionKey = syncExclusionKey(client.config), scope = syncExclusionGuard(client.config, exclusionKey);
  let nameError;
  try { nameError = await publicationNamespace(client, tree, catalog, profile); } catch (error) { if (error.name === "AbortError") throw error; nameError = error; }
  assertSyncExclusionKey(client.config, tree.exclusionKey ?? "");
  for (const note of tree.notes) assertSyncIncluded(client.config, note.path);
  client = client instanceof ReviewReads ? client : new ReviewReads(client);
  await client.preloadPages(tree.notes.map(note => profile.pages["file:" + note.path]?.id)
    .filter(id => id && catalog.has(id)));
  const config = client.config;
  const publisher = new Publisher(client, app, profile, async () => {}, false, options.structure === true);
  const folders = new Map([[config.source, { id: config.folderId }]]);
  const ids = new Map(Object.entries(profile.pages)
    .filter(([key, entry]) => key.startsWith("file:" + config.source + "/") && entry.id && catalog.has(entry.id))
    .map(([key, entry]) => [key.slice(5), entry.id]));
  reportReview(client, { phase: "folders", done: 0, total: tree.folders.length });
  let folderDone = 0;
  for (const path of tree.folders) {
    reportReview(client, { phase: "folders", current: path });
    const parent = folders.get(parentPath(path));
    try {
      const folderNameError = publicationNamespaceForPath(nameError, path);
      if (folderNameError) throw folderNameError;
      if (parent?.error) throw parent.error;
      const remote = await publisher.inspect("folder", profile.folders, "dir:" + path,
        tree.folderNames[path].title, parent?.id ?? null, catalog);
      if (remote) {
        const name=await reviewFolderName(client, remote, profile.folders['dir:' + path] ?? profile.retiredFolders?.['dir:' + path], folderLocalName(path), catalog);
        if (options.existingFoldersOnly && name.needsWrite) throw new SyncError(FOLDER_NAME_STALE);
      } else if (options.existingFoldersOnly) throw new SyncError(FOLDER_NAME_STALE);
      folders.set(path, { id: remote?.id ?? null });
    } catch (error) {
      if (error.name === "AbortError") throw error;
      folders.set(path, { error });
    }
    reportReview(client, { phase: "folders", done: ++folderDone, total: tree.folders.length });
  }
  let completed = 0;
  // Keep the entire namespace, hierarchy, page metadata and link resolution.
  // Only content checks can be restricted to the reviewed selection.
  const candidates = tree.notes.filter(note =>
    (!options.selectedPaths || options.selectedPaths.has(note.path)) &&
    !options.deferredContent?.has(profile.pages["file:" + note.path]?.id));
  reportReview(client, { phase: "outgoing", done: 0, total: candidates.length });
  const rows = await mapConcurrent(candidates, async note => {
    await client.check(); scope(); assertSyncIncluded(config, note.path);
    reportReview(client, { phase: "outgoing", current: note.path });
    const entry = profile.pages["file:" + note.path];
    const parent = folders.get(parentPath(note.path));
    const row = { path: note.path, inputHash: note.inputHash, title: note.title, id: entry?.id ?? null,
      renamedFrom: entry?.renamedFrom ?? null,
      dependencies: Array.from(new Set(note.dependencies.filter(path => path !== note.path && !ids.has(path)))) };
    if (note.mermaidCount) {
      row.mermaid = { count: note.mermaidCount, mode: note.mermaidMode,
        override: entry?.mermaidMode ?? "inherit", issue: note.mermaidIssue,
        configurable: Boolean(entry?.id && !mappingInterrupted(entry) && !entry.renamedFrom) };
    }
    try {
      // Never offer a publishing title for an unlinked, opted-out note.
      if (!entry) checkPublicationOptOut(note);
      const noteNameError = publicationNamespaceForPath(nameError, note.path);
      if (noteNameError) throw noteNameError;
      if (note.problem) throw note.problem;
      checkNoteMermaidMode(note, client.config, profile);
      if (!editorMatches(app, note.path, note.original)) throw new Error("Save the open editor before publication.");
      if (parent?.error) throw parent.error;
      const page = await publisher.inspect("page", profile.pages, "file:" + note.path,
        note.title, parent?.id ?? null, catalog);
      if (page && entry?.ticket && !entry.bodyHash && !entry.sourceHash && !entry.pending &&
          !entry.workingImport && !entry.workingCopy && (entry.creating || entry.id && entry.version === 1) && page.version.number === 1) {
        const stored = await client.page(page.id, undefined, true);
        confirmParent("page", stored, { id: numericId(page.id) }, parent?.id, note.title, client.spaceId);
        if (stored.version.number === 1 && stored.body?.storage?.value?.trim() === placeholder(entry)) {
          row.id = numericId(page.id);
          row.recovery = "create";
        }
      }
      row.version = page?.version.number ?? null;
      row.parent = page ? String(page.parentId) : null;
      let files;
      if (page && entry.remoteAttachments && !options.deferEmptyInventory?.(page,entry,note)) {
        files = await client.attachments(page.id);
        row.inventoryHash = await digest(JSON.stringify(attachmentInventory(files)));
        if (attachmentsConflict(entry, note, files)) {
          row.blocker = "remote-attachments";
          throw new Error("Confluence attachments changed. Review the conflict before publishing.");
        }
      }
      const htmlRefs=new Set();
      const output=resolvedStorage(note, app, client, ids, entry, htmlRefs);
      const htmlAssets=[];
      for (const asset of note.assets.values()) if (/\.html?$/i.test(asset.file.name)) {
        const reuse=files?.some(file=>file.title===asset.name && file.comment===asset.hash && file.fileSize===asset.data.byteLength);
        htmlAssets.push({name:asset.file.name,size:asset.data.byteLength,reuse:Boolean(reuse)});
      }
      for (const record of htmlRefs) htmlAssets.push({name:MANAGED_HTML.exec(record.title)[2],size:record.size,reuse:true});
      if (htmlAssets.length) row.htmlAssets=htmlAssets;
      row.outputHash = await digest(output);
      row.formatReviewRequired = Boolean(page && entry.bodyHash && (entry.formatRevision ?? 0) < MARKDOWN_FORMAT_REVISION &&
        entry.sourceHash === note.sourceHash && !preservePublishedBody(entry, note));
      if (row.formatReviewRequired) row.reason = translate(config.language,
        "Review this attachment change manually after the Markdown upgrade.");
      row.status = !page ? "New" : entry.creating || entry.pending ||
        page.title !== note.title || String(page.parentId) !== parent?.id ? "Changed" :
        preservePublishedBody(entry, note) ||
        await samePublishedOutput(client,page,entry,note,output,row.outputHash,files) ? "Unchanged" : "Changed";
      if (entry && (row.status!=='Unchanged' || entry.renamedFrom || entry.structureMove)) checkPublicationOptOut(note);
      if (options.structure === true) {
        row.dependencies = structureDependencies(profile, row);
        row.move = Boolean(entry?.renamedFrom || entry?.structureMove);
        row.from = entry?.renamedFrom ?? entry?.structureMove?.from ?? row.path;
        if (row.move && page) row.remote = await structureSnapshot(client, profile, 'file:' + row.path, catalog);
        if (row.move && row.status === 'Unchanged') row.status = 'Changed';
        row.content = row.status !== 'Unchanged' && (!row.move ||
          !preservePublishedBody(entry,note) && row.outputHash !== (entry?.outputHash ?? entry?.bodyHash));
      }
      if (reviewDiagramOutput(note,entry,row)) {
        row.diagramReview=true;
        row.reason=translate(config.language,'Markdown is unchanged. Review the rendered diagram and links before choosing to upload.');
      }
    } catch (error) {
      if (error.name === "AbortError") throw error;
      row.status = "Conflict";
      row.blocker = error.publicationBlocker ?? row.blocker ?? "other";
      if (accessFailure(error)) {row.blocker='access-denied';row.accessFailure=accessFailure(error);}
      if (error.htmlIssue) row.htmlIssue=error.htmlIssue;
      row.reason = localizedError(error, config.language);
    }
    reportReview(client, { phase: "outgoing", done: ++completed, total: candidates.length, current: note.path });
    return row;
  });
  const titles=uniqueSyncRows(tree.notes,note=>note.title.toLowerCase());
  const duplicate = rows.find(row => row.blocker==='duplicate-title' && titles.get(row.title.toLowerCase())===null);
  const duplicateNotice = duplicate ? new SyncError('Confluence requires unique names within a space, even in different folders. Duplicate name: {title}\n{paths}\nIn Check changes, choose Review duplicate titles to set distinct Confluence titles while keeping local filenames. Nothing was uploaded.', { title: duplicate.title, paths: tree.notes.filter(note => note.title.toLowerCase() === duplicate.title.toLowerCase()).map(note => note.path).join('\n') }) : null;
  const nameIssue = nameError || duplicateNotice;
  const folderRows = await reviewFolderCreation(app, client, profile, tree, catalog, nameError);
  scope();
  for (const row of rows) row.fingerprint = await digest(JSON.stringify(row));
  return { selectedFoldersOnly: usesCurrentFolderTitles(profile), target: publicationTarget(config), exclusionKey, connectionContext: config.connectionContext ?? null, rows, folderRows, folderHierarchy: tree.hierarchy ?? tree.folders, nameIssue: nameIssue ? localizedError(nameIssue, config.language) : null, source: config.source,
    destination: new URL(config.origin).hostname + " / " + config.folderId };
}

function checkedSelection(review, current, paths) {
  if ((review.exclusionKey ?? "") !== (current.exclusionKey ?? "")) throw new SyncError(SYNC_EXCLUSIONS_STALE);
  if (review.target !== current.target) throw new Error("The publication destination changed. Refresh the review.");
  if ((review.connectionContext ?? null) !== (current.connectionContext ?? null)) throw new SyncError(CONNECTION_STALE);
  const selected = new Set(paths);
  if (!selected.size) throw new Error("Select at least one eligible note.");
  if (!!review.selectedFoldersOnly !== !!current.selectedFoldersOnly) throw new SyncError(FOLDER_NAME_STALE);
  const wholeFolder = !review.scoped && !current.selectedFoldersOnly && selected.size === review.rows.length;
  const selectedParents = new Set([...selected].flatMap(path => ancestors(path, review.source)));
  const folderProof = plan => (plan.folderRows ?? []).filter(row => wholeFolder || selectedParents.has(row.path));
  const hierarchy = plan => (plan.folderHierarchy ?? (plan.folderRows ?? []).map(row => row.path)).filter(path => wholeFolder || selectedParents.has(path));
  if (JSON.stringify(folderProof(review)) !== JSON.stringify(folderProof(current)) || JSON.stringify(hierarchy(review)) !== JSON.stringify(hierarchy(current))) {
    throw new Error("A selected folder or its contents changed. Refresh the publication review.");
  }
  const ready = uniqueSyncRows(current.rows,row=>row.path);
  const previous = uniqueSyncRows(review.rows,row=>row.path);
  for (const path of selected) {
    const row = ready.get(path);
    const prior = previous.get(path);
    if (!prior || !row || !["New", "Changed"].includes(row.status) || row.fingerprint !== prior.fingerprint) {
      throw new Error("A selected note or page changed. Refresh the publication review.");
    }
    if (row.dependencies.some(dependency => !selected.has(dependency))) {
      throw new Error("Also select the unpublished notes referenced by your selection.");
    }
  }
  return selected;
}

async function checkPublicationInput(app, note, source, config, profile) {
  const scope = config ? syncExclusionGuard(config, note.exclusionKey ?? "", note.path) : () => {};
  scope();
  if (config) checkNoteMermaidMode(note, config, profile);
  const changed = () => { throw new Error("A selected note or page changed. Refresh the publication review."); };
  if (!unchangedSourcePaths(note, source)) changed();
  const inputs = [note.file, ...Array.from(note.assets.values(), asset => asset.file)];
  const stamp = file => JSON.stringify([file.stat?.ctime, file.stat?.mtime, file.stat?.size]);
  const revisions = inputs.map(stamp);
  const text = await app.vault.read(note.file);
  scope();
  const sourceHash = await digest(text);
  scope();
  if (!unchangedSourcePaths(note, source) || sourceHash !== note.sourceHash || !editorMatches(app, note.path, note.original)) changed();
  for (const [path, asset] of note.assets) {
    if (asset.file.path !== path || !visibleSourcePath(path, source)) changed();
    scope(); if (config) assertSyncIncluded(config, path);
    const data = await app.vault.readBinary(asset.file);
    scope(); if (config) assertSyncIncluded(config, path);
    if (data.byteLength > MAX_ATTACHMENT_BYTES) changed();
    const hash = await digest(data);
    if (!unchangedSourcePaths(note, source) || hash !== asset.hash) changed();
  }
  for (const asset of note.diagrams?.values() ?? []) {
    if (await digest(asset.data) !== asset.hash) changed();
  }
  scope();
  const finalHash = await digest(await app.vault.read(note.file));
  scope();
  if (!unchangedSourcePaths(note, source) || finalHash !== note.sourceHash ||
      !editorMatches(app, note.path, note.original) || inputs.some((file, index) => stamp(file) !== revisions[index])) changed();
}

async function publishSelection(app, client, profile, save, review, paths, control = {}) {
  const previousCheck = client.check;
  const scope = syncExclusionGuard(client.config, review.exclusionKey ?? "");
  client.check = async () => { scope(); await previousCheck?.(); await control.check?.(); scope(); };
  try {
    await client.check();
    return await publishReviewedSelection(app, client, profile, save, review, paths, control);
  } finally {
    client.check = previousCheck;
  }
}

async function publishReviewedSelection(app, client, profile, save, review, paths, control) {
  assertRemoteWrite(client);
  teamCheckPaths(client.config,profile,paths);
  control.stage?.({ phase: "revalidation", total: null });
  const selectedPaths=new Set(paths);
  const tree = await preparedNotes(app, client.config, () => client.check?.(), undefined, profile, undefined, control.stage,
    path=>selectedPaths.has(path));
  tree.source = client.config.source;
  const catalog = await client.catalog();
  const current = await publicationReview(app, client, profile, tree, catalog, {
    structure: control.structure === true, selectedPaths,
  });
  const selected = checkedSelection(review, current, paths);
  const subset = selectionTree(tree, selected, { wholeFolder: !review.scoped && !current.selectedFoldersOnly && selected.size === review.rows.length });
  // Re-read after remote preflight. A modal can stay open while local files change.
  for (const note of subset.notes) {
    await checkPublicationInput(app, note, client.config.source, client.config, profile);
  }
  const publisher = new Publisher(client, app, profile, save, false, control.structure === true);
  const moveRows = control.structure === true ? current.rows.filter(row => selected.has(row.path) && row.move && row.remote) : [];
  const moveBackups = [];
  for (const row of moveRows) moveBackups.push(await saveRemoteBackup(app, client, profile, row, () => control.check?.(), undefined, structureSnapshot));
  await publisher.plan(subset, catalog);
  return publisher.publish(subset, catalog, {
    ...control,
    beforeMutation: async (kind, key) => {
      await control.beforeMutation?.(kind, key);
      for (const receipt of moveBackups) await verifyRemoteBackup(app, client.config, receipt);
      const row = kind === 'page' ? moveRows.find(row => 'file:' + row.path === key) : null;
      if (row) {
        if (profile.pages[key]?.id !== row.id) throw new SyncError(STRUCTURE_STALE);
        await structureSnapshot(client, profile, key, await client.catalog());
      }
    },
    check: async note => {
      await control.check?.(note);
      for (const selectedNote of note ? [note] : subset.notes) {
        await checkPublicationInput(app, selectedNote, client.config.source, client.config, profile);
      }
    },
  });
}

class PublicationModal extends ConnectionScopedModal {
  constructor(plugin, review, options = {}) {
    super(plugin);
    this.plugin = plugin;
    this.review = review;
    this.scopePath = options.scopePath ?? null;
    this.scopeId = options.scopeId ?? null;
    this.noteSelection = new Set((options.selectedPaths ?? []).filter(path =>
      this.scopedRows().some(row => row.path === path && this.eligible(row))));
    this.t = (message, values) => plugin.t(message, values);
  }

  scopedRows() { return this.scopePath ? this.review.rows.filter(row => row.path === this.scopePath && (!this.scopeId || String(row.id) === this.scopeId)) : this.review.rows; }
  eligible(row) { return ["New", "Changed"].includes(row.status) && (!this.scopePath || !row.dependencies.length); }

  onOpen() {
    this.opened = true; this.cancelled = false;
    if (!requireConnectionEntry(this.plugin, this)) return;
    this.contentEl.addClass("cfs-publication");
    this.render();
  }

  onClose() {
    this.opened = false;
    this.cancelled = true;
    stopReviewProgress(this); this.contentEl.empty();
    this.afterResolution?.();
    this.afterResolution=null;
  }

  render() {
    const { contentEl, t, review } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Review publication") });
    contentEl.createEl("p", { text: review.source + " → " + review.destination });
    if (review.nameIssue) contentEl.createEl("p", { cls: "cfs-name-alert", text: review.nameIssue, attr: { role: "alert" } });
    const counts = ["New", "Changed", "Unchanged", "Conflict"].map(status =>
      t(status) + " " + this.scopedRows().filter(row => row.status === status).length);
    contentEl.createEl("p", { text: counts.join(" · "), attr: { role: "status", "aria-live": "polite" } });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Selecting all documents also creates included empty folders. Use whole-folder review to create folders without uploading documents.") });
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status" } });
    mountReviewProgress(this, contentEl);
    if (this.scopePath) {
      contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Reviewing only the document you saved.") });
      if (!this.scopedRows().length) contentEl.createEl("p", { text: t("The saved note link changed. Check changes again.") });
      if (this.scopedRows().some(row => row.dependencies.length)) contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Linked documents also need publication. Review all documents to select them together.") });
    }
    const controls = new Setting(contentEl);
    if (!this.scopePath) controls.addButton(button => button.setButtonText(t("Select eligible notes")).setDisabled(this.busy)
      .onClick(() => {
        this.noteSelection = new Set(this.scopedRows().filter(row => this.eligible(row) && !row.diagramReview).map(row => row.path));
        this.render();
      }));
    if (!this.scopePath) controls.addButton(button => button.setButtonText(t("Clear selection")).setDisabled(this.busy)
      .onClick(() => { this.noteSelection.clear(); this.render(); }));
    controls.addButton(button => button.setButtonText(t("Refresh review")).setDisabled(this.busy).onClick(() => this.refresh()));
    if (this.scopePath && (!this.scopedRows().length || this.scopedRows().some(row => row.dependencies.length))) {
      controls.addButton(button => button.setButtonText(t("Review all documents")).setDisabled(this.busy).onClick(() => this.openAll()));
    }
    if (this.busy) controls.addButton(button => button.setButtonText(t("Cancel"))
      .onClick(() => { this.cancelled = true; this.status = t("Stopping reads; waiting for any active write…"); this.render(); }));
    if (!this.scopePath) new Setting(contentEl).setName(t("Filter notes")).addText(input => input.setValue(this.filter ?? "")
      .setPlaceholder(t("Title or folder")).setDisabled(this.busy).onChange(value => {
        this.filter = value;
        this.renderRows();
      }));
    this.rowsEl = contentEl.createDiv({ cls: "cfs-publication-rows" });
    this.renderRows();
    new Setting(contentEl).setName(t("Selected notes: {count}", { count: this.noteSelection.size }))
      .addButton(button => {
        this.publishButton = button;
        button.setButtonText(t("Publish selected")).setCta()
          .setDisabled(this.busy || !this.noteSelection.size)
          .onClick(() => this.publish());
      });
  }

  renderRows() {
    const { rowsEl, t } = this;
    rowsEl.empty();
    const query = normalized(this.filter ?? "").trim().toLowerCase();
    for (const row of this.scopedRows().filter(item => normalized(item.path).toLowerCase().includes(query))) {
      const description = row.reason ?? (row.renamedFrom ? t("Linked page moved from {path}", { path: row.renamedFrom }) : row.dependencies.length ?
        t("Also required: {paths}", { paths: row.dependencies.join(", ") }) : row.id ? "Confluence " + row.id + " · v" + row.version : "");
      const setting = new Setting(rowsEl).setName(t(row.status) + " · " + row.path).setDesc(description);
      if (["New", "Changed"].includes(row.status)) setting.addButton(button => button.setButtonText(t("Preview conversion"))
        .setDisabled(this.busy).onClick(() => openPublicationPreview(this, this.review, row.path)));
      setting.addToggle(toggle => toggle.setValue(this.noteSelection.has(row.path))
          .setDisabled(this.busy || !this.eligible(row)).onChange(enabled => {
            if (enabled) this.noteSelection.add(row.path);
            else this.noteSelection.delete(row.path);
            this.render();
          }));
    }
  }

  async openAll() {
    if (this.busy || !this.opened) return;
    this.busy = true; startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this);
      const review = await this.plugin.preparePublication(modalProgressOptions(this));
      assertRemoteConnection(this.plugin, this);
      if (!this.opened) return;
      const panel = new PublicationModal(this.plugin, review);
      this.close(); panel.open();
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { stopReviewProgress(this); this.busy = false; if (this.opened) this.render(); }
  }

  async refresh() {
    if (this.busy || !this.opened) return;
    this.busy = true;
    startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this);
      const review = await this.plugin.preparePublication(modalProgressOptions(this));
      assertRemoteConnection(this.plugin, this);
      this.review = review;
      this.noteSelection.clear();
      this.status = "";
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }

  async publish() {
    if (this.busy || !this.opened) return;
    this.busy = true;
    this.cancelled = false;
    const paths = Array.from(this.noteSelection);
    this.render();
    try {
      activateRemoteConnection(this.plugin, this);
      if (this.scopePath && paths.some(path => !this.scopedRows().some(row => row.path === path && this.eligible(row)))) {
        throw new Error("Select at least one eligible note.");
      }
      if (!await this.plugin.confirm(this.t("Publish selected"),
        this.t("Publish {count} selected notes to {destination}?", { count: paths.length, destination: this.review.destination }) + "\n" + this.t("Selecting all documents also creates included empty folders. Use whole-folder review to create folders without uploading documents."),
        this.t("Publish")) || !this.opened) return;
      assertRemoteConnection(this.plugin, this); startReviewProgress(this); this.render();
      const updated = await this.plugin.operation("Publish selected", modalProgressTask(this, ({ client, profile, save }) =>
        publishSelection(this.app, client, profile, save, this.review, paths, {
          check: () => {
            assertRemoteConnection(this.plugin, this);
            if (this.cancelled || this.plugin.unloaded) {
              const error = new Error("The operation was cancelled. Completed changes are preserved.");
              error.name = "AbortError";
              throw error;
            }
            if (publicationTarget(validatedConfig(this.plugin.data.settings)) !== this.review.target) {
              throw new Error("The publication destination changed. Refresh the review.");
            }
          },
          stage: event => { this.scanProgress?.report(event); updateReviewProgress(this); },
          progress: (done, total, path) => {
            this.status = this.t("Publishing {done}/{total}: {path}", { done, total, path });
            if (this.opened) this.render();
          },
        })), modalProgressOptions(this));
      if (this.afterResolution && updated) this.resolutionPublished=true;
      this.status = this.t("Published {count} selected notes.", { count: updated });
      this.review = await this.plugin.preparePublication(modalProgressOptions(this));
      this.noteSelection.clear();
    } catch (error) {
      this.status = localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
    }
  }
}
