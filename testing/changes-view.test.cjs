const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { fixtureConfig } = require('./fixtures.cjs');

function fixture() {
  const document = {}, notices = [], buttons = [], calls = { modalOpens: 0, modalCloses: 0, leaves: 0, moves: 0, loads: 0 };
  const node = doc => ({ ownerDocument: doc, addClass() {}, empty() {}, createEl() { return node(doc); } });
  document.createElement = () => node(document);
  class Setting {
    constructor() {}
    setName() { return this; }
    setDesc() { return this; }
    addButton(fn) { const button = { setButtonText(text) { this.text = text; return this; }, setDisabled() { return this; }, onClick(click) { this.click = click; return this; } }; fn(button); buttons.push(button); return this; }
  }
  class Modal {
    constructor(app) { this.app = app; this.containerEl = node(document); this.modalEl = node(document); this.contentEl = node(document); }
    open() { calls.modalOpens++; this.onOpen(); }
    close() { calls.modalCloses++; this.onClose(); }
  }
  class ItemView {
    constructor(leaf) { this.leaf = leaf; this.app = leaf.app; this.contentEl = node(leaf.document); this.containerEl = node(leaf.document); }
    registerEvent() {}
    onPaneMenu() {}
  }
  const lib = new Function('require', 'module', readFileSync('main.js', 'utf8') + '\nreturn {registerSyncChangesWorkspace,disposeSyncChangesWorkspace,openSyncChanges,openSyncSetup,openConnectionSetup,cancelSyncTask,endSyncTask,confirmSyncTask,renderSyncTaskControls,syncTaskRender,startReviewProgress,SetupModal,moveSyncChangesToWindow,promoteSyncChangesModal,SyncChangesModal,SYNC_CHANGES_VIEW,DEFAULT_SETTINGS,connectionSettings,connectionContext};')(
    () => ({ Plugin: class {}, PluginSettingTab: class {}, Modal, ItemView, Setting, Notice: class { constructor(text) { notices.push(text); } } }), { exports: {} });
  // The controller's rendering is exercised by browser/native scenarios; these
  // tests isolate workspace lifecycle from DOM layout and synchronization IO.
  lib.SyncChangesModal.prototype.render = lib.SetupModal.prototype.render = function() { if (!lib.syncTaskRender(this)) return; this.rendered = (this.rendered ?? 0) + 1; };
  lib.SyncChangesModal.prototype.load = async function() { calls.loads++; };
  const leaves = [], registry = new Map();
  const app = { vault: { getAbstractFileByPath: () => null }, secretStorage: { getSecret: () => 'synthetic-only' } };
  app.workspace = {
    containerEl: node(document), on() { return {}; }, getLeavesOfType: type => leaves.filter(leaf => !leaf.detached && leaf.view?.getViewType() === type),
    getLeaf(target) {
      calls.leaves++;
      const leaf = { app, document: target === 'window' ? {} : document, detached: false,
        setViewState: async state => { if (app.workspace.failOpen) throw Error('window unavailable'); leaf.view = registry.get(state.type)(leaf); await leaf.view.onOpen(); },
        detach: () => { leaf.detached = true; leaf.view?.onClose(); }, loadIfDeferred: async () => {},
      }; leaves.push(leaf); return leaf;
    },
    revealLeaf: async () => {},
    moveLeafToPopout(leaf) { if (app.workspace.failMove) throw Error('popout rejected'); calls.moves++; leaf.document = {}; leaf.view.contentEl.ownerDocument = leaf.document; leaf.view.containerEl.ownerDocument = leaf.document; },
  };
  const settings = { ...lib.DEFAULT_SETTINGS, ...fixtureConfig, language: 'en' };
  const plugin = { app, connectionEpoch: 0, data: { settings, profiles: {}, activeConnectionId: 'default', connections: { default: { name: 'Fixture', settings: lib.connectionSettings(settings) } } },
    t: text => text, registerView: (type, factory) => registry.set(type, factory),
  };
  lib.registerSyncChangesWorkspace(plugin);
  return { lib, plugin, app, calls, notices, leaves, registry, document, buttons };
}

test('normal review opens one nonmodal split, reuses its session and does no scan on open', async () => {
  const f = fixture(), first = await f.lib.openSyncChanges(f.plugin);
  first.review = { rows: [{ body: 'private fixture content' }] }; for (let i = 0; i < 16; i++) first.selected.add('row-' + i);
  const again = await f.lib.openSyncChanges(f.plugin);
  assert.equal(first, again); assert.equal(again.selected.size, 16); assert.equal(f.calls.leaves, 1);
  assert.equal(f.calls.modalOpens, 0); assert.equal(f.calls.loads, 0); assert.equal(first.opened, true);
  assert.equal(first.workspaceView.navigation, false, 'Opening a document must target an editor, not replace the review');
});

test('reopening a closed popout keeps its host choice and allows an explicit tab override', async () => {
  const f = fixture(), panel = await f.lib.openSyncChanges(f.plugin);
  await f.lib.moveSyncChangesToWindow(panel); panel.rowPage = 2; panel.selected.add('page:201'); panel.close();
  assert.equal(panel.lastViewTarget, 'window');
  assert.equal(await f.lib.openSyncChanges(f.plugin), panel);
  assert.notEqual(panel.contentEl.ownerDocument, f.document);
  assert.equal(panel.rowPage, 2); assert.ok(panel.selected.has('page:201')); assert.equal(f.calls.loads,0);
  panel.close(); await f.lib.openSyncChanges(f.plugin, {target:'split'});
  assert.equal(panel.contentEl.ownerDocument,f.document);
  panel.close(); await f.lib.openSyncChanges(f.plugin);
  assert.equal(panel.contentEl.ownerDocument,f.document);
});

test('a separate-window command migrates the same view without losing review or backup consent', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin), review = { rows: ['16 selected items'] };
  c.review = review; c.selected.add('one'); c.contentBackup = false; c.noCopyAcknowledged = true;
  const again = await f.lib.openSyncChanges(f.plugin, { target: 'window' });
  assert.equal(again, c); assert.equal(c.review, review); assert.equal(c.selected.size, 1); assert.equal(f.calls.moves, 1);
  assert.equal(c.contentBackup, false); assert.equal(c.noCopyAcknowledged, true); assert.equal(f.calls.loads, 0);
});

test('modal promotion removes its overlay while keeping all sixteen selections and confirmation state', async () => {
  const f = fixture(), c = new f.lib.SyncChangesModal(f.plugin); c.open();
  const review = { rows: [] }; c.review = review; c.contentBackup = false; c.noCopyAcknowledged = true;
  c.recoveryChoices = { document: { id: '201', confirmed: true } }; c.mermaidDrafts.set('one', 'code');
  for (let i = 0; i < 16; i++) c.selected.add('recovery-' + i);
  await f.lib.promoteSyncChangesModal(c);
  assert.equal(f.calls.modalOpens, 1); assert.equal(f.calls.modalCloses, 1); assert.equal(c.opened, true); assert.ok(c.workspaceView);
  assert.equal(c.review, review); assert.equal(c.selected.size, 16); assert.equal(c.contentBackup, false); assert.equal(c.noCopyAcknowledged, true);
  assert.equal(c.recoveryChoices.document.confirmed, true); assert.equal(c.mermaidDrafts.get('one'), 'code'); assert.equal(f.calls.loads, 0);
});

test('failed separate-window opening keeps the original modal and every selection', async () => {
  const f = fixture(), c = new f.lib.SyncChangesModal(f.plugin); c.open(); c.selected.add('keep'); c.review = { rows: ['keep'] };
  f.app.workspace.failOpen = true; await f.lib.moveSyncChangesToWindow(c);
  assert.equal(c.opened, true); assert.equal(c.selected.size, 1); assert.equal(f.calls.modalCloses, 0); assert.match(c.status, /window unavailable/);
});

test('busy or populated singleton handoffs cannot replace a review or start a scan', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin); c.review = { rows: ['existing'] }; c.selected.add('existing'); c.busy = true;
  assert.equal(await f.lib.openSyncChanges(f.plugin), c);
  assert.equal(await f.lib.openSyncChanges(f.plugin, { importIds: ['999'], load: true }), null);
  assert.equal(c.selected.size, 1); assert.deepEqual(c.review.rows, ['existing']); assert.equal(f.calls.loads, 0);
  assert.equal(await f.lib.openSyncChanges(f.plugin, { target: 'window' }), null); assert.equal(f.calls.moves, 0);
});

test('workspace and ephemeral state never serialize private paths, text, selections or settings', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin);
  c.review = { path: 'Private.md', remote: 'confidential' }; c.selected.add('secret');
  assert.deepEqual(c.workspaceView.getState(), {}); assert.deepEqual(c.workspaceView.getEphemeralState(), {});
  await c.workspaceView.setState({ review: 'untrusted restored content' }); assert.deepEqual(c.review, { path: 'Private.md', remote: 'confidential' });
});

test('closing and reopening a busy view retains its controller, progress and selections without another scan', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin), review = { rows: [] };
  c.review = review; c.selected.add('keep'); c.busy = true; f.lib.startReviewProgress(c);
  const progress = c.scanProgress, oldView = c.workspaceView, unrelated = f.app.workspace.getLeaf('tab');
  c.close();
  try {
    assert.equal(c.opened, true); assert.equal(c.backgrounded, true); assert.notEqual(c.cancelled, true); c.guard();
    assert.equal(c.review, review); assert.equal(c.selected.size, 1); assert.equal(c.scanProgress, progress); assert.ok(c.scanTimer);
    assert.equal(c.contentEl.ownerDocument, f.document); assert.equal(oldView.controller, null); assert.equal(unrelated.detached, false);
    const again = await f.lib.openSyncChanges(f.plugin);
    assert.equal(again, c); assert.equal(c.backgrounded, false); assert.equal(c.scanProgress, progress); assert.equal(f.calls.loads, 0);
  } finally { f.lib.endSyncTask(c); }
});

test('plugin unload closes only its own reviews and refuses late opens', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin), unrelated = f.app.workspace.getLeaf('tab');
  f.plugin.unloaded = true; f.lib.disposeSyncChangesWorkspace(f.plugin);
  assert.equal(c.opened, false); assert.equal(unrelated.detached, false); assert.equal(f.plugin.syncChangesViews.size, 0);
  assert.equal(await f.lib.openSyncChanges(f.plugin), null);
});

test('two simultaneous opens create exactly one leaf', async () => {
  const f = fixture(); const [a, b] = await Promise.all([f.lib.openSyncChanges(f.plugin), f.lib.openSyncChanges(f.plugin)]);
  assert.equal(a, b); assert.equal(f.calls.leaves, 1);
});

test('a connection switch during async opening discards the new leaf without reusing stale state', async () => {
  const f = fixture(); f.app.workspace.revealLeaf = async () => { f.plugin.connectionEpoch++; };
  assert.equal(await f.lib.openSyncChanges(f.plugin), null); assert.equal(f.leaves[0].detached, true); assert.equal(f.calls.loads, 0);
});

test('fresh explicit import handoff preserves its IDs and scans exactly once', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin, { importIds: ['201', '202'], load: true });
  assert.deepEqual([...c.requestedImportIds], ['201', '202']); assert.equal(f.calls.loads, 1); assert.equal(f.calls.modalOpens, 0);
});

test('rejected promotion leaves a populated singleton in its original pane', async () => {
  const f = fixture(), existing = await f.lib.openSyncChanges(f.plugin); existing.review = { rows: ['existing'] }; existing.selected.add('existing');
  const modal = new f.lib.SyncChangesModal(f.plugin); modal.open(); modal.review = { rows: ['source'] }; modal.selected.add('source');
  await assert.rejects(f.lib.promoteSyncChangesModal(modal), /current changes review/);
  assert.equal(f.calls.moves, 0); assert.equal(f.calls.modalCloses, 0); assert.equal(modal.opened, true); assert.equal(modal.busy, false);
  assert.deepEqual(existing.review.rows, ['existing']); assert.equal(existing.selected.size, 1); assert.equal(modal.selected.size, 1);
});

test('a source modal closed during asynchronous opening cannot attach to the new leaf', async () => {
  const f = fixture(), modal = new f.lib.SyncChangesModal(f.plugin); modal.open();
  f.app.workspace.revealLeaf = async () => { modal.close(); };
  await assert.rejects(f.lib.promoteSyncChangesModal(modal), /cancelled|Snapshot/);
  assert.equal(modal.opened, false); assert.equal(f.leaves[0].detached, true); assert.equal(modal.workspaceView, undefined);
});

test('promotion locks source actions before opening and blocks duplicate transfers', async () => {
  const f = fixture(), modal = new f.lib.SyncChangesModal(f.plugin); modal.open(); modal.selected.add('keep');
  let unblock; f.app.workspace.revealLeaf = async () => new Promise(resolve => { unblock = resolve; });
  const first = f.lib.promoteSyncChangesModal(modal);
  for (let i = 0; i < 10 && !unblock; i++) await Promise.resolve();
  assert.equal(modal.busy, true); await f.lib.promoteSyncChangesModal(modal); assert.equal(f.calls.leaves, 1);
  unblock(); await first; assert.equal(modal.busy, false); assert.equal(modal.selected.size, 1); assert.equal(f.calls.modalCloses, 1);
});

test('a hidden confirmation waits until review, retains identity across reopen and writes only after explicit acceptance', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin); let confirmations = 0, writes = 0;
  f.plugin.confirm = async () => { confirmations++; return true; };
  c.busy = true; c.close();
  const operation = (async () => { if (await f.lib.confirmSyncTask(c, 'Title', 'Summary', 'Apply')) { c.guard(); writes++; } })();
  await Promise.resolve(); assert.equal(confirmations, 0); assert.equal(writes, 0); const request = c.pendingTaskConfirmation;
  await f.lib.openSyncChanges(f.plugin); assert.equal(c.pendingTaskConfirmation, request);
  f.lib.renderSyncTaskControls(c, c.contentEl); await f.buttons.find(b => b.text === 'Review prepared changes').click(); await operation;
  assert.equal(confirmations, 1); assert.equal(writes, 1); assert.equal(c.pendingTaskConfirmation, null); f.lib.endSyncTask(c);
});

test('explicit cancel resolves hidden approval false once and a late approval cannot authorize the next task', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin); c.busy = true; c.close();
  const first = f.lib.confirmSyncTask(c, 'Old', 'Old summary', 'Apply'); await f.lib.openSyncChanges(f.plugin);
  let release, calls = 0; f.plugin.confirm = () => { calls++; return new Promise(resolve => { release = resolve; }); };
  f.lib.renderSyncTaskControls(c, c.contentEl); const approvalButton = f.buttons.find(b => b.text === 'Review prepared changes');
  const dialog = approvalButton.click(); await approvalButton.click(); assert.equal(calls, 1, 'Double clicks must not open another approval dialog');
  f.lib.cancelSyncTask(c); assert.equal(await first, false); assert.throws(() => c.guard(), /cancelled/);
  c.cancelled = false; c.close(); const second = f.lib.confirmSyncTask(c, 'New', 'New summary', 'Apply'), next = c.pendingTaskConfirmation;
  release(true); await dialog; assert.equal(c.pendingTaskConfirmation, next); assert.equal(next.settled, false);
  f.lib.endSyncTask(c); assert.equal(await second, false);
});

test('unload cancels hidden sessions, clears timers and settles pending approval without rendering dead DOM', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin); c.busy = true; f.lib.startReviewProgress(c); c.close();
  const pending = f.lib.confirmSyncTask(c, 'Title', 'Summary', 'Apply'), renders = c.rendered;
  f.plugin.unloaded = true; f.lib.disposeSyncChangesWorkspace(f.plugin);
  assert.equal(await pending, false); assert.equal(c.opened, false); assert.equal(c.scanTimer, undefined); assert.equal(c.rendered, renders);
  assert.equal(f.plugin.syncTaskSessions.size, 0);
});

test('target changes while hidden cannot approve the old operation', async () => {
  const f = fixture(), c = await f.lib.openSyncChanges(f.plugin); c.busy = true; c.close();
  const pending = f.lib.confirmSyncTask(c, 'Title', 'Summary', 'Apply'); f.plugin.connectionEpoch++;
  await f.lib.openSyncChanges(f.plugin); let calls = 0; f.plugin.confirm = async () => { calls++; return true; };
  f.lib.renderSyncTaskControls(c, c.contentEl); await f.buttons.find(b => b.text === 'Review prepared changes').click();
  assert.equal(await pending, false); assert.equal(calls, 0); f.lib.endSyncTask(c);
});

test('setup verification survives closing and reopens the same draft and running result', async () => {
  const f = fixture(), c = await f.lib.openSyncSetup(f.plugin); let release, reads = 0;
  f.plugin.testSetup = async () => { reads++; await new Promise(resolve => { release = resolve; }); return {ok:true,checks:[]}; };
  const draft = c.draft; c.draft.email = 'changed@example.com'; const operation = c.verify();
  try {
    c.close(); assert.equal(c.backgrounded, true); const again = await f.lib.openSyncSetup(f.plugin);
    assert.equal(again, c); assert.equal(c.draft, draft); assert.equal(c.draft.email, 'changed@example.com'); assert.equal(c.busy, true);
    release(); await operation; assert.equal(c.verified.ok, true); assert.equal(reads, 1); assert.equal(c.busy, false);
  } finally { release?.(); f.lib.endSyncTask(c); }
});

test('idle stale setup can explicitly start a fresh draft but a busy draft cannot be replaced', async () => {
  const f = fixture(), first = await f.lib.openSyncSetup(f.plugin); first.busy = true;
  assert.equal(await f.lib.openSyncSetup(f.plugin, undefined, {fresh:true}), first);
  first.busy = false; f.plugin.connectionEpoch++;
  const fresh = await f.lib.openConnectionSetup(f.plugin);
  assert.notEqual(fresh, first); assert.equal(first.opened, false); assert.equal(fresh.connectionContext, f.lib.connectionContext(f.plugin));
  assert.deepEqual(fresh.workspaceView.getState(), {}); f.lib.endSyncTask(fresh);
});


test('a hidden task can be reopened and cancelled when credentials are no longer ready', async () => {
  const f=fixture(), c=await f.lib.openSyncChanges(f.plugin); c.busy=true; c.close();
  const pending=f.lib.confirmSyncTask(c,'Title','Summary','Apply'); f.app.secretStorage.getSecret=()=>null;
  assert.equal(await f.lib.openSyncChanges(f.plugin),c); assert.equal(c.backgrounded,false);
  assert.deepEqual([...f.plugin.syncTaskSessions.keys()],['changes']);
  f.lib.renderSyncTaskControls(c,c.contentEl); f.buttons.find(button=>button.text==='Cancel').click();
  assert.equal(await pending,false); assert.equal(c.cancelled,true); f.lib.endSyncTask(c);
});
