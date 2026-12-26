// Shared real-DOM behavior; all files and remote rows are synthetic.
module.exports = async function mergeScenario(lib, plugin, options = {}) {
  const check = (value, message) => { if (!value) throw new Error(message); };
  const t = (message, values) => plugin.t(message, values);
  const button = (panel, label) => [...panel.contentEl.querySelectorAll('button')].find(node => node.textContent === t(label));
  const source = 'MergeUI-' + plugin.language, path = source + '/Comparison.md';
  await plugin.app.vault.createFolder(source);
  const left = '# Shared title\r\n\r\nPC paragraph.\r\n\r\n## Diagram\r\n\r\n```mermaid\r\nflowchart LR\r\nA-->B\r\n```\r\n\r\n## Table\r\n\r\n| Item | Value |\r\n| --- | --- |\r\n| A | old |\r\n';
  const right = left.replace('PC paragraph.', 'Confluence paragraph.').replace('A-->B', 'A-->C').replace('| A | old |', '| A | new |');
  const file = await plugin.app.vault.create(path, left);
  const config = { ...plugin.data.settings, source, inbox: 'Merge backups', origin: 'https://example.atlassian.net', folderId: '100',
    allowPublish: true, connectionMode: 'publisher', autoCheck: false, autoPublish: false };
  const ui = Object.create(plugin); ui.app = plugin.app;
  ui.data = { ...plugin.data, settings: config };
  const context = () => JSON.stringify([ui.data.activeConnectionId ?? 'legacy', ui.connectionEpoch ?? 0]);
  const review = { path, original: left, local: left, remote: right, base: left, baseVersion: 1, version: 2, id: '951', target: lib.publicationTarget(config) };
  const publication = status => ({ target: review.target, connectionContext: context(), source, destination: 'example.atlassian.net / 100',
    rows: [{ path, id: '951', status, dependencies: [], title: 'Comparison', version: 2 },
      { path: source + '/Other.md', id: '952', status: 'Changed', dependencies: [], title: 'Other', version: 1 }] });
  let saves = 0, reads = 0, remoteOperations = 0, accept = true, currentPanel;
  ui.confirm = async () => accept;
  ui.recordBackup = async () => {};
  ui.operation = async action => {
    if (action !== 'Resolve text conflict') { remoteOperations++; throw new Error('Unexpected remote write'); }
    saves++;
    const text = currentPanel.text;
    await plugin.app.vault.process(file, () => text);
    return { path, backup: 'synthetic-backup', afterHash: await lib.digest(text) };
  };
  ui.preparePublication = async () => { reads++; return publication('Changed'); };
  const open = () => { const panel = new lib.ConflictModal(ui, review); currentPanel = panel; panel.open(); return panel; };
  const reset = async () => {
    await plugin.app.vault.process(file, () => left);
    saves = reads = remoteOperations = 0; accept = true;
    ui.data.settings.allowPublish = true; ui.data.settings.connectionMode = 'publisher';
    ui.preparePublication = async () => { reads++; return publication('Changed'); };
  };

  // A common page version with one change on each side and a shared paragraph.
  {
    const base='Owner\r\n\r\n## Schedule\r\n\r\nMonday\r\n\r\n## Place\r\n\r\nOffice\r\n';
    const local=base.replace('Owner','PC owner').replace('Monday','Tuesday');
    const remote=base.replace('Monday','Wednesday').replace('Office','Online');
    const plan=await lib.verifiedMergePlan({workingCopy:true,remoteAttachments:[],
      bodyHash:await lib.digest('history'),sourceHash:await lib.digest(base)},'history',base,local,remote,[]);
    const mixed={...review,base,original:local,local,remote,category:'Both',verifiedModel:plan.model,draft:plan.draft};
    const flow={parent:{opened:true,connectionContext:context()},index:0,total:1,onLeave(){}};
    const panel=new lib.ConflictModal(ui,mixed,{flow});
    panel.open();
    const region=panel.contentEl.querySelector('.cfs-overlap');
    const hidden=panel.contentEl.querySelector('.cfs-merge-region:not(.cfs-overlap)');
    check(region.querySelector('.cfs-merge-choices').textContent.includes('Schedule') && !region.querySelector('.cfs-diff-marker') &&
      panel.mergeActive===1 && panel.pendingChoices()===1 && panel.saveButton.buttonEl.disabled &&
      panel.text===local.replace('Office','Online') && region.querySelector('pre').textContent.trim()==='Monday' &&
      getComputedStyle(hidden).display==='none','Mixed review did not isolate the overlapping paragraph');
    await options.onOverlap?.(panel.contentEl);
    const preview=panel.preview.parentElement;
    preview.open=true;preview.dispatchEvent(new Event('toggle'));
    const tabs=preview.querySelectorAll('.cfs-version-tabs button');
    for (const [index,expected,absent] of [[1,'Tuesday','Wednesday'],[2,'Wednesday','Tuesday'],[3,'Online','Wednesday']]) {
      tabs[index].click();
      check(preview.textContent.includes(expected) && !preview.textContent.includes(absent) &&
        !reads && !saves && !remoteOperations,'Comparing snapshots mixed sides or started an operation');
    }
    button(panel,'Show all differences').click();
    check(getComputedStyle(hidden).display!=='none','Could not inspect one-sided choices');
    button(panel,'Show overlapping edits only').click();
    region.querySelector('[data-merge-side="remote"]').click();
    check(!preview.open,'A stale preview remained open');
    check(panel.text===remote.replace('Owner','PC owner') && !panel.pendingChoices(),'One-sided changes lost');
    button(panel,'Reset to suggested choices').click();
    check(panel.pendingChoices()===1 && panel.saveButton.buttonEl.disabled,'Reset did not restore pending sections');
    button({contentEl:region},'Edit section').click();
    const input=region.querySelector('textarea');
    input.value='화요일 오전\nWednesday afternoon';
    input.dispatchEvent(new Event('input',{bubbles:true}));
    input.dispatchEvent(new KeyboardEvent('keydown',{altKey:true,code:'Digit2',bubbles:true}));
    await panel.apply();
    check(!saves && panel.pendingChoices()===1 && panel.editor.disabled,'Unfinished edit was applied');
    button({contentEl:region},'Apply section').click();
    const combined=local.replace('Tuesday','화요일 오전\r\nWednesday afternoon').replace('Office','Online');
    check(!panel.saveButton.buttonEl.disabled && panel.text===combined && !panel.editor.disabled &&
      region.querySelector('.cfs-section-result').textContent.includes('화요일 오전'),'Section editor lost content or line endings');
    panel.chooseWhole('remote');
    check(!panel.onlyOverlaps && panel.draftStatus.textContent.includes(t('PC edits omitted in {count} sections',{count:1})),
      'A whole version silently omitted the PC-only edits');
    panel.undoDraft.click();
    check(panel.text===combined && !panel.pendingChoices(),'Undo lost the custom section');
    panel.close();
    check(!saves && !remoteOperations && await plugin.app.vault.read(file)===left,'Preview changed a note');
    const batch=new lib.ConflictModal(ui,{...review,category:'Both'},{flow});
    batch.open();batch.chooseSection(0,'local');
    check(batch.pendingChoices()===2 && !batch.takeRemaining.hidden,'Remaining sections unavailable');
    batch.takeRemaining.click();
    check(batch.text===right.replace('Confluence paragraph.','PC paragraph.') &&
      !batch.pendingChoices(),'Remaining sections overwrote a choice');
    batch.undoDraft.click();
    check(batch.pendingChoices()===2 && !saves,'Undo did not restore pending choices');
    batch.close();
  }

  review.draft = left.replace('A-->B', 'A-->C');
  let panel = open();
  const combine = button(panel,'Merge separate edits');
  const preview=panel.contentEl.querySelector('.cfs-draft-preview');
  check(preview&&!preview.querySelector('.cfs-text-diff'),'Merge preview opened eagerly');
  preview.open=true;preview.dispatchEvent(new Event('toggle'));
  check(preview.querySelector('.cfs-diff-header:last-child')?.textContent===t('Suggested merge')&&panel.text===left&&saves===0,
    'Merge preview changed the draft or mislabeled its source');
  combine.click();
  check(panel.text === review.draft && combine.disabled && saves === 0, 'Combining edits must create an unsaved draft');
  check(panel.draftStatus.textContent===t('Combined draft'),'Suggested merge was not identified as a draft');
  panel.editor.value = 'Direct edit'; panel.editor.dispatchEvent(new Event('input', { bubbles:true }));
  combine.click();
  check(panel.text === 'Direct edit' && combine.disabled && saves === 0, 'Combining edits overwrote a manual draft');
  check(panel.draftStatus.textContent===t('Custom draft'),'Direct edits kept a stale source label');
  button(panel, 'Use local text').click();
  check(!combine.disabled && panel.text === left, 'Restoring a version did not enable the draft');
  delete review.draft;
  check(panel.mergeModel.supported && panel.mergeModel.changes === 3, 'Paragraph, Mermaid and table did not become three atomic choices');
  const cloud = index => panel.contentEl.querySelector('[data-merge-section="' + index + '"] [data-merge-side=remote]');
  cloud(1).click(); cloud(2).click();
  const mixed = left.replace('A-->B', 'A-->C').replace('| A | old |', '| A | new |');
  check(panel.text === mixed && panel.editor.value === mixed.replace(/\r\n/g, '\n') && saves === 0, 'Section selection did not preserve exact raw text or wrote implicitly');
  check(cloud(1).getAttribute('aria-pressed') === 'true' && cloud(0).getAttribute('aria-pressed') === 'false', 'Section choice state was not exposed');
  const manual = mixed.replace(/\r\n/g, '\n') + '\nManual 👩‍💻 draft.\n';
  panel.editor.value = manual; panel.editor.dispatchEvent(new Event('input', { bubbles: true }));
  check(panel.manualDraft && [...panel.contentEl.querySelectorAll('[data-merge-side]')].every(node => node.disabled), 'Manual draft left destructive section controls enabled');
  panel.chooseSection(0, 'remote');
  check(panel.text === manual, 'Programmatic section choice overwrote a manual draft');
  button(panel, 'Next difference').click();
  check(panel.text === manual && panel.editor.value === manual, 'Region navigation overwrote the manual draft');
  button(panel, 'Use local text').click();
  check(panel.text === left && !panel.manualDraft && !cloud(0).disabled, 'Whole-PC choice did not reset section mode exactly');
  button(panel, 'Use Confluence text').click();
  check(panel.draftStatus.textContent===t('Draft matches Confluence') &&
    button(panel,'Use Confluence text').getAttribute('aria-pressed')==='true' &&
    button(panel,'Use local text').getAttribute('aria-pressed')==='false','Whole-version indicator is stale');
  check(panel.text === right && [...panel.contentEl.querySelectorAll('[data-merge-side=remote]')].every(node => node.getAttribute('aria-pressed') === 'true'), 'Whole-Confluence selection did not restore exact remote text');
  button(panel, 'Use local text').click(); cloud(1).click(); cloud(2).click();
  await options.onMerge?.(panel.contentEl);
  accept = false; await panel.apply(true);
  check(saves === 0 && reads === 0 && panel.opened && panel.text === mixed, 'Declining local save wrote or fetched an upload review');
  accept = true; await panel.apply(true);
  check(saves === 1 && reads === 1 && !panel.opened && remoteOperations === 0 && await plugin.app.vault.read(file) === mixed,
    'Save-and-review did not perform exactly one local save and a separate fresh read');
  let upload = panel.uploadPanel;
  check(upload?.opened && upload.scopePath === path && upload.scopedRows().length === 1 &&
    upload.noteSelection.size === 1 && upload.noteSelection.has(path), 'Fresh upload review broadened the scope or selected unrelated notes');
  check(!upload.contentEl.textContent.includes('/Other.md') && !button(upload, 'Select eligible notes'), 'Scoped review exposed unrelated bulk controls');
  await options.onUpload?.(upload.contentEl);
  accept = false; await upload.publish();
  check(remoteOperations === 0 && upload.opened, 'Declining upload still invoked a remote operation');
  await upload.refresh();
  check(upload.scopePath === path && upload.scopedRows().length === 1 && !upload.noteSelection.size, 'Refresh widened the review or reused old consent');
  upload.noteSelection.add(source + '/Other.md'); accept = true; await upload.publish();
  check(remoteOperations === 0 && upload.status, 'Injected unrelated selection escaped the scoped writer guard');
  upload.close();

  await reset(); panel = open();
  ui.preparePublication = async () => { reads++; throw new Error('Synthetic read unavailable'); };
  await panel.apply(true);
  check(saves === 1 && panel.opened && panel.savedResult && !panel.contentEl.querySelector('textarea') &&
    panel.status.includes(t('Saved locally. Could not open upload review.')), 'Failed handoff hid a completed save or left stale text editable');
  ui.preparePublication = async () => { reads++; return publication('Changed'); };
  await panel.apply(true);
  check(saves === 1 && reads === 2 && panel.uploadPanel?.opened && remoteOperations === 0, 'Retry saved twice or uploaded implicitly');
  panel.uploadPanel.close();

  await reset(); panel = open();
  ui.preparePublication = async () => { reads++; await plugin.app.vault.process(file, () => 'New concurrent edit'); return publication('Changed'); };
  await panel.apply(true);
  check(saves === 1 && panel.opened && panel.savedResult && !panel.uploadPanel && await plugin.app.vault.read(file) === 'New concurrent edit',
    'A file edited after saving was selected for upload or overwritten');
  await panel.apply(true); check(saves === 1 && reads === 1, 'Stale saved-note retry resaved or reread before checking the local file'); panel.close();

  await reset(); ui.data.settings.connectionMode = 'read-only'; panel = open();
  check(!button(panel, 'Save and review upload').disabled, 'Deprecated manual mode blocked upload review');
  await panel.apply(true); check(saves === 1 && reads === 1 && panel.uploadPanel?.opened && remoteOperations === 0, 'Legacy mode did not preserve separately reviewed upload'); panel.uploadPanel.close(); panel.close();

  await reset(); panel = open();
  ui.preparePublication = async () => { reads++; ui.data.settings.allowPublish = false; return publication('Changed'); };
  await panel.apply(true);
  check(saves === 1 && panel.savedResult && panel.uploadPanel?.opened && remoteOperations === 0, 'Deprecated permission flag blocked manual review or uploaded implicitly'); panel.uploadPanel.close(); panel.close();

  await reset(); panel = open();
  let release, reached;
  const pending = new Promise(resolve => { reached = resolve; });
  ui.preparePublication = () => { reads++; reached(); return new Promise(resolve => { release = resolve; }); };
  const applying = panel.apply(true); await pending; panel.close(); release(publication('Changed')); await applying;
  check(saves === 1 && !panel.uploadPanel && remoteOperations === 0, 'Closing during preparation opened a later upload modal');

  await reset(); panel = open(); ui.preparePublication = async () => { reads++; return publication('Unchanged'); };
  await panel.apply(true);
  check(saves === 1 && !panel.opened && !panel.uploadPanel && remoteOperations === 0, 'Unchanged saved note offered an unnecessary upload');

  await reset(); panel = open();
  ui.preparePublication = async () => { reads++; const value = publication('Conflict'); value.rows[0].reason = 'Synthetic later remote edit'; return value; };
  await panel.apply(true); upload = panel.uploadPanel;
  check(upload?.opened && !upload.noteSelection.size && button(upload, 'Publish selected').disabled, 'A fresh remote conflict was automatically selected'); upload.close();

  await reset(); panel = open();
  ui.preparePublication = async () => { reads++; const value = publication('Changed'); value.rows[0].dependencies = [source + '/Other.md']; return value; };
  await panel.apply(true); upload = panel.uploadPanel;
  check(upload?.opened && !upload.noteSelection.size && button(upload, 'Review all documents') && button(upload, 'Publish selected').disabled,
    'Required linked notes were silently selected or allowed in a one-document upload'); upload.close();
  return { atomicChoices: true, exactMixedDraft: true, manualDraftProtected: true, freshScopedUpload: true, noImplicitRemoteWrite: true,
    singleSaveOnRetry: true, postSaveEditsProtected: true, legacyManualFlagsIgnored: true, closeDuringPreparation: true, dependenciesExplicit: true };
};
