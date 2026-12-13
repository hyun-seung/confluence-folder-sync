module.exports = async function workspaceScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const app = plugin.app;
  const source = "Docs/📁 Workspace-" + plugin.language;
  if (!app.vault.getFolderByPath(source)) await app.vault.createFolder(source);
  const originalSource = await app.vault.read(app.vault.getFileByPath("Docs/One.md"));
  const config = { ...plugin.data.settings, source, inbox: "Working backups", origin: "https://example.atlassian.net",
    folderId: "100", language: plugin.language, allowPublish: true, connectionMode: "publisher", mermaidMode: "code" };
  const records = new Map();
  const page = (id, title, parentId, type = "page") => ({ id, title, parentId, type, status: "current", spaceId: "300",
    version: { number: 1 }, body: { storage: { value: "<p>Initial working text</p>" } } });
  for (const item of [page("301", "Working parent", "100"), page("302", "01. Working overview", "100", "folder"),
    page("303", "Working child", "301"), page("304", "Working procedure", "302")]) records.set(item.id, item);
  let writes = 0;
  let binaries = 0;
  const client = {
    contentTitles: async function(titles) { return [...(await this.catalog()).values()].filter(item => titles.includes(item.title)); },
    folderNameProperty: async function(id) { return structuredClone(this._folderProperties?.get(id) ?? null); },
    writeFolderName: async function(id, proof, value) { this._folderProperties ??= new Map(); const old = this._folderProperties.get(id); if ((old?.version.number ?? null) !== (proof?.version ?? null)) throw Error('Synthetic property version changed'); const item = { id: old?.id ?? String(70000 + Number(id)), key: 'confluence-folder-sync.logical-folder-name', value: structuredClone(value), version: { number: (old?.version.number ?? 0) + 1 } }; this._folderProperties.set(id, item); return structuredClone(item); },
 config, spaceId: "300", catalog: async () => new Map(records),
    currentPages: async ids => new Map(ids.map(id => [id, structuredClone(records.get(id))])),
    page: async (id, version) => { const item = structuredClone(records.get(id)); if (version) item.version.number = version; return item; },
    get: async route => structuredClone(records.get(route.split("/").at(-1))),
    attachments: async () => [], downloadAttachment: async () => { binaries++; throw new Error("No binary traffic allowed"); },
    pageUrl: id => config.origin + "/wiki/pages/viewpage.action?pageId=" + id,
    pageTitles: async title => [...records.values()].filter(item => item.type === "page" && item.title === title),
    create: async () => { throw new Error("Working copy publication tried to create a duplicate page or folder"); },
    update: async (item, body, message, destination) => {
      writes++;
      const current = records.get(item.id);
      current.body.storage.value = body.replace(/<ac:structured-macro\b[^>]*>/g, tag => tag.includes('ac:schema-version=') ? tag :
        tag.replace(/>$/, ' ac:schema-version="1" ac:macro-id="synthetic-cloud-id">'));
      current.version = { number: current.version.number + 1, message };
      if (destination) { current.title = destination.title; current.parentId = destination.parent; }
      return structuredClone(current);
    },
  };
  const profile = { pages: {}, folders: {}, imports: {} };
  let disk;
  const save = async () => { disk = structuredClone(profile); };
  const initial = await lib.reviewWorkingFolder(app, client, profile);
  check(initial.rows.every(row => row.status === "New remote page"), "Working preview could not plan a new hierarchy: " + JSON.stringify(initial.rows.map(row => [row.title, row.reason])));
  const uiPlugin = Object.create(plugin);
  uiPlugin.data = { ...plugin.data, settings: config };
  uiPlugin.confirm = async () => true;
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  uiPlugin.rememberSyncReviewMode=async (_mode,check)=>check();
  uiPlugin.withConnection = async task => task({ client, config, profile, save });
  uiPlugin.operation = async (_title, task) => task({ client, config, profile, save });
  const panel = new lib.WorkingFolderModal(uiPlugin);
  panel.open();
  options.onPreview?.(panel.contentEl);
  await panel.load();
  options.onLoaded?.(panel.contentEl);
  panel.selected.add("304");
  panel.render();
  await panel.apply();
  check(!app.vault.getFileByPath(source + "/Working parent.md"), "Selecting a child implicitly imported the parent body");
  check(app.vault.getFileByPath(source + "/01. Working overview/Working procedure.md") && !panel.review, "Working-folder modal failed to apply a selected note");
  panel.close();
  const children = await lib.reviewWorkingFolder(app, client, profile);
  let parentRequired=false;try{await lib.applyWorkingFolder(app,client,profile,save,children,['303'],()=>{});}catch(error){parentRequired=/parent document|상위 문서/.test(error.message);}
  check(parentRequired&&!app.vault.getFileByPath(source+'/Working parent/Working child.md'),'Parent-page ownership dependency was not guarded');
  await lib.applyWorkingFolder(app, client, profile, save, children, ["301","303"], () => {});
  check(app.vault.getFileByPath(source + "/01. Working overview/Working procedure.md") && app.vault.getFileByPath(source + "/Working parent/Working child.md"), "Working documents were stored as version folders rather than titled Markdown files");
  check(profile.folders["dir:" + source + "/Working parent"].remoteKind === "page", "Page-as-parent identity missing");
  const tree = await lib.preparedNotes(app, config);
  const publication = await lib.publicationReview(app, client, profile, tree, await client.catalog());
  const child = publication.rows.find(row => row.id === "303");
  check(child?.status === "Unchanged", "Unedited working copy did not preserve remote storage: " + JSON.stringify(child));
  check(await new lib.Publisher(client, app, profile, save).publish(lib.selectionTree(tree, [child.path]), await client.catalog()) === 0 && writes === 0,
    "Unedited working copy was republished");
  const file = app.vault.getFileByPath(child.path);
  const original = await app.vault.read(file);
  await app.vault.process(file, text => text + "\n\nLocal edit\n");
  const changed = await lib.publicationReview(app, client, profile, await lib.preparedNotes(app, config), await client.catalog());
  check(changed.rows.find(row => row.id === "303")?.status === "Changed", "Local edit was not detected");
  const publicationPanel = new lib.PublicationModal(uiPlugin, changed);
  publicationPanel.open();
  const nativeSelection = publicationPanel.selection;
  const selectedRow = [...publicationPanel.contentEl.querySelectorAll('.setting-item')].find(row => row.textContent.includes(child.path));
  check(publicationPanel.contentEl.querySelectorAll('.setting-item').length >= changed.rows.length + 3, 'Publication modal did not finish rendering its rows and footer');
  const selectedToggle = selectedRow?.querySelector('input[type=checkbox], .checkbox-container');
  check(selectedToggle, 'Publication row has no selection control');
  selectedToggle.click();
  check(publicationPanel.noteSelection.has(child.path) && publicationPanel.selection === nativeSelection, 'Publication selection replaced the host modal snapshot');
  const selectedButton = [...publicationPanel.contentEl.querySelectorAll('button')].find(button => button.textContent === plugin.t('Publish selected'));
  check(selectedButton && !selectedButton.disabled, 'Selected publication action was not rendered or enabled');
  publicationPanel.close();

  await lib.publishSelection(app, client, profile, save, changed, [file.path]);
  check(writes === 1 && records.get("303").body.storage.value.includes("Local edit") && records.get("303").parentId === "301", "Edited working copy did not PUT the same page under its original parent");
  check(!records.get("303").body.storage.value.includes("confluence-sync-import"), "Local import ticket leaked into publication");
  const locallyPublished = await app.vault.read(file);
  records.get("303").version.number++;
  records.get("303").body.storage.value = "<p>Remote only edit</p>";
  const incoming = await lib.reviewWorkingFolder(app, client, profile);
  check(incoming.rows.find(row => row.id === "303")?.status === "Remote changes", "Remote-only edit was not detected");
  let backups = 0;
  await lib.applyWorkingFolder(app, client, profile, save, incoming, ["303"], () => { backups++; });
  check(backups === 1 && (await app.vault.read(file)).includes("Remote only edit"), "Remote edit did not update the same file after backup");
  check(profile.pages['file:' + file.path].outputHash === undefined, 'Incoming text retained the output baseline from an older publication');
  await app.vault.process(file, () => locallyPublished);
  const restoredLocal = await lib.publicationReview(app, client, profile, await lib.preparedNotes(app, config), await client.catalog());
  check(restoredLocal.rows.find(row => row.id === '303')?.status === 'Changed', 'Restoring an older local text was incorrectly treated as unchanged after a remote pull');
  await app.vault.process(file, text => text + "\nLocal conflict");
  records.get("303").version.number++;
  records.get("303").body.storage.value = "<p>Remote conflict</p>";
  const conflict = await lib.reviewWorkingFolder(app, client, profile);
  check(conflict.rows.find(row => row.id === "303")?.status === "Conflict", "Independent edits were not protected");
  let refused = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, conflict, ["303"], () => {}); } catch { refused = true; }
  check(refused && (await app.vault.read(file)).includes("Local conflict"), "Conflict was overwritten");
  // A mapping save acknowledgement can be lost after a local create. Keep a durable ticket and retry it.
  records.set("305", page("305", "Working interrupted", "100"));
  const pending = await lib.reviewWorkingFolder(app, client, profile);
  let saves = 0;
  try {
    await lib.applyWorkingFolder(app, client, profile, async () => {
      saves++;
      if (saves === 2) throw new Error("Synthetic final mapping save failure");
      disk = structuredClone(profile);
    }, pending, ["305"], () => {});
  } catch { /* Expected failure leaves the persisted pre-create journal. */ }
  check(profile.pages["file:" + source + "/Working interrupted.md"]?.workingImport && disk.pages["file:" + source + "/Working interrupted.md"]?.workingImport,
    "Interrupted create lost its durable ownership ticket");
  const retry = await lib.reviewWorkingFolder(app, client, profile);
  check(retry.rows.find(row => row.id === "305")?.status === "Resume download", "Interrupted download was not resumable");
  await lib.applyWorkingFolder(app, client, profile, save, retry, ["305"], () => {});
  check(!profile.pages["file:" + source + "/Working interrupted.md"].workingImport, "Retry did not finalize the existing file mapping");
  records.set("309", page("309", "Working recovery edit", "100"));
  const recoveryReview = await lib.reviewWorkingFolder(app, client, profile);
  let recoverySaves = 0;
  try { await lib.applyWorkingFolder(app, client, profile, async () => { if (++recoverySaves === 2) throw new Error("Synthetic final save failure"); },
    recoveryReview, ["309"], () => {}); } catch {}
  const editedImport = app.vault.getFileByPath(source + "/Working recovery edit.md");
  await app.vault.process(editedImport, text => text + "\nPreserve this local recovery edit");
  const interrupted = await lib.reviewWorkingFolder(app, client, profile);
  check(interrupted.rows.find(row => row.id === "309")?.status === "Interrupted working download", "Edited interrupted import has no recovery action");
  await lib.recoverWorkingImport(app, client, profile, save, "309");
  check(!profile.pages["file:" + editedImport.path].workingImport && (await app.vault.read(editedImport)).includes("Preserve this local recovery edit"),
    "Recovery changed the note or failed to finalize its original baseline");
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === "309")?.status === "Local changes", "Recovered local edit was silently accepted as remote content");
  records.set("306", page("306", "Working unsaved", "100"));
  const noSave = await lib.reviewWorkingFolder(app, client, profile);
  try { await lib.applyWorkingFolder(app, client, profile, async () => { throw new Error("Synthetic journal failure"); }, noSave, ["306"], () => {}); } catch {}
  check(!app.vault.getFileByPath(source + "/Working unsaved.md"), "A failed journal save still created a note");
  const unpersistedRetry = await lib.reviewWorkingFolder(app, client, profile);
  let retrySaveCalls = 0;
  try { await lib.applyWorkingFolder(app, client, profile, async () => { retrySaveCalls++; throw new Error("Journal still cannot be persisted"); },
    unpersistedRetry, ["306"], () => {}); } catch {}
  check(retrySaveCalls === 1 && !app.vault.getFileByPath(source + "/Working unsaved.md"), "Retry bypassed a previously failed journal persistence");
  delete profile.pages["file:" + source + "/Working unsaved.md"];
  records.set("307", page("307", "Working occupied", "100"));
  await app.vault.create(source + "/Working occupied.md", "Keep this existing note");
  const occupied = await lib.reviewWorkingFolder(app, client, profile);
  check(occupied.rows.find(row => row.id === "307")?.status === "Conflict" &&
    await app.vault.read(app.vault.getFileByPath(source + "/Working occupied.md")) === "Keep this existing note", "Unowned existing file was adopted");
  records.set("308", page("308", "Working stale", "100"));
  const staleReview = await lib.reviewWorkingFolder(app, client, profile);
  records.get("308").body.storage.value = "<p>Changed after review</p>";
  let staleRejected = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, staleReview, ["308"], () => {}); } catch { staleRejected = true; }
  check(staleRejected && !app.vault.getFileByPath(source + "/Working stale.md"), "Stale remote review created a file");
  // A generated PNG/source pair becomes native Mermaid without downloading the PNG.
  const diagram = 'flowchart LR\n A[Start] --> B[Done]';
  const pngData = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1]).buffer;
  const pngHash = await lib.digest(pngData);
  const asset = { data: pngData, hash: pngHash, sourceHash: await lib.digest(diagram), name: 'cfs-' + pngHash.slice(0, 24) + '-mermaid.png' };
  const imageFile = { id: 'att930', title: asset.name, comment: pngHash, fileSize: pngData.byteLength, version: { number: 1 } };
  const oldAttachments = client.attachments;
  client.attachments = async id => id === '311' ? structuredClone([imageFile]) : oldAttachments(id);
  config.mermaidMode = 'image';
  lib.mermaidRenderers.set(app, { render: async () => asset });
  const diagramTokens = lib.markdownLines('```mermaid\n' + diagram + '\n```');
  diagramTokens[0].cfsDiagram = asset;
  const diagramBody = lib.toStorage(diagramTokens, ({ label }) => label)
    .replace('ri:filename="' + asset.name + '"', 'ri:filename="' + asset.name + '" ri:version-at-save="1"') + '<p>Symbol &middot; body</p>';
  records.set('311', page('311', 'Working native diagram', '100'));
  records.get('311').body.storage.value = diagramBody;
  const diagramPlan = await lib.reviewWorkingFolder(app, client, profile);
  await lib.applyWorkingFolder(app, client, profile, save, diagramPlan, ['311'], () => {});
  const diagramNote = app.vault.getFileByPath(source + '/Working native diagram.md');
  const nativeText = await app.vault.read(diagramNote);
  check(nativeText.includes('Symbol · body') && !nativeText.includes('&amp;middot;') && !nativeText.includes('[Mermaid diagram]') && !nativeText.includes('[!note]'), 'Working import did not restore entities and native Mermaid');
  check(lib.markdownLines(nativeText).some(token => token.type === 'fence' && token.level === 0 && token.content.trim() === diagram), 'Working import kept Mermaid in a collapsed wrapper');
  await app.vault.process(diagramNote, text => text + '\nEdited after import\n');
  const diagramPublication = await lib.publicationReview(app, client, profile, await lib.preparedNotes(app, config), await client.catalog());
  await lib.publishSelection(app, client, profile, save, diagramPublication, [diagramNote.path]);
  check((records.get('311').body.storage.value.match(/ac:name="expand"/g) ?? []).length === 1, 'Editing and publishing nested the Mermaid source wrapper');
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === '311')?.status === 'Unchanged', 'Successful upload left a false remote attachment change');
  const diagramEntry = profile.pages['file:' + diagramNote.path];
  const publishedImages = diagramEntry.importImages;
  diagramEntry.workingCopy = false;
  delete diagramEntry.importImages; // Older ordinary publication without image-proof baseline.
  const sameVersionReview = await lib.prepareLocalReview(app, client, profile, structuredClone(records.get('311')));
  check(sameVersionReview.hunks.length === 0, 'Identical current bodies produced a false image-removal difference');
  diagramEntry.workingCopy = true;
  diagramEntry.importImages = publishedImages;
  records.get('311').version.number++;
  records.get('311').body.storage.value += '<p>Remote addition</p>';
  const diagramIncoming = await lib.reviewWorkingFolder(app, client, profile);
  imageFile.comment = '0'.repeat(64); // Same id/version/size; the conversion proof alone changes.
  let proofRejected = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, diagramIncoming, ['311'], () => {}); } catch { proofRejected = true; }
  check(proofRejected && (await app.vault.read(diagramNote)).includes('Edited after import'), 'A stale image proof changed a local note');
  imageFile.comment = pngHash;
  const beforeBackupProof = await lib.reviewWorkingFolder(app, client, profile);
  const beforeBackupText = await app.vault.read(diagramNote);
  let backupProofRejected = false;
  try {
    await lib.applyWorkingFolder(app, client, profile, save, beforeBackupProof, ['311'], () => { imageFile.comment = '1'.repeat(64); });
  } catch { backupProofRejected = true; }
  check(backupProofRejected && await app.vault.read(diagramNote) === beforeBackupText, 'Image proof changed during backup but the local file was replaced');
  imageFile.comment = pngHash;

  // Version-2 imports had duplicated block separators. Repair only reviewed,
  // unchanged working copies and keep a complete pre-change local backup.
  records.set('313', page('313', 'Working spaced content', '100'));
  records.get('313').body.storage.value = '<p><strong>관련 문서</strong></p><ul><li>문서 A</li><li>문서 B</li></ul><p>다음 문단</p>';
  await lib.applyWorkingFolder(app, client, profile, save, await lib.reviewWorkingFolder(app, client, profile), ['313'], () => {});
  const spacedFile = app.vault.getFileByPath(source + '/Working spaced content.md');
  const normalizedSpacing = await app.vault.read(spacedFile);
  const oldSpacing = normalizedSpacing.replace('**관련 문서**\n\n-', '**관련 문서**\n\n\n\n-');
  check(oldSpacing !== normalizedSpacing, 'Spacing regression fixture has no block boundary');
  await app.vault.process(spacedFile, () => oldSpacing);
  const spacedEntry = profile.pages['file:' + spacedFile.path];
  spacedEntry.importFormatRevision = 2;
  spacedEntry.sourceHash = await lib.digest(oldSpacing);
  spacedEntry.migratedInputHash = (await lib.preparedNotes(app, config, undefined, new Set([spacedFile.path]), profile)).notes[0].inputHash;
  spacedEntry.workingCopy = false;
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === '313')?.status === 'Unchanged', 'Spacing refresh touched a published original');
  spacedEntry.workingCopy = true;
  let spacingBackup;
  const previousBackupHandler = uiPlugin.recordBackup;
  uiPlugin.recordBackup = async receipt => { check(!spacingBackup, 'Spacing refresh made duplicate backups'); spacingBackup = receipt; };
  const spacingPanel = new lib.SyncChangesModal(uiPlugin); spacingPanel.open(); await spacingPanel.load();
  const spacingRow = spacingPanel.review?.rows.find(row => row.id === '313');
  check(spacingRow?.group === 'Incoming' && spacingRow.incoming.status === 'Formatting update', 'Old imported spacing was not offered for reviewed repair');
  const writesBeforeSpacing = writes;
  spacingPanel.selected.add(spacingRow.key); await spacingPanel.applyDirection('Incoming'); spacingPanel.close();
  check(spacingBackup && await app.vault.read(app.vault.getFileByPath(spacingBackup.backup)) === oldSpacing, 'Spacing repair backup did not preserve the old note');
  const repairedSpacing = await app.vault.read(spacedFile);
  check(repairedSpacing.includes('**관련 문서**\n\n- 문서 A') && !repairedSpacing.includes('**관련 문서**\n\n\n'), 'Spacing repair retained excessive blank lines');
  check(writes === writesBeforeSpacing && (await lib.prepareSyncChanges(app, client, profile)).rows.find(row => row.id === '313')?.group === 'Unchanged', 'Spacing repair wrote Confluence or remained eligible for repair');
  spacedEntry.importFormatRevision = 2;
  await app.vault.process(spacedFile, text => text + '\nKeep this spacing edit\n');
  const editedSpacing = await lib.reviewWorkingFolder(app, client, profile);
  check(editedSpacing.rows.find(row => row.id === '313')?.status === 'Local changes', 'Spacing refresh ignored a local edit');
  let spacingEditRejected = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, editedSpacing, ['313'], () => {}); } catch { spacingEditRejected = true; }
  check(spacingEditRejected && (await app.vault.read(spacedFile)).includes('Keep this spacing edit'), 'Spacing refresh replaced a locally edited note');
  uiPlugin.recordBackup = previousBackupHandler;

  // Older imported formatting can be refreshed explicitly, with a backup and no remote write.
  records.set('312', page('312', 'Working old formatting', '100'));
  records.get('312').body.storage.value = '<p>Remote &middot; body</p>';
  await lib.applyWorkingFolder(app, client, profile, save, await lib.reviewWorkingFolder(app, client, profile), ['312'], () => {});
  const oldFormatFile = app.vault.getFileByPath(source + '/Working old formatting.md');
  await app.vault.process(oldFormatFile, text => text.replace('Remote · body', 'Remote &amp;middot; body'));
  const oldFormatEntry = profile.pages['file:' + oldFormatFile.path];
  oldFormatEntry.sourceHash = await lib.digest(await app.vault.read(oldFormatFile));
  delete oldFormatEntry.importFormatRevision;
  oldFormatEntry.workingCopy = false;
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === '312')?.status === 'Unchanged', 'Formatter tried to rewrite a published original');
  oldFormatEntry.workingCopy = true;
  const formattingPlan = await lib.reviewWorkingFolder(app, client, profile);
  check(formattingPlan.rows.find(row => row.id === '312')?.status === 'Formatting update', 'Unchanged older imported formatting cannot be selected for repair');
  let formattingBackups = 0;
  const writesBeforeFormatting = writes;
  await lib.applyWorkingFolder(app, client, profile, save, formattingPlan, ['312'], () => { formattingBackups++; });
  check(formattingBackups === 1 && writes === writesBeforeFormatting && (await app.vault.read(oldFormatFile)).includes('Remote · body'), 'Formatting refresh skipped backup or wrote Confluence');
  check((await lib.reviewWorkingFolder(app, client, profile)).rows.find(row => row.id === '312')?.status === 'Unchanged', 'Formatting refresh repeated instead of accepting its new baseline');
  delete oldFormatEntry.importFormatRevision;
  await app.vault.process(oldFormatFile, text => text + '\nKeep this user edit\n');
  const editedFormatting = await lib.reviewWorkingFolder(app, client, profile);
  check(editedFormatting.rows.find(row => row.id === '312')?.status === 'Local changes', 'Formatting refresh ignored a user edit');
  let editedRejected = false;
  try { await lib.applyWorkingFolder(app, client, profile, save, editedFormatting, ['312'], () => {}); } catch { editedRejected = true; }
  check(editedRejected && (await app.vault.read(oldFormatFile)).includes('Keep this user edit'), 'Formatting refresh overwrote edited content');

  // A pre-create journal from the older converter must persist a new hash before create.
  for (const [id, title, exists] of [['314', 'Working old journal missing', false], ['315', 'Working old journal file', true]]) {
    const item = page(id, title, '100'); item.body.storage.value = '<p>Journal &middot; body</p>'; records.set(id, item);
    const path = source + '/' + title + '.md';
    const ticket = crypto.randomUUID();
    const oldText = '---\nconfluence-sync-import: ' + ticket + '\n---\n\nJournal &amp;middot; body\n';
    const oldHash = await lib.digest(oldText);
    profile.pages['file:' + path] = { id, title, parent: '100', version: 1, requiresReview: true,
      workingImport: { ticket, target: lib.publicationTarget(config), bodyHash: await lib.digest(item.body.storage.value), sourceHash: oldHash, inventory: [] } };
    if (exists) await app.vault.create(path, oldText);
    const oldJournalPlan = await lib.reviewWorkingFolder(app, client, profile);
    if (!exists) {
      check(oldJournalPlan.rows.find(row => row.id === id)?.status === 'Resume download', 'Old pre-create journal cannot resume');
      let failedRebase = false;
      try {
        await lib.applyWorkingFolder(app, client, profile, async () => { throw new Error('Synthetic converter journal save failure'); }, oldJournalPlan, [id], () => {});
      } catch { failedRebase = true; }
      check(failedRebase && !app.vault.getFileByPath(path), 'Converter journal save failure created a file');
      const retryJournalPlan = await lib.reviewWorkingFolder(app, client, profile);
      let journalSaves = 0;
      await lib.applyWorkingFolder(app, client, profile, async () => {
        if (++journalSaves === 1) check(!app.vault.getFileByPath(path) && profile.pages['file:' + path].workingImport.sourceHash !== oldHash, 'New converter hash was not persisted before create');
        await save();
      }, retryJournalPlan, [id], () => {});
      check((await app.vault.read(app.vault.getFileByPath(path))).includes('Journal · body'), 'Old missing-file journal did not adopt the fixed converter');
    } else {
      check(oldJournalPlan.rows.find(row => row.id === id)?.status === 'Interrupted working download', 'Older existing file was silently replaced');
      await lib.recoverWorkingImport(app, client, profile, save, id);
      check(await app.vault.read(app.vault.getFileByPath(path)) === oldText, 'Link recovery changed the older file');
      const repair = await lib.reviewWorkingFolder(app, client, profile);
      check(repair.rows.find(row => row.id === id)?.status === 'Formatting update', 'Recovered older file cannot refresh its format');
      await lib.applyWorkingFolder(app, client, profile, save, repair, [id], () => {});
      check((await app.vault.read(app.vault.getFileByPath(path))).includes('Journal · body'), 'Recovered old journal formatting was not repaired');
    }
  }

  check(await app.vault.read(app.vault.getFileByPath("Docs/One.md")) === originalSource, "Working import changed an unrelated original note");
  check(binaries === 0, "Working import requested a binary attachment");
  return { sameFileRoundTrip: true, parentPages: true, backup: true, conflictProtected: true, journalRecovery: true, binaryRequests: 0 };
};
