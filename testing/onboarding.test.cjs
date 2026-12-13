const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { fixtureConfig } = require('./fixtures.cjs');
const notices = [];
const openedModals = [];
class Modal {
  constructor(app) { this.app = app; this.contentEl = { addClass() {}, empty() {}, querySelector() {} }; this.modalEl = this.contentEl; }
  open() { openedModals.push(this); this.onOpen(); }
  close() { this.onClose(); }
}
const lib = new Function('require', 'module', readFileSync(join(__dirname, '../main.js'), 'utf8') +
  '\nreturn { connectionReadiness, requireConnectionEntry, assertRemoteConnection, activateRemoteConnection, openConnectionSetup, loadConnections, connectionContext, ConfluenceFolderSync, ConfluenceCloud, SetupModal, SyncDashboard, SyncChangesModal, WorkingFolderModal, PublicationModal, AuthoritativeModal, StructureModal, AccessModal, MappingModal, SyncExclusionsModal, openPublicationPreview, DEFAULT_SETTINGS };')(
  () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal, Notice: class { constructor(text) { notices.push(text); } } }), { exports: {} });
lib.SetupModal.prototype.render = function () {};
for (const type of [lib.SyncDashboard, lib.SyncChangesModal, lib.WorkingFolderModal, lib.PublicationModal, lib.AuthoritativeModal, lib.StructureModal, lib.AccessModal, lib.MappingModal, lib.SyncExclusionsModal]) type.prototype.render = function () {};
function fixture(configured = true) {
  let secret = 'synthetic-token';
  const counters = { notes: 0, network: 0, saves: 0, operations: 0 };
  const plugin = Object.create(lib.ConfluenceFolderSync.prototype);
  Object.assign(plugin, { manifest: { version: '0.21.0' }, data: { ...lib.loadConnections(configured ? { settings: { ...fixtureConfig, allowPublish: true, autoCheck: true, autoPublish: true } } : {}), profiles: {}, history: [], backups: [] },
    app: { secretStorage: { getSecret: id => id === 'fixture' ? secret : null }, vault: { getAbstractFileByPath: () => null } },
    connectionEpoch: 1, saving: Promise.resolve(), renameEvents: [], automatic: { configure() {} },
    operation: async () => { counters.operations++; }, persist: async () => { counters.saves++; }, applyRenames: async () => { throw new Error('Entry must not reach rename/profile writes'); } });
  return { plugin, counters, secret: value => { secret = value; } };
}

test('local readiness retains legacy permissions, empty mappings and missing source roots without a marker', () => {
  const f = fixture();
  const before = JSON.stringify(f.plugin.data);
  assert.equal(lib.connectionReadiness(f.plugin).ready, true);
  assert.equal(JSON.stringify(f.plugin.data), before);
  assert.equal(f.counters.saves, 0);
  assert.deepEqual(Object.keys(lib.connectionReadiness(f.plugin)).sort(), ['context', 'issue', 'ready']);
});

test('fresh, malformed and missing fields route to useful local setup issues without effects or credential metadata', () => {
  assert.equal(lib.connectionReadiness(fixture(false).plugin).issue, 'TARGET');
  for (const [change, issue] of [[{ folderUrl: '' }, 'TARGET'], [{ folderUrl: 'http://example.atlassian.net/wiki/spaces/DOC/folder/100' }, 'TARGET'],
    [{ email: null }, 'ACCOUNT'], [{ secretId: '' }, 'ACCOUNT'], [{ source: '/outside' }, 'FOLDERS'], [{ inbox: 'Docs/backups' }, 'FOLDERS'], [{ secretId: 'missing' }, 'SECRET']]) {
    const f = fixture(); Object.assign(f.plugin.data.settings, change);
    assert.equal(lib.connectionReadiness(f.plugin).issue, issue);
    assert.deepEqual(f.counters, { notes: 0, network: 0, saves: 0, operations: 0 });
    assert.ok(!JSON.stringify(lib.connectionReadiness(f.plugin)).includes('synthetic-token'));
  }
});

test('readiness uses the current secret and active context every time; no stale cached success', () => {
  const f = fixture(); const before = lib.connectionReadiness(f.plugin);
  f.secret(null); assert.equal(lib.connectionReadiness(f.plugin).ready, false);
  f.secret('new-synthetic-token'); assert.equal(lib.connectionReadiness(f.plugin).ready, true);
  f.plugin.connectionEpoch++; f.plugin.data.settings.folderUrl = '';
  assert.notEqual(lib.connectionReadiness(f.plugin).context, before.context);
  assert.equal(lib.connectionReadiness(f.plugin).ready, false);
});

test('all remote command callbacks route incomplete connections before notices, network or operation history', async () => {
  const f = fixture(false); const commands = [];
  Object.assign(f.plugin, { loadData: async () => ({}), registerEvent() {}, addSettingTab() {}, addRibbonIcon: () => ({ setAttribute() {} }),
    addCommand: c => commands.push(c), register() {}, app: { ...f.plugin.app, vault: { on() {} }, workspace: { onLayoutReady() {} } } });
  await f.plugin.onload();
  assert.equal(f.plugin.connectionSetup, undefined, 'onload must not launch setup');
  for (const id of ['workspace', 'publish', 'preview', 'import']) {
    const count = notices.length;
    await commands.find(c => c.id === id).callback();
    assert.equal(f.plugin.connectionSetup?.opened, true, id);
    assert.equal(notices.length, count, 'No premature Connecting notice');
    f.plugin.connectionSetup.close();
  }
  assert.equal(f.counters.operations, 0);
  assert.equal(f.counters.saves, 0);
  assert.deepEqual(f.plugin.data.history, []);
});

test('direct remote modal entry paths redirect to one current setup; cancelled and stale modals cannot continue', () => {
  const f = fixture(false);
  for (const Type of [lib.SyncChangesModal, lib.WorkingFolderModal, lib.PublicationModal, lib.AuthoritativeModal, lib.StructureModal, lib.AccessModal]) {
    const modal = new Type(f.plugin, { rows: [] }); modal.open();
    assert.equal(modal.opened, false);
    assert.equal(f.plugin.connectionSetup?.opened, true);
  }
  const setup = f.plugin.connectionSetup;
  assert.equal(lib.openConnectionSetup(f.plugin), setup);
  setup.close(); assert.equal(f.plugin.connectionSetup, null);
  assert.equal(f.counters.operations, 0);
  const newer = lib.openConnectionSetup(f.plugin);
  f.plugin.connectionEpoch++;
  const current = lib.openConnectionSetup(f.plugin);
  assert.notEqual(newer, current); assert.equal(newer.opened, false);
  assert.throws(() => newer.guard(JSON.stringify(newer.draft)), /active connection changed/);
  current.close();
});

test('activation rechecks missing secret before remote tasks even after a configured screen opened', async () => {
  const f = fixture(); const modal = new lib.SyncChangesModal(f.plugin); modal.open();
  assert.equal(modal.opened, true); f.secret(null);
  assert.throws(() => modal.guard(), /Connect Confluence/);
  assert.equal(modal.opened, true); assert.equal(f.plugin.connectionSetup, undefined, 'A continuation check must not navigate');
  await modal.load();
  assert.equal(modal.opened, false); assert.equal(f.plugin.connectionSetup.opened, true);
  assert.equal(f.counters.operations, 0);
  await assert.rejects(f.plugin.withConnection(() => { f.counters.network++; }), /Connect Confluence/);
  assert.equal(f.counters.network, 0);
});

test('a file occupying a configured path needs setup while absent source and inbox remain recoverable', () => {
  const f = fixture();
  f.plugin.app.vault.getAbstractFileByPath = path => path === 'Docs' ? { path, extension: 'md' } : null;
  assert.equal(lib.connectionReadiness(f.plugin).issue, 'FOLDERS');
  f.plugin.app.vault.getAbstractFileByPath = path => path === 'Incoming' ? { path, extension: 'txt' } : null;
  assert.equal(lib.connectionReadiness(f.plugin).issue, 'INBOX');
  f.plugin.app.vault.getAbstractFileByPath = () => null;
  assert.equal(lib.connectionReadiness(f.plugin).ready, true);
});

test('repeated entry during a setup save cannot replace the busy wizard or start another continuation', () => {
  const f = fixture(false); const setup = lib.openConnectionSetup(f.plugin);
  setup.busy = true; f.plugin.data.settings.email = 'draft-during-save@example.com';
  assert.equal(lib.openConnectionSetup(f.plugin), setup);
  assert.equal(f.plugin.connectionSetup, setup);
  assert.equal(f.counters.operations, 0);
  setup.close();
});

test('all advanced remote activation methods recheck current secret before tasks or writes', async () => {
  const cases = [
    [lib.SyncDashboard, modal => modal.saveSnapshot()],
    [lib.SyncChangesModal, modal => modal.load()],
    [lib.WorkingFolderModal, modal => modal.load()],
    [lib.PublicationModal, modal => modal.refresh()],
    [lib.PublicationModal, modal => modal.publish()],
    [lib.AuthoritativeModal, modal => modal.load()],
    [lib.StructureModal, modal => modal.load()],
    [lib.StructureModal, modal => modal.recover('synthetic')],
    [lib.AuthoritativeModal, modal => modal.recover('synthetic')],
    [lib.AccessModal, modal => modal.verify()],
    [lib.MappingModal, modal => modal.load()],
    [lib.SyncExclusionsModal, modal => modal.loadPreview()],
    [lib.PublicationModal, modal => lib.openPublicationPreview(modal, { rows: [] }, 'Docs/One.md')],
  ];
  for (const [Type, activate] of cases) {
    const f = fixture(); const modal = new Type(f.plugin, { rows: [] });
    modal.opened = true; f.secret(null);
    await activate(modal);
    assert.equal(f.plugin.connectionSetup?.opened, true, Type.name);
    assert.equal(modal.opened, false, Type.name);
    assert.deepEqual(f.counters, { notes: 0, network: 0, saves: 0, operations: 0 }, Type.name);
    assert.equal(modal.scanTimer, undefined, 'Closed entry must not retain a progress timer');
    f.plugin.connectionSetup.close();
  }
});

test('cancelled or stale saved setup cannot open its next review', async () => {
  for (const cancelled of [true, false]) {
    const f = fixture(); const setup = lib.openConnectionSetup(f.plugin);
    setup.saved = true; setup.savedSettings = JSON.stringify(f.plugin.data.settings);
    if (cancelled) setup.close(); else f.plugin.connectionEpoch++;
    assert.equal(await setup.openReview(), undefined);
    assert.ok(setup.issue);
    assert.equal(f.counters.operations, 0);
    setup.close();
  }
});

const deferred = () => { let resolve; const promise = new Promise(done => { resolve = done; }); return { promise, resolve }; };

test('captured transport settlement guards remain UI-free after modal close or cancellation', async () => {
  for (const [Type, close] of [[lib.AuthoritativeModal, true], [lib.SyncChangesModal, false]]) {
    const f = fixture(); const owner = new Type(f.plugin); owner.open();
    const held = deferred();
    const client = new lib.ConfluenceCloud(fixtureConfig, 'synthetic-token', async () => held.promise);
    const pending = client.observedRequest({ url: 'https://example.test/fixture', method: 'GET' }, () => false, () => owner.guard());
    if (close) owner.close(); else owner.cancelled = true;
    f.secret(null); const count = openedModals.length;
    held.resolve({ status: 200, json: {} });
    await assert.rejects(pending, error => error.name === 'AbortError' && /cancelled/.test(error.message));
    assert.equal(openedModals.length, count, Type.name);
    assert.equal(f.plugin.connectionSetup, undefined, Type.name);
    assert.deepEqual(f.counters, { notes: 0, network: 0, saves: 0, operations: 0 });
    owner.close();
  }
});

test('late closed, cancelled, unloaded or stale continuations cannot open setup or another review', async () => {
  for (const [Type, method] of [[lib.WorkingFolderModal, 'load'], [lib.PublicationModal, 'openAll'], [lib.PublicationModal, 'refresh'], [lib.PublicationModal, 'preview']]) {
    for (const boundary of ['close', 'cancel', 'unload', 'context']) {
      const f = fixture(); const owner = new Type(f.plugin, { rows: [] }); owner.open();
      const held = deferred(); let snapshotChecks = 0;
      f.plugin.withConnection = () => held.promise;
      f.plugin.preparePublication = () => held.promise;
      f.plugin.preparePublicationPreview = () => held.promise;
      const before = JSON.stringify(f.plugin.data);
      const pending = method === 'preview' ? lib.openPublicationPreview(owner, { rows: [] }, 'Docs/One.md') : owner[method]();
      if (boundary === 'close') owner.close();
      else if (boundary === 'cancel') owner.cancelled = true;
      else if (boundary === 'unload') f.plugin.unloaded = true;
      else f.plugin.connectionEpoch++;
      f.secret(null); const count = openedModals.length;
      held.resolve({ rows: [], check() { snapshotChecks++; } }); await pending;
      assert.equal(openedModals.length, count, Type.name + '.' + method + ' ' + boundary);
      assert.equal(f.plugin.connectionSetup, undefined);
      assert.equal(snapshotChecks, 0);
      assert.equal(JSON.stringify(f.plugin.data), before);
      assert.deepEqual(f.counters, { notes: 0, network: 0, saves: 0, operations: 0 });
      owner.close();
    }
  }
});

test('an abandoned callback cannot focus or replace an already open setup wizard', async () => {
  const f = fixture(); const owner = new lib.AuthoritativeModal(f.plugin); owner.open();
  const held = deferred();
  const client = new lib.ConfluenceCloud(fixtureConfig, 'synthetic-token', async () => held.promise);
  const pending = client.observedRequest({ url: 'https://example.test/fixture', method: 'GET' }, () => false, () => owner.guard());
  owner.close(); f.secret(null);
  const setup = lib.openConnectionSetup(f.plugin); let focus = 0;
  setup.contentEl.querySelector = () => ({ focus() { focus++; } });
  const count = openedModals.length; held.resolve({ status: 200, json: {} });
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(f.plugin.connectionSetup, setup); assert.equal(setup.opened, true);
  assert.equal(openedModals.length, count); assert.equal(focus, 0);
  setup.close();
});

test('a deliberate check after cancellation can retry, and incomplete retry routes to setup', async () => {
  for (const Type of [lib.PublicationModal, lib.WorkingFolderModal, lib.SyncChangesModal, lib.AuthoritativeModal]) {
    const f = fixture(); const owner = new Type(f.plugin, { rows: [] }); owner.open();
    let prepares = 0;
    // This fixture checks entry/cancellation routing; storage readback is covered by review-mode.test.cjs.
    f.plugin.rememberSyncReviewMode = async (_mode, check) => check();
    f.plugin.preparePublication = f.plugin.withConnection = async () => { prepares++; return { rows: [] }; };
    owner.cancelled = true;
    const check = () => Type === lib.PublicationModal ? owner.refresh() : owner.load();
    await check();
    assert.equal(owner.cancelled, false); assert.equal(owner.opened, true); assert.equal(prepares, 1, Type.name);
    assert.equal(f.plugin.connectionSetup, undefined);
    owner.cancelled = true; f.secret(null); await check();
    assert.equal(f.plugin.connectionSetup?.opened, true, Type.name);
    assert.equal(prepares, 1); assert.equal(owner.opened, false);
    f.plugin.connectionSetup.close();
  }
});

test('unloaded owner-less command/setup entries cannot navigate or focus a wizard', async () => {
  const f = fixture(false); const setup = lib.openConnectionSetup(f.plugin); let focus = 0;
  setup.contentEl.querySelector = () => ({ focus() { focus++; } });
  const count = openedModals.length, noticeCount = notices.length;
  f.plugin.unloaded = true;
  assert.equal(lib.requireConnectionEntry(f.plugin), false);
  assert.equal(lib.openConnectionSetup(f.plugin), undefined);
  await f.plugin.run('preview');
  assert.equal(f.plugin.connectionSetup, setup); assert.equal(openedModals.length, count);
  assert.equal(focus, 0); assert.equal(notices.length, noticeCount);
  assert.deepEqual(f.counters, { notes: 0, network: 0, saves: 0, operations: 0 });
  setup.close();
});
