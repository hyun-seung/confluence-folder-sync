const SYNC_CHANGES_VIEW = 'confluence-folder-sync-changes';
const SYNC_SETUP_VIEW = 'confluence-folder-sync-setup';
function hasSyncChangesWorkspace(plugin) { return plugin.syncChangesWorkspaceReady && plugin.syncChangesWorkspaceOwner === plugin; }

function registerSyncChangesWorkspace(plugin) {
  if (typeof ItemView !== 'function' || typeof plugin.registerView !== 'function') return;
  if (hasSyncChangesWorkspace(plugin)) return;
  plugin.syncChangesViews = new Set();
  plugin.syncTaskSessions = new Map();
  // Views host plugin-owned sessions; closing a view never owns task cancellation.
  const register = (type, kind, create) => {
    class SyncTaskView extends ItemView {
      constructor(leaf) { super(leaf); this.plugin = plugin; this.kind = kind; this.navigation = false; }
      getViewType() { return type; }
      getDisplayText() { return plugin.t(kind === 'setup' ? 'Connection setup and diagnostics' : 'Sync changes'); }
      getIcon() { return 'arrow-right-left'; }
      getState() { return {}; }
      getEphemeralState() { return {}; }
      async setState() {}
      async onOpen() {
        plugin.syncChangesViews.add(this);
        this.contentEl.addClass(kind === 'setup' ? 'cfs-setup' : 'cfs-changes', kind === 'setup' ? 'cfs-setup-view' : 'cfs-changes-view');
        let controller = plugin.syncTaskSessions.get(kind);
        if (!controller?.opened) controller = create();
        this.attach(controller);
        this.registerEvent(this.app.workspace.on('active-leaf-change', () => {
          if (this.controller?.opened && this.controller.connectionContext !== connectionContext(plugin)) this.controller.render();
        }));
      }
      attach(controller) {
        if (this.controller && this.controller !== controller) endSyncTask(this.controller);
        if (controller.workspaceView && controller.workspaceView !== this) {
          const previous = controller.workspaceView; previous.controller = null; previous.leaf.detach();
        }
        this.controller = rememberSyncTask(plugin, kind, controller);
        controller.workspaceView = this; controller.backgrounded = false;
        controller.contentEl = this.contentEl; controller.modalEl = this.containerEl;
        controller.close = () => controller.workspaceView?.leaf.detach();
        controller.opened = true;
        if (kind === 'setup') plugin.connectionSetup = controller;
        if (!controller.busy) controller.taskCompleted = false;
        controller.render();
      }
      async onClose() { plugin.syncChangesViews.delete(this); detachSyncTask(this); }
      onPaneMenu(menu, source) {
        super.onPaneMenu(menu, source);
        menu.addItem(item => item.setTitle(plugin.t('Open in separate window')).setIcon('external-link')
          .onClick(() => moveSyncChangesToWindow(this.controller)));
      }
    }
    plugin.registerView(type, leaf => new SyncTaskView(leaf));
  };
  register(SYNC_CHANGES_VIEW, 'changes', () => new SyncChangesModal(plugin));
  register(SYNC_SETUP_VIEW, 'setup', () => new SetupModal(plugin));
  plugin.syncChangesWorkspaceReady = true;
  plugin.syncChangesWorkspaceOwner = plugin;
  initializeSyncTaskStatus(plugin);
}

function disposeSyncChangesWorkspace(plugin) {
  if (!hasSyncChangesWorkspace(plugin)) return;
  for (const controller of [...plugin.syncTaskSessions.values()]) endSyncTask(controller);
  for (const view of [...plugin.syncChangesViews]) view.leaf.detach();
  if (plugin.syncTaskStatusEl) plugin.syncTaskStatusEl.hidden = true;
  if (plugin.syncSelectionStatusEl) plugin.syncSelectionStatusEl.hidden = true;
}

async function acquireSyncChangesView(plugin, target, options = {}) {
  const expected = connectionContext(plugin), workspace = plugin.app.workspace;
  const type = options.kind === 'setup' ? SYNC_SETUP_VIEW : SYNC_CHANGES_VIEW;
  const check = view => {
    assertConnection(plugin, expected); options.check?.();
    if (options.requireEmpty && view?.controller && (view.controller.busy || view.controller.review || view.controller.selected?.size || view.controller.taskKind === "setup")) {
      throw new SyncError('Finish or refresh the current changes review before opening another selection.');
    }
  };
  if (plugin.syncChangesOpening) { await plugin.syncChangesOpening; check(); }
  let leaf = workspace.getLeavesOfType(type).find(leaf => leaf.view?.plugin === plugin || leaf.isDeferred);
  if (leaf) {
    await leaf.loadIfDeferred?.(); check(leaf.view);
    if (target === 'window' && leaf.view?.contentEl.ownerDocument === workspace.containerEl.ownerDocument) {
      if (leaf.view.controller?.busy) throw new SyncError('Finish the current check before moving this review to another window. You can keep editing beside this tab.');
      if (typeof workspace.moveLeafToPopout !== 'function') throw new SyncError('This Obsidian host cannot open a separate review window. Use the changes tab instead.');
      workspace.moveLeafToPopout(leaf);
    }
    await workspace.revealLeaf(leaf); check(leaf.view);
    if (leaf.view?.plugin !== plugin || !leaf.view.controller) throw new SyncError('The changes view could not be opened. Reopen it from the sync dashboard.');
    return leaf.view;
  }
  target ??= plugin.syncTaskSessions.get(options.kind === 'setup' ? 'setup' : 'changes')?.lastViewTarget ?? 'split';
  const open = async () => {
    let created;
    try {
      created = target === 'tab' ? workspace.getLeaf('tab') :
        workspace.getLeaf(target === 'window' ? 'window' : 'split', target === 'window' ? undefined : 'vertical');
      await created.setViewState({ type, active: true });
      check(created.view);
      await workspace.revealLeaf(created); check(created.view);
      if (created.view?.plugin !== plugin || !created.view.controller) throw new SyncError('The changes view could not be opened. Reopen it from the sync dashboard.');
      return created.view;
    } catch (error) { created?.detach(); throw error; }
  };
  const pending = open(); plugin.syncChangesOpening = pending;
  try { return await pending; } finally { if (plugin.syncChangesOpening === pending) plugin.syncChangesOpening = null; }
}

async function openSyncChanges(plugin, options = {}) {
  try {
    if (plugin.unloaded) return null;
    // Status/cancellation must remain reachable even after credentials or the
    // active target change. Only starting actual work requires a ready target.
    if (!plugin.data.folderRebuild && !(hasSyncChangesWorkspace(plugin) && plugin.syncTaskSessions.get('changes')?.opened) && !requireConnectionEntry(plugin)) return null;
    if (!hasSyncChangesWorkspace(plugin)) {
      const modal = new SyncChangesModal(plugin, options); modal.open();
      if (options.load) await modal.load();
      return modal;
    }
    const view = await acquireSyncChangesView(plugin, options.target);
    const controller = view.controller;
    if (!options.revealReview || controller.review!==options.revealReview || !controller.rowsEl?.isConnected ||
        controller.connectionContext!==connectionContext(plugin)) controller.render();
    if (options.importIds) {
      if (controller.busy || controller.review || controller.selected.size) throw new SyncError('Finish or refresh the current changes review before opening another selection.');
      controller.connectionContext = connectionContext(plugin);
      controller.requestedImportIds = new Set(options.importIds);
    }
    if (options.load) await controller.load();
    return controller;
  } catch (error) { new Notice(localizedError(error, plugin.language)); return null; }
}

async function moveSyncChangesToWindow(controller) {
  if (!controller?.opened || controller.busy) return;
  try {
    syncTaskGuard(controller);
    if (!controller.workspaceView) return await promoteSyncChangesModal(controller);
    const view = controller.workspaceView, workspace = controller.app.workspace;
    if (typeof workspace.moveLeafToPopout !== 'function') throw new SyncError('This Obsidian host cannot open a separate review window. Use the changes tab instead.');
    if (view.contentEl.ownerDocument === workspace.containerEl.ownerDocument) workspace.moveLeafToPopout(view.leaf);
    await workspace.revealLeaf(view.leaf);
    syncTaskGuard(controller);
    controller.render();
  } catch (error) { controller.status = localizedError(error, controller.plugin.language); if (controller.opened) controller.render(); }
}

async function promoteSyncChangesModal(controller) {
  if (!controller.opened || controller.busy || !hasSyncChangesWorkspace(controller.plugin)) return;
  syncTaskGuard(controller);
  // Lock the source's actions before the first await. Closing it remains allowed
  // and invalidates the acquisition guard; an empty newly created leaf is removed.
  controller.busy = true; controller.render();
  try {
    const view = await acquireSyncChangesView(controller.plugin, 'window', { kind: controller.taskKind, requireEmpty: true, check: () => syncTaskGuard(controller) });
    syncTaskGuard(controller);
    // Remove the native modal overlay/scope before changing its DOM references.
    // The same controller retains selection, recovery choices and backup consent.
    controller.transferringToView = true;
    try { Modal.prototype.close.call(controller); }
    finally { controller.transferringToView = false; }
    controller.busy = false;
    view.attach(controller);
  } finally { controller.busy = false; if (controller.opened) controller.render(); }
}

function renderSyncChangesWindowAction(controller, host) {
  if (!hasSyncChangesWorkspace(controller.plugin)) return;
  const view = controller.workspaceView;
  if (view && host.ownerDocument !== controller.app.workspace.containerEl.ownerDocument) return;
  new Setting(host).addButton(button => button.setButtonText(controller.t('Open in separate window')).setDisabled(controller.busy)
    .onClick(() => moveSyncChangesToWindow(controller)));
}

async function openSyncSetup(plugin, onSaved, options = {}) {
  try {
    if (plugin.unloaded) return null;
    const view = await acquireSyncChangesView(plugin, options.target, {kind: 'setup'});
    let controller = view.controller;
    if (options.fresh && !controller.busy) {
      controller = new SetupModal(plugin, onSaved); view.attach(controller);
    } else if (onSaved && !controller.busy) controller.onSaved = onSaved;
    controller.render(); return controller;
  } catch (error) { new Notice(localizedError(error, plugin.language)); return null; }
}
