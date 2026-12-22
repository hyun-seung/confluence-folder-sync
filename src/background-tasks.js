// Task lifetime belongs to the plugin, not to a particular tab or popout.
// The registry is deliberately outside plugin.data and is never serialized.
function rememberSyncTask(plugin, kind, controller) {
  plugin.syncTaskSessions ??= new Map();
  controller.taskKind = kind; controller.taskOwned = true;
  plugin.syncTaskSessions.set(kind, controller);
  return controller;
}

function syncTaskGuard(controller) {
  if (controller.taskKind === 'setup') controller.guard(setupFingerprint(controller.draft), controller.saved ? controller.savedSettings : controller.baseline);
  else controller.guard();
}

function cancelSyncTask(controller) {
  controller.cancelled = true;
  const pending = controller.pendingTaskConfirmation;
  if (pending) {
    controller.pendingTaskConfirmation = null; pending.settled = true; pending.resolve(false);
  }
  controller.status = controller.t('Stopping reads; waiting for any active write…');
  if (controller.opened && !controller.plugin.unloaded) controller.render();
}

function endSyncTask(controller) {
  controller.opened = false;
  cancelSyncTask(controller); controller.taskOwned = false;
  const registry = controller.plugin.syncTaskSessions;
  if (registry?.get(controller.taskKind) === controller) registry.delete(controller.taskKind);
  controller.onClose();
}

function detachSyncTask(view) {
  const controller = view.controller; view.controller = null;
  if (!controller || controller.workspaceView !== view) return;
  controller.lastViewTarget = view.contentEl.ownerDocument === controller.app.workspace.containerEl.ownerDocument ? 'split' : 'window';
  controller.workspaceView = null; controller.backgrounded = true;
  // Release every widget tied to the closed window. The model/progress stays.
  controller.releaseTree?.();
  for (const key of ['statusEl','rowsEl','tabsEl','incomingButton','outgoingButton','recoveryButton','orderButton','selectVisibleButton','selectionEl','eligibilityEl','reportContainer','issueContainer','scanElements']) controller[key] = null;
  controller.tabButtons = null; controller.selection = null;
  controller.exclusionsPanel?.close(); controller.exclusionsPanel = null;
  const parking = controller.app.workspace.containerEl.ownerDocument.createElement('div');
  controller.contentEl = parking; controller.modalEl = parking; controller.containerEl = parking;
  updateSyncTaskStatus(controller.plugin);
}

function syncTaskRender(controller) {
  if (!controller.taskOwned) return true;
  updateSyncTaskStatus(controller.plugin);
  return !controller.backgrounded && Boolean(controller.workspaceView);
}

function setSyncSummary(plugin,text) {
  plugin.syncSummary={context:connectionContext(plugin),text,time:new Date().toLocaleTimeString()};
  updateSyncTaskStatus(plugin);
}
function initializeSyncTaskStatus(plugin) {
  if (typeof plugin.addStatusBarItem !== 'function') return;
  const element = plugin.addStatusBarItem(); plugin.syncTaskStatusEl = element;
  element.addClass('cfs-background-status'); element.setAttribute('role', 'button'); element.tabIndex = 0; element.hidden = true;
  const activate = () => {
    const sessions = [...plugin.syncTaskSessions.values()];
    const current = sessions.find(task => task.pendingTaskConfirmation) ?? sessions.find(task => task.busy) ?? sessions.find(task=>task.taskCompleted);
    if (!current) { if (plugin.syncSummary?.context===connectionContext(plugin)) void openSyncChanges(plugin); return; }
    if (current.taskKind === 'setup') void openSyncSetup(plugin, undefined, { resume: true });
    else void openSyncChanges(plugin);
  };
  element.addEventListener('click', activate);
  element.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); activate(); } });
}

function updateSyncTaskStatus(plugin) {
  if (!plugin || plugin.unloaded) return;
  const sessions = [...plugin.syncTaskSessions?.values() ?? []];
  for (const task of sessions) {
    if (task.taskSawProgress && !task.busy) {
      task.taskSawProgress = false; task.taskCompleted = true;
      if (task.backgrounded && !plugin.unloaded) new Notice(plugin.t('The Confluence task finished. Open its status to review the result.'));
    }
  }
  const element = plugin.syncTaskStatusEl; if (!element) return;
  const current = sessions.find(task => task.pendingTaskConfirmation) ?? sessions.find(task => task.busy) ?? sessions.find(task => task.taskCompleted);
  const summary=plugin.syncSummary;
  const valid=summary && summary.context===connectionContext(plugin);
  element.hidden = !current && !valid;
  if (!current) {
    if (valid) {
      element.textContent='Confluence · '+summary.text;
      element.setAttribute('aria-label',element.textContent+' · '+summary.time);
    }
    return;
  }
  const state = current.pendingTaskConfirmation ? 'Confluence: confirmation needed' : current.busy ? current.cancelled ? 'Confluence: stopping' : 'Confluence: working in background' : 'Confluence: review task result';
  const scan=current.scanProgress, counts=scan?.fresh?.documents??scan;
  element.textContent = plugin.t(state)+(current.busy && !current.cancelled && !current.pendingTaskConfirmation && counts?.total>0 ?
    ' · '+counts.done+'/'+counts.total : '');
  element.setAttribute('aria-label', element.textContent);
  plugin.lastSyncTaskKind = current.taskKind;
}

function startSyncTaskProgress(controller) {
  if (!controller.taskOwned) return;
  controller.taskSawProgress = true; controller.taskCompleted = false;
  controller.plugin.lastSyncTaskKind = controller.taskKind;
  updateSyncTaskStatus(controller.plugin);
}

async function confirmSyncTask(controller, title, summary, button) {
  if (!controller.taskOwned || !controller.backgrounded) return controller.plugin.confirm(title, summary, button);
  syncTaskGuard(controller);
  return new Promise(resolve => {
    const request = { title, summary, button, resolve, settled: false, showing: false };
    controller.pendingTaskConfirmation = request; updateSyncTaskStatus(controller.plugin);
  });
}

function renderSyncTaskControls(controller, host) {
  renderSyncChangesWindowAction(controller, host);
  if (!controller.taskOwned) return;
  if (controller.busy) new Setting(host).setDesc(controller.t('This task keeps running when its tab or window is closed. Use Cancel to stop it.'))
    .addButton(button => button.setButtonText(controller.t('Cancel')).setDisabled(controller.cancelled === true).onClick(() => cancelSyncTask(controller)));
  const pending = controller.pendingTaskConfirmation;
  if (pending) new Setting(host).setName(controller.t('Prepared changes are waiting for your confirmation.'))
    .addButton(button => button.setButtonText(controller.t('Review prepared changes')).setDisabled(pending.showing).onClick(async () => {
      if (pending.settled || pending.showing || controller.pendingTaskConfirmation !== pending) return;
      pending.showing = true;
      try {
        syncTaskGuard(controller);
        const accepted = await controller.plugin.confirm(pending.title, pending.summary, pending.button);
        if (pending.settled || controller.pendingTaskConfirmation !== pending) return;
        syncTaskGuard(controller);
        pending.settled = true; controller.pendingTaskConfirmation = null; pending.resolve(accepted);
      } catch (error) {
        controller.status = localizedError(error, controller.plugin.language);
        if (!pending.settled && controller.pendingTaskConfirmation === pending) {
          pending.settled = true; controller.pendingTaskConfirmation = null; pending.resolve(false);
        }
      } finally { if (controller.opened) controller.render(); }
    }));
}
