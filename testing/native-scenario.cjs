// Executed inside the real Electron renderer, using real Obsidian APIs and a fake remote.
module.exports = async function nativeScenario({ scope = 'all', reviewDiagnosticsScenario, changesViewScenario, pageOrderScenario, syncRecoveryScenario, expectedVault, source, determinismScenario, onboardingScenario, roundtripScenario, mergeScenario, diffScenario, markdownScenario, connectionsScenario, textOnlyScenario, folderPickerScenario, workspaceScenario, changesScenario, manualUploadScenario, preferenceScenario, missingScenario, previewScenario, rendererScenario, exclusionsScenario, structureScenario, reconnectHierarchyScenario, localPathsScenario, freshFolderScenario, folderNameAlignmentScenario, authoritativeScenario, accessScenario, cleanupScenario }) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  check(app.vault.adapter.getBasePath().replace(/\\/g, "/") === expectedVault.replace(/\\/g, "/"), "Fixture vault guard failed");
  const api = window.__cfsTestApi;
  const fixtureActions={clipboard:{writeText:async()=>{throw Error('Fixture clipboard interceptor required');}},open:()=>{throw Error('Fixture browser interceptor required');}};
      fixtureActions.boundOpen=(...args)=>fixtureActions.open(...args);
      const fixtureNavigator=new Proxy(navigator,{get(target,key){if(key==='clipboard')return fixtureActions.clipboard;const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
      const fixtureWindow=new Proxy(window,{get(target,key){if(key==='open')return fixtureActions.boundOpen;const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value;}});
      const lib = new Function("require", "module", "navigator", "window", source + "\nreturn {openOfflineHtml,pageEditCheckText,HtmlLinkModal,prepareHtmlBinding,applyHtmlBinding,FolderRulesModal,teamPlan,TeamPlanModal,TeamSetsModal,TeamUpdatesModal,TeamDiagnosticsModal,MixedResolutionModal,resolutionItems,runTeamPlan,syncReviewCounts,rememberSyncCheck,previousSyncChecks,renderPreviousSyncChecks,renderReviewTimings,syncReviewMode, applyLatestImportFromModal, openSyncSetup, cancelSyncTask, endSyncTask, routineRemoteLocationRows, applyRoutineRemoteLocations, openSyncChanges, moveSyncChangesToWindow, SYNC_CHANGES_VIEW, applyPageOrderFromModal, prepareSyncPublication, prepareSyncRecovery, applySyncRecovery, resumeSyncRecovery, loadPluginData, Confirmation, translate, LocalFolderCleanupModal, prepareLocalFolderCleanup, applyLocalFolderCleanup, resumeLocalFolderCleanup, endLocalFolderCleanup, FreshFolderModal, prepareFreshFolder, startFreshFolder, resumeFreshFolder, finishFreshFolder, physicalPathOwners, updateReviewProgress, externalBindings:()=>({clipboard:navigator.clipboard,open:window.open}), FolderNameAlignmentModal, reviewFolderNames, prepareFolderNames, checkFolderNames, finishFolderNames, RootTransferModal, StructureRecoveryModal, prepareRootTransfer, applyRootTransfer, prepareStructureRecovery, applyStructureRecovery, connectionSettings, LocalLinkRepairModal, prepareLocalLinkRepair, applyLocalLinkRepair, ReloadConfluenceModal, publishFolderStructure, prepareConfluenceReload, applyConfluenceReload, connectionReadiness, requireConnectionEntry, openConnectionSetup, ConfluenceCloud, SyncSettings, StructureModal, structureReview, applyStructure, recoverStructureTrash, rekeySource, recoverAuthoritativePublication, authoritativeReview, publishAuthoritative, recoverAuthoritativeTrash, AuthoritativeModal, AccessModal, accessSession, accessSnapshot, observeAccess, verifyAccess, ApiError, validatedConfig, canonicalSyncExclusions, syncExclusionRules, syncExclusionKey, syncPathFold, isSyncExcluded, exclusionSourceEntries, localSyncExclusionPreview, saveSyncExclusions, SyncExclusionsModal, loadConnections, connectionContext, setupTemplate, preparePublicationPreview, openPublicationPreview, mountPublicationPreview, normalizePublicationPreviewStorage, publicationPreviewImage, PublicationPreviewModal, markdownMergeModel, verifiedMergePlan, composeMarkdownMerge, prepareResolutionPublication, ConflictModal, ResolutionBatchModal, downloadReport, textDiffModel, renderTextDiff, SyncChangesModal, prepareSyncChanges, applySyncChanges, PublicationModal, mermaidRenderers, markdownLines, toStorage, fromStorage, reviewWorkingFolder, applyWorkingFolder, recoverWorkingImport, WorkingFolderModal, preparedNotes, publicationReview, publishSelection, Publisher, selectionTree, VaultFolderPicker, configuredFolders, ConfluenceFolderSync, DEFAULT_SETTINGS, downloadSnapshot, remotePages, ConnectionsModal, xml, LocalMermaid, MERMAID_ERROR, SetupModal, verifySetup, setupDiagnostics, SyncDashboard, HistoryModal, incoming, digest, prepareLocalReview, applyLocalReview, publicationTarget };")(
    name => { if (name === "obsidian") return api; return window.__cfsTestNativeRequire(name); }, { exports: {} }, fixtureNavigator, fixtureWindow);
      lib.fixtureActions=fixtureActions;
  let plugin = app.plugins.plugins["confluence-folder-sync"];
  check(plugin instanceof api.Plugin, "Production plugin did not load as a real Obsidian Plugin");
  const original = "Intro\nold A\nTail\n";
  const secretId = "cfs-native-synthetic-test";
  const secretValue = "synthetic-value-not-a-credential";
  await app.secretStorage.setSecret(secretId, secretValue);
  check(app.secretStorage.getSecret(secretId) === secretValue, "Native SecretStorage round trip failed");
  check(!plugin.data.settings.autoPublish && !plugin.data.settings.allowPublish, "Initial publishing guards changed");
  const sourceFile = app.vault.getFileByPath("Docs/One.md");
  check(sourceFile && await app.vault.read(sourceFile) === original, "Initial fixture missing");
  const diagnostics={exports:{}};new Function("module",reviewDiagnosticsScenario)(diagnostics);
  await window.__cfsScenarioStage?.("review-diagnostics");
  const reviewDiagnostics=await diagnostics.exports(lib,plugin,{nativeStorage:true});
  const results = [{reviewDiagnostics}];
  if (!['all','sync-recovery','page-order','changes-view','fresh-folder','authoritative','workflows'].includes(scope)) throw Error('Unknown native scenario scope');
  if (scope === 'fresh-folder') {
    const fixture = {exports:{}}; new Function('module',freshFolderScenario)(fixture);
    for (const language of ['en','ko']) {
      plugin.data.settings.language = language;
      await window.__cfsScenarioStage?.('freshFolderScenario');
      for (const width of [1280,390]) results.push({language,width,...await fixture.exports(lib,plugin,{width,capture:async kind=>window.__cfsCapturePaths?.(kind,language,width)})});
    }
    await app.secretStorage.setSecret(secretId,'');
    return {passed:true,scope,apiVersion:api.apiVersion,remote:'synthetic, no Confluence requests',results};
  }
  if (scope === 'authoritative') {
    plugin.data.settings = {...plugin.data.settings,source:'Docs',inbox:'Incoming',folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',email:'fixture@example.com',secretId};
    const fixture={exports:{}};new Function('module',authoritativeScenario)(fixture);
    await window.__cfsScenarioStage?.('authoritativeScenario');
    for(const language of ['en','ko']){plugin.data.settings.language=language;results.push({language,...await fixture.exports(lib,plugin)});}
    return {passed:true,scope,results,remote:'synthetic'};
  }
  if (scope === 'changes-view') {
    const fixture = { exports: {} }; new Function('module', changesViewScenario)(fixture);
    for (const language of ['en', 'ko']) for (const width of [1280, 390]) {
      await window.__cfsScenarioStage?.('changesViewScenario');
      results.push({ language, width, ...await fixture.exports(lib, plugin, {language, width, capture: async (kind, _panel, actualWidth) => window.__cfsCapturePaths?.('view-' + kind, language, actualWidth)}) });
    }
    await app.secretStorage.setSecret(secretId, '');
    return {passed:true,scope,apiVersion:api.apiVersion,remote:'synthetic, no Confluence requests',results};
  }
  if (scope === 'sync-recovery' || scope === 'page-order') {
    const recovery={exports:{}};new Function('module',scope === 'page-order' ? pageOrderScenario : syncRecoveryScenario)(recovery);
    for (const language of ['en','ko']) {
      plugin.data.settings.language=language;
      for (const width of [1280,390]) results.push({language,width,...await recovery.exports(lib,plugin,{width,capture:async kind=>window.__cfsCapturePaths?.((scope === 'page-order' ? 'order-' : 'sync-')+kind,language,width)})});
    }
    await app.secretStorage.setSecret(secretId,'');
    return {passed:true,scope,apiVersion:api.apiVersion,secretStorageRoundTrip:true,remote:'synthetic, no Confluence requests',results};
  }
  const conversionFixture = { exports: {} };
  new Function("module", markdownScenario)(conversionFixture);
  const connectionsFixture = { exports: {} };
  new Function("module", connectionsScenario)(connectionsFixture);
  if (scope !== 'workflows') {
    await window.__cfsScenarioStage?.('markdownScenario');
    results.push({ conversion: await conversionFixture.exports(lib) });
  }
  const determinismFixture={exports:{}};new Function('module',determinismScenario)(determinismFixture);
  if (scope !== 'workflows') {
    await window.__cfsScenarioStage?.('determinismScenario');
    results.push({mermaidDeterminism:await determinismFixture.exports(lib,plugin,{capture:record=>window.__cfsMermaidEvidence(record),environment:{obsidianApiVersion:api.apiVersion},stage:message=>console.log('Mermaid stage: '+message)})});
  }
  for (const language of ["en", "ko"]) {
    plugin.data.settings = { ...plugin.data.settings, language, source: "Docs", inbox: "Incoming-" + language,
      folderUrl: "https://example.atlassian.net/wiki/spaces/DOC/folder/100", email: "fixture@example.com", secretId,
      allowPublish: false, autoCheck: false, autoPublish: false };
    const onboardingFixture={exports:{}};new Function('module',onboardingScenario)(onboardingFixture);
    await window.__cfsScenarioStage?.('onboardingScenario');
    const onboarding=await onboardingFixture.exports(lib,plugin,{onState:async(state,modal)=>{
      modal.contentEl.classList.add('cfs-onboarding-capture');
      await window.__cfsCaptureUI?.('onboarding-'+state+'-'+language);
      modal.contentEl.classList.remove('cfs-onboarding-capture');
    }});
    check(Object.values(onboarding).every(Boolean),'Native connection-first scenario failed');
    const config = { origin: "https://example.atlassian.net", folderId: "100", source: "Docs", inbox: "Incoming-" + language, language };
    const page = (id, title, version) => ({ id, title, parentId: "100", spaceId: "300", status: "current", type: "page", version: { number: version } });
    const catalog = new Map([["201", page("201", "One", 2)], ["202", page("202", "Image", 1)]]);
    const client = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },

      config, spaceId: "300", catalog: async () => catalog,
      currentPages: async ids => new Map(ids.map(id => [id, catalog.get(id)])),
      pageUrl: id => config.origin + "/wiki/pages/viewpage.action?pageId=" + id,
      pageVersions: async () => [{ number: 1 }, { number: 2 }],
      page: async (id, version) => {
        const number = version ?? catalog.get(id).version.number;
        return { ...catalog.get(id), version: { number }, body: { storage: { value: id === "201" ?
          "<p>Intro</p><p>" + (number === 1 ? "old" : "new") + " A</p><p>Tail</p>" :
          '<p>Synthetic attachment</p><ac:image><ri:attachment ri:filename="doc.png" /></ac:image>' } } };
      },
      attachments: async id => id === "202" ? [{ id: "att501", title: "doc.png", fileSize: 2, version: { number: 1 } }] : [],
      downloadAttachment: async () => new Uint8Array([13, 37]).buffer,
    };
    const profile = { folders: {}, imports: {}, pages: { "file:Docs/One.md": { id: "201", version: 1, parent: "100", title: "One", bodyHash: "synthetic", sourceHash: await lib.digest(original) } } };
    plugin.data.profiles[lib.publicationTarget(config)] = profile;
    await plugin.persist();
    let setupReads = 0;
    plugin.testSetup = (draft, guard) => plugin.exclusive(() => lib.verifySetup(app, draft, () => ({
      connect: async () => { setupReads++; }, get: async () => { setupReads++; return { results: [] }; },
    }), guard));
    const setupBaseline = JSON.stringify(plugin.data.settings);
    const cancelledSetup = new lib.SetupModal(plugin);
    cancelledSetup.open();
    cancelledSetup.change("email", "cancelled@example.com");
    cancelledSetup.close();
    check(JSON.stringify(plugin.data.settings) === setupBaseline, "Native setup cancellation changed settings");
    const setup = new lib.SetupModal(plugin);
    setup.open();
    setup.next(); // Actual SecretComponent is constructed in the account step.
    check(setup.step === 1 && setup.contentEl.querySelector(".setting-item"), "Native account step failed");
    check(setup.contentEl.querySelector('a[href="https://id.atlassian.com/manage-profile/security/api-tokens"]'), "Native token creation link missing");
    setup.change("email", "setup-checked@example.com");
    setup.next(); setup.next();
    check(setup.step === 3, "Native folder validation failed");
    await setup.verify();
    check(setup.verified?.ok && setupReads === 2, "Native read-only setup check failed: " + setup.issue);
    const diagnostic = JSON.stringify(setup.report);
    for (const value of [expectedVault, "setup-checked@example.com", "example.atlassian.net", secretId, secretValue, "tokenHash"]) {
      check(!diagnostic.includes(value), "Native diagnostic report leaked a private field");
    }
    const setupMappings = JSON.stringify(plugin.data.profiles);
    await setup.save();
    check(setup.saved && plugin.data.settings.email === "setup-checked@example.com", "Native setup save failed: " + setup.issue);
    check(JSON.stringify(plugin.data.profiles) === setupMappings && !plugin.data.settings.allowPublish &&
      !plugin.data.settings.autoCheck && !plugin.data.settings.autoPublish, "Native setup lost mappings or enabled publication");
    setup.close();
    // Replace only the remote connection boundary; local filesystem, UI, history and events remain real.
    plugin.withConnection = task => plugin.exclusive(() => task({ client, config, profile, folder: { id: "100", title: "Synthetic folder" }, save: () => plugin.persist() }));
    const dashboard = new lib.SyncDashboard(plugin);
    dashboard.open();
    await new Promise(resolve => setTimeout(resolve, 100));
    check(dashboard instanceof api.Modal && dashboard.modalEl.isConnected, "Native modal did not open");
    check([...dashboard.contentEl.querySelectorAll("button")].some(button => button.textContent === plugin.t("Load pages")), "Localized native controls missing");
    await window.__cfsCaptureUI?.("dashboard-" + language);
    await dashboard.loadPages();
    check(dashboard.pages.length === 2, "Native dashboard page list failed");
    const hostSelection = dashboard.selection;
    dashboard.pageId = '201';
    await dashboard.loadReview();
    check(dashboard.review?.hunks.length === 1 && dashboard.selection === hostSelection, 'Local review overwrote the native modal selection snapshot');
    dashboard.close();
    const review = await lib.prepareLocalReview(app, client, profile, catalog.get("201"));
    check(review.hunks.length === 1 && review.hunks[0].at !== null, "Native local review mismatch");
    await lib.applyLocalReview(app, client, profile, catalog.get("201"), review, [0], receipt => plugin.recordBackup(receipt));
    check(await app.vault.read(sourceFile) === original.replace("old A", "new A"), "Native Vault.process application failed");
    const receipt = plugin.data.backups.at(-1);
    check(await app.vault.read(app.vault.getFileByPath(receipt.backup)) === original, "Native backup contents mismatch");
    const history = new lib.HistoryModal(plugin);
    history.open();
    const backupItem=history.list.firstElementChild;
    const restoreControl={setDisabled(value){this.disabled=value;}};
    await history.compare(receipt,backupItem,restoreControl);
    check(!restoreControl.disabled&&backupItem.querySelector('.cfs-backup-preview .cfs-text-diff')&&
      await app.vault.read(sourceFile)===original.replace("old A","new A"),'Native backup comparison changed a note or failed to render');
    plugin.confirm = async () => true; // Explicit acceptance is synthetic; the restoration path is production code.
    await history.restore(receipt);
    check(await app.vault.read(sourceFile) === original, "Native backup restoration failed: " + history.status);
    check(plugin.data.backups.length >= 2, "Recovery backup receipt missing");
    history.close();
    await lib.incoming(app, client, catalog, profile, () => plugin.persist(), true);
    const imported = profile.imports["202"];
    check(imported && await app.vault.read(app.vault.getFileByPath(imported.path)), "Native page import failed");
    const attachment = app.vault.getFiles().find(file => file.path.startsWith(config.inbox + "/") && file.path.endsWith("/Attachments/501-v1-doc.png"));
    check(attachment && new Uint8Array(await app.vault.readBinary(attachment))[1] === 37, "Native binary attachment bytes mismatch");
    const textFixture = { exports: {} };
    new Function("module", textOnlyScenario)(textFixture);
    await window.__cfsScenarioStage?.('textOnlyScenario');
    await textFixture.exports(lib, plugin, client, profile);
    const mergeFixture = { exports: {} };
    new Function("module", mergeScenario)(mergeFixture);
    await window.__cfsScenarioStage?.('mergeScenario');
    await mergeFixture.exports(lib, plugin, {
      onOverlap: async () => { await window.__cfsCaptureUI?.("merge-overlap-" + language); },
      onMerge: async () => { await window.__cfsCaptureUI?.("merge-" + language); },
      onUpload: async () => { await window.__cfsCaptureUI?.("merge-upload-" + language); } });
    const diffFixture = { exports: {} };
    new Function("module", diffScenario)(diffFixture);
    await window.__cfsScenarioStage?.('diffScenario');
    await diffFixture.exports(lib, plugin, { onLoaded: async () => { await window.__cfsCaptureUI?.("conflict-" + language); } });
    await window.__cfsScenarioStage?.('manualUploadScenario');
    const manualFixture={exports:{}};new Function('module',manualUploadScenario)(manualFixture);await manualFixture.exports(lib,plugin);
    const unifiedFixture = { exports: {} };
    new Function("module", changesScenario)(unifiedFixture);
    await window.__cfsScenarioStage?.('changesScenario');
    await unifiedFixture.exports(lib, plugin, { onDocument: async () => { await window.__cfsCaptureUI?.("document-diff-" + language); }, onTable: async () => { await window.__cfsCaptureUI?.("table-diff-" + language); }, onLinks: async () => { await window.__cfsCaptureUI?.("link-diff-" + language); }, onProgress: async () => { await window.__cfsCaptureUI?.("progress-" + language); }, onLoaded: async () => { await window.__cfsCaptureUI?.("unified-" + language); },
      onFooter: async element => {
        const button = [...element.querySelectorAll("button")].find(node => node.textContent === plugin.t("Import selected ({count})", { count: 1 }));
        check(button && !button.disabled, "Native footer target is not enabled");
        button.setAttribute("data-cfs-footer-target", "true");
        await window.__cfsFooterCheck?.(language);
      } });
    const missingFixture = { exports: {} };
    new Function("module", missingScenario)(missingFixture);
    await window.__cfsScenarioStage?.('missingScenario');
    await missingFixture.exports(lib, plugin, { onLoaded: async () => { await window.__cfsCaptureUI?.("missing-" + language); } });
    const preferenceFixture = { exports: {} };
    new Function("module", preferenceScenario)(preferenceFixture);
    await window.__cfsScenarioStage?.('preferenceScenario');
    await preferenceFixture.exports(lib, plugin, { onControls: async () => { await window.__cfsCaptureUI?.("preferences-" + language); } });
    const previewFixture={exports:{}};new Function('module',previewScenario)(previewFixture);
    await window.__cfsScenarioStage?.('previewScenario');
    check(Object.values(await previewFixture.exports(lib,plugin,{onPreview:async()=>await window.__cfsCaptureUI?.('conversion-'+language),onMedia:async()=>await window.__cfsCaptureUI?.('conversion-media-'+language)})).every(Boolean),'Native preview UI scenario failed');
    const exclusionFixture={exports:{}};new Function('module',exclusionsScenario)(exclusionFixture);
    await window.__cfsScenarioStage?.('exclusionsScenario');
    check(Object.values(await exclusionFixture.exports(lib,plugin,{onLoaded:async()=>await window.__cfsCaptureUI?.('exclusions-'+language)})).every(Boolean),'Native exclusion UI scenario failed');
    await window.__cfsScenarioStage?.('rendererScenario');
    const rendererFixture={exports:{}};new Function('module',rendererScenario)(rendererFixture);await rendererFixture.exports(lib);
    await window.__cfsScenarioStage?.('roundtripScenario');
    const roundtripFixture={exports:{}};new Function("module",roundtripScenario)(roundtripFixture);const roundtrip=await roundtripFixture.exports(lib,plugin);check(Object.values(roundtrip).every(Boolean),"Native real DOM round trip failed");
    await window.__cfsScenarioStage?.('structureScenario');
    const structureFixture={exports:{}};new Function('module',structureScenario)(structureFixture);await structureFixture.exports(lib,plugin,{onIdle:async()=>await window.__cfsCaptureUI?.('structure-idle-'+language),onMoves:async()=>await window.__cfsCaptureUI?.('structure-moves-'+language),onApplied:async()=>await window.__cfsCaptureUI?.('structure-applied-'+language),onCleanup:async()=>await window.__cfsCaptureUI?.('structure-cleanup-'+language)});
    await window.__cfsScenarioStage?.('folderNameAlignmentScenario');
    const nameResults=[];const namesFixture={exports:{}};new Function('module',folderNameAlignmentScenario)(namesFixture);for(const width of [1280,390]){const nameResult=await namesFixture.exports(lib,plugin,{width,capture:async kind=>window.__cfsCapturePaths?.('names-'+kind,language,width)});if(!Object.values(nameResult).every(Boolean))throw Error('Native folder names failed');nameResults.push({width,...nameResult});}
    await window.__cfsScenarioStage?.('cleanupScenario');
    const cleanupFixture={exports:{}};new Function('module',cleanupScenario)(cleanupFixture);const cleanupResult=await cleanupFixture.exports(lib,plugin,{language,width:1280,nativeFs:window.__cfsTestNativeRequire('node:fs/promises')});
    await window.__cfsScenarioStage?.('freshFolderScenario');
    const freshResults=[];const freshFixture={exports:{}};new Function('module',freshFolderScenario)(freshFixture);for(const width of [1280,390])freshResults.push({width,...await freshFixture.exports(lib,plugin,{width,capture:async kind=>await window.__cfsCapturePaths?.(kind,language,width)})});
    await window.__cfsScenarioStage?.('changesViewScenario');
    const changesViewFixture={exports:{}};new Function('module',changesViewScenario)(changesViewFixture);const changesViewResult=await changesViewFixture.exports(lib,plugin,{language,width:1280,capture:async(kind,_panel,actualWidth)=>window.__cfsCapturePaths?.('view-'+kind,language,actualWidth)});
    await window.__cfsScenarioStage?.('pageOrderScenario');
    const orderResults=[];const orderFixture={exports:{}};new Function('module',pageOrderScenario)(orderFixture);for(const width of [1280,390])orderResults.push({width,...await orderFixture.exports(lib,plugin,{width,capture:async(kind)=>window.__cfsCapturePaths?.('order-'+kind,language,width)})});
    await window.__cfsScenarioStage?.('syncRecoveryScenario');
    const syncRecoveryResults=[];const syncRecoveryFixture={exports:{}};new Function('module',syncRecoveryScenario)(syncRecoveryFixture);for(const width of [1280,390])syncRecoveryResults.push({width,...await syncRecoveryFixture.exports(lib,plugin,{width,capture:async(kind)=>window.__cfsCapturePaths?.('sync-'+kind,language,width)})});
    await window.__cfsScenarioStage?.('localPathsScenario');
    const pathResults=[];const pathsFixture={exports:{}};new Function('module',localPathsScenario)(pathsFixture);for(const width of [1280,390])pathResults.push({width,...await pathsFixture.exports(lib,plugin,{width,capture:async(kind)=>await window.__cfsCapturePaths?.(kind,language,width)})});
    await window.__cfsScenarioStage?.('reconnectHierarchyScenario');
    const reloadFixture={exports:{}};new Function('module',reconnectHierarchyScenario)(reloadFixture);await reloadFixture.exports(lib,plugin,{onConnections:async()=>await window.__cfsCaptureUI?.('reload-connections-'+language),onReload:async()=>await window.__cfsCaptureUI?.('reload-review-'+language),onFolders:async()=>await window.__cfsCaptureUI?.('reload-folders-'+language),onRepair:async()=>await window.__cfsCaptureUI?.('reload-repair-'+language),onDuplicate:async()=>await window.__cfsCaptureUI?.('reload-duplicate-'+language)});
    await window.__cfsScenarioStage?.('authoritativeScenario');
    const authorityFixture={exports:{}};new Function('module',authoritativeScenario)(authorityFixture);const authorityResult=await authorityFixture.exports(lib,plugin,{onLoaded:async()=>await window.__cfsCaptureUI?.('authoritative-'+language),onRecovery:async()=>await window.__cfsCaptureUI?.('authoritative-recovery-'+language),onForce:async()=>await window.__cfsCaptureUI?.('authoritative-force-'+language)});
    await window.__cfsScenarioStage?.('accessScenario');
    const accessFixture={exports:{}};new Function('module',accessScenario)(accessFixture);const accessResult=await accessFixture.exports(lib,plugin,{onNormal:async()=>await window.__cfsCaptureUI?.('access-'+language),onDenied:async()=>await window.__cfsCaptureUI?.('access-denied-'+language)});
    const workingFixture = { exports: {} };
    new Function("module", workspaceScenario)(workingFixture);
    await window.__cfsScenarioStage?.('workspaceScenario');
    await workingFixture.exports(lib, plugin);
    const folderFixture = { exports: {} };
    new Function("module", folderPickerScenario)(folderFixture);
    await window.__cfsScenarioStage?.('folderPickerScenario');
    await folderFixture.exports(lib, plugin);
    await window.__cfsScenarioStage?.('connectionsScenario');
    check(Object.values(await connectionsFixture.exports(lib, plugin,{onManual:async()=>await window.__cfsCaptureUI?.('settings-'+language)})).every(Boolean), "Native connection/template scenario failed");
    check(app.secretStorage.getSecret(secretId) === secretValue, "Connection management changed the stored secret");
    results.push({ language, nonmodalReview:changesViewResult, syncRecovery:syncRecoveryResults,pageOrder:orderResults, localFolderCleanup:cleanupResult, folderNames: nameResults, localPaths: pathResults, freshFolders:freshResults, onboarding, roundtrip, authoritative: authorityResult, access: accessResult, connectionsAndTemplates: true, setupWizard: true, redactedDiagnostics: true, ui: true, textOnlySnapshots: true, folderPickerAndCreation: true, selectedApplication: true, backupRestoration: true, binaryImport: true });
  }
  // Inspect the imported text in real editor and reading views, using synthetic content only.
  const spacingText = await lib.fromStorage('<p><strong>관련 문서</strong></p><ul><li>문서 A — 시작 안내</li><li>문서 B — 상세 흐름</li><li>문서 C — 모듈 목록</li></ul><p>다음 문단</p>', 'https://example.test/page');
  const spacingFile = await app.vault.create('Spacing preview.md', spacingText);
  const spacingLeaf = app.workspace.getLeaf(false);
  await spacingLeaf.setViewState({ type: 'markdown', state: { file: spacingFile.path, mode: 'source', source: false }, active: true });
  await window.__cfsCaptureUI?.('spacing-source');
  await spacingLeaf.setViewState({ type: 'markdown', state: { file: spacingFile.path, mode: 'preview' }, active: true });
  await window.__cfsCaptureUI?.('spacing-preview');
  const profile = Object.values(plugin.data.profiles).find(value => value.pages["file:Docs/One.md"]);
  await app.vault.rename(sourceFile, "Docs/Renamed.md");
  await plugin.applyRenames();
  check(profile.pages["file:Docs/Renamed.md"]?.id === "201" && !profile.pages["file:Docs/One.md"], "Native rename event lost the page mapping");
  await app.vault.rename(sourceFile, "Docs/One.md");
  await plugin.applyRenames();
  check(await app.vault.read(sourceFile) === original, "Rename changed fixture contents");
  await plugin.persist();
  const backupCount = plugin.data.backups.length;
  await app.plugins.disablePlugin("confluence-folder-sync");
  await app.plugins.enablePlugin("confluence-folder-sync");
  plugin = app.plugins.plugins["confluence-folder-sync"];
  check(plugin && plugin.data.backups.length === backupCount, "Native plugin reload lost saved state");
  check(app.secretStorage.getSecret(secretId) === secretValue, "Native secret missing after plugin reload");
  check(!plugin.data.settings.autoPublish && !plugin.data.settings.allowPublish, "Reload enabled publishing");
  await app.secretStorage.setSecret(secretId, "");
  return { passed: true, apiVersion: api.apiVersion, secretStorageRoundTrip: true, renameEvents: true, pluginReload: true, remote: "synthetic, no Confluence requests", results };
};
