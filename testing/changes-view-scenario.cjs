// Actual workspace/popout host test. Remote responses and every document are synthetic.
module.exports = async function changesViewScenario(lib, plugin, options = {}) {
  const assert = (value, message) => { if (!value) throw Error(message); };
  const wait = async predicate => { for (let n = 0; n < 150; n++) { if (predicate()) return; await new Promise(resolve => setTimeout(resolve, 20)); } throw Error('View lifecycle wait expired'); };
  const app = plugin.app, workspace = app.workspace, suffix = Date.now() + '-' + Math.random().toString(16).slice(2, 6);
  const source = '00 Nonmodal docs ' + suffix, inbox = 'Nonmodal backups ' + suffix, editorPath = 'Nonmodal editor ' + suffix + '.md', secret = 'cfs-nonmodal-' + suffix;
  const saved = { data: plugin.data, epoch: plugin.connectionEpoch, withConnection: plugin.withConnection, operation: plugin.operation, confirm: plugin.confirm, testSetup: plugin.testSetup, rememberSyncReviewMode: plugin.rememberSyncReviewMode };
  let panel, setup, editorLeaf, gate, gateReached = false, reads = 0, confirmations = 0, summary = '';
  const unblock = [];
  let noteLeaf;
  const records = new Map(), profile = { pages: {}, folders: {}, imports: {} };
  const settings = { ...plugin.data.settings, source, inbox, folderUrl: 'https://example.atlassian.net/wiki/spaces/DOC/folder/100',
    origin: 'https://example.atlassian.net', folderId: '100', email: 'fixture@example.com', secretId: secret,
    autoCheck: false, autoPublish: false, allowPublish: false, connectionMode: 'read-only', mermaidMode: 'code', excludedPaths: '', language: options.language ?? plugin.language };
  Object.defineProperty(settings, 'verifySyncRecoveryPersistence', {value: async () => true});
  Object.defineProperties(settings, {
    connectionId: {value:'default'},
    expectedSyncRename: {value: (from, to, ticket) => {
      assert(profile.syncRecovery?.ticket === ticket, 'Unexpected synthetic recovery rename');
      plugin.expectedPathRenames.push({from, to, ticket});
    }},
    finishSyncRename: {value: ticket => { plugin.expectedPathRenames = plugin.expectedPathRenames.filter(event => event.ticket !== ticket); }},
  });
  for (let i = 1; i <= 16; i++) {
    const id = String(1000 + i), title = String(i).padStart(2, '0') + '. Old ' + i;
    records.set(id, { id, type: 'page', title, status: 'current', spaceId: '300', parentId: '100', version: { number: 1 }, body: { storage: { value: '<p>Base ' + i + '</p>' } } });
  }
  const clone = value => structuredClone(value), client = { config: settings, spaceId: '300', check: async () => {},
    catalog: async () => { reads++; if (gate) { gateReached = true; await gate; } return new Map([...records].map(([id, item]) => [id, clone(item)])); },
    get: async path => { reads++; return path.endsWith('/100') ? { id: '100', type: 'folder', status: 'current', spaceId: '300', title: 'Root' } : clone(records.get(path.split('/').at(-1))); },
    page: async id => { reads++; return clone(records.get(id)); },
    currentPages: async ids => { reads++; return new Map(ids.filter(id=>records.has(id)).map(id => [id, clone(records.get(id))])); },
    attachments: async () => { reads++; return []; }, folderNameProperty: async () => null,
    contentTitles: async titles => [...records.values()].filter(item => titles.includes(item.title)).map(clone),
    pageTitles: async title => [...records.values()].filter(item => item.title === title).map(clone),
    pageUrl: id => settings.origin + '/wiki/pages/viewpage.action?pageId=' + id,
    create: async () => { throw Error('No remote creation permitted'); }, update: async () => { throw Error('No remote update permitted'); },
    upload: async () => { throw Error('No remote upload permitted'); }, trash: async () => { throw Error('No remote delete permitted'); },
  };
  try {
    await app.secretStorage.setSecret(secret, 'synthetic-not-a-credential');
    await app.vault.createFolder(source);
    const editorFile = await app.vault.create(editorPath, 'Editable note\n');
    await lib.applyWorkingFolder(app, client, profile, async () => {}, await lib.reviewWorkingFolder(app, client, profile), [...records.keys()], () => {});
    plugin.data = { ...saved.data, settings, activeConnectionId: 'default', connections: { default: { name: 'Nonmodal fixture', settings: lib.connectionSettings(settings) } }, profiles: { [lib.publicationTarget(settings)]: profile } };
    plugin.connectionEpoch++;
    // This lifecycle fixture injects profiles and a fake writer. Persist that
    // synthetic setup before exercising the production preference storage guard.
    plugin.rememberSyncReviewMode = async (...args) => {
      args[1]?.(); await plugin.persist();
      return saved.rememberSyncReviewMode?.apply(plugin,args);
    };
    // Keep production command serialization and rename-listener fencing while
    // substituting only the synthetic remote client and profile.
    plugin.withConnection = async (task, control = {}) => plugin.exclusive(async () => {
      const expected = lib.connectionContext(plugin), previous = client.check;
      client.check = async () => { control.check?.(); assert(lib.connectionContext(plugin) === expected, 'Connection changed during synthetic read'); };
      try { return await task({ client, config: settings, profile, save: () => plugin.persist() }); } finally { client.check = previous; }
    });
    plugin.operation = async (_label, task, control) => plugin.withConnection(task, control);
    plugin.confirm = async (_title, text) => { confirmations++; summary = text; return false; };
    for (const record of records.values()) { record.title = record.title.replace('Old', 'New'); record.version.number++; }
    editorLeaf = workspace.getLeaf('tab');
    await editorLeaf.setViewState({ type: 'markdown', state: { file: editorPath, mode: 'source' }, active: true });
    await workspace.revealLeaf(editorLeaf);
    const beforeOpen = reads;
    const home=plugin.commandDefinitions.find(command=>command.id==='dashboard');
    panel=await home.callback();
    assert(panel?.workspaceView && panel.contentEl.querySelector('.cfs-start-actions'),'Home did not open the sync workspace');
    assert(panel.contentEl.querySelector('.cfs-sync-context button')?.textContent==='Nonmodal fixture','Connection switch missing');
    assert(await home.callback()===panel && reads===beforeOpen && confirmations===0,'Home read Confluence or opened another session');
    await options.capture?.('home',panel,1280);
    const tools=panel.contentEl.querySelector('.cfs-advanced-entry');
    tools.open=true;
    await wait(()=>tools.querySelector('.cfs-clock input'));
    const clock=tools.querySelector('.cfs-clock'),field=clock.querySelector('input[type=text], input:not([type])');
    const scheduleButton=key=>[...clock.querySelectorAll('button')].find(b=>b.textContent===panel.t(key));
    const enterTimes=times=>{
      field.value=times;field.dispatchEvent(new Event('input',{bubbles:true}));
      scheduleButton('Save schedule').click();
    };
    enterTimes('25:00');
    assert(clock.querySelector('[role=status]').textContent.includes('09:00'),'Invalid time accepted');
    enterTimes('18:00, 09:00, 09:00');
    assert(clock.querySelector('[role=status]').textContent.includes('09:00, 18:00'),'Scheduled times not saved');
    scheduleButton('Turn off schedule').click();
    assert(!field.value && clock.querySelector('[role=status]').textContent===panel.t('Off') && reads===beforeOpen,'Schedule disable failed or caused a remote read');
    await options.capture?.('tools',panel,1280);
    const versions=[...tools.querySelectorAll('button')].find(b=>b.textContent===panel.t('Page versions and snapshots'));
    assert(versions,'Versions missing from tools');
    assert(!versions.disabled && versions.isConnected && panel.opened && !panel.busy,'Version control is disabled or detached');
    // Obsidian can place a modal in another window. Observe the real open
    // call for this click and inspect its own document, not the editor's.
    const proto=window.__cfsTestApi.Modal.prototype;
    const originalOpen=proto.open;
    let dialog;
    try {
      proto.open=function(...args){ dialog=this;return originalOpen.apply(this,args); };
      versions.click();
    } finally {proto.open=originalOpen;}
    assert(dialog?.versionsOnly && dialog.modalEl.isConnected &&
      !dialog.contentEl.querySelector('.cfs-advanced') && dialog.contentEl.textContent.includes(panel.t('Download snapshot')),
      'Snapshot action did not open a dedicated versions dialog');
    dialog.close();
    tools.open=false;
    panel.close();
    await wait(()=>panel.backgrounded);
    await workspace.revealLeaf(editorLeaf);
    panel = await lib.openSyncChanges(plugin); assert(panel?.workspaceView, 'A workspace review was not opened');
    const view = panel.workspaceView;
    assert(!panel.containerEl.isConnected, 'The native modal overlay was attached');
    assert(reads === beforeOpen, 'Opening an idle workspace view read Confluence');
    let release; gate = new Promise(resolve => { release = resolve; unblock.push(resolve); });
    panel.advancedOpen=true;
    const pending = panel.load(); await wait(() => gateReached);
    assert(panel.busy, 'The synthetic read did not remain in progress');
    await workspace.openLinkText(editorPath, '', false);
    assert(panel.opened && view.controller === panel, 'Opening another document replaced the review tab');
    const editable = editorLeaf.view.containerEl.querySelector('.cm-content[contenteditable=true]'); assert(editable, 'The real Markdown editor is unavailable');
    editable.setAttribute('data-cfs-keyboard-toggle', 'true'); const beforeText = editorLeaf.view.editor.getValue();
    await window.__cfsKeyboardToggle(); editable.removeAttribute('data-cfs-keyboard-toggle');
    assert(editorLeaf.view.editor.getValue().length === beforeText.length + 1, 'Keyboard editing was blocked while checking changes');
    const pauseControl=key=>[...panel.contentEl.querySelectorAll('button')].find(button=>button.textContent===panel.t(key));
    assert(pauseControl('Pause task'),'Missing pause control in the active review');
    pauseControl('Pause task').click();
    gate = null; release();
    await wait(()=>panel.syncPause?.waiting);
    assert(panel.busy && !panel.review,'Pause completed the review without a resume');
    pauseControl('Resume task').click();
    await pending;
    const rows = panel.review?.rows.filter(row => row.group === 'Recovery' && row.recovery.selectable) ?? [];
    assert(rows.length === 16, 'Expected sixteen recoverable documents: ' + panel.status);
    const oldFile=app.vault.getFileByPath(source+'/01. Old 1.md');
    // Reveal the current fixture in the virtualized explorer without replacing the editor under test.
    noteLeaf=workspace.getLeaf('tab');
    await noteLeaf.openFile(oldFile); await workspace.revealLeaf(noteLeaf);
    const explorer=workspace.getLeavesOfType('file-explorer')[0]?.view?.containerEl;
    const rootBadge=()=>[...explorer.querySelectorAll('.nav-folder-title[data-path]')].find(node=>node.dataset.path===source)?.querySelector('.cfs-explorer-mark');
    assert(explorer,'Real file explorer unavailable');
    await wait(()=>rootBadge()?.textContent==='R 16');
    assert(!JSON.stringify(plugin.data).includes('explorerHints'),'Explorer state persisted');
    for (const row of rows) panel.selected.add(row.key); panel.updateActions();
    panel.contentBackup = false; panel.noCopyAcknowledged = true;
    const review = panel.review, beforeMove = reads;
    const oldButton=panel.inspectButton;
    assert(panel.contentEl.querySelector('.cfs-workbench .cfs-review-nav') && panel.checkStamp,'Missing workspace status or direction navigation');
    assert(await home.callback()===panel && panel.review===review && panel.inspectButton===oldButton && panel.selected.size===16 && reads===beforeMove,
      'Home did not preserve the existing review and selection');
    const uploadCommand=plugin.commandDefinitions.find(command=>command.id==='publish');
    assert(uploadCommand,'Existing upload shortcut was removed');
    await uploadCommand.callback();
    assert(panel.group==='Outgoing'&&panel.review===review&&panel.selected.size===16&&reads===beforeMove&&confirmations===0,
      'Upload shortcut did not reuse the reviewed session and selection');
    assert(rootBadge().getAttribute('role')==='button','Source badge does not support keyboard navigation');
    rootBadge().dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));
    await wait(()=>panel.group==='Changes');
    assert(panel.review===review&&panel.selected.size===16&&panel.visibleRows().length===16,'Explorer lost the current review');
    const selectedStatus=plugin.syncSelectionStatusEl;
    assert(!selectedStatus.hidden&&selectedStatus.textContent.includes('16'),'Status does not show the selection');
    selectedStatus.click();
    await wait(()=>panel.group==='Selected');
    assert(panel.query===''&&panel.visibleRows().length===16&&reads===beforeMove,'Status navigation reloaded or hid selected items');
    const menu=[];
    workspace.trigger('file-menu',{addItem(fn){
      const item={setIcon(){return this;},setTitle(title){this.title=title;return this;},onClick(action){this.action=action;return this;}};
      fn(item);menu.push(item);return this;
    }},oldFile,'file-explorer');
    const cached=menu.find(item=>item.title===plugin.t('Show last Confluence review for this path'));
    assert(cached,'No cached path review in the menu');
    // Filter the renamed file out before opening it from the explorer.
    panel.review.rows.push({key:'page:8888',group:'Incoming',id:'8888',title:'Example',path:source+'/Example.md',incoming:{original:null,remote:'Example'}});
    panel.showGroup('All');panel.render();
    panel.kindSelect.value='Added';panel.kindSelect.dispatchEvent(new Event('change',{bubbles:true}));
    assert(panel.visibleRows().length===1 && panel.visibleRows()[0].id==='8888','Fixture did not filter out the move');
    await cached.action();
    assert(!panel.kindFilter && !panel.kindSelect.value,'Path shortcut retained an unrelated filter');
    panel.review.rows.pop();
    assert(panel.query==='path:'+oldFile.path&&panel.visibleRows().length===1&&panel.inspector.classList.contains('cfs-detail-open'),
      'Old file did not open its move details');
    assert(panel.selected.size===16&&!panel.contentBackup&&panel.noCopyAcknowledged&&reads===beforeMove,'Path inspection changed consent, selections or reads');
    assert(!panel.clearPathButton.hidden,'No route back from a scoped review');
    panel.clearPathButton.click();
    assert(panel.group==='Changes'&&panel.query===''&&panel.selected.size===16,'Scope reset lost selection');
    const currentFolder=rootBadge().closest('.nav-folder');
    rootBadge().scrollIntoView({block:'center'});
    if(currentFolder?.classList.contains('is-collapsed'))rootBadge().parentElement.click();
    const noteBadge=()=>[...explorer.querySelectorAll('.nav-file-title[data-path]')].find(node=>node.dataset.path===oldFile.path)?.querySelector('.cfs-explorer-mark');
    await wait(()=>noteBadge()?.getAttribute('role')==='button');
    noteBadge().click();
    await wait(()=>panel.query==='path:'+oldFile.path);
    assert(panel.inspector.classList.contains('cfs-detail-open')&&panel.selected.size===16,'Note badge did not open the reviewed move');
    selectedStatus.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true,cancelable:true}));
    await wait(()=>panel.group==='Selected');
    assert(!panel.inspector.classList.contains('cfs-detail-open'),'Status shortcut trapped the list behind the detail');
    const command=plugin.commandDefinitions.find(command=>command.id==='review-active-note');
    await workspace.revealLeaf(noteLeaf);
    assert(command.checkCallback(true)&&command.checkCallback(false),'Active note command unavailable');
    await wait(()=>panel.query==='path:'+oldFile.path);
    rootBadge().click();
    await wait(()=>panel.group==='Changes'&&panel.query==='');
    assert(reads===beforeMove&&!panel.busy&&panel.selected.size===16,'Opening the active note read or changed selections');
    noteLeaf.detach();noteLeaf=null;
    const folder=rootBadge()?.closest('.nav-folder');
    if (folder&&!folder.classList.contains('is-collapsed')) rootBadge().parentElement.click();
    panel.showGroup('Recovery');
    await options.capture?.('split', panel, 1280);
    await lib.moveSyncChangesToWindow(panel);
    assert(panel.workspaceView === view && view.controller === panel, 'Moving a view recreated its controller');
    assert(view.contentEl.ownerDocument !== workspace.containerEl.ownerDocument, 'The review did not move to a native popout');
    assert(panel.review === review && panel.selected.size === 16, 'Popout migration lost the review or selections');
    assert(panel.contentBackup === false && panel.noCopyAcknowledged, 'Popout migration reset backup consent');
    assert(reads === beforeMove, 'Popout migration re-read Confluence');
    assert(JSON.stringify(view.getState()) === '{}' && JSON.stringify(view.getEphemeralState()) === '{}', 'Private review state was serialized');
    await options.capture?.('popout', panel, options.width ?? 1280);
    panel.rowsEl.querySelector('.cfs-inspect-button').click();
    const comparison=panel.inspector.querySelector('.cfs-path-comparison');
    assert(!panel.contentEl.querySelector('.cfs-advanced-entry')?.open &&
      comparison?.querySelector('.cfs-path-old bdi')?.textContent==='01. Old 1.md' &&
      comparison.querySelector('.cfs-path-new bdi')?.textContent==='01. New 1.md' &&
      comparison.querySelector('.cfs-path-parent')?.textContent===source+'/',
      'Rename preview lost the old or new file or repeated the source path');
    assert(panel.inspector.textContent.includes(panel.t('Same Confluence ID · {id}',{id:'1001'})) &&
      !panel.inspector.textContent.includes('1001 → 1001') &&
      !panel.inspector.textContent.includes(panel.t('Open previous connection')), 'Duplicate connection controls for a retained ID');
    await options.capture?.('detail', panel, options.width ?? 1280);
    const pick=panel.inspector.querySelector('.cfs-select-item');
    assert(pick?.getClientRects().length,'Popout cannot select the inspected item');
    pick.click();assert(panel.selected.size===15,'Detail deselection failed');
    pick.click();assert(panel.selected.size===16,'Detail selection failed');
    panel.inspector.querySelector('.cfs-item-nav button:last-child').click();
    const oldPath = source + '/01. Old 1.md';
    await app.vault.process(app.vault.getFileByPath(oldPath), text => text + '\nUnpublished edit while reviewing\n');
    await panel.applyRecovery();
    assert(confirmations === 1 && summary.includes(plugin.t('Unpublished local edits are kept.')), 'Apply did not review the latest local edit');
    assert(app.vault.getFileByPath(oldPath) && !app.vault.getFileByPath(source + '/01. New 1.md'), 'Declined confirmation moved a local document');
    const beforeContextChange = reads; plugin.connectionEpoch++;
    await cached.action();
    assert(reads===beforeContextChange&&!command.checkCallback(true),'Stale menu action retained its target');
    assert((() => { try { panel.guard(); return false; } catch { return true; } })(), 'A stale connection retained apply capability');
    panel.render(); assert(panel.review === null && panel.selected.size === 0 && panel.contentBackup === true && !panel.noCopyAcknowledged, 'Stale review or consent survived a connection change');
    assert(plugin.syncSelectionStatusEl.hidden,'Selection status outlived a connection switch');
    assert(reads === beforeContextChange, 'Connection invalidation started network activity');
    await panel.load(); assert(panel.review, 'Explicit recheck could not refresh the view context: ' + panel.status);
    let closeRelease; gateReached = false; gate = new Promise(resolve => { closeRelease = resolve; unblock.push(resolve); });
    const closing = panel.load(); await wait(() => gateReached);
    const tracker = panel.scanProgress, beforeReopen = reads;
    const popout = view.contentEl.ownerDocument.defaultView; popout.close();
    await wait(() => panel.backgrounded);
    assert(panel.opened && panel.busy && !panel.cancelled, 'Closing the window cancelled its app-owned job');
    assert(await lib.openSyncChanges(plugin) === panel && panel.scanProgress === tracker && panel.busy, 'Reopening lost the active background task');
    assert(reads === beforeReopen, 'Reopening started another remote request');
    panel.close(); gate = null; closeRelease(); await closing;
    assert(panel.backgrounded && panel.review && !panel.busy && !panel.cancelled, 'Hidden read did not finish into the retained session');
    assert(editorLeaf.view.editor.getValue().length >= beforeText.length + 1, 'Closing review removed the editor work');
    await lib.openSyncChanges(plugin);
    // Finish preflight while hidden. The final confirmation must wait for a
    // conscious action after reopening; a hidden job never summons a modal.
    let prepareRelease; gateReached = false; gate = new Promise(resolve => { prepareRelease = resolve; unblock.push(resolve); });
    panel.selected.add(panel.review.rows.find(row => row.group === 'Recovery' && row.recovery.selectable).key);
    const confirmationBefore = confirmations, waiting = panel.applyRecovery(); await wait(() => gateReached);
    panel.close(); gate = null; prepareRelease(); await wait(() => panel.pendingTaskConfirmation);
    assert(confirmations === confirmationBefore && app.vault.getFileByPath(oldPath), 'A hidden confirmation wrote or interrupted the editor');
    await lib.openSyncChanges(plugin);
    const reviewButton = [...panel.contentEl.querySelectorAll('button')].find(button => button.textContent === plugin.t('Review prepared changes'));
    assert(reviewButton, 'Reopened task has no pending confirmation action'); reviewButton.click(); await waiting;
    assert(confirmations === confirmationBefore + 1 && app.vault.getFileByPath(oldPath), 'Declined deferred confirmation changed the document');
    // An approved write remains one operation while its window is hidden.
    panel.selected.add(panel.review.rows.find(row => row.group === 'Recovery' && row.recovery.selectable).key);
    let writeRelease, writeReached = false;
    plugin.confirm = async () => true;
    plugin.operation = async (_label, task, control) => { writeReached = true; await new Promise(resolve => { writeRelease = resolve; unblock.push(resolve); }); return plugin.withConnection(task, control); };
    const writing = panel.applyRecovery(); await wait(() => writeReached); panel.close(); writeRelease(); await writing;
    assert(panel.backgrounded && !panel.busy && panel.recoveryResult?.verified, 'Hidden approved recovery did not finish: ' + panel.status);
    assert(!app.vault.getFileByPath(oldPath) && app.vault.getFileByPath(source + '/01. New 1.md'), 'Approved recovery did not perform its reviewed move exactly once');
    assert((await app.vault.read(app.vault.getFileByPath(source + '/01. New 1.md'))).includes('Unpublished edit while reviewing'), 'Background recovery lost a local edit');
    await lib.openSyncChanges(plugin);
    // A downloader can follow all remaining verified remote locations as one
    // batch, then import only the same-ID content update from the new paths.
    records.get('1002').body.storage.value = '<p>New remote content after move</p>'; records.get('1002').version.number++;
    plugin.operation = async (_label, task, control) => plugin.withConnection(task, control);
    await panel.load(true);
    assert(panel.review.mode === "incoming", "Download review mode was not retained");
    await lib.moveSyncChangesToWindow(panel);
    await options.capture?.('downloads', panel, options.width ?? 1280);
    assert(lib.routineRemoteLocationRows(panel.review).length === 15, 'Unedited moves were not separated from manual recovery');
    const beforeLatestConfirm = confirmations;
    plugin.confirm = async (_title, text) => { confirmations++; summary = text; return false; };
    await lib.applyLatestImportFromModal(panel);
    assert(app.vault.getFileByPath(source + '/02. Old 2.md'), 'Declined integrated download moved a file');
    assert(summary.includes('1002') && summary.includes('02. New 2.md'), 'Integrated approval omitted page identity or destination');
    plugin.confirm = async (_title, text) => { confirmations++; summary = text; return true; };
    await lib.applyLatestImportFromModal(panel);
    assert(confirmations === beforeLatestConfirm + 2, 'Integrated download required unexpected extra confirmations');
    assert((await app.vault.read(app.vault.getFileByPath(source + '/02. New 2.md'))).includes('New remote content after move'), 'Integrated download did not import at the reviewed new path: ' + panel.status);
    assert(panel.review && !panel.busy, 'Integrated download did not retain its final verification');
    assert(panel.group==='Kept' && panel.tabButtons.get('Kept')?.textContent.includes('1') &&
      panel.tabButtons.get('Conflict').textContent.includes('0') && !panel.reviewPage.rows.some(row=>panel.eligible(row)),
      'Protected local changes appeared as unresolved conflicts or became selectable');
    await options.capture?.('downloads', panel, options.width ?? 1280);
    await panel.load();
    assert(!panel.review.rows.some(row => row.group === 'Recovery' || row.group === 'Incoming' || row.group === 'Conflict' && row.id !== '1001'), 'Pure remote changes left recovery, import or content conflicts');
    assert(panel.review.rows.find(row => row.id === '1001').incoming?.status === 'Local changes', 'Download review hid the intentionally edited local document');
    await panel.load(false);
    const outgoing=panel.review.rows.find(row=>row.group==='Outgoing' && row.id==='1001');
    panel.showGroup('Outgoing');
    panel.selectVisibleButton.buttonEl.click();
    assert(outgoing && panel.selected.has(outgoing.key),'Missing upload selection');
    const note=app.vault.getFileByPath(outgoing.path), original=await app.vault.read(note);
    const priorConfirm=confirmations;
    await lib.applyLatestImportFromModal(panel);
    assert(!panel.incomingOnly && panel.selected.has(outgoing.key) && panel.group==='Selected' &&
      confirmations===priorConfirm && await app.vault.read(note)===original,'Empty download dropped an upload selection: '+panel.status);
    const priorReview=panel.review, priorStatus=panel.status, remote=records.get('1002');
    remote.body.storage.value='<p>Another remote update</p>'; remote.version.number++;
    plugin.confirm=async()=>{confirmations++;return false;};
    await lib.applyLatestImportFromModal(panel);
    assert(confirmations===priorConfirm+1 && panel.review===priorReview && !panel.incomingOnly && !lib.syncReviewMode(plugin) &&
      panel.group==='Selected' && panel.status===priorStatus && panel.selected.has(outgoing.key),'Declining a download changed the review mode or selection');
    plugin.confirm=async()=>{confirmations++;return true;};
    await lib.applyLatestImportFromModal(panel);
    assert(confirmations===priorConfirm+2 && !panel.incomingOnly && panel.selected.has(outgoing.key) &&
      (await app.vault.read(app.vault.getFileByPath(source+'/02. New 2.md'))).includes('Another remote update') &&
      await app.vault.read(note)===original,'Approved download lost the verified upload selection: '+panel.status);
    await app.vault.modify(note,original+'\nNewer local edit\n');
    await lib.applyLatestImportFromModal(panel);
    assert(panel.review && !panel.selected.size && !panel.incomingOnly && panel.group==='Recheck' &&
      panel.inspector.querySelector('.cfs-selection-reason') &&
      panel.status.includes(panel.t('Previous selections on hold · {count}',{count:1})) &&
      !panel.status.includes('0/1') && panel.visibleRows().some(row=>row.key===outgoing.key) &&
      (await app.vault.read(note)).includes('Newer local edit'),'Changed local edit inherited stale selection: '+panel.status);
    // A fresh comparison must only restore unchanged selections, without authorizing a transfer.
    const peer=app.vault.getFileByPath(source+'/02. New 2.md'),priorPeer=await app.vault.read(peer);
    await app.vault.modify(peer,priorPeer+'\nPeer edit\n');
    await panel.load(false);
    panel.showGroup('Outgoing');
    panel.selectVisibleButton.buttonEl.click();
    assert(panel.selected.has(outgoing.key) && panel.selected.has('page:1002'),'Two upload choices missing');
    const beforeRecheck=confirmations,online=plugin.withConnection;
    plugin.withConnection=async()=>{throw new Error('Offline during selection check');};
    try {await panel.recheck();} finally {plugin.withConnection=online;}
    const retry=[...panel.contentEl.querySelectorAll('button')].find(b=>b.textContent===panel.t('Retry selection check'));
    assert(retry && !panel.selected.size && !panel.review && confirmations===beforeRecheck,'Failed check left a stale action or lost its retry');
    await app.vault.modify(peer,priorPeer+'\nChanged since review\n');
    retry.click();await wait(()=>!panel.busy);
    assert(!panel.retrySelection && panel.review,'Selection check did not recover '+panel.status);
    assert(panel.group==='Recheck' && panel.reviewPage.rows.length===1 && panel.inspectedKey==='page:1002' &&
      panel.selected.size===1 && panel.selected.has(outgoing.key) && confirmations===beforeRecheck,
      'Recheck failed to separate changed selection: '+panel.status);
    await app.vault.modify(peer,priorPeer);
    panel.selected.clear();await panel.load(false);
    const actual=panel.review, priorReads=reads;
    panel.review={rows:[{id:'1001',key:'page:1001',path:note.path,title:note.basename,group:'Unchanged'}],
      publication:{rows:[]},pageOrder:{plans:[]}};
    panel.group='Changes';panel.query='';panel.render();
    const reveal=panel.contentEl.querySelector('.cfs-quiet-summary button');
    assert(reveal && panel.contentEl.classList.contains('cfs-clean'),'No simplified clean view');
    reveal.click();
    assert(panel.group==='All' && !panel.contentEl.classList.contains('cfs-clean') && reads===priorReads,'Showing checked notes caused reads');
    panel.review=actual;
    // Large lists stay local to the existing review; only current-page rows mount.
    const actualReview = panel.review, readsBeforePaging = reads;
    panel.review = { rows: Array.from({length:101}, (_,i) => ({key:'page:paging-'+i,id:'paging-'+i,
      title:'Paging document '+String(i).padStart(3,'0'),path:source+'/Paging '+i+'.md',group:'Incoming'})),
      publication:{rows:[],destination:'synthetic'},pageOrder:{plans:[]} };
    panel.group = 'Incoming'; panel.query = ''; panel.selected.clear(); panel.render();
    const click = (text, values) => {
      const label = panel.t(text, values), button = [...panel.contentEl.querySelectorAll('button')].find(b => b.textContent === label || b.getAttribute('aria-label')===label);
      assert(button && !button.disabled, 'Missing paging action: '+label); button.click();
    };
    assert(panel.rowsEl.querySelectorAll('.cfs-sync-row').length===50, 'Large review rendered more than one page');
    const firstRow=panel.rowsEl.querySelector('.cfs-sync-row');
    click('Select this page');
    assert(firstRow===panel.rowsEl.querySelector('.cfs-sync-row'),'Selecting a page rebuilt the list');
    assert(panel.selected.size===50, 'Page selection included hidden rows');
    [...panel.rowsEl.querySelectorAll('.cfs-inspect-button')].at(-1).click();
    panel.inspector.querySelector('.cfs-next-item').click();
    assert(panel.rowPage===1&&panel.inspectedKey==='page:paging-50'&&panel.selected.size===50,'Detail navigation across pages failed');
    panel.inspector.querySelector('.cfs-previous-item').click();
    assert(panel.rowPage===0&&panel.inspectedKey==='page:paging-49','Detail navigation back to previous page failed');
    panel.inspector.querySelector('.cfs-item-nav button:last-child').click();
    click('Next page'); assert(panel.rowPage===1 && panel.selected.size===50, 'Paging lost selections');
    assert(panel.selectionEl.textContent.includes(panel.t('Selected: {count} · outside this page: {hidden}',{count:50,hidden:50})), 'Other-page selection count missing');
    click('Select this page'); assert(panel.selected.size===100,'Second page replaced earlier selections');
    click('Deselect this page');
    assert(panel.selected.size===50 && panel.selected.has('page:paging-0') && !panel.selected.has('page:paging-50'),'Page toggle affected another page');
    click('Next page'); assert(panel.rowsEl.querySelectorAll('.cfs-sync-row').length===1, 'Last page boundary failed');
    click('Select all matching changes ({count})',{count:101}); assert(panel.selected.size===101, 'Whole-result selection lost items');
    const search = panel.contentEl.querySelector('input[aria-label="'+panel.t('Search documents')+'"]');
    search.value='Paging document 100'; search.dispatchEvent(new Event('input',{bubbles:true}));
    assert(panel.rowPage===0 && panel.rowsEl.querySelectorAll('.cfs-sync-row').length===1, 'Search did not reset page or find the last document');
    click('Deselect this page'); assert(panel.selected.size===100,'Filtered toggle affected other pages');
    click('Clear all selections'); assert(!panel.selected.size,'Hidden selections survived clear');
    click('Undo clear');
    assert(panel.selected.size===100 && !panel.selected.has('page:paging-100'),'Undo restored different selections');
    click('Select this page');
    search.focus();
    search.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true,isComposing:true}));
    assert(panel.query,'Escape cleared an unfinished composition');
    search.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    assert(!panel.query && !search.value && panel.reviewPage.rows.length===50,'Escape did not clear the workspace search');
    click('Next page');
    panel.close(); await lib.openSyncChanges(plugin);
    assert(panel.rowPage===1 && panel.selected.size===101, 'Reopening discarded the page or selections');
    panel.busy=true; panel.render();
    assert([...panel.contentEl.querySelectorAll('button')].find(b=>b.getAttribute('aria-label')===panel.t('Next page'))?.disabled,'Busy task left page controls active');
    panel.busy=false; panel.render();
    await options.capture?.('pagination',panel,options.width??1280);
    assert(reads===readsBeforePaging,'Paging or searching repeated remote reads');
    click('Clear all selections');
    const diagram=panel.review.rows[1];
    diagram.group='Outgoing'; diagram.outgoing={diagramReview:true,status:'Changed',path:diagram.path};
    for(const item of panel.review.rows.slice(0,2)) item.path=source+'/Sub/'+item.title+'.md';
    panel.group='All';panel.rowPage=0;panel.flatList=false;panel.render();
    assert(panel.tabButtons.has('Diagrams') && panel.reviewPage.counts.Changes===100,'Diagram was not separated');
    panel.rowsEl.querySelector('.cfs-branch-select').click();
    assert(panel.selected.size===1 && !panel.selected.has(diagram.key),'Folder selected diagram implicitly');
    click('Select this page');
    assert(panel.selected.size===49 && !panel.selected.has(diagram.key),'Page selected diagram implicitly');
    click('Select all matching changes ({count})',{count:100});
    assert(panel.selected.size===100 && !panel.selected.has(diagram.key),'All results included diagram');
    panel.showGroup('Diagrams');
    assert(panel.reviewPage.rows.length===1 && panel.selectVisibleButton.buttonEl.hidden,'Unexpected diagram bulk selection');
    panel.rowToggles.get(diagram.key).click();
    assert(panel.selected.has(diagram.key) && panel.selected.size===101,'Explicit diagram selection failed');
    panel.review=actualReview; panel.selected.clear(); panel.query=''; panel.render();
    assert(!panel.clearedSelection,'Undo carried selections across different reviews');
    // The disposable Vault uses real Obsidian trash. The cloud is synthetic.
    const removed=source+'/02. New 2.md';
    const held=Object.entries(profile.pages).find(([,entry])=>entry.id==='1003')[0].slice(5);
    const openLeaf=workspace.getLeaf('tab');
    await openLeaf.openFile(app.vault.getFileByPath(held),{active:false});
    records.delete('1003');records.delete('1002');
    client.trashStatus=async(type,id)=>({type,id,status:'trashed',spaceId:'300'});
    client.readOnly=true;
    Object.defineProperty(settings,'checkLocalPathWrite',{value:()=>{}});
    await panel.load();
    const cleanup=panel.contentEl.querySelector('.cfs-pc-cleanup');
    assert(cleanup?.textContent.includes(removed),'Missing PC cleanup review: '+panel.status);
    assert(cleanup.textContent.includes(panel.t('Open note kept. Save and close it, then check changes again.')),'Open note must be excluded before bulk approval');
    panel.restoreInspection=panel.review.rows.find(r=>r.recovery?.from===removed).key;
    panel.showGroup('Recovery');
    const direct=[...panel.inspector.querySelectorAll('button')].find(b=>b.textContent===panel.t('Back up and move to Obsidian trash'));
    assert(direct && !direct.disabled,'No direct trash action on the removed Markdown file');
    summary='';
    plugin.confirm=async(_title,text)=>{summary=text;return false;};
    direct.click();await wait(()=>!panel.busy);
    assert(summary.includes(removed) && !summary.includes(held) && app.vault.getFileByPath(removed),'Single note confirmation did not isolate the removal');
    // The active popout can own this dialog instead of the main window.
    let approval;
    const showApproval=(title,text,label,render)=>new Promise(resolve=>{
      approval=new lib.Confirmation(app,title,text,label,panel.t('Cancel'),resolve,render);
      approval.open();
    });
    plugin.confirm=showApproval;
    const prompt=lib.applyLatestImportFromModal(panel);
    await wait(()=>approval || !panel.busy);
    const controls=approval?.contentEl,region=controls?.querySelector('.cfs-confirm-options');
    assert(region,'No cleanup choices in the approval: '+panel.status+' '+controls?.textContent.slice(-120));
    assert(region.textContent.includes(removed) && !region.textContent.includes(held),'Wrong notes in cleanup options');
    assert(!region.querySelector('.is-enabled'),'Cleanup was preselected');
    const bulk=[...region.querySelectorAll('button')].find(b=>b.textContent===panel.t('Select confirmed removals'));
    bulk.click();
    assert(controls.querySelector('.mod-cta').textContent.includes(panel.t('Apply PC cleanup')) ||
      controls.querySelector('.mod-cta').textContent.includes(panel.t('Download and clean up selected PC items')),'Missing explicit download cleanup action');
    [...controls.querySelectorAll('button')].find(b=>b.textContent===panel.t('Cancel')).click();
    await prompt;
    assert(app.vault.getFileByPath(removed) && profile.pages['file:'+removed],'Cancelling a combined download removed a PC document');
    panel.contentEl.querySelector('.cfs-pc-cleanup').open=true;
    assert(app.vault.getFileByPath(removed),'Review touched a file');
    click('Select confirmed removals');
    plugin.confirm=async(_title,text)=>{summary=text;return false;};
    click('Review PC cleanup ({count})',{count:1});
    await wait(()=>!panel.busy);
    assert(summary.includes(removed) && app.vault.getFileByPath(removed),'Declined cleanup changed the PC copy');
    plugin.confirm=async()=>true;
    click('Select confirmed removals');
    click('Review PC cleanup ({count})',{count:1});
    await wait(()=>!panel.busy);
    assert(!app.vault.getFileByPath(removed) && !profile.pages['file:'+removed] && app.vault.getFileByPath(note.path),
      'Failed approved PC-only cleanup: '+panel.status);
    assert(app.vault.getFileByPath(held) && profile.pages['file:'+held],'Open document lost its PC link');
    const combined=Object.entries(profile.pages).find(([,entry])=>entry.id==='1004')[0].slice(5);
    records.delete('1004');
    const confirmedStatus=client.trashStatus;
    client.trashStatus=async(type,id)=>id==='1004'?{type,id,spaceId:'300',status:'archived'}:confirmedStatus(type,id);
    await panel.load();
    panel.restoreInspection=panel.review.rows.find(r=>r.recovery?.from===combined).key;
    panel.showGroup('Recovery');
    const access=[...panel.inspector.querySelectorAll('button')];
    const recheck=access.find(b=>b.textContent===panel.t('Recheck access'));
    assert(recheck && access.some(b=>b.textContent===panel.t('Open access details')) &&
      !access.some(b=>b.textContent===panel.t('Back up and move to Obsidian trash')),'Unverified page exposed trash or lacked recheck');
    client.trashStatus=confirmedStatus;
    recheck.click();
    await wait(()=>!panel.busy && panel.review?.rows.some(r=>r.recovery?.from===combined && r.recovery.removalProof));
    assert(app.vault.getFileByPath(combined),'Rechecking changed the note');
    approval=null;plugin.confirm=showApproval;
    const approved=lib.applyLatestImportFromModal(panel);
    await wait(()=>approval || !panel.busy);
    const choices=approval?.contentEl.querySelector('.cfs-confirm-options');
    assert(choices?.textContent.includes(combined) && !choices.textContent.includes(held),'Missing eligible cleanup-only file');
    const toggle=choices.querySelector('.checkbox-container');
    toggle.click();
    assert(toggle.classList.contains('is-enabled'),'Could not opt in to cleaning up one note');
    approval.contentEl.querySelector('.mod-cta').click();
    await approved;
    assert(!app.vault.getFileByPath(combined) && !profile.pages['file:'+combined] && app.vault.getFileByPath(held) &&
      panel.latestResult?.counts.cleanedNotes===1,'Combined download failed to clean only the selected note: '+panel.status);
    plugin.confirm=async()=>true;
    openLeaf.detach();
    // Several unlinked notes with one local name must remain at their old paths.
    const dupFiles=[];
    for(const name of ['01. Alpha','02. Beta','03. Gamma']){
      const dir=source+'/'+name;
      await app.vault.createFolder(dir);
      dupFiles.push(await app.vault.create(dir+'/00. 개요.md','Example '+name));
    }
    const extra=await app.vault.create(source+'/01. Alpha/01. Guide.md','Separate document');
    const contentTitles=client.contentTitles;
    client.contentTitles=async titles=>[...await contentTitles(titles),
      ...(titles.includes('01. Guide')?[{id:'88888',title:'01. Guide',type:'page'}]:[])];
    const originals=dupFiles.map(file=>file.path);
    await panel.load(false);
    const solve=panel.contentEl.querySelector('.cfs-name-alert button');
    assert(solve && solve.textContent.includes('3'),'No duplicate title shortcut');
    solve.click();
    const form=panel.inspector.querySelector('.cfs-title-form');
    assert(form && form.querySelectorAll('input').length===3,'Missing title choices '+panel.status+' '+panel.inspector.textContent.slice(0,240));
    assert([...form.querySelectorAll('input')].some(input=>input.value==='00. Alpha 개요'),'Missing module prefix');
    const titleButton=form.querySelector('button.mod-cta');
    const more=form.querySelector('.cfs-more-titles');
    assert(more,'No additional group for remote name conflict');
    more.click();
    const remoteField=[...form.querySelectorAll('input')].at(-1);
    assert(remoteField.value==='01. Alpha Guide','No publishing suggestion for a space-wide collision');
    more.click();
    assert(remoteField.closest('[hidden]'),'Other titles still included after closing group');
    more.click();
    remoteField.value='00. Alpha 개요';
    titleButton.click();
    assert(remoteField.getAttribute('aria-invalid')==='true' && remoteField.nextElementSibling.textContent &&
      !profile.pageTitles,'Missing inline collision guidance');
    remoteField.value='01. Alpha Guide';
    remoteField.dispatchEvent(new Event('input'));
    assert(!remoteField.hasAttribute('aria-invalid'),'Corrected title still blocked');
    plugin.confirm=async()=>false;
    titleButton.click();await wait(()=>!titleButton.disabled);
    assert(!profile.pageTitles,'Declining suggested names changed the profile');
    plugin.confirm=async()=>true;
    titleButton.click();await wait(()=>!titleButton.disabled && !panel.busy);
    assert(profile.pageTitles?.['file:'+originals[0]]==='00. Alpha 개요' &&
      profile.pageTitles['file:'+extra.path]==='01. Alpha Guide' &&
      originals.every((path,i)=>app.vault.getFileByPath(path)===dupFiles[i]) &&
      panel.review?.rows.filter(row=>originals.includes(row.path) && row.group==='Outgoing').length===3,
      'Confluence-only title choice failed '+form.textContent.slice(-300)+' '+panel.status);
    // Explicit cancellation still rejects late responses and stops progress.
    let cancelRelease; gateReached = false; gate = new Promise(resolve => { cancelRelease = resolve; unblock.push(resolve); });
    const cancelled = panel.load(); await wait(() => gateReached); panel.close();
    settings.secretId = '';
    assert(await lib.openSyncChanges(plugin) === panel, 'Missing credentials made the active task unreachable');
    const cancelButton = [...panel.contentEl.querySelectorAll('button')].find(button => button.textContent === plugin.t('Cancel'));
    assert(cancelButton, 'Missing credentials hid the explicit cancellation control'); cancelButton.click();
    settings.secretId = secret; panel.close(); gate = null; cancelRelease(); await cancelled;
    assert(panel.cancelled && !panel.busy && panel.scanTimer === undefined && !panel.review, 'Cancel did not stop the hidden read');
    lib.endSyncTask(panel);
    // Connection verification uses the same app-owned lifetime and keeps draft.
    let verifyRelease, verifyReached = false;
    plugin.testSetup = async (_draft, check) => { verifyReached = true; await new Promise(resolve => { verifyRelease = resolve; unblock.push(resolve); }); check(); return {ok:true,checks:[{id:'readAccess',status:'pass'}]}; };
    setup = await lib.openSyncSetup(plugin); setup.step = 3;
    const draft = setup.draft, verification = setup.verify(); await wait(() => verifyReached); setup.close();
    assert(await lib.openSyncSetup(plugin) === setup && setup.busy && setup.draft === draft, 'Setup verification was restarted or lost its draft');
    setup.close(); verifyRelease(); await verification;
    assert(setup.backgrounded && setup.verified?.ok && !setup.busy, 'Hidden setup verification lost its result');
    lib.endSyncTask(setup);
    // A restored view with incomplete setup stays idle and never opens setup.
    settings.secretId = ''; const restored = workspace.getLeaf('split');
    await restored.setViewState({ type: lib.SYNC_CHANGES_VIEW, active: true, state: { review: 'untrusted persisted review' } });
    assert(restored.view.controller.review == null && restored.view.contentEl.textContent.includes(plugin.t('Connect Confluence first')), 'Restored view did not remain idle');
    lib.endSyncTask(restored.view.controller); restored.detach();
    return { clockSettings:true, approvedPCTrash:true, nonmodalEditorKeyboard: true, editorNavigationKeepsReview: true, sixteenSelectionsPreserved: true, nativePopout: true, noReadOnMove: true, localEditRevalidated: true, staleConnectionRejected: true, closedWindowContinues: true, reopenedSameProgress: true, hiddenConfirmationWaits: true, hiddenApprovedMove: true, explicitCancelStops: true, setupVerificationContinues: true, routineRemoteLocations: true, contentImportedAtNewPath: true, integratedLatestDownload: true, pagedReview:true, noReadsWhilePaging:true, noPrivateWorkspaceState: true, restoredIdle: true };
  } finally {
    for (const resolve of unblock) resolve(); gate = null;
    if (panel?.opened) { panel.close(); lib.endSyncTask(panel); }
    if (setup?.opened) { setup.close(); lib.endSyncTask(setup); }
    noteLeaf?.detach();editorLeaf?.detach();
    plugin.data = saved.data; plugin.connectionEpoch++; plugin.withConnection = saved.withConnection; plugin.operation = saved.operation; plugin.confirm = saved.confirm; plugin.testSetup = saved.testSetup; plugin.rememberSyncReviewMode = saved.rememberSyncReviewMode;
    await app.secretStorage.setSecret(secret, '');
  }
};
