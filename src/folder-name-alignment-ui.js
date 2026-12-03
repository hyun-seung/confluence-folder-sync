function renderFolderNameEntry(container,plugin,busy=false,before=()=>{}) {
  const pending=activePathProfile(plugin)?.folderNameOperation,t=(key)=>plugin.t(key);
  new Setting(container).setName(t('Folder names in Confluence')).setDesc(t('Review actual titles while keeping local names and document links.'))
    .addButton(button=>button.setButtonText(t(pending?'Continue name changes':'Review folder names')).setDisabled(busy).onClick(()=>{before();new FolderNameAlignmentModal(plugin).open();}));
}
class FolderNameAlignmentModal extends ConnectionScopedModal {
  constructor(plugin){super(plugin);this.t=(key,values)=>plugin.t(key,values);this.selected=new Set();}
  onOpen(){this.opened=true;this.contentEl.addClass('cfs-folder-names');this.contentEl.addClass('cfs-management');this.render();}
  onClose(){this.opened=false;this.cancelled=true;stopReviewProgress(this);this.contentEl.empty();}
  guard(){this.checkConnection();if(!this.opened||this.cancelled||this.plugin.unloaded){const error=new Error('The operation was cancelled. Completed changes are preserved.');error.name='AbortError';throw error;}}
  render(){
    const {contentEl,t}=this,job=activePathProfile(this.plugin)?.folderNameOperation;
    contentEl.empty();contentEl.createEl('h2',{text:t('Folder names in Confluence')});
    const body=contentEl.createDiv({cls:'cfs-advanced-body'}),footer=contentEl.createDiv({cls:'cfs-advanced-footer'});
    body.createEl('p',{cls:'cfs-path-pair',text:t('Active connection: {name}',{name:activeConnectionName(this.plugin)})});
    body.createEl('p',{cls:'cfs-field-hint',text:this.plugin.data.settings.source+' ↔ '+this.remoteLabel()});
    if(this.status)body.createEl('p',{text:this.status,cls:this.error?'cfs-name-alert':'',attr:{role:this.error?'alert':'status','aria-live':'polite'}});
    mountReviewProgress(this,body);
    const rows=job?.rows??this.review?.rows??[];
    if(!this.completed){
      const details=body.createEl('details');details.createEl('summary',{text:t('How name changes work')});
      details.createEl('p',{text:t('Prepare a backup, then edit each title in Confluence. Check renamed folders to save their connections. Local names, note text and comparison baselines are kept.')});
      if(job)details.createEl('p',{cls:'cfs-field-hint',text:t('Connection and path backup: {path}',{path:job.backup.path})});
    }
    if(job){
      const completed=rows.filter(row=>row.receipt).length,blocked=rows.filter(row=>['blocked','unknown'].includes(row.state)).length;
      body.createEl('p',{cls:'cfs-name-count',text:t('Completed: {done}/{total} · Needs attention: {blocked}',{done:completed,total:rows.length,blocked})});
      if(!this.verified&&!this.busy)body.createEl('p',{cls:'cfs-field-hint',text:t('Reopen and verify the saved plan before opening Confluence.')});
    } else if(this.review){
      body.createEl('p',{cls:'cfs-name-count',text:t('Selected folders: {selected} / {eligible}',{selected:this.selected.size,eligible:rows.filter(row=>row.selectable&&!row.blocked).length})});
      if(!rows.some(row=>row.selectable))body.createEl('p',{text:t(rows.some(row=>row.blocked)?'Resolve the listed folder issues before preparing name changes.':'No folder names to change.')});
    }
    for(const row of rows){
      const item=body.createDiv({cls:'cfs-path-row cfs-folder-name-row'});
      item.createEl('p',{cls:'cfs-name-change',text:row.oldTitle+(row.oldTitle===row.plannedTitle?'':' → '+row.plannedTitle)});
      item.createEl('p',{cls:'cfs-field-hint',text:row.localPath});
      if(job){
        const label={ 'awaiting-ui':'Awaiting rename','ready-to-confirm':'Ready to save connection','write-intent':'Saving connection','unknown':'Verify again','reconciled':'Completed','blocked':'Needs attention' }[row.state]??'Needs attention';
        item.createEl('p',{cls:'cfs-field-hint',text:t(this.busy&&row.intent&&!row.receipt?'Saving connection':label)});
        if(row.reason&&!(row.intent&&!row.receipt&&this.status))item.createEl('p',{cls:'cfs-name-alert',text:row.intent&&!row.receipt?t('The connection save could not be confirmed. Verify the saved plan before changing this folder again.'):row.reason});
        if(!row.receipt)new Setting(item).addButton(button=>button.setButtonText(t('Copy new name')).setDisabled(this.busy||!this.verified||row.state!=='awaiting-ui').onClick(()=>this.copy(row)))
          .addButton(button=>button.setButtonText(t('Open Confluence')).setDisabled(this.busy||!this.verified||row.state!=='awaiting-ui').onClick(()=>this.openFolder(row)));
      } else {
        if(row.reason)item.createEl('p',{cls:row.blocked?'cfs-name-alert':'cfs-field-hint',text:t(row.reason)});
        if(row.selectable&&!row.blocked)new Setting(item).setName(t('Select folder')).addToggle(toggle=>toggle.setValue(this.selected.has(row.key)).setDisabled(this.busy).onChange(value=>{value?this.selected.add(row.key):this.selected.delete(row.key);this.render();}));
      }
    }
    if(job&&this.verified&&!rows.every(row=>row.receipt))body.createEl('p',{cls:'cfs-field-hint',text:t('In Confluence, click the folder title, enter the copied name, then save. Return here to check the result.')});
    const action=new Setting(footer);
    action.addButton(button=>button.setButtonText(t(this.busy?'Cancel':'Close')).onClick(()=>this.busy?this.cancel():this.close()));
    if(!this.completed){
      if(!job)action.addButton(button=>button.setButtonText(t('Review folder names')).setDisabled(this.busy).onClick(()=>this.load()));
      else if(!this.verified||!rows.every(row=>row.receipt))action.addButton(button=>button.setButtonText(t(this.verified?'Check renamed folders':'Verify saved plan')).setCta().setDisabled(this.busy).onClick(()=>this.load(this.verified)));
      if(!job&&this.review&&this.selected.size)action.addButton(button=>button.setButtonText(t('Back up and prepare changes')).setCta().setDisabled(this.busy||!this.canWrite()).onClick(()=>this.prepare()));
      if(job&&this.verified&&rows.every(row=>row.receipt))action.addButton(button=>button.setButtonText(t('Finish name changes')).setCta().setDisabled(this.busy).onClick(()=>this.finish(false)));
      else if(job&&this.verified)action.addButton(button=>button.setButtonText(t('End remaining work')).setDisabled(this.busy||rows.some(row=>row.intent&&!row.receipt||row.state!=='awaiting-ui'&&!row.receipt)).onClick(()=>this.finish(true)));
      if(!this.canWrite()&&this.review)body.createEl('p',{cls:'cfs-field-hint',text:t(uploadPermissionReason(this.plugin.data.settings))});
    }
  }
  remoteLabel(){try{const config=validatedConfig(this.plugin.data.settings);return new URL(config.origin).hostname+' / '+config.folderId;}catch{return 'Confluence';}}
  canWrite(){return this.plugin.data.settings.allowPublish&&this.plugin.data.settings.connectionMode!=='read-only';}
  cancel(){this.cancelled=true;updateReviewProgress(this);}
  async run(task){if(this.busy)return;this.cancelled=false;this.busy=true;this.error=false;this.status='';startReviewProgress(this);this.render();
    try{this.guard();await this.plugin.withConnection(async context=>{context.client.reviewProgress=event=>{this.scanProgress?.report(event);updateReviewProgress(this);};return task(context);},{folderNames:true,check:()=>this.guard(),onActivity:event=>{this.scanProgress?.network(event);updateReviewProgress(this);}});}
    catch(error){this.error=true;this.verified=false;this.status=activePathProfile(this.plugin)?.folderNameOperation?.rows.some(row=>row.intent&&!row.receipt)?this.t('The connection save could not be confirmed. Verify the saved plan before changing this folder again.'):localizedError(error,this.plugin.language);}
    finally{this.busy=false;stopReviewProgress(this);if(this.opened)this.render();}
  }
  load(reconcile=false){return this.run(async({client,profile,save})=>{if(profile.folderNameOperation){await checkFolderNames(this.app,client,profile,save,{reconcile,check:()=>this.guard()});this.verified=true;this.status=this.t('Saved plan verified.');}else{this.review=await reviewFolderNames(this.app,client,profile);this.selected=new Set(this.review.rows.filter(row=>row.defaultSelected&&!row.blocked).map(row=>row.key));}});}
  async prepare(){if(!this.review||this.busy)return;const review=this.review,selected=new Set(this.selected);this.guard();
    if(!await this.plugin.confirm(this.t('Back up and prepare changes'),this.t('Only the selected folder titles will be reviewed. Edit titles manually in Confluence; closing this window keeps the saved plan.'),this.t('Back up and prepare changes')))return;
    return this.run(async({client,profile,save})=>{await prepareFolderNames(this.plugin,client,profile,save,review,selected,()=>this.guard());await checkFolderNames(this.app,client,profile,save,{check:()=>this.guard()});this.verified=true;this.status=this.t('Plan saved. Rename the selected folders in Confluence.');});
  }
  folderAction(row,action){return this.run(async({client,profile,save})=>{await checkFolderNames(this.app,client,profile,save,{check:()=>this.guard()});this.guard();const current=profile.folderNameOperation.rows.find(item=>item.key===row.key);if(!current||current.receipt||current.state!=='awaiting-ui')throw new SyncError(FOLDER_NAMES_STALE);this.verified=true;return action(current,client.config);});}
  copy(row){return this.folderAction(row,async current=>{this.guard();await navigator.clipboard.writeText(current.plannedTitle);this.status=this.t('New name copied.');});}
  openFolder(row){return this.folderAction(row,(current,config)=>{this.guard();window.open(folderNameUrl(config,current.id),'_blank','noopener,noreferrer');});}
  async finish(endRemaining){if(this.busy)return;if(endRemaining&&!await this.plugin.confirm(this.t('End remaining work'),this.t('Keep completed changes and end only untouched folders. No remote names are undone.'),this.t('End remaining work')))return;
    return this.run(async({client,profile,save})=>{const result=await finishFolderNames(this.app,client,profile,save,{endRemaining,check:()=>this.guard()});this.completed=true;this.review=null;this.status=this.t('Name changes finished: {count}',{count:result.count});});
  }
}
