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
    check(advanced && !advanced.open && button(modal,'Review reload')?.closest('details')===advanced,'Healthy recovery is not in advanced tools');
    check(modal.contentEl.querySelector('.cfs-sync-context')?.textContent.includes('Product guides'),'Active connection name missing');
    check(modal.incomingButton.buttonEl.classList.contains('mod-cta')===(expected==='Incoming'),'Import emphasis does not match the review direction');
    check(modal.outgoingButton.buttonEl.classList.contains('mod-cta')===(expected==='Outgoing'),'Upload emphasis does not match the review direction');
    if(expected==='Changes' && groups.includes('Incoming') && groups.includes('Outgoing')){
      modal.selectVisibleButton.buttonEl.click();
      check(modal.selected.size===2 && !modal.incomingButton.buttonEl.classList.contains('mod-cta') && !modal.outgoingButton.buttonEl.classList.contains('mod-cta'),'Mixed selection gives an arbitrary direction primary emphasis');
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
  const selectBranch=tree.rowsEl.querySelector('.cfs-branch-select');
  check(selectBranch,'missing folder action');selectBranch.click();
  check(tree.selected.size===51 && tree.selectedRows('Incoming').length===51,'folder staging omitted off-page descendants');
  selectBranch.click();check(tree.selected.size===0,'folder deselection failed');
  tree.rowsEl.querySelector('.cfs-inspect-button').click();
  check(!tree.inspector.hidden&&tree.inspector.querySelector('.cfs-text-diff')&&tree.selected.size===0,'inspection selected or lost diff');
  tree.query='/Group/2.md';tree.renderRows();
  tree.rowsEl.querySelector('.cfs-branch-select').click();
  check(tree.selected.size===1&&tree.selected.has('page:203'),'folder escaped active filter');
  tree.close();
  profile.reconnect={pending:true};setReview(['Outgoing']);
  const pending=new lib.SyncChangesModal(ui);pending.open();
  const continuation=button(pending,'Continue folder reload');
  check(continuation && !continuation.closest('details') && !continuation.disabled,'Pending recovery continuation was hidden');
  pending.close();
  return {manualSelection:true,finalCancellation:true,initialTab:true,explicitTabRetained:true,healthyRecoveryCollapsed:true,pendingRecoveryVisible:true,remoteOperations:operations};
};
