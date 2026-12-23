// Shared browser/native UI contract; remote review results are synthetic.
module.exports = async function manualUploadScenario(lib, parent, options={}) {
  const check=(value,message)=>{if(!value)throw Error(message);};
  const ui=Object.create(parent);
  const settings={...parent.data.settings,folderUrl:'https://example.atlassian.net/wiki/spaces/DOC/folder/100',email:'author@example.com',secretId:parent.data.settings.secretId,source:'Manual review-'+parent.language,inbox:'Manual backups-'+parent.language,allowPublish:false,connectionMode:'read-only',autoCheck:false,autoPublish:false};
  const target=lib.publicationTarget(lib.validatedConfig(settings));
  const profile={pages:{},folders:{},imports:{}};
  ui.data={...parent.data,settings,activeConnectionId:'default',connections:{default:{name:'Product guides',settings}},profiles:{[target]:profile}};
  let review,operations=0,confirmations=0;
  const row=group=>({key:'page:201',id:'201',title:'01. Service overview',path:settings.source+'/01. Service overview.md',group,reason:group==='Outgoing'?'Changed':group,outgoing:{status:group==='Outgoing'?'Changed':'Unchanged',dependencies:[]}});
  const setReview=groups=>{review={target,context:lib.connectionContext(ui),publication:{destination:'example.atlassian.net / 100'},rows:groups.map((group,i)=>({...row(group),key:'page:'+(201+i),id:String(201+i)}))};};
  // This synthetic UI client has no plugin-data store; review-diagnostics tests real mode persistence.
  ui.rememberSyncReviewMode=async (_mode,check)=>check();
  ui.withConnection=async()=>structuredClone(review);
  ui.operation=async()=>{operations++;throw Error('Unreviewed remote operation');};
  ui.confirm=async()=>{confirmations++;return false;};
  const button=(modal,key)=>[...modal.contentEl.querySelectorAll('button')].find(node=>node.textContent===ui.t(key));
  for(const [groups,expected] of [[['Outgoing','Unchanged'],'Outgoing'],[['Incoming','Unchanged'],'Incoming'],[['Incoming','Outgoing'],'Changes'],[['Conflict','Unchanged'],'Conflict'],[['Unchanged'],'Changes'],[[],'Changes']]) {
    setReview(groups);const modal=new lib.SyncChangesModal(ui);modal.open();await modal.load();
    check(modal.review && modal.group===expected,'Incorrect first actionable tab: '+expected+' / '+modal.status);
    check(modal.selected.size===0,'First review selected documents automatically');
    check(!modal.contentEl.querySelector('.cfs-upload-gate'),'Removed upload permission banner remains');
    const advanced=modal.contentEl.querySelector('.cfs-advanced-entry');
    check(advanced && !advanced.open && advanced.contains(button(modal,'Review reload')) && !button(modal,'Review reload').closest('details').open,'Healthy recovery is not in advanced tools');
    const clockAvailable=Boolean(ui.app.loadLocalStorage && ui.app.saveLocalStorage);
    check(Boolean(advanced.querySelector('.cfs-clock'))===clockAvailable,'Scheduled check settings availability mismatch');
    check(advanced.querySelectorAll('.cfs-tool-section').length===(clockAvailable?4:3) && !advanced.querySelector('.cfs-tool-section[open]'),
      'Tool groups should start collapsed');
    check(button(modal,'Review whole folder')?.closest('.cfs-tool-section')!==button(modal,'Review reload')?.closest('.cfs-tool-section'),
      'Remote publication and local recovery share a tool group');
    check(modal.contentEl.querySelector('.cfs-sync-context')?.textContent.includes('Product guides'),'Active connection name missing');
    check(modal.contentEl.querySelector('.cfs-review-main .cfs-change-split') &&
      modal.contentEl.querySelector('.cfs-review-nav [role=tablist]'),'Workspace panes missing');
    check(modal.incomingButton.buttonEl.hidden && modal.outgoingButton.buttonEl.hidden,'Irrelevant transfer button shown');
    const tab = modal.tabButtons.get('Changes');
    tab.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowDown',bubbles:true}));
    check(modal.group==='Selected','Vertical navigation did not follow tab order');
    modal.showGroup(expected);
    check(modal.incomingButton.buttonEl.classList.contains('mod-cta')===(expected==='Incoming'),'Import emphasis does not match the review direction');
    check(modal.outgoingButton.buttonEl.classList.contains('mod-cta')===(expected==='Outgoing'),'Upload emphasis does not match the review direction');
    if(expected==='Changes' && groups.includes('Incoming') && groups.includes('Outgoing')){
      modal.selectVisibleButton.buttonEl.click();
      check(modal.selected.size===2 && !modal.incomingButton.buttonEl.hidden && !modal.outgoingButton.buttonEl.hidden && !modal.incomingButton.buttonEl.classList.contains('mod-cta') && !modal.outgoingButton.buttonEl.classList.contains('mod-cta'),'Mixed selection gives an arbitrary direction primary emphasis');
    }
    if(expected==='Outgoing'){
      check(modal.visibleRows().length===1 && modal.eligible(modal.review.rows[0]),'Legacy manual flags disable an outgoing row');
      const toggle=modal.rowsEl.querySelector('input[type=checkbox],.checkbox-container');toggle.click();
      check(modal.selected.size===1 && !modal.outgoingButton.buttonEl.disabled,'Manual upload cannot be selected after connection');
      await modal.applyDirection('Outgoing');
      check(confirmations===1 && operations===0,'Final cancellation did not prevent cloud writes');
      modal.contentEl.querySelector('[data-group="Unchanged"]').click();
      await modal.load();check(modal.group==='Unchanged'&&modal.selected.size===0,'Refresh lost the explicit tab or retained old selections');
      modal.contentEl.querySelector('[data-group="Outgoing"]').click();
      await options.capture?.('manual',modal);
    }
    modal.close();
  }
  setReview([...Array(51).fill('Incoming'),'Unchanged','Conflict']);
  for(const [i,entry] of review.rows.entries()) {
    entry.path=settings.source+'/Reports/Group/'+i+'.md';
    entry.incoming={status:'Remote changes',version:2,original:'Original',remote:'Updated'};
  }
  const tree=new lib.SyncChangesModal(ui);tree.open();await tree.load();
  tree.foldButton.click();
  check(!tree.rowsEl.querySelector('.cfs-branch[open]') && !tree.selected.size,'Collapse all changed selection');
  tree.foldButton.click();
  check(!tree.rowsEl.querySelector('.cfs-branch:not([open])'),'Expand all missed a folder');
  const exclusions=tree.inspector.querySelector('.cfs-review-exclusions');
  const excludePath=exclusions.querySelector('select');
  check([...excludePath.options].map(option=>option.value).join('|')==='Reports/Group/0.md|Reports/Group/|Reports/','Wrong file or folder scope');
  excludePath.value='Reports/Group/';excludePath.dispatchEvent(new Event('change',{bubbles:true}));
  const priorRules=settings.excludedPaths,priorReview=tree.review;
  exclusions.querySelector('button').click();
  check(tree.exclusionsPanel.draft.has('Reports/Group/')&&tree.exclusionsPanel.saveButton.buttonEl.disabled,'Review scope was not draft only');
  tree.exclusionsPanel.close();
  check(tree.review===priorReview&&settings.excludedPaths===priorRules,'Cancelled exclusion invalidated the review');
  const selectBranch=tree.rowsEl.querySelector('.cfs-branch-select');
  check(selectBranch,'missing folder action');selectBranch.click();
  check(tree.selected.size===51 && tree.selectedRows('Incoming').length===51,'folder staging omitted off-page descendants');
  selectBranch.click();check(tree.selected.size===0,'folder deselection failed');
  tree.rowsEl.querySelector('.cfs-inspect-button').click();
  check(!tree.inspector.hidden&&tree.inspector.querySelector('.cfs-text-diff')&&tree.selected.size===0,'inspection selected or lost diff');
  const entries=[...tree.rowsEl.querySelectorAll('.cfs-inspect-button')];
  check(tree.contentEl.querySelectorAll('.cfs-text-diff').length===1,'Mounted inactive comparisons');
  tree.inspector.querySelector('.cfs-select-item').click();
  check(tree.selected.size===1&&tree.selected.has('page:201'),'Detail selection missed the active document');
  tree.inspector.querySelector('.cfs-next-item').click();
  check(tree.inspectedKey==='page:202'&&tree.selected.size===1,'Navigation changed selection');
  tree.inspector.querySelector('.cfs-item-nav button:last-child').click();
  check(tree.inspector.hidden&&tree.contentEl.ownerDocument.activeElement===entries[1],'List focus lost after closing detail');
  const press=(entry,key)=>entry.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
  press(entries[1],'ArrowDown');press(entries[2],' ');
  check(tree.inspectedKey==='page:203'&&tree.selected.has('page:203')&&tree.selected.size===2,'Keyboard navigation or selection failed');
  tree.query='unmatched';tree.renderRows();tree.tabButtons.get('Selected').click();
  check(tree.query===''&&tree.visibleRows().length===2,'Selected items retained an unrelated search');
  tree.rowsEl.querySelector('input[type=checkbox]').click();
  check(tree.visibleRows().length===1&&tree.selected.has('page:203'),'Deselection left stale rows');
  tree.rowsEl.querySelector('.cfs-inspect-button').click();
  tree.inspector.querySelector('.cfs-select-item').click();
  check(!tree.selected.size&&tree.inspector.hidden&&tree.rowsEl.querySelector('.cfs-list-empty'),'Empty selection trapped the detail pane');
  tree.tabButtons.get('Incoming').click();
  tree.incomingOnly=true;
  tree.selected.add('page:201');
  await tree.reviewUploads();
  check(tree.review===priorReview&&tree.selected.has('page:201')&&tree.incomingOnly&&tree.group==='Incoming',
    'Declining a download-to-upload refresh lost the selection or changed modes');
  tree.incomingOnly=false;tree.selected.clear();
  tree.query='/Group/2.md';tree.renderRows();
  tree.rowsEl.querySelector('.cfs-branch-select').click();
  check(tree.selected.size===1&&tree.selected.has('page:203'),'folder escaped active filter');
  tree.close();
  // Exercise production history persistence with synthetic plugin data. The
  // interrupted command never gets a remote client or a writer.
  setReview(['Outgoing','Outgoing','Outgoing']);
  review.rows.forEach((entry,i)=>{entry.outgoing.fingerprint='proof-'+i;});
  let disk;
  ui.data.history=[];
  ui.persist=async()=>{disk=structuredClone(ui.data.history);};
  ui.confirm=async()=>true;
  ui.operation=(action,_run,options)=>lib.ConfluenceFolderSync.prototype.recordOperation.call(ui,action,async()=>{
    throw Object.assign(Error('Synthetic cancellation'),{name:'AbortError'});
  },options.reviewBookmark);
  const interrupted=new lib.SyncChangesModal(ui);interrupted.open();await interrupted.load();
  for (const item of review.rows) interrupted.selected.add(item.key);
  await interrupted.applyDirection('Outgoing');interrupted.close();
  check(disk?.[0]?.status==='Cancelled' && disk[0].reviewBookmark?.items.length===3,'Interrupted selection history missing');
  ui.data.history=structuredClone(disk);
  setReview(['Unchanged','Outgoing','Outgoing','Outgoing']);
  review.rows.forEach((entry,i)=>{entry.outgoing.fingerprint=i===2?'modified':'proof-'+i;});
  ui.operation=async()=>{operations++;throw Error('Unexpected automatic write');};
  const restored=new lib.SyncChangesModal(ui);restored.open();
  const restart=button(restored,'Review interrupted task');
  check(restart && !restored.review,'Restart did not wait for a new review');
  restart.click();
  for(let n=0;n<200&&!restored.selected.size;n++) await new Promise(resolve=>setTimeout(resolve,10));
  check(restored.selected.size===1 && restored.selected.has('page:202') && !operations,'Retry included a completed, changed or unrelated note');
  restored.close();ui.data.history=[];
  profile.reconnect={pending:true};setReview(['Outgoing']);
  const pending=new lib.SyncChangesModal(ui);pending.open();
  const continuation=button(pending,'Continue folder reload');
  check(continuation && !continuation.closest('details') && !continuation.disabled,'Pending recovery continuation was hidden');
  pending.close();
  return {manualSelection:true,finalCancellation:true,initialTab:true,explicitTabRetained:true,healthyRecoveryCollapsed:true,pendingRecoveryVisible:true,remoteOperations:operations};
};
