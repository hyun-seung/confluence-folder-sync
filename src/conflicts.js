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
  const links=await publishedHtmlLinks(app,client.config,file,original,entry,imageRecords);
  const remote = links.size ? await linkedHtmlText(latest,url,imageRecords,links,Boolean(entry.workingCopy)) :
    entry.workingCopy ? await reviewWorkingText(reads,latest,url,imageRecords) :
    await fromStorage(latest, url, new Map(), false, imageRecords);
  const base = prior===null ? replacement?.baseText ?? '' : prior===latest && baseImages===imageRecords ?
    remote : await fromStorage(prior, url, links, Boolean(entry.workingCopy), baseImages);
  const inventory = attachmentInventory(files);
  const plan = prior===null ? null : await verifiedMergePlan(entry,prior,base,original,remote,inventory);
  return { ...logical, id: String(page.id), exclusionKey, path, original, htmlLinks:[...links.values()], local: original, base, draft:plan?.draft??null, verifiedModel:plan?.model,
    baseAvailable: prior!==null || typeof replacement?.baseText === 'string',
    connectionReviewHash: await digest(JSON.stringify(replacement ?? null)),
    remote, version: page.version.number, baseVersion: entry.version,updatedAt:reviewVersionTime(page.version),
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
    if (!review.category && !review.workingAncestors) return;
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
    const [page,inventory] = review.workingAncestors ? await mapConcurrent([
      () => client.page(review.id, undefined, true), () => client.attachments(review.id),
    ],read=>read()) : [await client.page(review.id, undefined, true)];
    scope();
    if (!review.workingAncestors) await checkReviewedLogicalRead(client, review, profile);
    if (review.category && String(page.id)===review.id && page.status==='current' &&
        String(page.spaceId)===client.spaceId && page.title===review.title && String(page.parentId)===review.parent &&
        Number.isSafeInteger(page.version?.number) && page.version.number>review.version)
      throw new NewerResolutionVersion(review.version,page.version.number);
    const files = review.workingAncestors ? inventory : await client.attachments(review.id);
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
  // A proven selection was just read by prepareReviewedResolution. Without
  // a backup there is no intervening write. Keep the final live check below.
  const provenSelection=review.category && review.proof;
  if (policy.contentBackup || (!review.workingAncestors && !provenSelection)) {
    await checkRemote();
    await client.check?.();
    scope();
  }
  const copied = await saveNoteBackup(app, client.config, path, review.original, text, recordBackup, policy);
  const backup = copied?.backup ?? null;
  await checkRemote();
  await client.check?.();
  scope();
  const localInputsGuard = await verifyLocalInputs?.(false);
  await checkEntry();
  const checkHtml=review.htmlLinks?.length ? await verifyHtmlBeforeWrite(app,client.config,file,review.htmlLinks) : null;
  const replace = current => {
    localInputsGuard?.();
    checkHtml?.();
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
      if (review.htmlDownload) entry.htmlDownload=structuredClone(review.htmlDownload);
      else if (review.htmlLinks?.some(link=>note.assets.get(link.localPath)?.hash!==link.hash))
        throw htmlLinkIssue('contents');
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
    this.flow=options.flow;
    this.onSaved=options.onSaved;
    this.t = (message, values) => plugin.t(message, values);
    this.initializeComparison(review,options);
  }

  initializeComparison(review,options={}) {
    this.review = review;
    this.text = review.original;
    this.chosen=this.manualDraft=this.modified=this.outdated=false;
    this.previousDraft=this.mergeActive=this.filterOverlaps=null;
    const warm=this.flow?.precomputed,local=this.visibleText(review.local);
    this.threeWay=review.category==='Both' && Boolean(review.verifiedModel);
    this.mergeModel=this.threeWay ? review.verifiedModel :
      warm && warm.local===local && warm.remote===review.remote ? warm.model : markdownMergeModel(local,review.remote);
    this.mergeChoices = independentChoices(this.mergeModel);
    if (this.mergeChoices.size) this.text=this.draftText(composeMarkdownMerge(this.mergeModel,this.mergeChoices));
    this.overlaps=this.mergeModel.segments.filter(section=>section.source==='both').map(section=>section.index);
    this.onlyOverlaps=Boolean(this.overlaps.length && this.mergeChoices.size && !options.side);
    this.guided=Boolean(review.category);
    if (options.side==='local' || options.side==='remote') {
      this.text=review[options.side];
      this.chosen=true;
      for (const segment of this.mergeModel.segments) if (segment.type==='change') this.mergeChoices.set(segment.index,options.side);
    }
  }

  async refreshComparison() {
    if (this.busy || !this.opened || !this.guided || this.savedResult ||
        [...this.mergeChoices.values()].some(choice=>choice?.editing)) return;
    const previous=this.review, state=this.draftSnapshot();
    const guard=()=>{
      this.checkConnection();
      if (!this.opened || this.review!==previous) throw new SyncError(RESOLUTION_STALE);
    };
    this.busy=true;this.status=this.t('Reading page content');this.render();
    try {
      guard();
      const next=await this.plugin.withConnection(({client,profile})=>
        prepareReviewedResolution(this.app,client,profile,previous,false,true),
        {check:guard,readOnly:true,ephemeralProfile:true});
      guard();
      if (previous.version===next.version) {
        if (this.outdated) throw new SyncError(RESOLUTION_STALE);
        this.status=this.t('Already comparing Confluence v{version}. Your draft is unchanged.',{version:next.version});
        return;
      }
      const kept=retainedSectionChoices(previous,next,state);
      const reference=this.modified || this.chosen || !this.lastComparison?.draft ?
        {text:this.visibleText(state.text),version:previous.version} : this.lastComparison.draft;
      rememberResolutionDraft(this);
      this.lastComparison={version:previous.version,remote:previous.remote,draft:reference};
      this.initializeComparison(next);
      for (const [index,choice] of kept) this.mergeChoices.set(index,choice);
      if (kept.size) {
        this.text=this.draftText(composeMarkdownMerge(this.mergeModel,this.mergeChoices));
        this.modified=true;
      }
      this.status=this.t('Now comparing v{version}. Unchanged choices kept: {count}. Review the new draft before saving.',
        {version:next.version,count:kept.size});
    } catch (error) {
      this.status=localizedError(error,this.plugin.language);
    } finally {
      this.busy=false;
      if (this.opened) this.render();
      else this.notifySaved();
    }
  }

  renderLastComparison(host) {
    const {review,t,lastComparison:old}=this;
    if (!old) return;
    const details=host.createEl('details',{cls:'cfs-draft-preview cfs-last-comparison'});
    details.createEl('summary',{text:t('Changes since v{before} → v{after} and previous draft',
      {before:old.version,after:review.version})});
    details.addEventListener('toggle',()=>{
      if (!details.open || details.querySelector('.cfs-version-tabs')) return;
      const compare=()=>{
        body.empty();
        renderTextDiff(body,old.remote,review.remote,t,{document:{plugin:this.plugin,path:review.path},
          labels:{left:'Confluence v'+old.version,right:'Confluence v'+review.version,localOnRight:null}});
      };
      const draft=()=>{
        body.empty();
        body.createEl('p',{cls:'cfs-field-hint',text:t('Reference only. Copy any edits you want to keep into the new draft.')});
        const text=body.createEl('textarea',{attr:{'aria-label':t('Previous draft'),rows:'6'}});
        text.readOnly=true;text.value=old.draft.text;
      };
      versionSelector(details,t,[[t('New Confluence edits'),compare],[t('Previous draft')+' · v'+old.draft.version,draft]]);
      const body=details.createDiv();compare();
    });
  }

  onOpen() {
    if (!this.savedResult) resetContentBackupChoice(this);
    this.opened = true;
    this.modalEl.classList.add("cfs-conflict-modal");
    this.contentEl.addClass("cfs-conflict");
    if (this.flow && !this.shortcut) this.contentEl.addEventListener('keydown',this.shortcut=event=>{
      if (this.busy || event.isComposing || event.repeat || !this.opened || this.savedResult) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.target?.tagName!=='TEXTAREA') {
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

  undecided(index) {
    return !this.mergeChoices.has(index) || this.mergeChoices.get(index)?.editing;
  }

  pendingChoices() {
    if (!this.guided || this.chosen || this.manualDraft) return 0;
    return this.mergeModel.supported && this.mergeModel.changes ?
      this.mergeModel.segments.filter(s=>s.type==='change' && this.undecided(s.index)).length : 1;
  }

  keepingPC() { return this.review.category==='Kept' && this.text===this.review.original; }
  canReviewUpload() { return !this.plugin.data.settings.downloadOnly && !usesCurrentFolderTitles(activePathProfile(this.plugin)); }

  render() {
    const { contentEl, t, review } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Compare both versions") });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: review.path + " · " + (review.baseVersion===review.version ?
      t('Confluence unchanged · v{version}',{version:review.version}):"Confluence v" + review.baseVersion + " → v" + review.version) +
      (review.updatedAt?' · '+review.updatedAt:'') });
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
    this.sectionEditors = [];
    this.nextPending=this.takeRemaining=this.mergeGuide=this.mergeDraftButton=null;
    this.refreshButton=null;
    if (this.flow) {
      const {index,total,previous,next,parent}=this.flow;
      const nav=middle.createDiv({cls:'cfs-resolution-buttons cfs-note-nav'});
      if (this.guided) {
        this.refreshButton=resolutionButton(nav,t('Compare latest version'),()=>this.refreshComparison());
        this.refreshButton.classList.toggle('mod-cta',Boolean(this.outdated));
      }
      if(total>1) {
        nav.createEl('strong',{text:t('Note {index} of {total}',{index:index+1,total})});
        resolutionButton(nav,t('Previous note'),()=>this.navigateNote(-1)).disabled=this.busy||!previous;
        resolutionButton(nav,t('Skip for now'),()=>this.navigateNote(1)).disabled=this.busy||!next;
      }
      const previousDraft=parent.resolutionDrafts?.get(resolutionDraftKey(this))?.state;
      if (previousDraft) resolutionButton(nav,t('Resume unsaved draft'),()=>this.restoreDraft(previousDraft)).disabled=this.busy;
      this.undoDraft=resolutionButton(nav,t('Undo draft change'),()=>this.restoreDraft(this.previousDraft));
      if (this.threeWay) this.mergeGuide=nav.createSpan({cls:'cfs-field-hint'});
      else nav.createSpan({cls:'cfs-field-hint',text:t('This review keeps up to 20 drafts. Ctrl/Cmd+Enter to review saving.')+
        (total>1?' '+t('Alt+↑/↓ to switch notes.'):'')});
    }
    if (this.status && this.flow) middle.createEl('p',{cls:'cfs-field-hint',text:this.status,attr:{role:'status'}});
    this.renderLastComparison(middle);
    if (review.category==='Both' && !this.threeWay && this.mergeModel.supported && this.mergeModel.changes)
      middle.createEl('p',{cls:'cfs-field-hint',text:t('Automatic choices are unavailable. Compare each section before saving.')});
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
        const target=this.sectionEditors.find(e=>!e.box.hidden)?.input??this.editor;
        target.scrollIntoView({block:'center'});target.focus();
      }));
      choices.setDesc(t(this.threeWay ? 'One-sided edits are preselected. Filling with a whole version replaces every section.' :
        'Choose a whole version above the differences, select each section, or edit the draft below.'));
      if (this.threeWay) {
        choices.addButton(button=>button.setButtonText(t('Reset to suggested choices'))
          .setDisabled(this.busy).onClick(()=>this.resetSuggestions()));
        const whole=middle.createEl('details',{cls:'cfs-whole-version'});
        whole.createEl('summary',{text:t('Choose or edit the whole note')});
        this.draftStatus.before(whole);
        whole.appendChild(choices.settingEl);
      }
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
      if (!this.threeWay) choices.addButton(button=>(this.mergeDraftButton=button).setButtonText(t('Merge separate edits')).setDisabled(this.busy)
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
      this.draftStatus.after(preview);
      preview.createEl('summary',{text:t(this.threeWay?'Compare edits and preview the result':'Preview saved result')});
      this.preview=preview.createDiv();
      preview.addEventListener('toggle',()=>{
        if (!preview.open) return;
        const host=this.preview;
        host.empty();
        const local=this.visibleText(review.local),draft=this.visibleText(this.text);
        const showDraft=()=>{body.empty();previewResolution(body,draft,t);};
        const diff=(before,after,left,right,localOnRight)=>{
          body.empty();
          renderTextDiff(body,before,after,t,{document:{plugin:this.plugin,path:review.path},
            labels:{left,right,localOnRight}});
        };
        const views=[[t('Draft preview'),showDraft]];
        const base='Confluence v'+review.baseVersion,remote='Confluence v'+review.version;
        if (this.threeWay) {
          views.push([t('PC edits'),()=>diff(review.base,local,base,t('PC note'),true)],
            [t('Confluence edits'),()=>diff(review.base,review.remote,base,remote,null)]);
        }
        views.push([t('What changes on this PC'),()=>diff(local,draft,t('PC note'),t('Draft'),false)]);
        if (this.canReviewUpload()) views.push([t('Draft vs. Confluence'),()=>diff(review.remote,draft,remote,t('Draft'),null)]);
        versionSelector(host,t,views);
        const body=host.createDiv({cls:'cfs-resolution-preview'});
        showDraft();
      });
    }
    if (this.status && !this.flow) middle.createEl("p", { text: this.status, attr: { role: "status" } });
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


  resetSuggestions() {
    if (this.busy || this.savedResult || !this.threeWay) return;
    this.previousDraft=this.draftSnapshot();this.modified=true;
    this.mergeChoices=independentChoices(this.mergeModel);
    this.manualDraft=this.chosen=false;
    this.refreshSectionDraft();
  }

  chooseWhole(side) {
    if (this.busy || this.savedResult) return;
    this.previousDraft=this.draftSnapshot();this.modified=true;
    this.mergeChoices = new Map(this.mergeModel.segments.filter(segment => segment.type === "change").map(segment => [segment.index, side]));
    this.chosen=true; this.text = this.review[side]; this.manualDraft = false;
    this.filterOverlaps?.(false);
    this.editor.value = this.visibleText(this.text); this.updateMergeControls();
  }

  chooseSection(index, side) {
    if (this.busy || this.savedResult || this.manualDraft || !this.mergeModel.supported) return;
    this.previousDraft=this.draftSnapshot();this.modified=true;
    this.chosen=false;
    this.mergeChoices.set(index, side);
    this.refreshSectionDraft();
  }

  refreshSectionDraft() {
    this.text = this.draftText(composeMarkdownMerge(this.mergeModel, this.mergeChoices));
    this.editor.value = this.visibleText(this.text); this.updateMergeControls();
  }

  skippedEdits() {
    if (!this.threeWay || this.manualDraft) return '';
    const missed=side=>this.mergeModel.segments.filter(s=>s.source===side &&
      this.mergeChoices.get(s.index)===(side==='local'?'remote':'local')).length;
    const local=missed('local'),remote=missed('remote');
    return [local?this.t('PC edits omitted in {count} sections',{count:local}):'',
      remote?this.t('Confluence edits omitted in {count} sections',{count:remote}):''].filter(Boolean).join(' · ');
  }

  updateMergeControls() {
    if(this.undoDraft) this.undoDraft.disabled=Boolean(this.busy || !this.previousDraft);
    if(this.preview?.parentElement.open) this.preview.parentElement.open=false;
    this.mergeDraftButton?.setDisabled(Boolean(this.busy || this.savedResult || this.manualDraft));
    for (const { button, index, side } of this.mergeButtons ?? []) {
      button.disabled = Boolean(this.busy || this.savedResult || this.manualDraft);
      const choice=this.mergeChoices.get(index) ?? (this.guided?null:"local");
      const active=!this.manualDraft && (side==='edit' ? choice?.edited!=null : choice===side);
      button.setAttribute("aria-pressed", String(active));
    }
    let editing=false;
    for (const {index,box,input,done,result} of this.sectionEditors??[]) {
      const choice=this.mergeChoices.get(index);
      box.hidden=Boolean(this.manualDraft || !choice?.editing);
      result.hidden=Boolean(this.manualDraft || choice?.edited==null || choice.editing);
      if (!result.hidden) result.querySelector('pre').textContent=choice.edited;
      if (!box.hidden) {
        editing=true;
        if (input.value!==choice.value) input.value=choice.value;
        input.disabled=done.disabled=Boolean(this.busy);
      }
    }
    this.editor.disabled=Boolean(this.busy || editing);
    if (this.refreshButton) this.refreshButton.disabled=Boolean(this.busy || editing);
    if (this.takeRemaining) {
      const count=this.pendingChoices();
      this.takeRemaining.hidden=editing || count<2;
      this.takeRemaining.disabled=Boolean(this.busy || this.takeRemaining.hidden);
      this.takeRemaining.textContent=this.t('Use Confluence for {count} undecided sections',{count});
    }
    if (this.manualHint) this.manualHint.hidden = !this.manualDraft;
    if (this.draftStatus) {
      const pending=this.pendingChoices();
      if (this.nextPending) this.nextPending.hidden=pending===0;
      const local = !pending && this.text === this.review.local, remote = !pending && this.text === this.review.remote;
      if (this.guided) {
        if (this.nextPending) this.nextPending.disabled=Boolean(this.busy || !pending);
        this.nextSave?.setDisabled(Boolean(this.busy || this.outdated || pending || this.keepingPC()));
        this.saveButton.setDisabled(Boolean(this.busy || this.outdated || pending || this.keepingPC()));
        this.reviewUploadButton?.setDisabled(Boolean(this.busy || this.outdated || pending || remote))
          .setButtonText(this.t(this.keepingPC()?'Open upload review':'Save and review upload'));
        this.actions.setDesc(this.t(this.outdated?'Compare the latest version before saving.':editing?'Finish editing each open section before saving.':pending?'Select a version before saving.':this.keepingPC()?
          'Your PC text is already kept. Close to leave it unchanged.':remote?
          'Saving replaces the PC note with Confluence text. No upload is needed.':
          'Saving keeps this draft on the PC. Confluence will stay unchanged.'));
      }
      this.wholeChoices[0].setAttribute('aria-pressed',String(local));
      this.wholeChoices[1].setAttribute('aria-pressed',String(remote));
      const label = local ? 'Draft matches the PC note' : remote ? 'Draft matches Confluence' :
        !this.manualDraft || this.text === this.review.draft ? 'Combined draft' : 'Custom draft';
      if (this.mergeGuide) this.mergeGuide.textContent=this.t(editing?'Finish editing each open section before saving.':
        pending?'Choose or edit the overlapping sections. Other edits are preselected.':'Review the draft before saving. Nothing has been uploaded.');
      const skipped=this.skippedEdits();
      this.draftStatus.classList.toggle('cfs-skipped-edits',Boolean(skipped));
      this.draftStatus.textContent = this.threeWay && pending ?
        this.t('Sections ready {done}/{total} · {count} left',{done:this.mergeModel.changes-pending,total:this.mergeModel.changes,count:pending}) : pending ? this.t(this.mergeModel.supported && this.mergeModel.changes?
        'Choose a side for {count} more sections.':'Choose a version or edit the draft.',{count:pending}):this.t(label);
      if (skipped) this.draftStatus.textContent+=' · '+skipped;
    }
  }

  renderSectionEditor(region,choices,segment) {
    const {t}=this,{index}=segment;
    const box=region.createDiv({cls:'cfs-section-edit'});
    const input=box.createEl('textarea',{attr:{'aria-label':t('Edit section {index}',{index:index+1})}});
    const done=resolutionButton(box,t('Apply section'),()=>{
      const choice=this.mergeChoices.get(index);
      if (!choice?.editing) return;
      this.chooseSection(index,{...choice,editing:false});
      button.focus();
    });
    const result=region.createDiv({cls:'cfs-section-result'});
    result.createEl('strong',{text:t('Your section draft')});
    result.createEl('pre');
    this.sectionEditors.push({index,box,input,done,result});
    const button=resolutionButton(choices,t('Edit section'),()=>{
      const choice=this.mergeChoices.get(index);
      if (!choice?.editing) {
        const text=choice?.edited??(choice==='remote'?segment.remote:choice==='local'?segment.local:segment.local||segment.remote);
        // Keep Markdown block separators outside the text area. Browsers
        // normalize line endings even when the user makes no changes.
        const ending=text.match(/(?:\r\n|\r|\n)+$/)?.[0]??'';
        const value=text.slice(0,text.length-ending.length).replace(/\r\n?/g,'\n');
        const eol=text.match(/\r\n|\r|\n/)?.[0]??'\n';
        this.chooseSection(index,{editing:true,edited:text,value,ending,eol});
      }
      input.focus();
    });
    this.mergeButtons.push({button,index,side:'edit'});
    input.addEventListener('input',()=>{
      const choice=this.mergeChoices.get(index);
      if (this.busy || !choice?.editing) return;
      const value=input.value;
      const edited=value.replace(/\n/g,choice.eol)+choice.ending;
      this.mergeChoices.set(index,{...choice,value,edited});
      // The full editor stays read-only while a section is open.
      // Avoid rebuilding every control on each keystroke.
      this.text=this.draftText(composeMarkdownMerge(this.mergeModel,this.mergeChoices));
      this.editor.value=this.visibleText(this.text);
      if (this.preview?.parentElement.open) this.preview.parentElement.open=false;
    });
  }

  renderMerge(parent) {
    const { t } = this;
    const root = parent.createDiv({ cls: "cfs-merge-review" });
    if (this.review.category==='Both') root.addClass('cfs-compare-peers');
    const toolbar = root.createDiv({ cls: "cfs-diff-toolbar" });
    if (this.threeWay) {
      const local=this.mergeModel.segments.filter(s=>s.source==='local').length;
      toolbar.createEl('strong',{text:t('Both {both} · PC only {local} · Confluence only {remote}',
        {both:this.overlaps.length,local,remote:this.mergeModel.changes-local-this.overlaps.length})});
    }
    const previous = toolbar.createEl("button", { text: t("Previous difference"), attr: { type: "button" } });
    const position = toolbar.createSpan({ cls: "cfs-diff-position", attr: { role: "status", "aria-live": "polite" } });
    const next = toolbar.createEl("button", { text: t("Next difference"), attr: { type: "button" } });
    if (!this.threeWay) root.createEl("p", { cls: "cfs-field-hint", text: t("Sections keep paragraphs, tables and code blocks together.") });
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
      if (segment.source==='both') region.addClass('cfs-overlap');
      if (this.flow || this.threeWay) region.addEventListener('focusin',()=>navigate(segment.index,false));
      const choices = region.createDiv({ cls: "cfs-merge-choices" });
      const source=({both:'Both edited',local:'Edited on this PC only',remote:'Edited in Confluence only'})[segment.source];
      const label=segment.heading||t('Section {index}',{index:segment.index+1});
      choices.createSpan({text:label+(source?' · '+t(source):'')});
      for (const [side, label] of [["local", "Use PC section"], ["remote", "Use Confluence section"]]) {
        const button = choices.createEl("button", { text: t(label), attr: { type: "button", "data-merge-side": side,
          "aria-label": t("{side} for section {index}", { side: t(side === "local" ? "PC note" : "Confluence"), index: segment.index + 1 }) } });
        button.addEventListener("click", () => this.chooseSection(segment.index, side));
        this.mergeButtons.push({ button, index: segment.index, side });
      }
      if (segment.source==='both') {
        const baseline=region.createEl('details',{cls:'cfs-conflict-baseline'});
        baseline.createEl('summary',{text:t('Before both edits · v{version}',{version:this.review.baseVersion})});
        baseline.createEl('pre',{text:segment.before,attr:{tabindex:'0'}});
      }
      renderTextDiff(region, segment.local, segment.remote, t, { compact: true, wordBudget, document, peers:this.review.category==='Both',
        onKinds:this.flow && !this.threeWay?kinds=>{for(const [key,n] of kinds) counts.set(key,(counts.get(key)??0)+n);}:null });
      if (this.guided) this.renderSectionEditor(region,choices,segment);
    }
    if (counts.size) {
      const label=[...counts].map(([kind,count])=>t(DIFF_SUMMARIES[kind],{count})).join(' · ');
      toolbar.after(root.createDiv({cls:'cfs-field-hint',text:label}));
    }
    const all=regions.map((_,index)=>index);
    const visible=()=>this.onlyOverlaps?this.overlaps:all;
    const navigate = (index, focus) => {
      const list=visible();
      const pos=Math.max(0,list.indexOf(index));
      this.mergeActive=list[pos];
      regions.forEach((region,i)=>region.classList.toggle('cfs-merge-active',i===this.mergeActive));
      position.textContent=t(this.onlyOverlaps?'Overlap {index} of {count}':'Section {index} of {count}',{index:pos+1,count:list.length});
      previous.disabled=pos===0;next.disabled=pos===list.length-1;
      previous.hidden=next.hidden=position.hidden=Boolean(this.flow && list.length===1);
      if (focus) {
        const target=regions[this.mergeActive];
        target.focus({preventScroll:true});target.scrollIntoView?.({block:'nearest'});
      }
    };
    const step=offset=>navigate(visible()[visible().indexOf(this.mergeActive)+offset],true);
    previous.addEventListener('click',()=>step(-1));next.addEventListener('click',()=>step(1));
    if (this.overlaps.length && this.overlaps.length<all.length) {
      const toggle=resolutionButton(toolbar,'',()=>this.filterOverlaps(!this.onlyOverlaps));
      this.filterOverlaps=only=>{
        this.onlyOverlaps=only;
        root.classList.toggle('cfs-overlaps-only',only);
        toggle.textContent=t(only?'Show all differences':'Show overlapping edits only');
        navigate(this.mergeActive,false);
      };
      this.filterOverlaps(this.onlyOverlaps);
    }
    if (this.guided) {
      this.takeRemaining=resolutionButton(toolbar,'',()=>{
        if (this.busy || this.savedResult || this.manualDraft || this.pendingChoices()<2 ||
            [...this.mergeChoices.values()].some(c=>c?.editing)) return;
        this.previousDraft=this.draftSnapshot();
        this.modified=true;
        for (const index of all) if (this.undecided(index)) this.mergeChoices.set(index,'remote');
        this.refreshSectionDraft();
      });
      this.nextPending=resolutionButton(toolbar,t('Next undecided section'),()=>{
        if (this.busy || !this.pendingChoices()) return;
        for (let step=1;step<=regions.length;step++) {
          const index=(this.mergeActive+step)%regions.length;
          if (!this.undecided(index)) continue;
          if (!visible().includes(index)) this.filterOverlaps(false);
          navigate(index,true);break;
        }
      });
    }
    if (this.flow) toolbar.createSpan({cls:'cfs-field-hint',text:t('Alt+1 PC · Alt+2 Confluence')});
    navigate(this.mergeActive??0,false);
  }

  async apply(reviewUpload = false, advance=false) {
    if (this.busy || this.outdated || !this.opened || this.pendingChoices() || (reviewUpload && (!this.canReviewUpload() ||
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
      if (this.flow && !this.savedResult && error instanceof NewerResolutionVersion) this.outdated=true;
      this.status = (this.savedResult ? this.t("Saved locally. Could not open upload review.") + " " : "") + localizedError(error, this.plugin.language);
    } finally {
      stopReviewProgress(this); this.busy = false;
      if (this.opened) this.render();
      else this.notifySaved();
    }
  }
}
