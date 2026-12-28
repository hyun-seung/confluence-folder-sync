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
  teamCheckPaths(client.config,profile,[item.path]);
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
  async useWholeNote(item,upload,stash=false) {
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
      const title=t(stash?'Stash and pull':upload?'Upload my PC version':item.rollback?'Revert to Confluence version':'Take Confluence version');
      const summary=[item.path+' · Confluence v'+item.version,plan?.destination,
        stash?t('Save my edits in Stashes before pulling. Reapply from history after review.'):null,
        t(upload?'Replace this page with the PC note? This saves a copy of the current Confluence body first. Other notes and folders stay unchanged.':
          'Replace this PC note with Confluence text? Nothing is uploaded.'),
        plan?.assetCount?t('Related attachments may be uploaded ({count}). The backup covers the page body only.',{count:plan.assetCount}):'']
        .filter(Boolean).join('\n\n');
      const policy=upload || stash ?
        (await plugin.confirm(title,summary,t(upload?'Back up and publish':'Back up and download'))?contentBackupPolicy():null) :
        await confirmConflictDownload(modal,title,summary,'Back up and download',1);
      if (!policy) {
        this.status.textContent='';return;
      }
      check();started=true;
      this.status.textContent=t(upload?'Back up and publish':policy.contentBackup?'Back up and download':'Replace without backup ({count})',{count:1})+' · '+item.path;
      if (upload) {
        completed.push(await plugin.operation('Upload my PC version',session=>
          publishPCResolution(modal.app,session,item,plan,check),{check}));
      } else {
        await plugin.operation('Resolve text conflict',session=>restoreReviewedResolutions(modal.app,session,[item],
          receipt=>plugin.recordBackup(receipt),check,completed,()=>{},stash,policy),{check,readOnly:true});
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
        await finishResolutionFlow(modal,context,completed,failure,failure?item.id:null,true);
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
  if(!modal.plugin.data.settings.downloadOnly){
    const all=resolutionItems(modal).filter(item=>item.proof);
    if(all.length>1) resolutionButton(host,modal.t('Resolve together'),()=>{
      if(!modal.busy && modal.opened && modal.contentEl.contains(host)) new MixedResolutionModal(modal,all).open();
    }).disabled=Boolean(modal.busy);
  }
  if (items.length<2) return;
  const show=(label,choices,upload)=>{
    const button=resolutionButton(host,modal.t(label),()=>{
      if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
      new ResolutionBatchModal(modal,choices,upload).open();
    });
    button.disabled=Boolean(modal.busy);
  };
  show('Restore several from Confluence',items,false);
  if (!modal.plugin.data.settings.downloadOnly && !usesCurrentFolderTitles(activePathProfile(modal.plugin))) {
    const config={...modal.plugin.data.settings,folderRules:readTeamRules(modal.plugin)};
    const allowed=items.filter(item=>!teamRestricted(config,item.path,'pull'));
    if (allowed.length>=2) show(TEAM_PUSH_MULTIPLE,allowed,true);
  }
}

// Use one connection for the approved list. Do not reuse review reads across
// writes. One stale or uncertain item stops the list and preserves prior saves.
async function restoreReviewedResolutions(app,{client,profile,save},items,record,check,completed,progress,stash=false,options={}) {
  const policy=contentBackupPolicy(stash?{}:options);
  if (!items.length || items.some(item=>!item.proof || !['Both','Kept'].includes(item.category)) ||
      new Set(items.map(item=>item.id)).size!==items.length ||
      new Set(items.map(item=>syncPathFold(item.path))).size!==items.length) throw new SyncError(RESOLUTION_STALE);
  await assertSyncIndexReady(app,client.config,check);
  for (const item of items) {
    check();
    progress(item);
    const review=await prepareReviewedResolution(app,client,profile,item,!stash);
    check();
    const result=await resolveConflict(app,client,profile,save,review,review.remote,stash?receipt=>recordTeamStash(app,review,receipt,record,check):record,policy,
      async after=>{if(!after) {check();return check;}});
    completed.push({item,result});
  }
}

async function publishPCResolution(app,{client,profile,save},item,plan,check) {
  check();
  if (client.config.downloadOnly || plan.notePath!==item.path) throw new SyncError(RESOLUTION_STALE);
  teamCheckPaths(client.config,profile,[item.path]);
  const result=await publishAuthoritative(app,client,profile,save,plan,[item.path],[],{check,
    beforeMutation:(kind,key)=>{
      check();
      if (kind!=='page' || key!=='file:'+item.path || profile.pages[key]?.id!==item.id)
        throw new SyncError(RESOLUTION_STALE);
    }});
  if (result.publicationError || result.published!==1) throw new Error(result.publicationError || AUTHORITY_PENDING);
  return {item,published:true,remoteBackup:result.backupPaths[0]};
}

const TEAM_PUSH_MULTIPLE='Publish several PC versions';
const TEAM_PUSH_WARNING='Replace the listed Confluence versions with PC text. Earlier team edits leave the current pages. Each page body is backed up. Attachments require individual review.';
const TEAM_PUSH_BUTTON='Back up and publish {count} notes';
const TEAM_PULL_WARNING='Only checked PC notes will be replaced. Nothing is uploaded.';
const TEAM_PULL_BUTTON='Back up and restore {count} notes';

class ResolutionBatchModal extends ConnectionScopedModal {
  constructor(parent,items,upload=false,preselected=false) {
    super(parent.plugin);
    this.parent=parent;this.items=items;this.t=parent.t;
    this.upload=upload;
    this.preselected=preselected;
    this.heading=upload?TEAM_PUSH_MULTIPLE:'Restore several from Confluence';
    this.warning=upload?TEAM_PUSH_WARNING:TEAM_PULL_WARNING;
    this.submit=upload?TEAM_PUSH_BUTTON:'Review choices ({count})';
    this.source=this.plugin.data.settings.downloadOnly ? this.plugin.downloadReport : parent.review;
  }
  onOpen() {
    this.opened=true;
    const {contentEl:host,t,items}=this;
    host.createEl('h2',{text:t(this.heading)});
    host.createEl('p',{text:t(this.warning)});
    const filters=host.createDiv({cls:'cfs-resolution-buttons cfs-restore-filters'});
    const hint=t('Search by path, page ID or version');
    const search=filters.createEl('input',{attr:{type:'search',placeholder:hint,'aria-label':hint}});
    const filter=filters.createEl('select',{attr:{'aria-label':t(this.upload?TEAM_PUSH_MULTIPLE:'Filter notes to restore')}});
    const categories=new Set(items.map(item=>item.category));
    for (const [value,label] of [['all','All notes'],['Both','Both edited'],['Kept','PC edits kept'],['selected','Selected notes']]) {
      if (value==='all' || value==='selected' || categories.has(value))
        filter.createEl('option',{text:t(label)}).value=value;
    }
    const summary=host.createDiv({attr:{role:'status'}});
    const actions=host.createDiv({cls:'cfs-resolution-buttons'});
    const all=resolutionButton(actions,'',()=>{
      const visible=checks.filter(input=>!input.parentElement.hidden);
      const select=visible.some(input=>!input.checked);
      for (const input of visible) input.checked=select;
      update();
    });
    const clear=resolutionButton(actions,t('Clear all selections'),()=>{
      for (const input of checks) input.checked=false;
      filter.value='all';update();
    });
    const list=host.createDiv({cls:'cfs-resolution-list'});
    const paths=items.map(item=>syncPathFold(item.path));
    const checks=items.map(item=>{
      const row=list.createEl('label');
      const input=row.createEl('input',{attr:{type:'checkbox'}});
      row.createSpan({text:item.path+' · '+t(item.category==='Both'?'Both edited':'PC edits kept')+' · v'+item.version});
      input.checked=this.preselected;
      input.addEventListener('change',()=>update());
      return input;
    });
    this.status=host.createDiv({attr:{role:'status'}});
    const bar=host.createDiv({cls:'cfs-resolution-buttons'});
    this.cancel=resolutionButton(bar,t('Cancel'),()=>{if(this.busy)this.cancelled=true;else this.close();});
    const apply=resolutionButton(bar,'',()=>{
      if (checks.some(input=>input.checked && input.parentElement.hidden)) {
        search.value='';filter.value='selected';update();list.scrollTop=0;
        return;
      }
      return this.apply(items.filter((_,i)=>checks[i].checked));
    });
    apply.addClass('mod-cta');
    this.controls=[search,filter,all,clear,...checks,apply];
    const update=()=>{
      const query=syncPathFold(search.value.trim().replaceAll('\\','/'));
      let shown=0,count=0,hidden=0;
      checks.forEach((input,i)=>{
        const item=items[i];
        const match=filter.value==='all' || filter.value===item.category || (filter.value==='selected' && input.checked);
        const visible=match && (paths[i].includes(query) || query===String(item.id) || query==='v'+item.version);
        input.parentElement.hidden=!visible;
        if (visible) shown++;
        if (input.checked) {count++;if (!visible) hidden++;}
      });
      summary.textContent=t('Showing {shown}/{total} · Selected {count} · Hidden selections {hidden}',{shown,total:items.length,count,hidden});
      const full=shown===items.length;
      all.textContent=t(shown && shown===count-hidden?(full?'Clear all selections':'Deselect results'):
        (full?'Select all listed notes':'Select results ({count})'),{count:shown});
      all.disabled=!shown;
      clear.hidden=!hidden;
      apply.textContent=t(hidden?'Review all selected notes ({count})':this.submit,{count});
      apply.disabled=!count;
    };
    search.addEventListener('input',update);
    filter.addEventListener('change',update);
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
    let started=false,error='',preparing=0;
    try {
      activateRemoteConnection(plugin,parent);check();
      if (new Set(items.map(item=>item.id)).size!==items.length ||
          new Set(items.map(item=>syncPathFold(item.path))).size!==items.length ||
          items.some(item=>!this.items.includes(item))) throw new SyncError(RESOLUTION_STALE);
      const progress=(item,i)=>{this.status.textContent=(i+1)+' / '+items.length+' · '+item.path;};
      const plans=[];
      if (this.upload) {
        if (plugin.data.settings.downloadOnly) throw new SyncError(RESOLUTION_STALE);
        await plugin.withConnection(async session=>{
          for(const item of items) {
            check();preparing=plans.length;progress(item,preparing);
            const plan=await preparePCResolutionUpload(this.app,session,item,check);
            if (plan.assetCount || plans.length && plan.target!==plans[0].target)
              throw new SyncError('This note needs a full review. Check its links, attachments and location before uploading.');
            plans.push(plan);
          }
        },{check,readOnly:true,ephemeralProfile:true});
        check();
      }
      const summary=[t(this.warning),...(plans.length?[plans[0].destination]:[]),
        ...items.map(item=>item.path+' · v'+item.version)].join('\n');
      const policy=this.upload ? await plugin.confirm(t(this.heading),summary,t(this.submit,{count:items.length})) :
        await confirmConflictDownload(parent,t(this.heading),summary,TEAM_PULL_BUTTON,items.length);
      if (!policy) return;
      check();started=true;
      if (this.upload) {
        for (const [i,item] of items.entries()) {
          check();progress(item,i);
          completed.push(await plugin.operation('Upload my PC version',session=>
            publishPCResolution(this.app,session,item,plans[i],check),{check}));
        }
      } else await plugin.operation('Resolve text conflict',session=>restoreReviewedResolutions(this.app,session,items,
        receipt=>plugin.recordBackup(receipt),check,completed,item=>progress(item,completed.length),false,policy),{readOnly:true,check:()=>this.checkConnection()});
    } catch (e) {
      const reason=this.cancelled?t('Cancelled'):localizedError(e,plugin.language);
      error=t('Verified {done}/{total}. Recheck the rest, starting with {path}.',{done:completed.length,total:items.length,path:items[started?completed.length:preparing]?.path??''})+' '+reason;
      this.status.textContent=error;
    } finally {
      this.busy=false;parent.busy=false;
      if (started) {
        const recheckId=error && !this.cancelled?items[completed.length]?.id:null;
        if (this.opened) this.close();
        await finishResolutionFlow(parent,this.connectionContext,completed,error,recheckId);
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
  for (const {path,version} of receipt.remoteBackups??(receipt.remoteBackup?[receipt.remoteBackup]:[])) {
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

function mixedMergeText(review) {
  if (!review.verifiedModel || typeof review.draft!=='string' ||
      review.draft===review.original || review.draft===review.remote ||
      review.verifiedModel.segments.some(part=>part.source==='both')) return null;
  return review.draft;
}
const MIXED_DECISIONS={skip:'Skip for now',pull:'Take Confluence version',push:'Upload my PC version',merge:'Merge on this PC'};
class MixedResolutionModal extends ConnectionScopedModal {
  constructor(parent,items) {
    super(parent.plugin);
    this.parent=parent;this.items=items;this.source=parent.review;
    this.choices=new Map();this.drafts=new Map();
  }
  onOpen() {
    this.opened=true;
    const {parent,plugin,contentEl:host,items}=this,{t}=parent;
    const config={...plugin.data.settings,folderRules:readTeamRules(plugin)};
    const canPush=item=>!config.downloadOnly && !usesCurrentFolderTitles(activePathProfile(plugin)) && !teamRestricted(config,item.path,'pull');
    host.createEl('h2',{text:t('Resolve together')});
    host.createEl('p',{text:t('Pick a version for each note. Merges stay on this PC. Uploads always back up the Confluence text.')});
    const actions=host.createDiv({cls:'cfs-resolution-buttons'});
    const choose=(value,match)=>{
      if(this.busy)return;
      for(const item of items) if(match(item)) this.choices.set(item,value);
      draw();
    };
    resolutionButton(actions,t('Take Confluence version'),()=>choose('pull',()=>true));
    if(items.some(canPush))resolutionButton(actions,t('Upload my PC version'),()=>choose('push',canPush));
    resolutionButton(actions,t('Check for safe merges'),()=>this.run(true));
    resolutionButton(actions,t('Clear all selections'),()=>choose('skip',()=>true));
    const list=host.createDiv({cls:'cfs-resolution-list'});
    this.status=host.createDiv({attr:{role:'status'}});
    const bar=host.createDiv({cls:'cfs-resolution-buttons'});
    this.cancel=resolutionButton(bar,t('Cancel'),()=>{if(this.busy)this.cancelled=true;else this.close();});
    const apply=resolutionButton(bar,'',()=>this.run(false));
    apply.addClass('mod-cta');
    const summary=()=>{
      const count=items.filter(item=>this.choice(item)!=='skip').length;
      apply.disabled=this.busy||!count;
      apply.textContent=t('Review choices ({count})',{count});
    };
    const draw=this.draw=()=>{
      teamPagedList(list,items,t,(body,item)=>{
        const row=body.createDiv({cls:'cfs-team-decision'});
        row.createSpan({text:item.path+' · v'+item.version});
        const select=row.createEl('select',{attr:{'aria-label':item.path}});
        for(const [value,label] of Object.entries(MIXED_DECISIONS)){
          if(value==='push'&&!canPush(item) || value==='merge'&&!this.drafts.has(item))continue;
          select.createEl('option',{text:t(label)}).value=value;
        }
        select.value=this.choice(item);
        select.addEventListener('change',()=>{if(!this.busy){this.choices.set(item,select.value);summary();}});
        if(this.drafts.has(item)){
          const draft=body.createEl('details');
          draft.createEl('summary',{text:t('Combined draft')});
          draft.createEl('pre',{cls:'cfs-diff',text:this.drafts.get(item)});
        }
      });
      summary();
    };
    this.actions=actions;this.list=list;draw();
  }
  choice(item){return this.choices.get(item)??'skip';}
  onClose(){this.opened=false;this.cancelled=true;this.contentEl.empty();}
  async run(scan) {
    const {parent,plugin,items}=this,{t}=parent;
    if(!this.opened||this.busy||parent.busy)return;
    const check=()=>{
      this.checkConnection();parent.guard();
      if(this.cancelled||!this.opened||!parent.opened||parent.review!==this.source||
         plugin.data.settings.downloadOnly)throw new SyncError(RESOLUTION_STALE);
    };
    const selected=items.filter(item=>scan?item.category==='Both':this.choice(item)!=='skip');
    if(!selected.length)return;
    const plans=[],completed=[],held=[];
    this.busy=parent.busy=true;
    this.actions.inert=this.list.inert=true;
    let started=false,error='',current;
    try{
      activateRemoteConnection(plugin,parent);check();
      if(new Set(selected.map(item=>item.id)).size!==selected.length ||
         new Set(selected.map(item=>syncPathFold(item.path))).size!==selected.length)throw new SyncError(RESOLUTION_STALE);
      await plugin.withConnection(async session=>{
        for(const [i,item] of selected.entries()){
          check();current=item;
          this.status.textContent=(i+1)+' / '+selected.length+' · '+item.path;
          const mode=this.choice(item);
          try{
            if(!scan && mode==='push'){
              const plan=await preparePCResolutionUpload(this.app,session,item,check);
              if(plan.assetCount){held.push(item.path);continue;}
              plans.push({item,mode,plan});
            } else {
              const review=await prepareReviewedResolution(this.app,session.client,session.profile,item,!scan && mode!=='merge');
              if(scan){
                const draft=mixedMergeText(review);
                if(draft!==null){
                  this.drafts.set(item,draft);
                  if(mode==='skip')this.choices.set(item,'merge');
                }
              }else{
                if(mode==='merge' && mixedMergeText(review)!==this.drafts.get(item))throw new SyncError(RESOLUTION_STALE);
                plans.push({item,mode});
              }
            }
          }catch(e){if(e instanceof NewerResolutionVersion)held.push(item.path);else throw e;}
        }
      },{check,readOnly:true,ephemeralProfile:true});
      check();
      const skipped=held.length?t('Review individually')+'\n'+held.join('\n'):'';
      if(scan || !plans.length){
        this.status.textContent=[scan?t('Verified merge drafts ({count})',{count:this.drafts.size}):'',skipped].filter(Boolean).join(' · ');return;
      }
      const summary=[t('Pick a version for each note. Merges stay on this PC. Uploads always back up the Confluence text.'),
        plans.find(p=>p.plan)?.plan.destination,...plans.map(({item,mode})=>t(MIXED_DECISIONS[mode])+' · '+item.path+' · v'+item.version),skipped];
      const pulling=plans.filter(plan=>plan.mode!=='push').length;
      const message=summary.filter(Boolean).join('\n');
      const policy=pulling ? await confirmConflictDownload(parent,t('Resolve together'),message,'Apply changes',pulling,plans.length-pulling) :
        await plugin.confirm(t('Resolve together'),message,t('Apply changes'));
      if (!policy) return;
      check();started=true;
      for(const [i,{item,mode,plan}] of plans.entries()){
        check();current=item;
        this.status.textContent=(i+1)+' / '+plans.length+' · '+item.path;
        if(mode==='push')completed.push(await plugin.operation('Upload my PC version',
          session=>publishPCResolution(this.app,session,item,plan,check),{check}));
        else await plugin.operation('Resolve text conflict',async session=>{
          if(mode==='pull')return restoreReviewedResolutions(this.app,session,[item],receipt=>plugin.recordBackup(receipt),check,completed,()=>{},false,policy);
          if(mode!=='merge')throw new SyncError(RESOLUTION_STALE);
          const {client,profile,save}=session;
          await assertSyncIndexReady(this.app,client.config,check);
          const review=await prepareReviewedResolution(this.app,client,profile,item);
          const draft=mixedMergeText(review);
          if(draft===null || draft!==this.drafts.get(item))throw new SyncError(RESOLUTION_STALE);
          check();
          const result=await resolveConflict(this.app,client,profile,save,review,draft,
            receipt=>plugin.recordBackup(receipt),policy,async after=>{if(!after){check();return check;}});
          completed.push({item,result});
        },{readOnly:true,check});
      }
      error=skipped;
    }catch(e){
      error=[current?.path,localizedError(e,plugin.language)].filter(Boolean).join(' · ');
      this.status.textContent=error;
    }finally{
      this.busy=parent.busy=false;
      if(started){
        if(this.opened)this.close();
        await finishResolutionFlow(parent,this.connectionContext,completed,error,completed.length<plans.length?current?.id:null);
      }else if(this.opened){
        this.cancelled=false;
        this.actions.inert=this.list.inert=false;this.draw();
      }
    }
  }
}
