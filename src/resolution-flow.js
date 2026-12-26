// Download summaries carry only a proof of the bytes that were reviewed.
function resolutionProof(row) {
  return digest(JSON.stringify([row.original,row.remote,row.inventory,row.imageRecords]));
}

function resolutionSnapshotItem(review) {
  const {id,path,version,category,entryHash,bodyHash,proof}=review;
  return {id,path,version,category,entryHash,bodyHash,proof};
}

async function preparePCResolutionUpload(app,{client,profile},item,check) {
  if (client.config.downloadOnly || !item.proof || !['Both','Kept'].includes(item.category))
    throw new SyncError(RESOLUTION_STALE);
  const review=await prepareReviewedResolution(app,client,profile,item,true);
  assertLocalPathWritersReady(profile);
  check();
  const plan=await authoritativeReview(app,client,profile,null,{notePath:item.path});
  const remote=plan.rows[0].remote;
  if (plan.target!==review.target || plan.sourceHash!==await digest(review.original) ||
      !editorMatches(app,review.path,review.original) || remote.id!==review.id ||
      remote.version!==review.version || remote.bodyHash!==review.bodyHash ||
      remote.mappingHash!==review.entryHash || !freshEqual(remote.inventory,review.inventory))
    throw new SyncError(RESOLUTION_STALE);
  return plan;
}

function resolutionItems(modal,category) {
  const rows=modal.plugin.data.settings.downloadOnly ?
    (modal.downloadRemaining??[]).map(row=>row.resolution) :
    modal.review ? filterSyncRows(modal.review,modal.query,modal.kindFilter).map(resolutionItem) : [];
  return rows.filter(item=>item && (!category || item.category===category));
}

function resolutionButton(parent,label,action) {
  const button=parent.createEl('button',{text:label,attr:{type:'button'}});
  button.addEventListener('click',action);
  return button;
}

// One queue is bound to the displayed results. Navigation never saves by itself.
// Recheck the whole list once on exit, even when a later comparison fails.
class ResolutionFlow {
  constructor(modal,item,box,status) {
    this.modal=modal;this.box=box;this.status=status;
    this.context=modal.connectionContext;
    this.items=resolutionItems(modal,item.category);
    this.completed=[];
  }
  check() {
    const {modal}=this;
    assertConnection(modal.plugin,this.context);
    modal.guard();
    if (modal.backgrounded || !modal.opened || !modal.contentEl.contains(this.box)) throw new SyncError(RESOLUTION_STALE);
  }
  neighbor(item,step) {
    const index=this.items.findIndex(entry=>entry.id===item.id);
    for(let i=index+step;i>=0 && i<this.items.length;i+=step)
      if(!this.completed.some(x=>x.item.id===this.items[i].id)) return this.items[i];
  }
  async useWholeNote(item,upload) {
    const {modal,context}=this,{plugin,t}=modal;
    if (modal.busy || !item.proof || upload && plugin.data.settings.downloadOnly) return;
    const check=()=>{
      this.check();
      if (upload && plugin.data.settings.downloadOnly) throw new SyncError(RESOLUTION_STALE);
    };
    const completed=[];
    let started=false,failure='';
    modal.busy=true;
    try {
      activateRemoteConnection(plugin,modal);check();
      this.status.textContent=t('Reading page content');
      const plan=upload ? await plugin.withConnection(session=>preparePCResolutionUpload(modal.app,session,item,check),
        {check,readOnly:true,ephemeralProfile:true}) : null;
      check();
      const title=t(upload?'Upload my PC version':'Take Confluence version');
      const summary=[item.path+' · Confluence v'+item.version,plan?.destination,
        t(upload?'Replace this page with the PC note? This saves a copy of the current Confluence body first. Other notes and folders stay unchanged.':
          'Replace this PC note with Confluence text? A restore copy will be saved first. Nothing is uploaded.'),
        plan?.assetCount?t('Related attachments may be uploaded ({count}). The backup covers the page body only.',{count:plan.assetCount}):'']
        .filter(Boolean).join('\n\n');
      if (!await plugin.confirm(title,summary,t(upload?'Back up and publish':'Back up and download'))) {
        this.status.textContent='';return;
      }
      check();started=true;
      this.status.textContent=t(upload?'Back up and publish':'Back up and download')+' · '+item.path;
      if (upload) {
        const result=await plugin.operation('Upload my PC version',({client,profile,save})=>
          publishAuthoritative(modal.app,client,profile,save,plan,[item.path],[],{check,
            beforeMutation:(kind,key)=>{
              check();
              if (kind!=='page' || key!=='file:'+item.path || profile.pages[key]?.id!==item.id)
                throw new SyncError(RESOLUTION_STALE);
            }}),{check});
        if (result.publicationError || result.published!==1) throw new Error(result.publicationError || AUTHORITY_PENDING);
        completed.push({item,published:true,remoteBackup:result.backupPaths[0]});
      } else {
        await plugin.operation('Resolve text conflict',session=>restoreReviewedResolutions(modal.app,session,[item],
          receipt=>plugin.recordBackup(receipt),check,completed,()=>{}),{check,readOnly:true});
      }
      this.status.textContent='';
    } catch (error) {
      failure=upload && error.template===AUTHORITY_STALE ?
        t('This note or its connection changed. Review the latest version before uploading again.') :
        localizedError(error,plugin.language);
      this.status.textContent=failure;
      if (error instanceof NewerResolutionVersion && (!started || plugin.data.settings.downloadOnly))
        resolutionButton(this.status,t('Compare latest version'),()=>this.open(item,undefined,true));
    } finally {
      modal.busy=false;
      if (completed.length || started && !plugin.data.settings.downloadOnly)
        await finishResolutionFlow(modal,context,completed,failure,failure?item.id:null);
    }
  }
  async open(item,side,refresh=false) {
    const {modal,context}=this,{plugin,t}=modal;
    if (modal.busy) return;
    modal.busy=true;
    let failure;
    try {
      activateRemoteConnection(plugin,modal);this.check();
      this.status.textContent=t('Reading page content');
      const review=await plugin.withConnection(({client,profile})=>
        prepareReviewedResolution(modal.app,client,profile,item,false,refresh),{check:()=>this.check(),readOnly:true,ephemeralProfile:true});
      this.check();
      const index=this.items.findIndex(entry=>entry.id===item.id);
      const previous=this.neighbor(item,-1),next=this.neighbor(item,1);
      const leave=(result,published)=>{
        const current=resolutionSnapshotItem(panel.review);
        if (index>=0) this.items[index]=current;
        if (result || published) this.completed.push({item:current,result,published});
        if (panel.advance && !published) {
          const target=this.neighbor(item,panel.advance);
          if (target) return this.open(target);
        }
        if (this.completed.length) return finishResolutionFlow(modal,context,this.completed);
      };
      const panel=new ConflictModal(plugin,review,{side:refresh?undefined:side,onSaved:leave,
        flow:{parent:modal,previous,next,index,total:this.items.length,onLeave:leave,precomputed:this.precomputed}});
      panel.lastComparison=modal.resolutionDrafts?.get(resolutionDraftKey(panel))?.lastComparison;
      panel.open();
      this.status.textContent='';
      // Warm just the next diff from an existing review. No speculative requests,
      // no writer lock, and reuse only when both freshly read bodies agree.
      this.precomputed=null;
      if (next && modal.review && !plugin.data.settings.downloadOnly) {
        const input=modal.review.rows.find(row=>row.id===next.id)?.incoming;
        if (input?.original && input.remote && input.original.length+input.remote.length<=MARKDOWN_MERGE_LIMITS.characters)
          setTimeout(()=>{
            if (!panel.opened || panel.busy) return;
            const local=input.original.slice(workingImportMarker(input.original).length);
            this.precomputed={local,remote:input.remote,model:markdownMergeModel(local,input.remote)};
          },0);
      }
    } catch (error) {
      failure=localizedError(error,plugin.language);
      this.status.textContent=failure;
      if (error instanceof NewerResolutionVersion && !this.completed.length && modal.opened)
        resolutionButton(this.status,t('Compare latest version'),()=>this.open(item,undefined,true));
    } finally { modal.busy=false; }
    if (failure && this.completed.length) return finishResolutionFlow(modal,context,this.completed,failure);
  }
}

function renderBatchEntry(modal,host,category) {
  const items=resolutionItems(modal,category).filter(item=>item.proof);
  if (items.length<2) return;
  const button=resolutionButton(host,modal.t('Restore several from Confluence'),()=>{
    if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
    new ResolutionBatchModal(modal,items).open();
  });
  button.disabled=Boolean(modal.busy);
}

// Use one connection for the approved list. Do not reuse review reads across
// writes. One stale or uncertain item stops the list and preserves prior saves.
async function restoreReviewedResolutions(app,{client,profile,save},items,record,check,completed,progress) {
  if (!items.length || items.some(item=>!item.proof || !['Both','Kept'].includes(item.category)) ||
      new Set(items.map(item=>item.id)).size!==items.length ||
      new Set(items.map(item=>syncPathFold(item.path))).size!==items.length) throw new SyncError(RESOLUTION_STALE);
  await assertSyncIndexReady(app,client.config,check);
  for (const item of items) {
    check();
    progress(item);
    const review=await prepareReviewedResolution(app,client,profile,item,true);
    check();
    const result=await resolveConflict(app,client,profile,save,review,review.remote,record,{contentBackup:true},
      async after=>{if(!after) {check();return check;}});
    completed.push({item,result});
  }
}

class ResolutionBatchModal extends ConnectionScopedModal {
  constructor(parent,items) {
    super(parent.plugin);
    this.parent=parent;this.items=items;this.t=parent.t;
    this.source=this.plugin.data.settings.downloadOnly ? this.plugin.downloadReport : parent.review;
  }
  onOpen() {
    this.opened=true;
    const {contentEl:host,t,items}=this;
    host.createEl('h2',{text:t('Restore several from Confluence')});
    host.createEl('p',{text:t('Only checked PC notes will be replaced. Each note gets a restore copy. Nothing is uploaded.')});
    const all=resolutionButton(host,t('Select all listed notes'),()=>{
      const select=checks.some(input=>!input.checked);
      for (const input of checks) input.checked=select;
      update();
    });
    const list=host.createDiv({cls:'cfs-resolution-list'});
    const checks=items.map(item=>{
      const row=list.createEl('label');
      const input=row.createEl('input',{attr:{type:'checkbox'}});
      row.createSpan({text:item.path+' · '+t(item.category==='Both'?'Both edited':'PC edits kept')+' · v'+item.version});
      input.addEventListener('change',()=>update());
      return input;
    });
    this.status=host.createDiv({attr:{role:'status'}});
    const bar=host.createDiv({cls:'cfs-resolution-buttons'});
    this.cancel=resolutionButton(bar,t('Cancel'),()=>{if(this.busy)this.cancelled=true;else this.close();});
    const apply=resolutionButton(bar,'',()=>this.apply(items.filter((_,i)=>checks[i].checked)));
    apply.addClass('mod-cta');
    this.controls=[all,...checks,apply];
    const update=()=>{
      const count=checks.filter(input=>input.checked).length;
      all.textContent=t(count===items.length?'Clear all selections':'Select all listed notes');
      apply.textContent=t('Back up and restore {count} notes',{count});
      apply.disabled=!count;
    };
    this.update=update;update();
  }
  onClose() { this.opened=false;this.cancelled=true;this.contentEl.empty(); }
  async apply(items) {
    if (!this.opened || this.busy || !items.length || this.parent.busy) return;
    const {parent,plugin,t}=this, completed=[];
    const check=()=>{
      this.checkConnection();parent.guard();
      if (!this.opened || this.cancelled || (plugin.data.settings.downloadOnly?plugin.downloadReport:parent.review)!==this.source)
        throw new SyncError(RESOLUTION_STALE);
    };
    this.busy=true;parent.busy=true;
    for(const node of this.controls) node.disabled=true;
    let started=false,error='';
    try {
      activateRemoteConnection(plugin,parent);check();
      if (!await plugin.confirm(t('Restore several from Confluence'),
        [t('Only checked PC notes will be replaced. Each note gets a restore copy. Nothing is uploaded.'),
          ...items.map(item=>item.path+' · v'+item.version)].join('\n'),t('Back up and restore {count} notes',{count:items.length}))) return;
      check();started=true;
      await plugin.operation('Resolve text conflict',session=>restoreReviewedResolutions(this.app,session,items,
        receipt=>plugin.recordBackup(receipt),check,completed,item=>{
          this.status.textContent=(completed.length+1)+' / '+items.length+' · '+item.path;
        }),{readOnly:true,check:()=>this.checkConnection()});
    } catch (e) {
      const reason=this.cancelled?t('Cancelled'):localizedError(e,plugin.language);
      error=t('Verified {done}/{total}. Recheck the rest, starting with {path}.',{done:completed.length,total:items.length,path:items[completed.length]?.path??''})+' '+reason;
      this.status.textContent=error;
    } finally {
      this.busy=false;parent.busy=false;
      if (started) {
        if (this.opened) this.close();
        await finishResolutionFlow(parent,this.connectionContext,completed,error);
      } else if (this.opened) {
        for(const node of this.controls) node.disabled=false;
        this.update();
      }
    }
  }
}

// Render only text and known Markdown elements. Links, HTML, embeds and
// diagrams cannot load resources or execute while previewing an unsaved note.
function previewResolution(host,text,t) {
  host.empty();
  if (text.length>MARKDOWN_MERGE_LIMITS.characters) {
    host.createEl('p',{text:t('Use the editor to review this large draft.')});return;
  }
  const safeTags=new Set('p h1 h2 h3 h4 h5 h6 strong em s ul ol li blockquote table thead tr th tbody td'.split(' '));
  const stack=[host];
  const walk=tokens=>{
    for(const token of tokens) {
      const parent=stack.at(-1);
      if(token.type==='inline') walk(token.children??[]);
      else if(token.type==='hardbreak' || token.type==='softbreak') parent.createEl('br');
      else if(token.type==='cfs_reference') parent.createSpan({text:token.meta.label,attr:{title:token.meta.target}});
      else if(token.type==='image') parent.createSpan({text:'['+(token.content||t('Image'))+']'});
      else if(token.type==='hr') parent.createEl('hr');
      else if(token.type==='code_inline') parent.createEl('code',{text:token.content});
      else if(token.type==='code_block'||token.type==='fence') parent.createEl('pre',{text:token.content});
      else if(token.nesting===1) stack.push(parent.createEl(safeTags.has(token.tag)?token.tag:'span'));
      else if(token.nesting===-1 && stack.length>1) stack.pop();
      else if(token.content) parent.appendChild(host.ownerDocument.createTextNode(token.content));
    }
  };
  try {walk(markdownParser.parse(text,{}));}
  catch {host.empty();host.createEl('pre',{text});}
}

function resolutionDraftKey(panel) {
  const {id,path,entryHash,bodyHash,version,proof}=panel.review;
  return JSON.stringify([panel.connectionContext,id,path,entryHash,bodyHash,version,proof,panel.threeWay]);
}

function rememberResolutionDraft(panel) {
  const parent=panel.flow?.parent;
  if (!parent || !parent.opened || parent.connectionContext!==panel.connectionContext) return;
  const drafts=parent.resolutionDrafts??=new Map();
  const key=resolutionDraftKey(panel);
  if (panel.savedResult) { drafts.delete(key);return; }
  if (panel.modified || panel.lastComparison) {
    const state=panel.modified ? panel.draftSnapshot() : drafts.get(key)?.state;
    drafts.delete(key);
    drafts.set(key,{state,lastComparison:panel.lastComparison});
    while(drafts.size>20) drafts.delete(drafts.keys().next().value);
  }
}

function renderResolutionUndo(modal,host) {
  const receipt=modal.resolutionReceipts;
  if (!receipt || modal.busy || receipt.context!==connectionContext(modal.plugin)) return;
  if (receipt.remoteBackup) {
    const {path,version}=receipt.remoteBackup;
    const box=host.createEl('details',{cls:'cfs-resolution-undo cfs-remote-backup'});
    box.createEl('summary',{text:modal.t('Confluence v{version} body backup location',{version})});
    box.createEl('code',{text:path});
  }
  const items=receipt.items.filter(result=>connectionBackups(modal.plugin,result.path)
    .some(entry=>entry.backup===result.backup && entry.afterHash===result.afterHash && entry.backupHash!==entry.afterHash));
  if (!items.length) return;
  const box=host.createEl('details',{cls:'cfs-resolution-undo'});
  box.createEl('summary',{text:modal.t('Review or undo saved changes ({count})',{count:items.length})});
  const list=box.createDiv({cls:'cfs-resolution-list'});
  for(const item of items) {
    resolutionButton(list,item.path,()=>{
      if (modal.busy || !modal.opened || modal.connectionContext!==receipt.context) return;
      const backup=connectionBackups(modal.plugin,item.path).find(entry=>entry.backup===item.backup && entry.afterHash===item.afterHash);
      if (!backup) return;
      const history=new HistoryModal(modal.plugin,item.path,()=>{
        modal.resolutionReceipts=null;
        modal.plugin.downloadReport=null;modal.downloadRemaining=[];
        modal.invalidateReview('Backup restored locally. Check changes again.');
      });
      history.open();
      void history.restore(backup);
    });
  }
}
