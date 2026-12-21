function renderFreshFolderEntry(container,plugin,busy=false,before=()=>{}) {
  if (plugin.data.folderRebuild) {
    new Setting(container).setName(plugin.t(plugin.data.folderRebuild.original === null ? 'Resume or stop the new download.' : REBUILD_PENDING)).addButton(button => button.setButtonText(plugin.t('Review saved change'))
      .setDisabled(busy).onClick(() => { before(); void openSyncChanges(plugin); }));
    return;
  }
  new Setting(container).setName(plugin.t('Download to a new folder'))
    .setDesc(plugin.t(plugin.data.freshFolderImport&&!freshActive(plugin)?'Switch to the saved download connection to resume or finish.':'Download current documents and folders. Previous files are kept.'))
    .addButton(b=>b.setButtonText(plugin.t(freshActive(plugin)?'Resume fresh download':'Download to a new folder')).setDisabled(busy||Boolean(plugin.data.freshFolderImport&&!freshActive(plugin))).onClick(()=>{before();new FreshFolderModal(plugin).open();}));
}
class FreshFolderModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin);this.t=(k,v)=>plugin.t(k,v);this.destination=plugin.data.freshFolderImport?.destination??''; }
  onOpen(){this.opened=true;this.contentEl.addClass('cfs-fresh-folder');this.contentEl.addClass('cfs-management');this.render();}
  onClose(){this.opened=false;stopReviewProgress(this);this.lastFreshProgress=null;this.contentEl.empty();}
  guard(){this.checkConnection();if(!this.opened){const e=new Error('The operation was cancelled. Completed changes are preserved.');e.name='AbortError';throw e;}}
  render(){
    const {contentEl,t}=this;contentEl.empty();contentEl.createEl('h2',{text:t('Download to a new folder')});
    if(this.status) contentEl.createEl('p',{text:this.status,cls:'cfs-fresh-status',attr:{role:'status','aria-live':'polite'}});
    mountReviewProgress(this,contentEl);
    const body=contentEl.createDiv({cls:'cfs-advanced-body'}),footer=contentEl.createDiv({cls:'cfs-advanced-footer'}),intent=this.plugin.data.freshFolderImport;
    body.createEl('p',{text:t('Active connection: {name}',{name:activeConnectionName(this.plugin)})});
    if(!this.review&&!intent&&!this.completed)body.createEl('p',{text:t('Download current documents and folders. Previous files are kept.')});
    if(!intent&&!this.completed){
      new Setting(body).setName(t('Destination folder')).addText(input=>{input.inputEl.setAttribute('aria-label',t('Destination folder'));input.setValue(this.destination).setDisabled(this.busy).onChange(v=>{this.destination=v;this.review=null;this.acknowledged=false;this.status='';const button=this.contentEl.querySelector('.mod-cta');if(button)button.disabled=true;});})
        .addButton(b=>b.setButtonText(t('Browse or create folder')).setDisabled(this.busy).onClick(()=>{const picker=new VaultFolderPicker(this.plugin,this.destination,async path=>{this.guard();await freshEmpty(this.app,path);},path=>{this.destination=path;this.review=null;this.status='';this.render();},()=>this.guard());picker.open();}));
      body.createEl('p',{cls:'cfs-field-hint',text:t('Example: Work/Confluence documents · inside this vault. A missing folder is created when downloading.')});
      body.createEl('p',{cls:'cfs-field-hint',text:t('Choose an empty folder, or create a subfolder inside an existing folder. Hidden files also count as content.')});
    }else body.createEl('p',{text:t('New PC folder: {path}',{path:intent?.destination??this.destination})});
    if(this.review?.sameSource){
      body.createEl("p",{text:t("This is the current connection folder. Use Check changes to restore missing documents here.")});
      new Setting(body).addButton(button=>button.setButtonText(t("Check changes in current folder")).setDisabled(this.busy).onClick(()=>{try{this.guard();if(!freshSameSourceDestination(this.plugin,this.destination)||this.review.context!==connectionContext(this.plugin))throw new SyncError(CONNECTION_STALE);this.close();void openSyncChanges(this.plugin);}catch(error){this.status=localizedError(error,this.plugin.language);this.render();}}));
    }else if(this.review){
      body.createEl('p',{text:t('Download preview: {pages} documents, {folders} folders.',{pages:this.review.remote.pages.length,folders:this.review.remote.folders.length})});
      body.createEl('p',{text:t('Exclusions: {paths}',{paths:this.plugin.data.settings.excludedPaths||t('None')})});
      if(this.review.retained)new Setting(body).setName(t('Keep previous files and start a new download')).setDesc(t('The previous local download journals will be preserved in the connection recovery record.')).addToggle(toggle=>toggle.setValue(Boolean(this.acknowledged)).setDisabled(this.busy).onChange(value=>{this.acknowledged=value;this.render();}));
    }
    const help=body.createEl('details');help.createEl('summary',{text:t('About connection recovery records')});
    help.createEl('p',{cls:'cfs-field-hint',text:t('Connection recovery records preserve settings and links, rather than copies of previous document files. Automatic sync stays off; review working-folder sync after downloading.')});
    new Setting(footer).addButton(b=>b.setButtonText(t('Close')).onClick(()=>this.close()));
    if(!this.completed)new Setting(footer)
      .addButton(b=>b.setButtonText(t(intent?'Resume fresh download':'Preview download')).setDisabled(this.busy).onClick(()=>intent?this.download():this.load()))
      .addButton(b=>b.setButtonText(t('Download')).setCta().setDisabled(this.busy||Boolean(intent)||!this.review||this.review.sameSource||this.review.retained&&!this.acknowledged).onClick(()=>this.download()));
    if(intent)new Setting(footer).addButton(b=>b.setButtonText(t(intent.phase==='prepared'?'Cancel prepared download':'Keep downloaded files and finish')).setDisabled(this.busy).onClick(()=>this.finish()));
  }
  async run(task){
    if(this.busy)return;this.busy=true;this.status='';startReviewProgress(this);this.render();
    try{await task();}catch(error){this.status=localizedError(error,this.plugin.language);}finally{this.busy=false;stopReviewProgress(this);if(this.opened)this.render();}
  }
  options(){const tracker=this.scanProgress;return {check:()=>this.guard(),onHandoff:()=>{this.connectionContext=connectionContext(this.plugin);},onActivity:event=>{if(!this.opened||this.scanProgress!==tracker)return;tracker?.network(event);updateReviewProgress(this);},onProgress:event=>{if(!this.opened||this.scanProgress!==tracker)return;tracker?.report(event);updateReviewProgress(this);}};}
  async load(){this.review=null;await this.run(async()=>{this.guard();this.review=await this.plugin.previewFreshFolder(this.destination,this.options());this.status=this.review.sameSource?'':this.t('Ready to download. Previous files will be kept.');});}
  async download(){await this.run(async()=>{
    this.guard();const pending=Boolean(this.plugin.data.freshFolderImport);if(!pending&&(!this.review||this.review.sameSource))return;
    if(!pending&&!await this.plugin.confirm(this.t('Download to a new folder'),this.t('Download current Confluence documents and folders here. Previous files are kept and connection recovery records are saved automatically.'),this.t('Download')))return;
    this.guard();const result=await this.plugin.downloadFreshFolder(pending?null:this.review,this.acknowledged,this.options());
    this.completed=true;this.review=null;this.status=this.t('Download complete. Review working-folder sync before uploading.');
  });}
  async finish(){await this.run(async()=>{this.guard();await this.plugin.endFreshFolder();this.review=null;this.completed=true;this.status=this.t('Downloaded files kept. Working-folder sync and connection recovery are available.');});}
}
