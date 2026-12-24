// Shared browser/native fixture. All remote state is synthetic; the host Vault is disposable.
module.exports = async function pageOrderScenario(lib, plugin, options = {}) {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const clone = value => structuredClone(value), app = plugin.app;
  const suffix = Date.now() + '-' + Math.random().toString(16).slice(2, 7);
  const sourceA = 'Number order A ' + suffix, sourceB = 'Number order B ' + suffix;
  for (const path of [sourceA, sourceB]) if (!app.vault.getFolderByPath(path)) await app.vault.createFolder(path);
  const settings = { ...plugin.data.settings, origin: 'https://example.atlassian.net', folderId: '100',
    folderUrl: 'https://example.atlassian.net/wiki/spaces/DOC/folder/100', email: 'fixture@example.com', secretId: 'synthetic-order',
    allowPublish: true, connectionMode: 'publisher', mermaidMode: 'code', autoCheck: false, autoPublish: false, excludedPaths: '', language: plugin.language };
  let sequence = ['701', '702', '703'], moves = 0, updates = 0, loseResponse = false;
  const records = new Map(['00. Overview', '02. 한글 기준', '10. TBL_AUTH_USER'].map((title, i) => {
    const id = String(701 + i);
    return [id, { id, type: 'page', title, parentId: '100', spaceId: '300', status: 'current', version: { number: 1 }, body: { storage: { value: '<p>Base ' + i + '</p>' } } }];
  }));
  const makeClient = config => ({ config, spaceId: '300', check: async () => {},
    catalog: async () => new Map([...records].map(([id, row]) => [id, clone(row)])),
    get: async path => path.endsWith('/100') ? { id: '100', type: 'folder', title: 'Root', spaceId: '300', status: 'current' } : clone(records.get(path.split('/').at(-1))),
    page: async id => clone(records.get(id)), currentPages: async ids => new Map(ids.filter(id => records.has(id)).map(id => [id, clone(records.get(id))])),
    attachments: async () => [], folderNameProperty: async () => null,
    contentTitles: async titles => [...records.values()].filter(row => titles.includes(row.title)).map(clone),
    pageTitles: async title => [...records.values()].filter(row => row.title === title).map(clone),
    pageUrl: id => config.origin + '/wiki/pages/viewpage.action?pageId=' + id,
    directChildren: async () => sequence.map(id => { const row = records.get(id); return { id, type: 'page', status: 'current', title: row.title }; }),
    orderedChildren: async () => sequence.map(id => ({ ...clone(records.get(id)), depth: 1 })),
    movePage: async (id, position, target) => {
      moves++; sequence = sequence.filter(value => value !== id); const index = sequence.indexOf(target);
      check(index >= 0, 'Missing synthetic order anchor'); sequence.splice(index + (position === 'after' ? 1 : 0), 0, id);
      if (loseResponse) { loseResponse = false; throw Error('Synthetic position response lost'); }
    },
    update: async (page, body, message, destination) => {
      const row = records.get(page.id); check(row.version.number === page.version.number, 'Remote version drift'); updates++;
      row.title = destination?.title ?? page.title; row.parentId = destination?.parent ?? page.parentId;
      row.version = { number: row.version.number + 1, message }; row.body.storage.value = body; return clone(row);
    },
    create: async () => { throw Error('An existing numbered document must not create a page'); },
    upload: async () => { throw Error('An order change must not upload attachments'); },
    downloadAttachment: async () => { throw Error('An order change must not download attachments'); },
  });
  const configA = { ...settings, source: sourceA, inbox: 'Order backup A ' + suffix }, configB = { ...settings, source: sourceB, inbox: 'Order backup B ' + suffix };
  const clientA = makeClient(configA), clientB = makeClient(configB), profileA = { pages: {}, folders: {}, imports: {} }, profileB = { pages: {}, folders: {}, imports: {} };
  let diskA = null, diskB = null;
  const saveA = async () => { diskA = clone(profileA); }, saveB = async () => { diskB = clone(profileB); };
  configA.verifyPageOrderPersistence = async expected => { check(JSON.stringify(diskA) === JSON.stringify(expected), 'Order checkpoint did not persist'); return true; };
  configB.verifyPageOrderPersistence = async expected => { check(JSON.stringify(diskB) === JSON.stringify(expected), 'Order checkpoint did not persist'); return true; };
  configB.verifySyncRecoveryPersistence = async expected => { check(JSON.stringify(diskB) === JSON.stringify(expected), 'Download recovery checkpoint did not persist'); return true; };
  for (const [client, profile, save] of [[clientA, profileA, saveA], [clientB, profileB, saveB]]) await lib.applyWorkingFolder(app, client, profile, save,
    await lib.reviewWorkingFolder(app, client, profile), ['701', '702', '703'], () => {});
  const uiFor = (config, client, profile, save) => {
    const ui = Object.create(plugin); ui.app = Object.create(app);
    Object.defineProperty(ui.app, 'secretStorage', { value: { getSecret: () => 'synthetic-order-only' } });
    ui.connectionEpoch = 0; ui.data = { ...plugin.data, settings: config, activeConnectionId: 'default',
      connections: { default: { name: 'Synthetic numbered documents', settings: lib.connectionSettings(config) } }, profiles: { [lib.publicationTarget(config)]: profile } };
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  ui.rememberSyncReviewMode=async (_mode,check)=>check();
    ui.withConnection = async task => task({ client, config, profile, save }); ui.operation = async (_label, task) => ui.withConnection(task);
    ui.confirm = async () => true; ui.recordBackup = async () => {}; return ui;
  };
  const oldA = sourceA + '/10. TBL_AUTH_USER.md', newA = sourceA + '/01. TBL_AUTH_USER.md';
  const oldB = sourceB + '/10. TBL_AUTH_USER.md', newB = sourceB + '/01. TBL_AUTH_USER.md';
  await app.vault.process(app.vault.getFileByPath(oldB), value => value + '\nPC B unpublished edit\n');
  const draft = await app.vault.read(app.vault.getFileByPath(oldB));
  await app.vault.rename(app.vault.getFileByPath(oldA), newA); lib.rekeySource(profileA, oldA, newA);
  let panel = new lib.SyncChangesModal(uiFor(configA, clientA, profileA, saveA)); panel.open(); await panel.load(); panel.pageOrderOpen = true; panel.render();
  check(panel.review?.pageOrder.plans.some(plan => plan.waiting), 'Numbered rename has no order review: ' + panel.status);
  const section = panel.contentEl.querySelector('.cfs-page-order'); check(section?.textContent.includes('01. TBL_AUTH_USER'), 'Order preview missing');
  check(section.scrollWidth <= section.clientWidth + 1, 'Order review overflows viewport');
  await options.capture?.('review', panel);
  const outgoing = panel.review.rows.find(row => row.path === newA); check(outgoing?.group === 'Outgoing', 'Numbered rename is not eligible');
  panel.selected.add(outgoing.key); await panel.applyDirection('Outgoing');
  check(records.get('703').title === '01. TBL_AUTH_USER' && profileA.pages['file:' + newA].id === '703', 'Publication lost the original ID');
  check(sequence.join() === '701,703,702' && moves === 1, 'Publication did not apply reviewed order: ' + panel.status); panel.close();
  const writesBeforeImport = updates + moves;
  panel = new lib.SyncChangesModal(uiFor(configB, clientB, profileB, saveB)); panel.open(); await panel.load();
  const recovery = panel.review.rows.find(row => row.group === 'Recovery' && row.id === '703');
  check(recovery?.recovery.selectable, 'PC B did not offer existing-ID recovery: ' + panel.status);
  panel.selected.add(recovery.key); await panel.applyRecovery();
  check(!app.vault.getFileByPath(oldB) && app.vault.getFileByPath(newB), 'Download left duplicate old/new notes');
  check(await app.vault.read(app.vault.getFileByPath(newB)) === draft && profileB.pages['file:' + newB].id === '703', 'Download changed the local draft or ID');
  check(updates + moves === writesBeforeImport, 'Download changed Confluence'); await options.capture?.('download', panel); panel.close();
  const contentWritesBeforeOrder = updates;
  sequence = ['702', '701', '703']; loseResponse = true;
  panel = new lib.SyncChangesModal(uiFor(configA, clientA, profileA, saveA)); panel.open(); await panel.load(); panel.pageOrderOpen = true; panel.render();
  const ready = panel.review.pageOrder.plans.find(plan => plan.ready); check(ready, 'Order-only review missing');
  panel.orderSelection = new Set([ready.key]);
  await lib.applyPageOrderFromModal(panel, 'apply');
  check(profileA.pageOrder && panel.review.pageOrder.pending, 'Lost position response did not keep recovery'); await options.capture?.('interrupted', panel);
  const sent = moves; await lib.applyPageOrderFromModal(panel, 'resume');
  check(!profileA.pageOrder && moves === sent && sequence.join() === '701,703,702', 'Position retry duplicated a completed move: ' + panel.status);
  check(updates === contentWritesBeforeOrder, 'Order-only review changed document content');
  check(records.size === 3, 'Roundtrip created duplicate pages'); await options.capture?.('complete', panel); panel.close();
  return { uploadOrder: true, stableIds: true, safeDownload: true, localDraft: true, noDuplicateNotes: true, uncertainResume: true, orderOnlyNoContentWrite: true };
};
