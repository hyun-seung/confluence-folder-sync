function renderLocalFolderCleanupEntry(parent, plugin, busy, before = () => {}) {
  const pending = activePathProfile(plugin)?.localFolderCleanup;
  new Setting(parent).setName(plugin.t("Empty PC folders"))
    .addButton(button => button.setButtonText(plugin.t(pending ? "Continue empty-folder review" : "Review empty folders")).setDisabled(busy).onClick(() => {
      before(); new LocalFolderCleanupModal(plugin).open();
    }));
}
class LocalFolderCleanupModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); this.t = (key, values) => plugin.t(key, values); this.selected = new Set(); this.attestations = new Set(); }
  onOpen() { this.opened = true; this.contentEl.addClass("cfs-folder-cleanup"); this.contentEl.addClass("cfs-management"); this.render(); }
  onClose() { this.opened = false; stopReviewProgress(this); this.contentEl.empty(); }
  guard() { assertRemoteConnection(this.plugin, this); if (!this.opened || this.cancelled) { const error = new Error("The operation was cancelled. Completed changes are preserved."); error.name = "AbortError"; throw error; } }
  render() {
    const { contentEl, t } = this; contentEl.empty();
    contentEl.createEl("h2", { text: t("Review empty PC folders") });
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status", "aria-live": "polite" } });
    mountReviewProgress(this, contentEl);
    const body = contentEl.createDiv({ cls: "cfs-advanced-body" }), footer = contentEl.createDiv({ cls: "cfs-advanced-footer" });
    const journal = activePathProfile(this.plugin)?.localFolderCleanup;
    body.createEl("p", { cls: "cfs-field-hint", text: t("Review linked empty folders separately. Files and Confluence content are kept.") });
    if (journal) {
      body.createEl("p", { text: t("Interrupted cleanup: {done}/{total} records released. Present folders require a new review.", { done: journal.rows?.filter(row => row.state === "released").length ?? 0, total: journal.rows?.length ?? 0 }) });
      for (const row of journal.rows ?? []) body.createEl("p", { cls: "cfs-cleanup-path", text: row.path });
      new Setting(footer).addButton(button => button.setButtonText(t("Reconcile removed folders")).setDisabled(this.busy).onClick(() => this.run("resume")))
        .addButton(button => button.setButtonText(t("End this review")).setDisabled(this.busy).onClick(() => this.run("end")));
    } else {
      const confirmed=this.review?.rows.filter(row=>row.eligible && row.origin==='confirmed-remote-removal')??[];
      const moved=this.review?.rows.filter(row=>row.eligible && row.origin==='moved-folder')??[];
      if (moved.length>1) new Setting(body).addButton(button=>button.setButtonText(t('Select previous locations ({count})',{count:moved.length}))
        .setDisabled(this.busy).onClick(()=>{for (const row of moved) this.selected.add(row.key);this.render();}));
      if (confirmed.length>1) new Setting(body).addButton(button=>button.setButtonText(t('Select confirmed removals'))
        .setDisabled(this.busy).onClick(()=>{for (const row of confirmed) this.selected.add(row.key);this.render();}));
      for (const row of this.review?.rows ?? []) {
        const region = body.createDiv({ cls: "cfs-cleanup-row" });
        if (row.to) renderPathComparison(region,row.path,row.to,t);
        else region.createEl("p", { cls: "cfs-cleanup-path", text: row.path });
        region.createEl("p", { cls: "cfs-field-hint", text: row.reason ? t(row.reason) :
          row.to ? t('Only the empty previous location will be removed. The new folder and its connection stay in place.') : t(row.origin === "confirmed-remote-removal" ? "Remote removal confirmed" : "Remote removal could not be confirmed. Two complete reads found no folder; access may have changed.") });
        if (row.eligible && row.origin === "user-attested-local-cleanup") new Setting(region).setName(t("I checked Confluence and want to clean up this empty PC folder"))
          .addToggle(toggle => toggle.setValue(this.attestations.has(row.key)).setDisabled(this.busy).onChange(value => { if (value) this.attestations.add(row.key); else { this.attestations.delete(row.key); this.selected.delete(row.key); } this.render(); }));
        new Setting(region).setName(t(row.to?'Remove previous empty folder':row.nativeProof?.absent ? "Release obsolete connection record" : "Remove this empty PC folder"))
          .addToggle(toggle => toggle.setValue(this.selected.has(row.key)).setDisabled(this.busy || !row.eligible || row.origin === "user-attested-local-cleanup" && !this.attestations.has(row.key)).onChange(value => { if (value) this.selected.add(row.key); else this.selected.delete(row.key); this.render(); }));
      }
      if (this.review && !this.review.rows.length) body.createEl("p", { text: t("No linked folders need cleanup.") });
      new Setting(footer).addButton(button => button.setButtonText(t("Review empty folders")).setDisabled(this.busy).onClick(() => this.run("review")))
        .addButton(button => button.setButtonText(t("Remove selected empty folders ({count})", { count: this.selected.size })).setCta().setDisabled(this.busy || !this.selected.size).onClick(() => this.run("apply")));
    }
    if (this.busy) new Setting(footer).addButton(button => button.setButtonText(t("Cancel")).onClick(() => { this.cancelled = true; this.status = t("Stopping reads; waiting for any active write…"); this.render(); }));
    else new Setting(footer).addButton(button => button.setButtonText(t("Close")).onClick(() => this.close()));
  }
  async run(action) {
    if (this.busy || !this.opened) return;
    this.busy = true; this.cancelled = false; this.status = ""; if(action!=="apply")startReviewProgress(this); this.render();
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const options = modalProgressOptions(this, { fresh: true, localCleanup: true, readOnly:true, check: () => this.guard() });
      if (action === "review") {
        this.selected.clear(); this.attestations.clear();
        this.review = await this.plugin.withConnection(modalProgressTask(this, ({ client, profile }) => prepareLocalFolderCleanup(this.app, client, profile)), options);
      } else {
        const paths = action === "apply" ? this.review.rows.filter(row => this.selected.has(row.key)).map(row => row.path) : [];
        if (action === "apply" && !await this.plugin.confirm(this.t("Remove selected empty folders"), this.t("Clean up {count} empty PC folders? Files are kept. Only the paths below are included.", { count: paths.length }) + "\n\n" + paths.join("\n"), this.t("Remove empty folders"))) return;
        this.guard();if(action==="apply"){startReviewProgress(this);this.render();}
        this.started=true;
        const result = await this.plugin.operation("Empty PC folders", modalProgressTask(this, ({ client, profile, save }) => action === "apply" ? applyLocalFolderCleanup(this.app, client, profile, save, this.review, [...this.selected], [...this.attestations], () => this.guard()) : action === "resume" ? resumeLocalFolderCleanup(this.app, client, profile, save, () => this.guard()) : endLocalFolderCleanup(this.app, client, profile, save, () => this.guard())), options);
        this.review = null; this.selected.clear(); this.attestations.clear(); this.status = this.t(action === "end" ? "Review ended. Existing folders and files are kept." : "PC folder cleanup complete ({count})", { count: result });
      }
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.review = null; this.selected.clear(); this.attestations.clear(); }
    finally {
      stopReviewProgress(this); this.busy = false;
      if (this.started) {this.started=false;this.afterCleanup?.();}
      if (this.opened) this.render();
    }
  }
}
