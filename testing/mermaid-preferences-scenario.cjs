// Shared preference controls run against synthetic page reads and real browser/native controls.
module.exports = async function mermaidPreferenceScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const app = Object.create(plugin.app);
  Object.defineProperty(app, 'secretStorage', { value: { getSecret: id => id === 'synthetic-mermaid-fixture' ? 'synthetic-mermaid-token' : null } });
  const source = 'Docs/Preferences-' + plugin.language;
  await app.vault.createFolder(source);
  const path = source + '/Mermaid sample.md';
  const original = '# Mermaid sample\n\n```mermaid\nflowchart LR\n A-->B\n```';
  await app.vault.create(path, original);
  const config = { ...plugin.data.settings, origin: 'https://example.atlassian.net', folderId: '100',
    folderUrl: 'https://example.atlassian.net/wiki/spaces/DOC/folder/100', source, inbox: 'Preference backups',
    email: 'fixture@example.com', secretId: 'synthetic-mermaid-fixture',
    mermaidMode: 'code', connectionMode: 'publisher', allowPublish: true, autoCheck: true, autoPublish: true };
  const body = lib.toStorage(lib.markdownLines(original), ref => ref.label);
  const page = { id: '701', title: 'Mermaid sample', parentId: '100', type: 'page', status: 'current', spaceId: '300',
    version: { number: 1 }, body: { storage: { value: body } } };
  const profile = { pages: {}, folders: {}, imports: {} };
  const tree = await lib.preparedNotes(app, config);
  const note = tree.notes.find(note => note.path === path);
  profile.pages['file:' + path] = { id: '701', title: page.title, parent: '100', version: 1,
    ticket: crypto.randomUUID(), sourceHash: note.sourceHash, inputHash: note.inputHash,
    bodyHash: await lib.digest(body), outputHash: await lib.digest(body), remoteAttachments: [] };
  let reads = 0, writes = 0, saves = 0, accepted = true, confirmations = 0;
  const client = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
 config, spaceId: '300', catalog: async () => { reads++; return new Map([['701', structuredClone(page)]]); },
    currentPages: async ids => { reads++; return new Map(ids.map(id => [id, structuredClone(page)])); },
    page: async () => { reads++; return structuredClone(page); }, attachments: async () => { reads++; return []; },
    pageUrl: id => config.origin + '/wiki/pages/viewpage.action?pageId=' + id,
    update: async () => { writes++; throw new Error('Preferences cannot publish'); },
    upload: async () => { writes++; throw new Error('Preferences cannot upload'); } };
  const uiPlugin = Object.create(plugin);
  uiPlugin.app = app;
  uiPlugin.connectionEpoch = 100;
  uiPlugin.data = { ...plugin.data, settings: config, profiles: { [lib.publicationTarget(config)]: profile } };
  uiPlugin.exclusive = async task => task();
  uiPlugin.persist = async () => { saves++; };
  uiPlugin.automatic = { configure: () => {} };
  uiPlugin.confirm = async () => { confirmations++; return accepted; };
  uiPlugin.configureNoteMermaid = (...args) => lib.ConfluenceFolderSync.prototype.configureNoteMermaid.call(uiPlugin, ...args);
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  uiPlugin.rememberSyncReviewMode=async (_mode,check)=>check();
  uiPlugin.withConnection = async task => task({ client, profile, save: () => uiPlugin.persist() });
  const panel = new lib.SyncChangesModal(uiPlugin); panel.open(); await panel.load();
  let row = panel.review?.rows.find(row => row.path === path);
  check(row?.outgoing?.mermaid?.configurable && row.group === 'Unchanged', 'Mapped Mermaid settings were not exposed');
  panel.tabButtons.get('Unchanged').click();
  const detail = panel.contentEl.querySelector('.cfs-note-mermaid');
  check(detail && !detail.open, 'Mermaid options were not initially collapsed'); detail.open = true;
  if (plugin.language === 'ko') check(!detail.textContent.includes('Source code only'), 'Korean Mermaid mode was not translated');
  const select = detail.querySelector('select');
  check(select && select.value === 'inherit', 'Connection-default Mermaid mode missing');
  select.value = 'image'; select.dispatchEvent(new Event('change', { bubbles: true }));
  const saveButton = [...detail.querySelectorAll('button')].find(node => node.textContent === plugin.t('Save Mermaid setting'));
  check(saveButton && !saveButton.disabled, 'Changed Mermaid mode cannot be saved');
  await options.onControls?.(panel.contentEl);
  const readBaseline = reads;
  panel.selected.add(row.key); await panel.saveMermaidMode(row, 'image');
  check(reads === readBaseline && writes === 0 && saves === 1 && confirmations === 0, 'Saving image preference accessed Confluence or required source-only consent: ' + JSON.stringify({reads, readBaseline, writes, saves, confirmations, status: panel.status}));
  check(profile.pages['file:' + path].mermaidMode === 'image' && !config.autoPublish && !panel.review && !panel.selected.size,
    'Saved preference did not disable automatic publishing and invalidate the review');
  check(await app.vault.read(app.vault.getFileByPath(path)) === original, 'Preference save rewrote the original document');
  await panel.load(); row = panel.review.rows.find(row => row.path === path);
  check(row.outgoing.mermaid.mode === 'image' && row.group === 'Outgoing', 'Image preference did not change the reviewed output');
  accepted = false; await panel.saveMermaidMode(row, 'code');
  check(profile.pages['file:' + path].mermaidMode === 'image' && panel.review && saves === 1, 'Declining source-only consent saved the preference');
  accepted = true; await panel.saveMermaidMode(row, 'code');
  check(profile.pages['file:' + path].mermaidMode === 'code' && !panel.review && saves === 2 && confirmations === 2, 'Confirmed source-only preference did not save');
  // Renderer diagnostics are selected by known code rather than error/library text.
  profile.pages['file:' + path].mermaidMode = 'image';
  const previous = lib.mermaidRenderers.get(app);
  lib.mermaidRenderers.set(app, { render: async () => { const error = new Error('private_fixture_should_never_be_displayed');
    error.code = 'MERMAID_SETTINGS'; error.detail = 'private_fixture_detail'; throw error; } });
  try {
    await panel.load(); row = panel.review.rows.find(row => row.path === path);
    check(row.group === 'Conflict' && row.outgoing.mermaid.issue.code === 'MERMAID_SETTINGS', 'Renderer setting issue was not exposed safely');
    check(!panel.contentEl.textContent.includes('private_fixture'), 'Renderer error leaked source or library details');
  } finally { if (previous) lib.mermaidRenderers.set(app, previous); else lib.mermaidRenderers.delete(app); }
  panel.close();
  check(writes === 0 && await app.vault.read(app.vault.getFileByPath(path)) === original, 'Preferences made a document or remote write');
  return { perNoteMermaid: true, sourceOnlyConsent: true, invalidatedReview: true, redactedReason: true, remoteWrites: 0 };
};
