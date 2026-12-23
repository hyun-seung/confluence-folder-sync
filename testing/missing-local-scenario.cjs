// Real DOM conversion and controls; only synthetic pages and disposable recovery paths.
module.exports = async function missingLocalScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const app = plugin.app, base = 'Docs/Recovery-' + plugin.language;
  const source = base + '/📁 Team/Working';
  const ensure = async path => {
    let current = '';
    for (const part of path.split('/')) {
      current = current ? current + '/' + part : part;
      if (!app.vault.getFolderByPath(current)) await app.vault.createFolder(current);
    }
  };
  await ensure(source);
  const unrelated = await app.vault.read(app.vault.getFileByPath('Docs/One.md'));
  const config = { ...plugin.data.settings, origin: 'https://example.atlassian.net', folderId: '100', source,
    inbox: 'Recovery backups', language: plugin.language, allowPublish: true, connectionMode: 'publisher', mermaidMode: 'code' };
  const records = new Map();
  for (const [id, title, parentId] of [['751', '01. Parent', '100'], ['752', '📄 Missing child', '751'], ['753', 'Preserved local note', '100']]) {
    records.set(id, { id, title, parentId, type: 'page', status: 'current', spaceId: '300', version: { number: 1 },
      body: { storage: { value: '<p>Original recovery text ' + id + '</p>' } } });
  }
  let remoteWrites = 0, binaries = 0, saves = 0, accepted = true, confirmation = '';
  const client = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
 config, spaceId: '300', catalog: async () => new Map(records),
    currentPages: async ids => new Map(ids.map(id => [id, structuredClone(records.get(id))])),
    page: async id => structuredClone(records.get(id)),
    get: async route => structuredClone(records.get(route.split('/').at(-1))),
    pageTitles: async title => [...records.values()].filter(page => page.title === title),
    pageUrl: id => config.origin + '/wiki/pages/viewpage.action?pageId=' + id, attachments: async () => [],
    downloadAttachment: async () => { binaries++; throw new Error('Recovery must preserve source links'); },
    create: async () => { remoteWrites++; throw new Error('Recovery cannot create remote pages'); },
    update: async () => { remoteWrites++; throw new Error('Recovery cannot update remote pages'); },
    upload: async () => { remoteWrites++; throw new Error('Recovery cannot upload attachments'); },
  };
  const profile = { pages: {}, folders: {}, imports: {} };
  const save = async () => { saves++; };
  await lib.applyWorkingFolder(app, client, profile, save, await lib.reviewWorkingFolder(app, client, profile), ['751', '752', '753'], () => {});
  const path = id => Object.entries(profile.pages).find(([, entry]) => entry.id === id)[0].slice(5);
  const childPath = path('752'), keepPath = path('753');
  profile.pages['file:' + childPath].mermaidMode = 'image';
  await app.vault.process(app.vault.getFileByPath(keepPath), text => text + '\nKeep this existing local edit.\n');
  const keep = await app.vault.read(app.vault.getFileByPath(keepPath));
  await app.vault.delete(app.vault.getFileByPath(childPath));
  records.get('752').version.number = 2;
  records.get('752').body.storage.value = '<h2>Recreated &middot; body</h2><p>Current <a href="https://example.com/reference">reference</a></p>';
  saves = 0;
  const uiPlugin = Object.create(plugin);
  uiPlugin.app = app;
  uiPlugin.data = { ...plugin.data, settings: config, profiles: { [lib.publicationTarget(config)]: profile } };
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  uiPlugin.rememberSyncReviewMode=async (_mode,check)=>check();
  uiPlugin.withConnection = async task => task({ client, profile, save });
  uiPlugin.operation = async (_title, task) => task({ client, profile, save });
  uiPlugin.confirm = async (_title, text) => { confirmation = text; return accepted; };
  uiPlugin.recordBackup = async () => { throw new Error('Missing-note recovery must not overwrite an existing note'); };
  const panel = new lib.SyncChangesModal(uiPlugin); panel.open(); await panel.load();
  let child = panel.review?.rows.find(row => row.id === '752');
  check(child?.group === 'Incoming' && child.incoming.status === 'Restore missing local note', 'Deleted linked note did not become incoming: ' + panel.status);
  check(panel.review.rows.find(row => row.id === '753')?.group === 'Outgoing', 'Existing local edit was not retained as outgoing');
  if (plugin.language === 'ko') check(!panel.contentEl.textContent.includes('Restore missing local note'), 'Recovery label was not translated');
  await options.onLoaded?.(panel.contentEl);
  const select = [...panel.contentEl.querySelectorAll('button')].find(button => button.textContent === plugin.t('Select this page'));
  check(select, 'Unified select-all control missing'); select.click();
  check(panel.selected.has('page:752') && panel.selected.has('page:753'), 'Select-all omitted the recoverable note');
  accepted = false; await panel.applyDirection('Incoming');
  const recoveryMessage = plugin.t('Recreate {count} missing local notes at their original paths using the latest reviewed Confluence content and links.', { count: 1 });
  check(confirmation.includes(recoveryMessage) && !app.vault.getFileByPath(childPath) && saves === 0 && panel.review,
    'Declined recovery failed to state its count or changed a file');
  accepted = true; await panel.applyDirection('Incoming');
  check(app.vault.getFileByPath(childPath) && panel.review && !panel.review.rows.some(row=>row.incoming?.restoreMissing && row.id==="752") && panel.selected.size===1 && panel.selected.has("page:753"), 'Confirmed recovery did not recreate the missing original path');
  const restored = await app.vault.read(app.vault.getFileByPath(childPath));
  check(restored.includes('Recreated · body') && restored.includes('https://example.com/reference'), 'Recovery did not use the current converted body and links');
  check(profile.pages['file:' + childPath].id === '752' && profile.pages['file:' + childPath].mermaidMode === 'image' &&
    profile.pages['file:' + childPath].version === 2 && profile.pages['file:' + childPath].requiresReview, 'Recovery lost identity, preference or manual-review state');
  check(await app.vault.read(app.vault.getFileByPath(keepPath)) === keep && remoteWrites === 0, 'Incoming recovery changed another local note or Confluence');
  panel.close();

  // The legacy working-folder action carries the same explicit recovery count.
  await app.vault.delete(app.vault.getFileByPath(childPath));
  const legacy = new lib.WorkingFolderModal(uiPlugin); legacy.open(); await legacy.load();
  const downloadable = [...legacy.contentEl.querySelectorAll('button')].find(button => button.textContent === plugin.t('Select downloadable notes'));
  check(downloadable, 'Legacy select-all control missing'); downloadable.click();
  check(legacy.selected.has('752'), 'Legacy select-all omitted the missing linked note');
  accepted = false; await legacy.apply();
  check(confirmation.includes(recoveryMessage) && !app.vault.getFileByPath(childPath), 'Legacy confirmation omitted recovery count or created a file on cancel');
  accepted = true; await legacy.apply(); check(app.vault.getFileByPath(childPath), 'Legacy confirmed recovery failed'); legacy.close();

  // Delete the entire synthetic ancestor, including the configured source root.
  await app.vault.delete(app.vault.getFolderByPath(base), true);
  const rootPanel = new lib.SyncChangesModal(uiPlugin); rootPanel.open(); await rootPanel.load();
  check(rootPanel.review?.rows.filter(row=>row.kind!=='folder').length === 3 && rootPanel.review.rows.every(row => row.group === 'Incoming') &&
    rootPanel.review.publication.rows.length === 0 && !app.vault.getFolderByPath(base), 'Missing-root preview wrote folders or used publication input');
  for (const row of rootPanel.review.rows) rootPanel.selected.add(row.key);
  accepted = false; await rootPanel.applyDirection('Incoming');
  check(!app.vault.getFolderByPath(base) && rootPanel.review, 'Cancelled missing-root recovery created folders');
  accepted = true;
  const rootSaves = saves;
  uiPlugin.operation = async (_title, task) => task({ client, profile, save: async () => {
    if (saves === rootSaves) check(!app.vault.getFolderByPath(base) && profile.workingRootImport?.path===source && profile.workingRootImport.phase==='prepared',
      'Recovery did not persist its ownership journal before creating missing ancestors');
    await save();
  } });
  await rootPanel.applyDirection('Incoming');
  check(rootPanel.review && !rootPanel.review.rows.some(row=>row.incoming?.restoreMissing) && ['751', '752', '753'].every(id => app.vault.getFileByPath(path(id))), 'Missing source root and ancestor were not recreated');
  check(profile.folders['dir:' + source + '/01. Parent']?.remoteKind === 'page' && profile.pages['file:' + childPath].mermaidMode === 'image',
    'Missing-root recovery lost parent-page hierarchy or preference');
  rootPanel.close();
  const tree = await lib.preparedNotes(app, config, undefined, undefined, profile);
  const publication = await lib.publicationReview(app, client, profile, tree, await client.catalog());
  check(publication.rows.every(row => row.status === 'Unchanged'), 'Newly restored content would overwrite remote rich storage');
  check(remoteWrites === 0 && binaries === 0 && await app.vault.read(app.vault.getFileByPath('Docs/One.md')) === unrelated,
    'Recovery touched Confluence, requested binary content or changed unrelated source documents');
  return { missingLocalRecovery: true, partialRecovery: true, missingRootRecovery: true, explicitConsent: true,
    originalIdentity: true, hierarchyRestored: true, noOpPublication: true, remoteWrites: 0, binaryRequests: 0 };
};
