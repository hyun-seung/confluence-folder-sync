// Keep the download report free of document text. A status is never write authority.
function resolutionItem(row) {
  const category=syncDisplayGroup(row), input=row.incoming;
  if (!['Both','Kept'].includes(category) || !input || input.interrupted || input.publishPending ||
      row.recovery || row.kind==='folder' || input.path!==row.path || !input.path || !/^\d+$/.test(row.id) ||
      String(input.id)!==String(row.id) || typeof input.original!=='string' || typeof input.remote!=='string' ||
      !input.bodyHash || !input.entryHash || !Number.isSafeInteger(input.version)) return;
  return {id:String(row.id),path:input.path,category,version:input.version,bodyHash:input.bodyHash,entryHash:input.entryHash,proof:input.resolutionProof};
}

const RESOLUTION_STALE='This document or its connection changed. Check changes again before choosing a version.';
class NewerResolutionVersion extends SyncError {
  constructor(before,after) {
    super('The Confluence page changed from v{before} to v{after}. Compare the latest version before saving.',{before,after});
  }
}

async function prepareReviewedResolution(app,client,profile,item,skipHistory=false,refresh=false) {
  const {id,path}=item, {config}=client;
  const linked=mappedSource(profile,id,config.source);
  if (linked.path!==path || await digest(JSON.stringify(linked.entry))!==item.entryHash)
    throw new SyncError(RESOLUTION_STALE);
  assertSyncIncluded(config,path);
  assertLocalPathOwnership(config,path,'page');
  workingOwnersCheck(client,profile,id,path);
  const reads=new ReviewReads(client);
  // A direct child without exclusions can use the same response for metadata
  // and storage. Nested or excluded items still verify the trail first.
  const combined=linked.entry.parent===config.folderId && !syncExclusionKey(config);
  const page=await reads.page(id,undefined,combined);
  const version=page?.version?.number;
  if (String(page?.id)!==id || page.status!=='current' || !Number.isSafeInteger(version) ||
      !Number.isSafeInteger(item.version) || version<item.version || String(page.spaceId)!==client.spaceId ||
      page.title!==linked.entry.title || String(page.parentId)!==linked.entry.parent) throw new SyncError(RESOLUTION_STALE);
  const newer=version>item.version;
  if (newer && !refresh) throw new NewerResolutionVersion(item.version,version);
  const review=await prepareConflict(app,reads,profile,page,skipHistory);
  const proof=newer || item.proof ? await resolutionProof(review) : undefined;
  if ((!newer && ((item.proof && proof!==item.proof) || review.bodyHash!==item.bodyHash)) ||
      review.path!==path || !editorMatches(app,path,review.original) ||
      await digest(JSON.stringify(profile.pages['file:'+path]))!==item.entryHash)
    throw new SyncError(RESOLUTION_STALE);
  if (refresh) {
    const file=app.vault.getFileByPath(path);
    if (!file || await app.vault.read(file)!==review.original || !editorMatches(app,path,review.original) ||
        item.original!==undefined && (item.original!==review.original || item.target!==review.target ||
          item.exclusionKey!==review.exclusionKey || !freshEqual(item.nameProofs,review.nameProofs) ||
          !freshEqual(item.inventory,review.inventory) || !freshEqual(item.imageRecords,review.imageRecords) ||
          !newer && item.remote!==review.remote)) throw new SyncError(RESOLUTION_STALE);
  }
  // Keep the full original for stale checks and backups. Only a standalone
  // import ticket is internal. Never hide user-provided frontmatter.
  const marker=linked.entry.workingCopy ? workingImportMarker(review.original) : '';
  return {...review,marker,proof,entryHash:item.entryHash,category:newer?'Both':item.category};
}

function renderResolutionActions(modal,host,item) {
  const {t}=modal, kept=item.category==='Kept';
  const box=host.createDiv({cls:'cfs-resolution-options'});
  box.createEl('strong',{text:t(kept?'PC edits kept':'Both edited')});
  box.createEl('p',{text:t(kept?
    'Only this PC changed. Leave it as is, or compare before restoring the Confluence version.':
    'Choose one version or combine sections. Nothing changes until you confirm the result.')});
  const actions=box.createDiv({cls:'cfs-resolution-buttons'});
  const status=box.createDiv({attr:{role:'status'}});
  const quick=(label,upload)=>{
    const button=resolutionButton(actions,t(label),()=>{
      if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
      return new ResolutionFlow(modal,item,box,status).useWholeNote(item,upload);
    });
    button.disabled=Boolean(modal.busy);
  };
  const add=(label,side)=>{
    const button=actions.createEl('button',{text:t(label),attr:{type:'button'}});
    button.disabled=Boolean(modal.busy);
    if (!side) button.addClass('mod-cta');
    button.addEventListener('click',async()=>{
      if (modal.busy || !modal.opened || !modal.contentEl.contains(box)) return;
      const flow=new ResolutionFlow(modal,item,box,status);
      await flow.open(item,side);
    });
  };
  add('Compare and merge');
  const downloadOnly=modal.plugin.data.settings.downloadOnly;
  const protectedPath=teamRestricted({...modal.plugin.data.settings,folderRules:readTeamRules(modal.plugin)},item.path,'pull');
  if (item.proof && !downloadOnly && !protectedPath && !usesCurrentFolderTitles(activePathProfile(modal.plugin)))
    quick('Upload my PC version',true);
  else if (!kept || !downloadOnly) add('Choose PC version','local');
  if (item.proof) quick('Take Confluence version',false);
  else add('Choose Confluence version','remote');
  if (item.proof) renderStashButton(modal,actions,item,box,status);
  if (!modal.plugin.data.settings.downloadOnly) renderBatchEntry(modal,actions,
    ['Both','Kept'].includes(modal.group)?item.category:undefined);
}

function updateResolutionReport(plugin,item,context,result) {
  const report=plugin.downloadReport;
  if (result && plugin.data.settings.downloadOnly && report?.context===context && report.scope===downloadScheduleScope(plugin) && Array.isArray(report.items)) {
    // Reflect only this verified local save. Keep other items and retry scope.
    report.items=report.items.flatMap(row=>{
      if (row.id!==item.id || row.path!==item.path || !row.resolution) return [row];
      if (result.matchesRemote) return [];
      return [{...row,category:'Kept',reason:'Local changes',resolution:{...item,category:'Kept',entryHash:result.entryHash,proof:result.proof}}];
    });
    report.kept=report.items.filter(row=>row.category==='Kept').length;
  }
}

function finishResolution(modal,item,context,result,published) {
  return finishResolutionFlow(modal,context,[{item,result,published}]);
}

function finishResolutionFlow(modal,context,completed,error='',recheckId=null,quick=false) {
  const {plugin,t}=modal;
  if (plugin.unloaded || context!==connectionContext(plugin)) return;
  // Focus only the next reviewed conflict. Never open a writer or choose a side.
  let next;
  if (!error && !recheckId && completed.length===1 && !completed[0].item.rollback) {
    const list=resolutionItems(modal,completed[0].item.category);
    const index=list.findIndex(item=>item.id===completed[0].item.id);
    if (index>=0 && list.length>1) next=list[(index+1)%list.length].id;
  }
  for (const {item,result} of completed) updateResolutionReport(plugin,item,context,result);
  const last=completed.at(-1);
  const report=plugin.downloadReport;
  const note=last?.item.path.split('/').at(-1);
  const outcome=!last?'':last.published?t('Published {count} selected notes.',{count:1}):
    t(last.result.matchesRemote?'PC now matches Confluence.':plugin.data.settings.downloadOnly?
      'PC edits kept. Future downloads will protect these edits.':'Saved on this PC. Review an upload to share these edits.');
  const uploads=completed.filter(x=>x.published),local=completed.length-uploads.length;
  const message=[completed.length>1 && local?t('Saved {count} notes on this PC',{count:local}):'',
    completed.length>1 && uploads.length?t('Published {count} selected notes.',{count:uploads.length}):'',
    last && !(last.published && completed.length>1)?note+' · '+outcome:'',error].filter(Boolean).join(' · ');
  setSyncSummary(plugin,message);
  const prior=modal.review?.resolutionProgress;
  const earlier=prior && modal.resolutionReceipts?.context===context ? modal.resolutionReceipts : null;
  const items=completed.filter(x=>x.result?.backup && x.result.afterHash && !x.published).map(x=>x.result);
  modal.resolutionReceipts={context,items:[...(earlier?.items??[]),...items]};
  if (completed.length>1 && uploads.length) modal.resolutionReceipts.remoteBackups=uploads.map(entry=>({path:entry.remoteBackup,version:entry.item.version}));
  if (last?.published && last.remoteBackup)
    modal.resolutionReceipts.remoteBackup={path:last.remoteBackup,version:last.item.version};
  if (earlier) {
    const previous=earlier.remoteBackups??(earlier.remoteBackup?[earlier.remoteBackup]:[]);
    const current=modal.resolutionReceipts;
    if (previous.length) current.remoteBackups=[...previous,...(current.remoteBackups??(current.remoteBackup?[current.remoteBackup]:[]))];
  }
  if (!modal.opened || modal.busy || modal.connectionContext!==context) return;
  modal.status=message;
  if (plugin.data.settings.downloadOnly) {
    modal.downloadRemaining=report?.items??[];
    modal.restoreDownloadId=recheckId || next;
    modal.render();
    modal.restoreDownloadId=null;
    return;
  }
  if (!modal.review) return;
  for (const {item} of completed) modal.selected.delete('page:'+item.id);
  if (quick && !error && !recheckId && last && completed.length===1 &&
      (last.published || last.result?.matchesRemote) && continueResolutionReview(modal,last)) return;
  return recheckResolutions(modal,completed,message,recheckId,next);
}

function recheckResolutions(modal,completed,message,recheckId,next) {
  // Reuse transfer revalidation to retain only proven, unaffected selections.
  const saved=remainingSelections(modal.review,modal.selected,null);
  const ids=new Set(modal.review.rows.filter(row=>modal.selected.has(row.key)).map(row=>row.id).filter(Boolean));
  for (const {item} of completed) ids.add(item.id);
  for (const id of modal.review.resolutionProgress?.ids??[]) ids.add(id);
  if (recheckId) ids.add(recheckId);
  if (recheckId) modal.query=modal.kindFilter='';
  return modal.load(modal.incomingOnly,false,null,null,{saved,ids,other:modal.selected.size,message,afterResolution:true,
    nextConflict:!!next,changedKey:recheckId || next?'page:'+(recheckId || next):null});
}

// Only replace text at an existing, verified mapping. A new document, rename,
// directory move or attachment-only change is not a text rollback.
function rollbackItem(row) {
  const out=row.outgoing;
  if (row.group!=='Outgoing' || row.kind==='folder' || !out || out.status!=='Changed' ||
      out.move || out.renamedFrom || out.diagramReview || out.recovery || out.blocker ||
      row.incoming?.status!=='Local changes' || row.incoming.proposedPath && row.incoming.proposedPath!==row.path) return;
  const candidate=resolutionItem({...row,group:'Conflict'});
  if (candidate?.proof && row.incoming.original!==row.incoming.remote) return {...candidate,rollback:true};
}

function renderRollback(modal,host,item) {
  const {t}=modal;
  const box=host.createDiv({cls:'cfs-resolution-options'});
  box.createEl('p',{text:t('Replace only the text on this PC. Nothing is uploaded.')});
  const actions=box.createDiv({cls:'cfs-resolution-buttons'});
  const status=box.createDiv({attr:{role:'status'}});
  const button=resolutionButton(actions,t('Revert to Confluence version'),()=>{
    if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
    return new ResolutionFlow(modal,item,box,status).useWholeNote(item,false);
  });
  button.disabled=Boolean(modal.busy);
  renderStashButton(modal,actions,item,box,status);
  const review=modal.review;
  const choices=filterSyncRows(review,modal.query,modal.kindFilter).map(rollbackItem).filter(Boolean);
  if (choices.length>1) resolutionButton(actions,t('Revert several PC edits'),()=>{
    if (modal.busy || !modal.opened || modal.review!==review || !modal.contentEl.contains(button)) return;
    new ResolutionBatchModal(modal,choices).open();
  }).disabled=Boolean(modal.busy);
}

function continueResolutionReview(modal,last) {
  const {review,query,kindFilter}=modal,{item}=last;
  const category=item.rollback?'Outgoing':item.category;
  const candidates=filterSyncRows(review,query,kindFilter).filter(row=>{
    if (syncDisplayGroup(row)!==category) return false;
    return !!(item.rollback?rollbackItem(row):resolutionItem(row))?.proof;
  });
  const index=candidates.findIndex(row=>row.id===item.id && row.path===item.path);
  if (index<0 || candidates.length<2 || review.pageOrder?.pending || review.holds?.reasons?.size) return false;
  const current=candidates[index], next=candidates[(index+1)%candidates.length];
  if (current.key===next.key || current.id===next.id) return false;
  const ids=new Set(review.resolutionProgress?.ids);
  ids.add(item.id);
  // Keep the original proofs of all remaining rows. Never manufacture an
  // "unchanged" row or advance a baseline from the result in the UI.
  const remaining={...review,rows:review.rows.filter(row=>row!==current),
    resolutionProgress:{ids},rechecked:false};
  modal.review=remaining;
  modal.pageReview=remaining;
  modal.group=category;
  modal.restoreInspection=next.key;
  modal.inspectorClosed=false;
  modal.latestResult=null;
  modal.render();
  modal.inspectButton?.scrollIntoView?.({block:'nearest'});
  return true;
}

function renderResolutionProgress(modal,host) {
  const {review,t}=modal,progress=review?.resolutionProgress;
  if (!progress) return;
  const bar=host.createDiv({cls:'cfs-resolution-buttons cfs-resolution-progress'});
  bar.createSpan({text:t('Handled {count} · Remaining items are from the previous check.',{count:progress.ids.size}),attr:{role:'status'}});
  const finish=resolutionButton(bar,t('Finish and recheck'),()=>{
    if (!modal.opened || modal.busy || modal.review!==review || !modal.contentEl.contains(finish)) return;
    return recheckResolutions(modal,[],modal.status);
  });
  finish.disabled=Boolean(modal.busy);
}

// These checkboxes never feed the ordinary upload/download selection. Changing
// the search or tab clears them, so a hidden conflict cannot be overwritten.
function renderResolutionSelection(modal,page) {
  const {review,group,query,kindFilter,t}=modal;
  const prior=modal.resolutionSelection;
  modal.resolutionSelection=null;
  if (!['Both','Kept'].includes(group) || page.matching.length<2) return;
  const items=new Map();
  for (const row of page.matching) {
    const item=resolutionItem(row);
    if (item?.proof) items.set(row,item);
  }
  if (items.size<2) return;
  const selected=prior?.review===review && prior.group===group && prior.query===query && prior.kindFilter===kindFilter ?
    new Set([...prior.selected].filter(row=>items.has(row))) : new Set();
  const host=modal.rowsEl.createDiv({cls:'cfs-resolution-buttons cfs-conflict-select'});
  const state=modal.resolutionSelection={review,group,query,kindFilter,selected,add};
  const live=()=>modal.resolutionSelection===state && modal.opened && !modal.busy && modal.review===review && modal.contentEl.contains(host);
  const checks=new Map();
  function add(parent,row) {
    if (!items.has(row)) return;
    const input=parent.createEl('input',{attr:{type:'checkbox','aria-label':t('Select for resolution: {path}',{path:row.path})}});
    checks.set(row,input);
    input.checked=selected.has(row);input.disabled=Boolean(modal.busy);
    input.addEventListener('change',()=>{
      if (!live()) return;
      if (input.checked) selected.add(row);else selected.delete(row);
      update();
    });
  }
  const all=resolutionButton(host,'',()=>{
    if (!live()) return;
    if (selected.size===items.size) selected.clear();
    else for (const row of items.keys()) selected.add(row);
    for (const [row,input] of checks) input.checked=selected.has(row);
    update();
  });
  const buttons=host.createDiv({cls:'cfs-resolution-buttons'});
  const count=buttons.createSpan({attr:{role:'status'}});
  const action=(label,fn)=>resolutionButton(buttons,t(label),()=>{
    if (!live() || !selected.size) return;
    fn([...items].filter(([row])=>selected.has(row)).map(([,item])=>item));
  }).disabled=Boolean(modal.busy);
  action('Take Confluence version',list=>new ResolutionBatchModal(modal,list,false,true).open());
  const config={...modal.plugin.data.settings,folderRules:readTeamRules(modal.plugin)};
  const canPublish=!config.downloadOnly && !usesCurrentFolderTitles(activePathProfile(modal.plugin));
  const publish=resolutionButton(buttons,t('Upload my PC version'),()=>{
    if (!live() || !selected.size || publish.disabled) return;
    new ResolutionBatchModal(modal,[...selected].map(row=>items.get(row)),true,true).open();
  });
  if (group==='Both') action('Check for safe merges',list=>{
    const panel=new MixedResolutionModal(modal,list);
    panel.open();
    return panel.run(true);
  });
  function update() {
    all.disabled=Boolean(modal.busy);
    all.textContent=t(selected.size===items.size?'Clear all selections':'Select results ({count})',{count:items.size});
    buttons.hidden=!selected.size;
    count.textContent=t('Review choices ({count})',{count:selected.size});
    publish.hidden=!canPublish;
    publish.disabled=Boolean(modal.busy || !canPublish || [...selected].some(row=>teamRestricted(config,row.path,'pull')));
  }
  update();
}
