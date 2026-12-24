async function prepareConflict(app, client, profile, page, skipHistory=false) {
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
  let prior=null;
  if (!replacement && !skipHistory) {
    try { prior=page.version.number===entry.version ? latest : await checkedBody(reads,page,entry.version,logical.exclusionTrail); }
    catch (error) {
      // The selected current page must always be readable. Only its historical
      // version is optional for a manual two-way comparison.
      if (!(error instanceof ApiError && [403,404].includes(error.status))) throw error;
    }
  }
  const url = client.pageUrl(page.id);
  await checkReviewedLogicalRead(client, { id: String(page.id), ...logical }, profile);
  const files = await client.attachments(page.id);
  const imageRecords = conversionImageRecords(files);
  const baseImages = page.version.number === entry.version ? imageRecords : entry.importImages ?? [];
  scope(); assertSyncIncluded(client.config, path);
  await checkReviewedLogicalRead(client, { id: String(page.id), ...logical }, profile);
  const remote = entry.workingCopy ? await reviewWorkingText(reads,latest,url,imageRecords) :
    await fromStorage(latest, url, new Map(), false, imageRecords);
  const base = prior===null ? replacement?.baseText ?? '' : prior===latest && baseImages===imageRecords ?
    remote : await fromStorage(prior, url, new Map(), Boolean(entry.workingCopy), baseImages);
  const inventory = attachmentInventory(files);
  const draft = prior===null ? null : await verifiedMergeDraft(entry,prior,base,original,remote,inventory);
  return { ...logical, id: String(page.id), exclusionKey, path, original, local: original, base, draft,
    baseAvailable: prior!==null || typeof replacement?.baseText === 'string',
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
  const checkEntry=async()=>{
    if (!review.category) return;
    client.config.checkLocalPathWrite?.();
    assertLocalPathOwnership(client.config,path,'page');
    workingOwnersCheck(client,profile,review.id,path);
    if (profile.pages['file:'+path]!==entry || await digest(JSON.stringify(entry))!==review.entryHash)
      throw new SyncError(RESOLUTION_STALE);
  };
  await checkEntry();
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
  await checkEntry();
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
  const result={backup,path,afterHash:await digest(text)};
  if (review.category) Object.assign(result,{matchesRemote:text===review.remote,proof:await resolutionProof({...review,original:text}),entryHash:await digest(JSON.stringify(entry))});
  return result;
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
  constructor(plugin, review, options={}) {
    super(plugin);
    this.plugin = plugin; resetContentBackupChoice(this);
    this.review = review;
    this.text = review.original;
    this.flow=options.flow;
    const warm=this.flow?.precomputed,local=this.visibleText(review.local);
    this.mergeModel=warm && warm.local===local && warm.remote===review.remote ? warm.model : markdownMergeModel(local,review.remote);
    this.mergeChoices = new Map();
    this.onSaved=options.onSaved;
    this.guided=Boolean(review.category);
    if (options.side==='local' || options.side==='remote') {
      this.text=review[options.side];
      this.chosen=true;
      for (const segment of this.mergeModel.segments) if (segment.type==='change') this.mergeChoices.set(segment.index,options.side);
    }
    this.t = (message, values) => plugin.t(message, values);
  }

  onOpen() {
    if (!this.savedResult) resetContentBackupChoice(this);
    this.opened = true;
    this.modalEl.classList.add("cfs-conflict-modal");
    this.contentEl.addClass("cfs-conflict");
    if (this.flow && !this.shortcut) this.contentEl.addEventListener('keydown',this.shortcut=event=>{
      if (this.busy || event.isComposing || event.repeat || !this.opened || this.savedResult) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target!==this.editor) {
        if (['ArrowUp','ArrowDown'].includes(event.key)) {
          event.preventDefault();this.navigateNote(event.key==='ArrowDown'?1:-1);
        } else if (['Digit1','Digit2'].includes(event.code) && !this.manualDraft && this.mergeModel.changes) {
          event.preventDefault();
          this.chooseSection(this.mergeActive??0,event.code==='Digit1'?'local':'remote');
        }
      } else if ((event.ctrlKey || event.metaKey) && event.key==='Enter') {
        event.preventDefault();void this.apply();
      }
    });
    this.render();
  }

  onClose() {
    this.opened = false;
    if (this.shortcut) this.contentEl.removeEventListener('keydown',this.shortcut);
    this.shortcut=null;
    stopReviewProgress(this); this.modalEl.classList.remove("cfs-conflict-modal");
    this.contentEl.empty();
    if (!this.busy) this.notifySaved();
  }

  navigateNote(step) {
    if (this.busy || !(step>0?this.flow?.next:this.flow?.previous)) return;
    this.advance=step;
    this.close();
  }

  draftSnapshot() {
    return {text:this.text,manualDraft:this.manualDraft,chosen:this.chosen,mergeChoices:new Map(this.mergeChoices)};
  }

  restoreDraft(state) {
    if (!state || this.busy) return;
    this.previousDraft=this.draftSnapshot();
    Object.assign(this,state,{mergeChoices:new Map(state.mergeChoices),modified:true});
    this.editor.value=this.visibleText(this.text);
    this.updateMergeControls();
  }

  notifySaved() {
    if (this.flow && !this.notified) {
      this.notified=true;
      rememberResolutionDraft(this);
      if (!this.savedResult && !this.uploadPanel) return this.flow.onLeave();
    }
    if (!this.onSaved || (!this.savedResult && !this.uploadPanel)) return;
    const callback=this.onSaved;
    this.onSaved=null;
    const refresh=()=>void callback(this.savedResult,this.uploadPanel?.resolutionPublished===true);
    if (this.uploadPanel) this.uploadPanel.afterResolution=()=>{
      if (this.savedResult || this.uploadPanel.resolutionPublished) refresh();
      else this.flow?.onLeave();
    };
    else refresh();
  }

  visibleText(text) {
    const {marker,remote}=this.review;
    return marker && text!==remote && text.startsWith(marker) ? text.slice(marker.length) : text;
  }

  draftText(body) {
    const {marker,remote}=this.review;
    return marker && body!==remote && !body.startsWith(marker) ? marker+body : body;
  }

  pendingChoices() {
    if (!this.guided || this.chosen || this.manualDraft) return 0;
    return this.mergeModel.supported && this.mergeModel.changes ? this.mergeModel.changes-this.mergeChoices.size : 1;
  }

  keepingPC() { return this.review.category==='Kept' && this.text===this.review.original; }
  canReviewUpload() { return !this.plugin.data.settings.downloadOnly && !usesCurrentFolderTitles(activePathProfile(this.plugin)); }

  render() {
    const { contentEl, t, review } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Compare both versions") });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: review.path + " · " + (review.baseVersion===review.version ?
      t('Confluence unchanged · v{version}',{version:review.version}):"Confluence v" + review.baseVersion + " → v" + review.version) });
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
    if (this.flow) {
      const {index,total,previous,next,parent}=this.flow;
      const nav=middle.createDiv({cls:'cfs-resolution-buttons cfs-note-nav'});
      if(total>1) {
        nav.createEl('strong',{text:t('Note {index} of {total}',{index:index+1,total})});
        resolutionButton(nav,t('Previous note'),()=>this.navigateNote(-1)).disabled=this.busy||!previous;
        resolutionButton(nav,t('Skip for now'),()=>this.navigateNote(1)).disabled=this.busy||!next;
      }
      const previousDraft=parent.resolutionDrafts?.get(resolutionDraftKey(this));
      if (previousDraft) resolutionButton(nav,t('Resume unsaved draft'),()=>this.restoreDraft(previousDraft)).disabled=this.busy;
      this.undoDraft=resolutionButton(nav,t('Undo draft change'),()=>this.restoreDraft(this.previousDraft));
      nav.createSpan({cls:'cfs-field-hint',text:t('This review keeps up to 20 drafts. Ctrl/Cmd+Enter to review saving.')+
        (total>1?' '+t('Alt+↑/↓ to switch notes.'):'')});
    }
    if (this.mergeModel.supported && this.mergeModel.changes) this.renderMerge(middle);
    else {
      renderTextDiff(middle, this.visibleText(review.local), review.remote, t, {document:{plugin:this.plugin,path:review.path}});
      if (!this.mergeModel.supported) middle.createEl("p", { cls: "cfs-field-hint", text: t("Section selection is unavailable for this document. Choose a whole version or edit the draft.") });
    }
    const baseline = middle.createEl("details", { cls: "cfs-conflict-baseline" });
    baseline.createEl("summary", { text: t("Previous baseline") });
    if (this.review.baseAvailable === false) baseline.createEl('p', { text: t('The previous version is unavailable. Compare PC and Confluence text manually.') });
    let baselineLoaded = false;
    baseline.addEventListener("toggle", () => {
      if (!baseline.open || baselineLoaded || review.baseAvailable===false) return;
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
    if (this.guided) {
      const nav=middle.querySelector('.cfs-note-nav');
      if (nav) nav.after(choices.settingEl,this.draftStatus);
      else middle.prepend(choices.settingEl,this.draftStatus);
      choices.addButton(button=>button.setButtonText(t('Edit result')).setDisabled(this.busy).onClick(()=>{
        this.editor.scrollIntoView({block:'center'});this.editor.focus();
      }));
      choices.setDesc(t('Choose a whole version above the differences, select each section, or edit the draft below.'));
    }
    if (this.guided) {
      middle.createEl('p',{cls:'cfs-field-hint',text:t('Unchosen sections use PC text in this draft. Editing it directly switches to manual merge.')});
    }
    const editor = this.editor = middle.createEl("textarea", { cls: "cfs-resolution", attr: { "aria-label": t("Resolution text") } });
    if (typeof review.draft === 'string' && this.mergeModel.supported) {
      const comparison=middle.createEl('details',{cls:'cfs-draft-preview'});
      comparison.createEl('summary',{text:t('Compare PC note with suggested merge')});
      comparison.addEventListener('toggle',()=>{
        if (comparison.open && !comparison.querySelector('.cfs-text-diff'))
          renderTextDiff(comparison,this.visibleText(review.local),this.visibleText(review.draft),t,{rightLabel:'Suggested merge'});
      });
      choices.addButton(button=>(this.mergeDraftButton=button).setButtonText(t('Merge separate edits')).setDisabled(this.busy)
        .onClick(()=>{
          if (this.busy || this.savedResult || this.manualDraft) return;
          this.previousDraft=this.draftSnapshot();this.modified=true;
          this.text = review.draft; editor.value = this.visibleText(this.text);
          this.chosen=true; this.manualDraft = true; this.updateMergeControls();
          this.manualHint.textContent = t('Combined draft ready. Review it before saving.');
          editor.focus();
        }));
    }
    editor.value = this.visibleText(this.text);
    editor.disabled = Boolean(this.busy);
    editor.addEventListener("input", () => {
      if (!this.manualDraft) this.previousDraft=this.draftSnapshot();
      this.modified=true;
      this.text = this.draftText(editor.value);
      this.manualHint.textContent = t("You are editing the draft directly. Fill with a whole version to use section selection again.");
      this.manualDraft = !this.mergeModel.supported || editor.value !== composeMarkdownMerge(this.mergeModel, this.mergeChoices);
      this.updateMergeControls();
    });
    if (this.flow) {
      const preview=middle.createEl('details',{cls:'cfs-draft-preview'});
      preview.createEl('summary',{text:t('Preview saved result')});
      this.preview=preview.createDiv({cls:'cfs-resolution-preview'});
      preview.addEventListener('toggle',()=>{if(preview.open) previewResolution(this.preview,editor.value,t);});
    }
    if (this.status) middle.createEl("p", { text: this.status, attr: { role: "status" } });
    renderContentBackupChoice(this, contentEl);
    const actions = new Setting(contentEl);
    actions.settingEl.addClass("cfs-conflict-actions");
    this.actions=actions;
    actions.setDesc(t("Upload review checks the latest version again."))
      .addButton(button => (this.saveButton=button).setButtonText(t("Save resolution locally")).setCta()
        .setDisabled(this.busy).onClick(() => this.apply()));
    if (this.flow?.next) actions.addButton(button=>(this.nextSave=button).setButtonText(t('Save and open next note'))
      .onClick(()=>this.apply(false,true)));
    this.reviewUploadButton=null;
    if (this.canReviewUpload()) actions.addButton(button => (this.reviewUploadButton=button).setButtonText(t("Save and review upload"))
        .setDisabled(this.busy).onClick(() => this.apply(true)));
    this.updateMergeControls();
  }


  chooseWhole(side) {
    if (this.busy || this.savedResult) return;
    this.previousDraft=this.draftSnapshot();this.modified=true;
    this.mergeChoices = new Map(this.mergeModel.segments.filter(segment => segment.type === "change").map(segment => [segment.index, side]));
    this.chosen=true; this.text = this.review[side]; this.manualDraft = false;
    this.editor.value = this.visibleText(this.text); this.updateMergeControls();
  }

  chooseSection(index, side) {
    if (this.busy || this.savedResult || this.manualDraft || !this.mergeModel.supported) return;
    this.previousDraft=this.draftSnapshot();this.modified=true;
    this.mergeChoices.set(index, side);
    this.text = this.draftText(composeMarkdownMerge(this.mergeModel, this.mergeChoices));
    this.editor.value = this.visibleText(this.text); this.updateMergeControls();
  }

  updateMergeControls() {
    if(this.undoDraft) this.undoDraft.disabled=Boolean(this.busy || !this.previousDraft);
    if(this.preview?.parentElement.open) this.preview.parentElement.open=false;
    this.mergeDraftButton?.setDisabled(Boolean(this.busy || this.savedResult || this.manualDraft));
    for (const { button, index, side } of this.mergeButtons ?? []) {
      button.disabled = Boolean(this.busy || this.savedResult || this.manualDraft);
      const active=!this.manualDraft && (this.mergeChoices.get(index) ?? (this.guided?null:"local")) === side;
      button.setAttribute("aria-pressed", String(active));
    }
    if (this.manualHint) this.manualHint.hidden = !this.manualDraft;
    if (this.draftStatus) {
      const pending=this.pendingChoices();
      if (this.nextPending) this.nextPending.hidden=pending===0;
      const local = !pending && this.text === this.review.local, remote = !pending && this.text === this.review.remote;
      if (this.guided) {
        if (this.nextPending) this.nextPending.disabled=Boolean(this.busy || !pending);
        this.nextSave?.setDisabled(Boolean(this.busy || pending || this.keepingPC()));
        this.saveButton.setDisabled(Boolean(this.busy || pending || this.keepingPC()));
        this.reviewUploadButton?.setDisabled(Boolean(this.busy || pending || remote))
          .setButtonText(this.t(this.keepingPC()?'Open upload review':'Save and review upload'));
        this.actions.setDesc(this.t(pending?'Select a version before saving.':this.keepingPC()?
          'Your PC text is already kept. Close to leave it unchanged.':remote?
          'Saving replaces the PC note with Confluence text. No upload is needed.':
          'Saving keeps this draft on the PC. Confluence will stay unchanged.'));
      }
      this.wholeChoices[0].setAttribute('aria-pressed',String(local));
      this.wholeChoices[1].setAttribute('aria-pressed',String(remote));
      const label = local ? 'Draft matches the PC note' : remote ? 'Draft matches Confluence' :
        !this.manualDraft || this.text === this.review.draft ? 'Combined draft' : 'Custom draft';
      this.draftStatus.textContent = pending ? this.t(this.mergeModel.supported && this.mergeModel.changes?
        'Choose a side for {count} more sections.':'Choose a version or edit the draft.',{count:pending}):this.t(label);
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
    const counts=new Map();
    for (const segment of this.mergeModel.segments) {
      if (segment.type === "context") { renderTextDiff(root, segment.local, segment.remote, t, { compact: true, wordBudget }); continue; }
      const region = root.createDiv({ cls: "cfs-merge-region", attr: { tabindex: "-1", role: "group", "data-merge-section": String(segment.index),
        "aria-label": t("Section {index} of {count}", { index: segment.index + 1, count: this.mergeModel.changes }) } });
      regions.push(region);
      if (this.flow) region.addEventListener('focusin',()=>navigate(segment.index-this.mergeActive,false));
      const choices = region.createDiv({ cls: "cfs-merge-choices" });
      choices.createSpan({ text: t("Section {index}", { index: segment.index + 1 }) });
      for (const [side, label] of [["local", "Use PC section"], ["remote", "Use Confluence section"]]) {
        const button = choices.createEl("button", { text: t(label), attr: { type: "button", "data-merge-side": side,
          "aria-label": t("{side} for section {index}", { side: t(side === "local" ? "PC note" : "Confluence"), index: segment.index + 1 }) } });
        button.addEventListener("click", () => this.chooseSection(segment.index, side));
        this.mergeButtons.push({ button, index: segment.index, side });
      }
      renderTextDiff(region, segment.local, segment.remote, t, { compact: true, wordBudget, document,
        onKinds:this.flow?kinds=>{for(const [key,n] of kinds) counts.set(key,(counts.get(key)??0)+n);}:null });
    }
    if (counts.size) {
      const label=[...counts].map(([kind,count])=>t(DIFF_SUMMARIES[kind],{count})).join(' · ');
      toolbar.after(root.createDiv({cls:'cfs-field-hint',text:label}));
    }
    const navigate = (step, focus) => {
      this.mergeActive = Math.max(0, Math.min(regions.length - 1, (this.mergeActive ?? 0) + step));
      regions.forEach((region, index) => region.classList.toggle("cfs-merge-active", index === this.mergeActive));
      position.textContent = t("Section {index} of {count}", { index: this.mergeActive + 1, count: regions.length });
      previous.disabled = this.mergeActive === 0; next.disabled = this.mergeActive === regions.length - 1;
      if (focus) { regions[this.mergeActive].focus({ preventScroll: true }); regions[this.mergeActive].scrollIntoView?.({ block: "nearest" }); }
    };
    previous.addEventListener("click", () => navigate(-1, true)); next.addEventListener("click", () => navigate(1, true));
    if (this.guided) {
      this.nextPending=toolbar.createEl('button',{text:t('Next undecided section'),attr:{type:'button'}});
      this.nextPending.addEventListener('click',()=>{
        if (this.busy || !this.pendingChoices()) return;
        for (let step=1;step<=regions.length;step++) {
          const index=(this.mergeActive+step)%regions.length;
          if (!this.mergeChoices.has(index)) { navigate(index-this.mergeActive,true);break; }
        }
      });
    }
    if (this.flow) toolbar.createSpan({cls:'cfs-field-hint',text:t('Alt+1 PC · Alt+2 Confluence')});
    if (this.flow && regions.length===1) {
      previous.hidden=next.hidden=position.hidden=true;
    }
    navigate(0, false);
  }

  async apply(reviewUpload = false, advance=false) {
    if (this.busy || !this.opened || this.pendingChoices() || (reviewUpload && (!this.canReviewUpload() ||
        this.guided && this.text===this.review.remote)) || this.keepingPC() && !reviewUpload) return;
    this.busy = true;
    this.render();
    try {
      this.checkConnection();
      const keep=this.keepingPC();
      const policy = keep ? null : reviewedContentBackup(this);
      if ((!keep && !this.savedResult && !await this.plugin.confirm(this.t("Save resolution locally"),
        this.t("Save {path} and accept Confluence v{version} as the new baseline?",
          { path: this.review.path, version: this.review.version }) + "\n" +
          (this.guided?this.draftStatus.textContent+' · '+this.t('Confluence will not change during this save.')+'\n':'') +
          contentBackupConfirmation(this, policy), this.t("Apply changes"))) || !this.opened) return;
      this.checkConnection(); startReviewProgress(this); this.render();
      const result = keep ? {path:this.review.path,afterHash:await digest(this.review.original)} :
        this.savedResult ??= await this.plugin.operation("Resolve text conflict", modalProgressTask(this, ({ client, profile, save }) =>
        resolveConflict(this.app, client, profile, save, this.review, this.text, receipt => this.plugin.recordBackup(receipt), policy)), modalProgressOptions(this,{readOnly:true}));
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
      this.status = this.t(this.text===this.review.remote?'Saved on this PC. Confluence already matches; no upload is needed.':
        this.plugin.data.settings.downloadOnly?'PC edits kept. Future downloads will protect these edits.':
        'Saved on this PC. Review an upload to share these edits.');
      this.advance=advance && this.flow?.next ? 1 : 0;
      this.close();
      if (!this.advance) new Notice(this.status);
      return result;
    } catch (error) {
      this.status = (this.savedResult ? this.t("Saved locally. Could not open upload review.") + " " : "") + localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
      else this.notifySaved();
    }
  }
}
