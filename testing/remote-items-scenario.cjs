module.exports = async function remoteItemsScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const source = 'Docs/Remote-' + plugin.language + '-' + innerWidth;
  await plugin.app.vault.createFolder(source);
  const config = { ...plugin.data.settings, origin: 'https://example.atlassian.net', folderId: '100',
    source, inbox: 'Remote review backups', mermaidMode: 'code', connectionMode: 'publisher', allowPublish: false,
    language: plugin.language, excludedPaths: '' };
  const profile = { pages: {}, folders: {}, imports: {} }, records = new Map();
  for (const [id, type, title, parentId] of [
    ['951', 'folder', 'Team / 공유 폴더', '100'], ['952', 'page', 'Meeting notes', '951'],
    ['953', 'folder', 'Empty folder', '100'], ['954', 'page', 'Remote note', '100'],
  ]) records.set(id, { id, type, title, parentId, spaceId: '300', status: 'current', version: { number: 1 }, body: { storage: { value: '<p>Shared text</p>' } } });
  let deletes = 0, accepted = false, durable = structuredClone(profile);
  const save = async () => { durable = structuredClone(profile); };
  config.verifyRemoteTrashPersistence = async expected => check(JSON.stringify(durable.remoteTrash ?? null) === JSON.stringify(expected), 'Remote journal readback mismatch');
  config.verifyRemoteLinkPersistence = async expected => check(JSON.stringify(durable) === JSON.stringify(expected), 'Local link readback mismatch');
  const client = { config, spaceId: '300', catalog: async () => new Map([...records].filter(([, row]) => row.status === 'current').map(([id, row]) => [id, structuredClone(row)])),
    page: async id => structuredClone(records.get(id)), get: async path => structuredClone(records.get(path.split('/').at(-1))),
    currentPages: async ids => new Map(ids.filter(id => records.get(id)?.status === 'current').map(id => [id, structuredClone(records.get(id))])),
    attachments: async () => [], directChildren: async (_kind, id) => [...records.values()].filter(row => row.status === 'current' && row.parentId === id).map(row => structuredClone(row)),
    folderNameProperty: async () => null, contentTitles: async () => [], pageTitles: async title => [...records.values()].filter(row => row.status === 'current' && row.title === title),
    pageUrl: id => config.origin + '/wiki/pages/viewpage.action?pageId=' + id,
    trash: async (_kind, id) => { deletes++; records.get(id).status = 'trashed'; },
  };
  const ui = Object.create(plugin);
  ui.data = { ...plugin.data, settings: config, profiles: { [lib.publicationTarget(config)]: profile } };
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  ui.rememberSyncReviewMode=async (_mode,check)=>check();
  ui.withConnection = async task => task({ client, profile, save });
  ui.operation = async (_action, task) => task({ client, profile, save }); ui.confirm = async () => accepted;
  const panel = new lib.RemoteItemsModal(ui); panel.open(); await panel.load();
  check(panel.review?.rows.length === 4 && panel.selected.size === 0 && deletes === 0, 'Remote list selected items implicitly or failed: ' + panel.status);
  check(!plugin.app.vault.getFileByPath(source + '/Remote note.md'), 'Remote preview downloaded content');
  const toggle = id => panel.contentEl.querySelector('[aria-label="' + ui.t('Select remote item {id}', { id }) + '"]');
  const emptyToggle = toggle('953'); check(emptyToggle && emptyToggle.tabIndex >= 0, 'Remote item is not keyboard reachable');
  emptyToggle.focus(); emptyToggle.click();
  check(panel.selected.has('953') && emptyToggle.isConnected && document.activeElement === emptyToggle, 'Remote selection lost focus');
  const search = panel.contentEl.querySelector('[aria-label="' + ui.t('Search Confluence items') + '"]');
  search.value = 'Remote note'; search.dispatchEvent(new Event('input', { bubbles: true }));
  check(panel.summaryEl.textContent.includes(ui.t('Remote selection: {count} · hidden by filters: {hidden}', { count: 1, hidden: 1 })), 'Hidden remote selection count omitted');
  search.value = ''; search.dispatchEvent(new Event('input', { bubbles: true }));
  await panel.prepare(); check(panel.plan?.rows.length === 1 && deletes === 0, 'Trash preparation failed or mutated remote: ' + panel.status);
  await panel.commit(); check(deletes === 0, 'Trash committed without shared-content acknowledgement');
  panel.acknowledged = true; await panel.commit(); check(deletes === 0 && !profile.remoteTrash, 'Declined final confirmation mutated remote');
  const samePlan = panel.plan; records.get('953').version.number++; accepted = true; await panel.commit();
  check(deletes === 0 && !profile.remoteTrash, 'Stale folder version was deleted'); check(samePlan, 'Version test lacked approved plan');
  await panel.load(); panel.selected.add('951'); await panel.prepare();
  check(!panel.plan && deletes === 0, 'Nonempty parent omitted explicit child selection');
  panel.selected.add('952'); await panel.prepare();
  check(panel.plan?.rows.length === 2, 'Explicit parent + child plan failed: ' + panel.status);
  panel.acknowledged = true; panel.render();
  panel.contentEl.dataset.remoteCapture = 'true'; await options.capture?.(plugin.language, innerWidth);
  delete panel.contentEl.dataset.remoteCapture;
  check(panel.contentEl.scrollWidth <= panel.contentEl.clientWidth + 1, 'Remote review overflows horizontally');
  await panel.commit();
  check(deletes === 2 && profile.remoteTrash?.state === 'complete', 'Reviewed remote hierarchy was not trashed child-first: ' + panel.status);
  check(records.get('953').status === 'current' && records.get('954').status === 'current', 'Unselected remote items changed');
  await panel.finish(); check(!profile.remoteTrash && Object.keys(profile.remoteTrashHistory ?? {}).length === 1, 'Confirmed journal could not finish');
  await panel.load(); check(panel.review.rows.length === 2 && panel.selected.size === 0, 'Fresh review retained deleted or selected rows');
  panel.close();

  const incoming = new lib.SyncChangesModal(ui, { importIds: ['954'] }); incoming.open(); await incoming.load();
  check(incoming.group === 'Incoming' && incoming.selectedRows('Incoming').some(row => row.id === '954'), 'Remote import handoff did not select only reviewed incoming item: ' + incoming.status);
  check(!plugin.app.vault.getFileByPath(source + '/Remote note.md') && deletes === 2, 'Import handoff wrote before normal import confirmation');
  incoming.close();
  await lib.applyWorkingFolder(plugin.app, client, profile, save, await lib.reviewWorkingFolder(plugin.app, client, profile), ['954'], () => {});
  const linkedKey = Object.keys(profile.pages).find(key => profile.pages[key].id === '954');
  const localPath = linkedKey.slice(5), original = await plugin.app.vault.read(plugin.app.vault.getFileByPath(localPath));
  const linkedPanel = new lib.RemoteItemsModal(ui); linkedPanel.open(); await linkedPanel.load();
  linkedPanel.selected.add('954'); await linkedPanel.prepare(); linkedPanel.acknowledged = true; await linkedPanel.commit();
  check(profile.pages[linkedKey]?.remoteRemoved && deletes === 3, 'Linked trash dropped original mapping or failed');
  await linkedPanel.finish(); linkedPanel.close();
  const links = new lib.RemovedRemoteLinksModal(ui); links.open(); await links.load();
  check(links.review.rows.some(row => row.key === linkedKey && row.selectable) && links.selected.size === 0, 'Confirmed removed link not offered for explicit review: ' + links.status);
  links.selected.add(linkedKey); accepted = false; await links.release();
  check(profile.pages[linkedKey] && deletes === 3, 'Declined local link release mutated mapping or remote');
  accepted = true; await links.release();
  check(!profile.pages[linkedKey] && !profile.remoteLinkReleasePending && links.result?.released === 1 && deletes === 3, 'Local link release was not a separate local-only action: ' + links.status);
  check(await plugin.app.vault.read(plugin.app.vault.getFileByPath(localPath)) === original, 'Link release modified local text');
  links.close();
  return { remoteOnly: true, explicitSelection: true, staleBlocked: true, hierarchyReviewed: true, originalsKept: true };
};
