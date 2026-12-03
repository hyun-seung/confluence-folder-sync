// Await the actual invoked operation, then a replacement control, even for no-op/denied changes.
async function settingsControlChange(plugin, method, field, value, current, expected, label, timeout = 5000) {
  const original = plugin[method]; let invoked, timer;
  const deadline = Date.now() + timeout;
  const bounded = promise => Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Settings completion timed out: '+label)),Math.max(1,deadline-Date.now()));})]).finally(()=>clearTimeout(timer));
  plugin[method] = function(...args) { invoked = Promise.resolve(original.apply(this,args)); return invoked; };
  try {
    field.value=value;field.dispatchEvent(new Event('change',{bubbles:true}));
    if(!invoked)throw Error('Settings action did not invoke '+method+': '+label);
    await bounded(invoked);
    while(Date.now()<deadline){const next=current();if(next&&next!==field&&expected(next))return next;await new Promise(resolve=>setTimeout(resolve,5));}
    throw Error('Settings replacement control timed out: '+label);
  } finally { plugin[method]=original; clearTimeout(timer); }
}
// Runs in the Chromium shim and actual Obsidian, using synthetic vaults only.
module.exports = async function connectionsScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const tick = () => new Promise(resolve => setTimeout(resolve, 10));
  const t = (message, values) => plugin.t(message, values);
  const before = JSON.stringify([plugin.data.profiles, plugin.data.history, plugin.data.backups]);
  const originalId = plugin.data.activeConnectionId;
  const originalSettings = structuredClone(plugin.data.settings);
  const originalConfirm = plugin.confirm;
  plugin.confirm = async () => true;
  const panel = new lib.ConnectionsModal(plugin);
  const stale = new lib.SyncDashboard(plugin);
  stale.open();
  panel.open();
  check(panel.modalEl.isConnected, 'Connection modal is not attached to the app');
  const button = label => {
    const element = [...panel.contentEl.querySelectorAll('button')].find(node => node.textContent === t(label));
    check(element && !element.disabled, 'Connection control unavailable: ' + label);
    return element;
  };
  const click = async label => {
    const element = button(label);
    element.click();
    if (element.pending) await element.pending;
    await tick();
    const deadline = Date.now() + 5000;
    while (panel.busy && Date.now() < deadline) await tick();
    check(!panel.busy, 'Connection action timed out: ' + label);
  };
  const field = (label, value) => {
    const row = [...panel.contentEl.querySelectorAll('.setting-item')].find(node => node.textContent.startsWith(t(label)));
    const input = row?.querySelector('input');
    check(input, 'Connection field unavailable: ' + label);
    input.value = value; input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const select = id => {
    const input = panel.contentEl.querySelector('select');
    input.value = id; input.dispatchEvent(new Event('change', { bubbles: true }));
  };
  try {
    options.onTemplateStart?.();
    await click('Preview template');
    check(panel.exportText && !panel.exportText.includes('folderUrl'), 'Template included an unapproved target');
    for (const key of ['email', 'secretId', 'source', 'inbox', 'connections', 'pages']) {
      check(!Object.hasOwn(JSON.parse(panel.exportText), key), 'Template leaked a local setting');
    }
    const targetToggle = [...panel.contentEl.querySelectorAll('.setting-item')].find(node => node.textContent.startsWith(t('Include Confluence target URL')))?.querySelector('input');
    check(targetToggle, 'Target opt-in control missing');
    targetToggle.click();
    check(!panel.exportText, 'Target opt-in kept a stale preview');
    await click('Preview template');
    const shared = panel.exportText;
    check(JSON.parse(shared).target.folderUrl.endsWith('/folder/100'), 'Target preview was not canonical');
    options.onPreview?.(panel.modalEl);

    if (options.download) {
      const create = URL.createObjectURL;
      const revoke = URL.revokeObjectURL;
      const anchorClick = HTMLAnchorElement.prototype.click;
      let blob;
      let filename;
      try {
        URL.createObjectURL = value => { blob = value; return 'blob:synthetic-template-export'; };
        URL.revokeObjectURL = () => {};
        HTMLAnchorElement.prototype.click = function () { filename = this.download; };
        await click('Download template');
        check(filename === 'confluence-folder-sync-template.json' && await blob.text() === shared, 'Downloaded template contents/name changed');
      } finally { URL.createObjectURL = create; URL.revokeObjectURL = revoke; HTMLAnchorElement.prototype.click = anchorClick; }
    }

    options.onTemplateEnd?.();
    field('New connection name', 'Second fixture');
    await click('Create connection');
    const secondId = plugin.data.activeConnectionId;
    check(secondId !== originalId && plugin.data.settings.connectionMode === 'read-only', 'New connection inherited publishing access');
    check(!plugin.data.settings.allowPublish && !plugin.data.settings.autoCheck && !plugin.data.settings.autoPublish, 'New connection enabled automation');
    check(plugin.data.settings.email === '' && plugin.data.settings.secretId === '', 'New connection inherited credentials');
    const syncButton = [...stale.contentEl.querySelectorAll('button')].find(node => node.textContent === t('Open working-folder sync'));
    check(syncButton, 'Stale sync command missing');
    const modalCount = document.querySelectorAll('.cfs-changes').length;
    syncButton.click(); await tick();
    check(document.querySelectorAll('.cfs-changes').length === modalCount &&
      stale.status === t('The active connection changed. Reopen this window and review again.'), 'Stale dashboard opened a sync window for the new connection');
    let operations = 0;
    const originalOperation = plugin.operation;
    plugin.operation = async () => { operations++; };
    try { await stale.perform('Loading Confluence pages…', async () => {}); }
    finally { plugin.operation = originalOperation; }
    check(operations === 0 && stale.status === t('The active connection changed. Reopen this window and review again.'), 'Stale dashboard reached the new connection');

    field('Connection name', 'Renamed fixture');
    await click('Rename connection');
    check(plugin.data.connections[secondId].name === 'Renamed fixture', 'Rename was not saved');
    const transfer = new DataTransfer();
    transfer.items.add(new File([shared], 'synthetic-team.json', { type: 'application/json' }));
    const fileInput = panel.contentEl.querySelector('input[type=file]');
    fileInput.files = transfer.files;
    fileInput.dispatchEvent(new Event('change'));
    for (let attempt = 0; !panel.importPreview && attempt < 100; attempt++) await tick();
    check(panel.importText === shared, 'Template file was not read locally');
    check(panel.importPreview, 'Template validation failed');
    field('New connection name', 'Imported fixture');
    let approveImport;
    plugin.confirm = () => new Promise(resolve => { approveImport = resolve; });
    const staleImport = panel.import();
    await tick();
    check(approveImport, 'Template import confirmation missing');
    await panel.change({ kind: 'switch', id: originalId });
    panel.importText = shared;
    panel.newName = 'Imported fixture';
    approveImport(true); await staleImport;
    check(Object.keys(plugin.data.connections).length === 2, 'Stale import confirmation created a connection after switching');
    plugin.confirm = async () => true;
    panel.render();
    await click('Validate template');
    await click('Import as new connection');
    const importedId = plugin.data.activeConnectionId;
    check(importedId !== secondId && plugin.data.settings.folderUrl.endsWith('/folder/100'), 'Imported connection did not receive its approved target');
    check(!plugin.data.settings.email && !plugin.data.settings.secretId && !plugin.data.settings.allowPublish, 'Import reused credentials or enabled publication');
    const expectedInbox=plugin.language==='ko'?'Confluence 백업':'Confluence backups';
    check(plugin.data.settings.source === lib.DEFAULT_SETTINGS.source && plugin.data.settings.inbox === expectedInbox, 'Import reused a source path or missed the localized backup default');

    select(originalId);
    await click('Switch connection');
    check(plugin.data.settings.email === originalSettings.email && plugin.data.settings.secretId === originalSettings.secretId && plugin.data.settings.source === originalSettings.source, 'Switch did not restore the original account/source');
    select(secondId);
    let approveRemoval;
    plugin.confirm = () => new Promise(resolve => { approveRemoval = resolve; });
    const staleRemoval = panel.remove();
    await tick();
    check(approveRemoval, 'Removal confirmation missing');
    await panel.change({ kind: 'switch', id: importedId });
    approveRemoval(true); await staleRemoval;
    check(plugin.data.connections[secondId], 'Stale removal confirmation deleted a connection after switching');
    plugin.confirm = async () => true;
    select(originalId); await click('Switch connection');
    for (const id of [secondId, importedId]) {
      select(id); await click('Remove saved connection');
      check(!plugin.data.connections[id], 'Inactive connection removal failed');
    }
    panel.importText = '{"token":"private-fixture-value"}';
    panel.render();
    await click('Validate template');
    check(!panel.importPreview && panel.status === t('The setup template is invalid or unsupported.'), 'Invalid template did not fail closed');
    check(!panel.status.includes('private-fixture-value'), 'Template validation leaked private input');
    check(JSON.stringify([plugin.data.profiles, plugin.data.history, plugin.data.backups]) === before, 'Connection management altered documents links/history/backups');
    // Exercise the actual main Settings choice, including declined consent, in
    // both the browser shim and real Obsidian controls. Legacy keys stay internal.
    panel.close();
    const settings=new lib.SyncSettings(plugin);settings.containerEl=stale.contentEl;settings.display();
    const mermaid=()=>[...settings.containerEl.querySelectorAll('.setting-item')].find(row=>row.textContent.startsWith(t('Mermaid publication')));
    const originalMode=plugin.data.settings.mermaidMode;
    const setMermaid=async mode=>settingsControlChange(plugin,'configure',mermaid().querySelector('select'),mode,()=>mermaid()?.querySelector('select'),next=>next.value===plugin.data.settings.mermaidMode&&mermaid().textContent.includes(t(plugin.data.settings.mermaidMode==='image'?'Render PNG locally with source retained. Image mode needs manual review.':'Publish Mermaid source code without rendering images.')),'Mermaid '+mode);
    await setMermaid('code');check(mermaid().textContent.includes(t('Publish Mermaid source code without rendering images.'))&&!mermaid().textContent.includes(t('Render PNG locally with source retained. Image mode needs manual review.')),'Source-only Mermaid hint promises image rendering');
    await setMermaid('image');check(mermaid().textContent.includes(t('Render PNG locally with source retained. Image mode needs manual review.'))&&!mermaid().textContent.includes(t('Publish Mermaid source code without rendering images.')),'Image+source Mermaid hint is inaccurate');
    await setMermaid(originalMode);
    const access=()=>[...settings.containerEl.querySelectorAll('.setting-item')].find(row=>row.textContent.startsWith(t('Manual sync access')));
    check(access()?.querySelector('select')?.options.length===2,'Manual access is not one two-choice control');
    check(![...settings.containerEl.querySelectorAll('.setting-item')].some(row=>row.textContent.startsWith(t('Enable publish'))),'Legacy publish toggle remains in main settings');
    const setAccess=async value=>settingsControlChange(plugin,'configureManualPublication',access().querySelector('select'),value,()=>access()?.querySelector('select'),next=>next.value===(plugin.data.settings.allowPublish&&plugin.data.settings.connectionMode!=='read-only'?'publisher':'read-only')&&access().textContent.includes(t('Uploads require your confirmation. Automatic publication is a separate opt-in below.')),'Manual access '+value);
    await setAccess('read-only');check(!plugin.data.settings.allowPublish&&plugin.data.settings.connectionMode==='read-only','Import-only choice did not gate writes');
    plugin.confirm=async()=>false;await setAccess('publisher');check(!plugin.data.settings.allowPublish&&access().querySelector('select').value==='read-only','Declined manual consent changed permission');
    plugin.confirm=async()=>true;await setAccess('publisher');check(plugin.data.settings.allowPublish&&plugin.data.settings.connectionMode==='publisher'&&!plugin.data.settings.autoPublish,'Manual approval activated automation or lost legacy compatibility');
    access().scrollIntoView?.({block:'center'});await options.onManual?.(settings.containerEl);
    await setAccess('read-only');
    return { namedConnections: true, templatePrivacy: true, templateImport: true, staleContextBlocked: true, mappingsPreserved: true, manualConsentControls: true };
  } finally { panel.close(); stale.close(); plugin.confirm = originalConfirm; }
};

module.exports.settingsControlChange=settingsControlChange;
