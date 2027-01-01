const PUBLICATION_PREVIEW_LIMITS = Object.freeze({ maxSourceChars: 240000, maxSourceBytes: 1024 * 1024, maxDiagrams: 20, maxAssets: 100, maxAssetBytes: 32 * 1024 * 1024 });
const PUBLICATION_PREVIEW_CHANGED = "The document or page changed. Check changes again before previewing.";

// Prepare only the selected note through the actual publication converter. Remote
// reads validate the review; no Publisher writer or remote binary reader is used.
async function preparePublicationPreview(app, client, profile, review, path, check = () => {}) {
  const previous = client.check;
  const scope = syncExclusionGuard(client.config, review.exclusionKey ?? "", path);
  client.check = async () => { scope(); await previous?.(); client.config.checkPreparation?.(); check(); scope(); };
  try {
    await client.check();
    return await preparePublicationPreviewCandidate(app, client, profile, review, path, check);
  } finally { client.check = previous; }
}

async function preparePublicationPreviewCandidate(app, client, profile, review, path, check) {
  const config = client.config;
  const changed = () => { throw new SyncError(PUBLICATION_PREVIEW_CHANGED); };
  const scope = syncExclusionGuard(config, review.exclusionKey ?? "", path);
  const guard = () => { scope(); config.checkPreparation?.(); check(); scope(); };
  guard();
  if (review.target !== publicationTarget(config) || (review.connectionContext ?? null) !== (config.connectionContext ?? null)) {
    throw new SyncError(CONNECTION_STALE);
  }
  const prior = review.rows.filter(row => row.path === path);
  if (prior.length !== 1 || !["New", "Changed"].includes(prior[0].status) || !prior[0].fingerprint || !visibleSourcePath(path, config.source)) changed();
  const file = app.vault.getFileByPath(path);
  if (!file || file.path !== path || file.extension?.toLowerCase() !== "md") changed();
  const stamp = input => JSON.stringify([input.stat?.ctime, input.stat?.mtime, input.stat?.size]);
  const initialStamp = stamp(file);
  const tree = await preparedNotes(app, config, async () => { guard(); await client.check?.(); guard(); }, new Set([path]), profile, PUBLICATION_PREVIEW_LIMITS);
  guard();
  const note = tree.notes[0];
  if (tree.notes.length !== 1 || note.file !== file || initialStamp !== stamp(file)) changed();
  // Duplicate titles are a folder-wide publication rule, even for a one-note preview.
  const sourceFiles = sourceMarkdownFiles(app.vault.getFolderByPath(config.source), config.source, config);
  if (sourceFiles.filter(item => sourcePageTitle(profile,item).toLowerCase() === note.title.toLowerCase()).length !== 1) changed();
  const inputs = [file, ...Array.from(note.assets.values(), asset => asset.file)];
  const paths = inputs.map(input => input.path), revisions = inputs.map(stamp);
  const verifyLocal = () => {
    guard();
    if (!unchangedSourcePaths(note, config.source) || inputs.some((input, index) =>
      input.path !== paths[index] || app.vault.getFileByPath(paths[index]) !== input || stamp(input) !== revisions[index]) ||
      !editorMatches(app, path, note.original)) changed();
    checkNoteMermaidMode(note, config, profile);
  };
  verifyLocal();
  const catalog = await client.catalog();
  guard();
  const fresh = await publicationReview(app, client, profile, tree, catalog, { structure: review.structure === true });
  verifyLocal();
  if (fresh.target !== review.target || fresh.connectionContext !== review.connectionContext ||
      fresh.rows.length !== 1 || fresh.rows[0].fingerprint !== prior[0].fingerprint || !["New", "Changed"].includes(fresh.rows[0].status)) changed();
  const ids = new Map(Object.entries(profile.pages).filter(([key, entry]) =>
    key.startsWith("file:" + config.source + "/") && entry.id && catalog.has(entry.id)).map(([key, entry]) => [key.slice(5), entry.id]));
  let storage = resolvedStorage(note, app, client, ids, profile.pages["file:" + path]);
  if (await digest(storage) !== fresh.rows[0].outputHash) changed();
  const entry = profile.pages["file:" + path];
  const preservedBody = preservePublishedBody(entry, note);
  if (preservedBody) {
    // A relocation can preserve imported/server-only constructs. Match the actual
    // writer branch instead of previewing a Markdown conversion it will not send.
    await client.check?.();
    const page = await client.page(entry.id);
    verifyLocal();
    if (String(page.id) !== String(fresh.rows[0].id) || page.version.number !== fresh.rows[0].version ||
        String(page.parentId) !== fresh.rows[0].parent || page.title !== entry.title) changed();
    await client.check?.();
    storage = await checkedBody(client, page, undefined, pageTrails(catalog, config.folderId).get(String(page.id)));
    verifyLocal();
    if (await digest(storage) !== entry.bodyHash) changed();
  }
  const outputHash = await digest(storage);
  await checkPublicationInput(app, note, config.source, config, profile);
  verifyLocal();
  // Exact rereads follow hashing so edits while an asynchronous digest settles
  // cannot leave a candidate that was never the saved local input.
  for (const asset of note.assets.values()) {
    const data = new Uint8Array(await app.vault.readBinary(asset.file));
    const expected = new Uint8Array(asset.data);
    verifyLocal();
    if (data.length !== expected.length || data.some((byte, index) => byte !== expected[index])) changed();
  }
  const latest = await app.vault.read(file);
  verifyLocal();
  if (latest !== note.original) changed();
  return { title: note.title, path, destination: review.destination, storage, preservedBody,
    assets: publicationAssets(note).map(asset => ({ name: asset.name, data: asset.data })),
    inputHash: note.inputHash, outputHash, check: verifyLocal };
}

// Both review screens share the same read-only preparation and stale-window guard.
async function openPublicationPreview(host, review, path) {
  if (host.busy || !host.opened) return;
  host.busy = true; host.cancelled = false; startReviewProgress(host); host.render();
  const guard = () => {
    assertRemoteConnection(host.plugin, host);
    if (!host.opened || host.cancelled || host.plugin.unloaded) {
      const error = new Error("The operation was cancelled. Completed changes are preserved."); error.name = "AbortError"; throw error;
    }
  };
  try {
    activateRemoteConnection(host.plugin, host);
    guard();
    const snapshot = await host.plugin.preparePublicationPreview(review, path, guard, modalProgressOptions(host));
    guard(); snapshot.check();
    host.previewPanel = new PublicationPreviewModal(host.plugin, snapshot);
    host.previewPanel.open();
  } catch (error) { host.status = localizedError(error, host.plugin.language); }
  finally { stopReviewProgress(host); host.busy = false; if (host.opened) host.render(); }
}

class PublicationPreviewModal extends ConnectionScopedModal {
  constructor(plugin, snapshot) { super(plugin); this.snapshot = snapshot; this.t = (key, values) => plugin.t(key, values); }
  onOpen() {
    this.opened = true;
    this.abort = new AbortController();
    this.modalEl.addClass("cfs-publication-preview-modal");
    this.contentEl.addClass("cfs-publication-preview");
    const { contentEl, snapshot, t } = this;
    contentEl.createEl("h2", { text: t("Preview conversion") });
    contentEl.createEl("p", { cls: "cfs-preview-path", text: snapshot.path + " → " + snapshot.destination });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: t(snapshot.preservedBody ?
      "Existing Confluence content is kept. External files stay as placeholders; links are inactive." :
      "Local conversion preview. Confluence's appearance may differ. External files stay as placeholders; links are inactive.") });
    this.paper = contentEl.createDiv({ cls: "cfs-preview-paper" });
    this.statusEl = contentEl.createEl("p", { cls: "cfs-field-hint", attr: { role: "status", "aria-live": "polite" } });
    new Setting(contentEl).addButton(button => button.setButtonText(t("Close")).onClick(() => this.close()));
    try {
      this.checkConnection(); snapshot.check();
      this.renderer = mountPublicationPreview(this.paper, snapshot, { t, signal: this.abort.signal, onEscape: () => this.close() });
      this.ready = this.renderer.ready.then(() => {
        if (!this.opened) return;
        this.checkConnection(); snapshot.check();
      }).catch(error => this.failed(error));
    } catch (error) { this.failed(error); this.ready = Promise.resolve(); }
  }
  failed(error) {
    if (!this.opened) return;
    this.renderer?.dispose(); this.paper.replaceChildren();
    this.statusEl.textContent = localizedError(error, this.plugin.language);
  }
  onClose() { this.opened = false; this.abort?.abort(); this.renderer?.dispose(); this.contentEl.empty(); }
}
