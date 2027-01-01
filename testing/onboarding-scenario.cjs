// Shared browser / actual Obsidian scenario. Uses only synthetic configuration,
// a fake remote and in-memory saves; it never imports, publishes or deletes notes.
module.exports = async function onboardingScenario(lib, parent, options = {}) {
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  let secret = 'synthetic-onboarding-token';
  const counters = { checks: 0, saves: 0, operations: 0 };
  const app = Object.create(parent.app);
  const secrets = new Proxy(parent.app.secretStorage ?? {}, { get(target, key) {
    if (key === 'getSecret') return id => id === 'onboarding-fixture' ? secret : null;
    if (key === 'listSecrets') return () => ['onboarding-fixture'];
    if (key === 'setSecret' || key === 'deleteSecret') return () => { throw new Error('Onboarding fixture must not write secrets'); };
    const value = Reflect.get(target, key, target);
    return typeof value === 'function' ? value.bind(target) : value;
  } });
  Object.defineProperty(app, 'secretStorage', { value: secrets });
  const plugin = Object.create(lib.ConfluenceFolderSync.prototype);
  Object.assign(plugin, { app, manifest: parent.manifest ?? { id: 'confluence-folder-sync', version: '0.21.0' },
    data: { ...lib.loadConnections({}), profiles: {}, history: [], backups: [] }, connectionEpoch: 1,
    saving: Promise.resolve(), renameEvents: [], applyRenames: async () => {}, persist: async () => { counters.saves++; },
    automatic: { configure() {} }, operation: async () => { counters.operations++; throw new Error('No automatic remote operation allowed'); } });
  plugin.data.settings.language = parent.language;
  plugin.testSetup = (draft, guard) => lib.verifySetup(app, draft, () => ({ connect: async () => { counters.checks++; },
    get: async () => { counters.checks++; return { results: [] }; } }), guard);
  const t = (message, values) => plugin.t(message, values);
  const button = (owner, label) => [...owner.contentEl.querySelectorAll('button')].find(node => node.textContent === t(label));
  const click = async (owner, label) => { const node = button(owner, label); check(node && !node.disabled, 'Missing onboarding button: ' + label); node.click(); await node.pending; await Promise.resolve(); };
  let dashboard, setup, review;
  try {
    const initial = JSON.stringify(plugin.data);
    dashboard = new lib.SyncDashboard(plugin); dashboard.open();
    const primary = dashboard.contentEl.querySelectorAll('button.mod-cta');
    check(primary.length === 1 && primary[0].textContent === t('Connect Confluence'), 'Fresh screen needs one Connect primary action');
    check(!button(dashboard, 'Open working-folder sync') && !button(dashboard, 'Download snapshot'), 'Fresh screen exposes competing remote actions');
    check(button(dashboard, 'Open history'), 'Safe local history unavailable');
    check(JSON.stringify(plugin.data) === initial && counters.saves === 0 && counters.checks === 0, 'Opening fresh screen changed state or contacted remote');
    await options.onState?.('fresh', dashboard);
    primary[0].focus();
    check(primary[0].ownerDocument.activeElement === primary[0], 'Connect is not keyboard focusable');
    primary[0].setAttribute('data-cfs-keyboard-toggle', 'true');
    if (window.__cfsKeyboardToggle) await window.__cfsKeyboardToggle(); else primary[0].click();
    primary[0].removeAttribute('data-cfs-keyboard-toggle');
    setup = plugin.connectionSetup;
    check(setup?.opened && !dashboard.opened, 'Keyboard Connect did not open setup');
    check(lib.openConnectionSetup(plugin) === setup, 'Repeated entry created duplicate setup');
    setup.change('folderUrl', 'https://example.atlassian.net/wiki/spaces/DOC/folder/100');
    setup.close();
    check(JSON.stringify(plugin.data) === initial && counters.saves === 0, 'Cancelled draft saved or continued');
    dashboard = new lib.SyncDashboard(plugin); dashboard.open();
    await options.onState?.('cancelled', dashboard); dashboard.close();
    Object.assign(plugin.data.settings, { folderUrl: 'https://example.atlassian.net/wiki/spaces/DOC/folder/100', email: 'fixture@example.com', source: 'Docs', inbox: 'Onboarding backups', secretId: 'missing' });
    dashboard = new lib.SyncDashboard(plugin); dashboard.open();
    check(dashboard.contentEl.textContent.includes(t('The selected secret is unavailable.')), 'Incomplete secret guidance missing');
    await options.onState?.('incomplete', dashboard); dashboard.close();
    plugin.data.settings.secretId = 'onboarding-fixture';
    const configured = JSON.stringify(plugin.data);
    dashboard = new lib.SyncDashboard(plugin); dashboard.open();
    check(button(dashboard, 'Open working-folder sync') && !dashboard.contentEl.textContent.includes(t('Verified read for this connection')), 'Saved local config misclassified as remote verified');
    check(JSON.stringify(plugin.data) === configured && counters.saves === 0, 'Configured open reset permissions or persisted data');
    await options.onState?.('configured', dashboard);
    // Recheck the actual old dashboard button after the secret disappeared.
    secret = null; await click(dashboard, 'Open working-folder sync');
    check(plugin.connectionSetup?.opened && !dashboard.opened && counters.operations === 0, 'Stale ready screen bypassed current secret check');
    plugin.connectionSetup.close(); secret = 'synthetic-onboarding-token';
    // Actual settings controls must route an incomplete connection to setup,
    // without starting commands or automatic checks.
    plugin.data.settings.secretId = 'missing';
    const settingsOwner = new lib.SyncDashboard(plugin); settingsOwner.open();
    const settings = new lib.SyncSettings(plugin); settings.containerEl = settingsOwner.contentEl; settings.display();
    check(button(settingsOwner, 'Connect Confluence'), 'Settings lacks the connection-first action');
    await click(settingsOwner, 'Test connection');
    check(plugin.connectionSetup?.opened && counters.checks === 0, 'Settings connection test bypassed setup');
    plugin.connectionSetup.close();
    check(!settings.containerEl.querySelector('select[aria-label="Manual sync access"]'), 'Removed manual permission setting remains');
    const autoRow=[...settings.containerEl.querySelectorAll('.setting-item')].find(row=>row.textContent.startsWith(t('Automatic checks')));
    const automatic=autoRow.querySelector('input[type=checkbox],.checkbox-container');automatic.click();
    await new Promise(resolve=>setTimeout(resolve,20));
    check(plugin.connectionSetup?.opened && !plugin.data.settings.autoCheck && counters.saves===0,'Automatic checks bypassed incomplete connection setup');
    plugin.connectionSetup.close(); settingsOwner.close(); plugin.data.settings.secretId = 'onboarding-fixture';
    setup = lib.openConnectionSetup(plugin);
    setup.next(); setup.next(); setup.next();
    check(setup.step === 3, 'Synthetic wizard cannot reach read-only verification');
    await setup.verify(); check(setup.verified?.ok && counters.checks === 2, 'Read-only verification did not use bounded fake remote');
    await setup.save();
    check(setup.saved && counters.saves === 1 && !plugin.data.settings.allowPublish && !plugin.data.settings.autoCheck && !plugin.data.settings.autoPublish, 'Verified setup changed compatibility fields or enabled automatic work');
    check(setup.contentEl.textContent.includes(t('Connection saved. Review changes for this connection.')) &&
      setup.contentEl.textContent.includes(t('Manual uploads are enabled in this plugin. Confluence write access is unverified until an upload succeeds.')) &&
      setup.contentEl.textContent.includes(t('Automatic uploads remain off unless you enable them separately. Read checks do not grant or verify Confluence write access.')),
      'Saved connection must distinguish manual upload mode, unverified server access and automatic uploads');
    check(!setup.contentEl.textContent.includes(t('Connection saved. Publishing and automatic sync are off.')), 'Saved connection still claims manual uploads are disabled');
    check(button(setup, 'Review document changes') && counters.operations === 0, 'Saved setup must offer review without starting an operation');
    await options.onState?.('saved-handoff', setup);
    secret = 'changed-synthetic-onboarding-token';
    await setup.openReview();
    check(setup.opened && setup.issue === 'STALE' && button(setup, 'Recheck connection') && counters.operations === 0, 'Changed saved secret needs an actionable recheck, without continuation');
    await click(setup, 'Recheck connection');
    setup = plugin.connectionSetup;
    check(setup?.opened && !setup.saved && !setup.verified && counters.checks === 2, 'Recheck action must open setup without automatic checks');
    setup.next(); setup.next(); setup.next(); await setup.verify(); await setup.save();
    check(setup.saved && counters.saves === 2 && counters.checks === 4, 'Explicit recheck did not save');
    // A saved connection may open idle review later; draft verification expiry
    // cannot strand the user on an unrepeatable saved screen.
    setup.verified.checkedAt = 0;
    review = await setup.openReview();
    const reviewEl = review?.contentEl;
    check(!setup.opened && reviewEl?.isConnected && counters.operations === 0, 'Next step did not open idle review safely');
    check(reviewEl.textContent.includes(t('Check changes')), 'Next step started a remote check instead of idle review');
    await options.onState?.('review-next', review);
    review.close();
    return { firstUse: true, incomplete: true, cancelled: true, contextRecheck: true, configuredPreserved: true, verifiedManualHandoff: true };
  } finally {
    dashboard?.close(); plugin.connectionSetup?.close(); review?.close();
  }
};
