// Collaboration uses the current review, not a second set of write permissions.
function teamInPath(row,path) {
  return [row.path,row.incoming?.proposedPath,row.outgoing?.renamedFrom,row.recovery?.from,row.recovery?.to]
    .some(p=>typeof p==='string' && pathIn(syncPathFold(p),syncPathFold(path)));
}
function teamAuthor(version) {
  const name=version?.author?.displayName ?? version?.by?.displayName;
  return typeof name==='string' ? name.trim().slice(0,120) : '';
}

function teamPlan(modal) {
  const review=modal.review;
  const filtered=modal.selected.size ? null : filterSyncRows(review,modal.query,modal.kindFilter);
  const scope=modal.selected.size ? review.rows.filter(row=>modal.selected.has(row.key)) : filtered;
  const wanted=new Set(scope);
  const moves=routineRemoteLocationRows(review,row=>wanted.has(row));
  const incoming=scope.filter(row=>row.group==='Incoming');
  const outgoing=scope.filter(row=>row.group==='Outgoing' && modal.eligible(row) &&
    (modal.selected.size || !row.outgoing?.diagramReview));
  const included=new Set([...moves,...incoming,...outgoing]);
  const held=scope.filter(row=>!included.has(row) && row.group!=='Unchanged');
  return {moves,incoming,outgoing,held};
}

// Each phase gets its own ordinary, cancellable confirmation. Never follow a
// changed key, resume an approval or replay a failed write across phases.
async function runTeamPlan(modal,original,plan) {
  if (!modal.opened || modal.busy || modal.review!==original || modal.teamRunning) return;
  const context=modal.connectionContext;
  const {moves,incoming,outgoing}=plan;
  const guard=()=>{
    assertConnection(modal.plugin,context);
    if (modal.plugin.data.settings.downloadOnly || original.mode==='incoming' || original.reviewPath || original.accessSkipped) throw new SyncError(RESOLUTION_STALE);
    if (!modal.opened || modal.busy || modal.cancelled || !modal.review ||
        modal.connectionContext!==context) throw new SyncError(RESOLUTION_STALE);
  };
  const messages=[],held=new Set();
  const select=(rows)=>{
    guard();
    const saved=remainingSelections(original,new Set(rows.map(row=>row.key)),null);
    const keys=verifiedSelections(saved,modal.review);
    if (keys.length!==rows.length) {
      const valid=new Set(keys);
      for (const row of rows) if (!valid.has(row.key)) held.add(row.key);
      if (!keys.length) throw new SyncError('Some planned items changed. Earlier steps are kept. Review the remaining items.');
    }
    modal.selected=new Set(keys);
    modal.planHeld=held.size;
    return rows.filter(row=>modal.selected.has(row.key));
  };
  modal.teamRunning=true;
  let storageKey,tokens;
  const checkpoint=rows=>{
    if (!storageKey || context!==connectionContext(modal.plugin)) return;
    try {
      const values=rows.map(row=>tokens.get(row.key)).filter(Boolean);
      modal.plugin.app.saveLocalStorage(storageKey,values.length?values:null);
    } catch { /* Never fail a transfer on an optional hint. */ }
  };
  try {
    guard();
    if (modal.plugin.app?.saveLocalStorage && incoming.length+outgoing.length<=10000 && (incoming.length || outgoing.length)) {
      const rows=[...incoming,...outgoing];
      tokens=new Map(await teamSetTokens(original,rows));
      storageKey=await teamSetKey(modal.plugin)+':remaining';
      guard();
      if(modal.review!==original) throw new SyncError(RESOLUTION_STALE);
      checkpoint(rows);
    }
    if (moves.length) {
      const result=await applySyncRecoveryFromModal(modal,false,{routineKeys:moves.map(row=>row.recovery.key)});
      if (!result?.verified) return;
      messages.push(modal.t('Locations updated ({count})',{count:result.updated??moves.length}));
    }
    if (incoming.length) {
      const ready=select([...incoming,...outgoing]).filter(row=>row.group==='Incoming');
      if (ready.length && !await modal.applyDirection('Incoming')) return;
      checkpoint(outgoing);
      if (ready.length && outgoing.length) messages.push(modal.t('Imported {count} items',{count:ready.length}));
    }
    if (outgoing.length) {
      const eligible=outgoing.filter(row=>!held.has(row.key));
      if (eligible.length) {
        select(eligible);
        if (!await modal.applyDirection('Outgoing')) return;
      }
    }
    checkpoint([]);
    if (modal.review) {
      const counts=syncSummaryCounts(modal.review);
      modal.status=modal.t('Rechecked · Pull {in} · Push {out} · Locations {moves} · Review {review}',
        {in:counts.Incoming,out:counts.Outgoing,moves:counts.Recovery,review:counts.Conflict})+' · '+(modal.status||'');
    }
  } catch (error) {
    if (context===connectionContext(modal.plugin))
      modal.status=[modal.status,localizedError(error,modal.plugin.language)].filter(Boolean).join(' · ');
  } finally {
    modal.teamRunning=false;modal.planHeld=0;
    if (held.size) messages.push(modal.t('Changed since review · {count} held for recheck',{count:held.size}));
    if (context===connectionContext(modal.plugin) && modal.opened && !modal.busy) {
      modal.status=[...messages,modal.status].filter(Boolean).join(' · ');
      modal.render();
    }
  }
}

class TeamPlanModal extends ConnectionScopedModal {
  constructor(parent) {
    super(parent.plugin);this.parent=parent;this.review=parent.review;
  }
  onOpen() {
    const {parent,contentEl:host,review}=this,{t}=parent;
    const plan=teamPlan(parent);
    host.createEl('h2',{text:t('Sync plan')});
    host.createEl('p',{text:t(parent.selected.size?'Only checked items across all pages.':'All matching changes across tabs and pages.')});
    host.createEl('p',{cls:'cfs-field-hint',text:t('Confirm each step separately. Changed items are held for review. Completed steps are kept.')});
    if (plan.held.some(row=>row.outgoing?.diagramReview))
      host.createEl('p',{cls:'cfs-field-hint',text:t('Notes with unchanged Markdown and different diagram output are held. Select them explicitly to upload.')});
    for (const [name,rows] of [['1 · Follow team moves',plan.moves],['2 · Pull to this PC',plan.incoming],
        ['3 · Push to Confluence',plan.outgoing],['Held for review',plan.held]]) {
      const group=host.createEl('details',{cls:'cfs-team-step'});
      group.createEl('summary',{text:t(name)+' ('+rows.length+')'});
      const list=group.createDiv({cls:'cfs-resolution-list'});
      teamPagedList(list,rows,t,(list,row)=>{
        const from=row.recovery?.from??row.outgoing?.renamedFrom;
        const to=changePath(row);
        list.createDiv({text:(from && from!==to?from+' → ':'')+to+' · '+t(changeKind(row)[1])});
      });
      group.open=!!rows.length && rows.length<=6;
    }
    const bar=host.createDiv({cls:'cfs-resolution-buttons'});
    resolutionButton(bar,t('Cancel'),()=>this.close());
    if (plan.held.length) resolutionButton(bar,t('Held for review'),()=>{
      this.close();
      if (parent.review===review && !parent.busy) {
        parent.query=parent.kindFilter='';parent.searchInput?.setValue('');
        parent.restoreInspection=plan.held[0].key;parent.showGroup(syncDisplayGroup(plan.held[0]));
      }
    });
    const run=resolutionButton(bar,t('Start step-by-step sync'),()=>{
      if (!parent.opened || parent.busy || parent.review!==review || this.connectionContext!==connectionContext(parent.plugin)) return;
      const fresh=teamPlan(parent);
      if (['moves','incoming','outgoing','held'].some(key=>fresh[key].length!==plan[key].length || fresh[key].some((row,i)=>row!==plan[key][i]))) {
        run.disabled=true;host.createEl('p',{text:t(RESOLUTION_STALE),attr:{role:'alert'}});return;
      }
      this.close();void runTeamPlan(parent,review,plan);
    });
    run.disabled=!(plan.moves.length+plan.incoming.length+plan.outgoing.length);
    run.addClass('mod-cta');
  }
  onClose(){this.contentEl.empty();}
}

function renderTeamTools(modal,host) {
  const {plugin,t,review}=modal;
  const bar=host.createDiv({cls:'cfs-team-tools'});
  if (review.accessSkipped) {
    bar.createSpan({cls:'cfs-access-scope',text:t('Partial check · {count} previously unchanged notes skipped',{count:review.accessSkipped.size})});
    syncTool(modal,bar,'Check entire folder','refresh-cw',()=>modal.recheck(false,modal.incomingOnly));
    return;
  }
  if (review.reviewPath) {
    bar.createSpan({text:t('Scoped review')+' · '+review.reviewPath});
    if (review.rows.some(row=>row.group==='Recovery'))
      bar.createSpan({text:t('For moves or link updates outside this path, choose Check entire folder.')});
    syncTool(modal,bar,'Check entire folder','refresh-cw',()=>{
      modal.query=modal.kindFilter='';return modal.load(false);
    });
  } else if (!plugin.data.settings.downloadOnly && review.mode!=='incoming') {
    const button=syncTool(modal,bar,'Sync plan','arrow-right-left',()=>new TeamPlanModal(modal).open());
    button.disabled=Boolean(modal.busy||modal.teamRunning);
  }
  syncTool(modal,bar,'Team updates','users',()=>new TeamUpdatesModal(modal).open());
  if (plugin.app.loadLocalStorage && plugin.app.saveLocalStorage)
    syncTool(modal,bar,'Work sets','layers',()=>new TeamSetsModal(modal).open());
  if (review.rows.some(row=>row.group==='Conflict' || row.group==='Recovery'))
    syncTool(modal,bar,'Diagnostics','list-checks',()=>new TeamDiagnosticsModal(modal).open());
  if (teamStructureRows(review).length)
    syncTool(modal,bar,'Moves and connections','folder-sync',()=>new TeamStructureModal(modal).open());
  const counts=syncDisplayCounts(review.rows);
  if (counts.Both) syncTool(modal,bar,'Both edited','git-merge',()=>modal.showGroup('Both'),t('Both edited ({count})',{count:counts.Both}));
}

class TeamUpdatesModal extends ConnectionScopedModal {
  constructor(parent) {super(parent.plugin);this.parent=parent;}
  onOpen() {
    const {parent,contentEl:host}=this,{review,t}=parent;
    host.createEl('h2',{text:t('Team updates')});
    host.createEl('p',{cls:'cfs-field-hint',text:t('Changes since your last sync. Author and time appear when supplied by Confluence.')});
    const list=review.rows.filter(row=>['Incoming','Recovery','Both'].includes(syncDisplayGroup(row)) && row.recovery?.mode!=='local-move')
      .map(row=>({row,info:incomingVersionInfo.get(row.incoming)}))
      .sort((a,b)=>(b.info?.timestamp||0)-(a.info?.timestamp||0));
    if (!list.length) {host.createEl('p',{text:t('No team updates in this review.')});return;}
    const hint=t('Search by author, date or path');
    const search=host.createEl('input',{cls:'cfs-team-search',attr:{type:'search',placeholder:hint,'aria-label':hint}});
    const body=host.createDiv({cls:'cfs-resolution-list'});
    this.review=review;
    const menu=host.createDiv({cls:'cfs-resolution-buttons'});
    host.insertBefore(menu,body);
    const group=menu.createEl('select',{attr:{'aria-label':t('Group by')}});
    for (const [value,label] of [['day','Date'],['author','Editor'],['kind','Change type'],['unread','Unread only']])
      group.createEl('option',{text:t(label)}).value=value;
    const entries=list.map(({row,info})=>{
      const kind=t(changeKind(row)[1]);
      const title=[changePath(row),kind,info?.author,info?.updatedAt,row.incoming?.version?'v'+row.incoming.version:''].filter(Boolean).join(' · ');
      return {row,title,text:syncPathFold(title),kind,author:info?.author,day:info?.timestamp?new Date(info.timestamp).toLocaleDateString():''};
    });
    const seen=new Set();
    let key;
    const draw=()=>{
      const query=syncPathFold(search.value.trim());
      const mode=group.value;
      const filtered=entries.filter(e=>e.text.includes(query) && (mode!=='unread'||!seen.has(e.token)));
      if(mode==='author'||mode==='kind') filtered.sort((a,b)=>(a[mode]||'').localeCompare(b[mode]||''));
      let previous;
      teamPagedList(body,filtered,t,(node,e)=>{
        const heading=e[mode]||'—';
        if(previous!==heading && mode!=='unread') node.createEl('h4',{text:heading});
        previous=heading;
        resolutionButton(node,(seen.has(e.token)?'✓ ':'○ ')+e.title,()=>{
          if(e.token && key && parent.review===review && this.connectionContext===connectionContext(parent.plugin)) {
            try{
              const current=this.app.loadLocalStorage(key);
              const marks=new Set(Array.isArray(current)?current:[]);
              marks.add(e.token);this.app.saveLocalStorage(key,[...marks].slice(-2000));
            }catch { /* Reading a change never requires local storage. */ }
          }
          teamInspect(this,e.row);
        });
      });
      if(!filtered.length)body.createEl('p',{text:t('No documents match this view.')});
    };
    search.addEventListener('input',draw);
    group.addEventListener('change',draw);draw();
    if(this.app.loadLocalStorage) void (async()=>{
      key=await teamSetKey(parent.plugin)+':seen';
      if(!body.parentElement || this.connectionContext!==connectionContext(parent.plugin))return;
      const marked=this.app.loadLocalStorage(key);
      if(Array.isArray(marked)) for(const token of marked.slice(-2000))seen.add(token);
      await mapConcurrent(entries,async entry=>{
        const {row}=entry;
        entry.token=await digest(JSON.stringify([row.key,row.path,row.incoming?.version,row.incoming?.fingerprint,row.recovery?.fingerprint]));
      });
      if(body.parentElement && parent.review===review)draw();
    })().catch(()=>{});
  }
  onClose(){this.contentEl.empty();}
}

// A saved set contains no permission to write. Never persist paths, draft
// text, IDs, or version fingerprints here; match digests in a fresh review.
async function teamSetKey(plugin) {
  return 'confluence-folder-sync:sets:1:'+await digest(clockIdentity(plugin));
}
async function teamSetTokens(review,rows) {
  const proofs=remainingSelections(review,new Set(rows.map(row=>row.key)),null).proofs;
  return Promise.all([...proofs].map(async ([key,revision])=>[key,await digest(JSON.stringify([review.target,
    review.exclusionKey,review.mode,key,revision]))]));
}
function readTeamSets(app,key) {
  const saved=app.loadLocalStorage(key)??[];
  if (!Array.isArray(saved) || saved.length>20 || saved.some(s=>typeof s?.name!=='string' || s.name.length>60 ||
    !Array.isArray(s.items) || s.items.length>1000 || s.items.some(item=>typeof item!=='string'|| !/^[a-f0-9]{64}$/i.test(item))))
    throw new SyncError('Invalid work sets. The saved data was kept.');
  return saved;
}
class TeamSetsModal extends ConnectionScopedModal {
  constructor(parent) {super(parent.plugin);this.parent=parent;this.review=parent.review;}
  guard() {
    this.checkConnection();
    if (!this.opened || this.parent.busy || !this.parent.opened || this.parent.review!==this.review)
      throw new SyncError(RESOLUTION_STALE);
  }
  onClose(){this.opened=false;this.contentEl.empty();}
  onOpen(){
    this.opened=true;
    const {contentEl:host,parent}=this,{t}=parent;
    host.createEl('h2',{text:t('Work sets')});
    host.createEl('p',{text:t('Save checked imports and uploads on this PC. Reopen after checking changes to add only matching selections. Nothing runs automatically.')});
    this.status=host.createDiv({attr:{role:'status'}});
    this.execute(async()=>{
      this.key=await teamSetKey(this.plugin);this.guard();
      this.list=host.createDiv();
      this.renderSets();
    });
  }
  async execute(task) {
    if (this.running) return;
    this.running=true;
    try {this.guard();await task();}
    catch(error){if(this.opened)this.status.textContent=localizedError(error,this.plugin.language);}
    finally {this.running=false;}
  }
  renderSets(){
    const {list,app,key,parent,review}=this,{t}=parent;
    const sets=readTeamSets(app,key);
    list.empty();
    const bar=list.createDiv({cls:'cfs-resolution-buttons'});
    const hint=t('Work set name');
    const input=bar.createEl('input',{attr:{type:'text',maxlength:'60',placeholder:hint,'aria-label':hint}});
    const save=next=>{
      this.guard();
      if (!freshEqual(readTeamSets(app,key),sets)) throw new SyncError(RESOLUTION_STALE);
      app.saveLocalStorage(key,next);
      if (!freshEqual(readTeamSets(app,key),next)) throw new SyncError('Work set was not saved. Check local storage.');
      this.renderSets();
    };
    const rows=[...parent.selectedRows('Incoming'),...parent.selectedRows('Outgoing')];
    const create=resolutionButton(bar,t('Save selection ({count})',{count:rows.length}),()=>this.execute(async()=>{
      const name=input.value.trim();
      if (!name || name.length>60 || sets.some(s=>syncPathFold(s.name)===syncPathFold(name)))
        throw new SyncError('Enter a new work set name.');
      const tokens=await teamSetTokens(review,rows);
      if (tokens.length!==rows.length) throw new SyncError(RESOLUTION_STALE);
      save([...sets,{name,items:tokens.map(pair=>pair[1])}]);
      this.status.textContent=t('Saved on this PC');
    }));
    create.disabled=!rows.length || rows.length>1000 || sets.length>=20;
    if (rows.length>1000 || sets.length>=20) this.status.textContent=t('Up to 20 sets of 1,000 notes per connection.');
    for(const set of sets) new Setting(list).setName(set.name+' ('+set.items.length+')')
      .addButton(b=>b.setButtonText(t('Add to selection')).onClick(()=>this.execute(async()=>{
        const tokens=await teamSetTokens(review,review.rows);
        this.guard();
        const wanted=new Set(set.items),matched=tokens.filter(pair=>wanted.has(pair[1]));
        for(const [id] of matched) parent.selected.add(id);
        parent.status=t('Matched {count} · Changed or outside this review {held}',{count:matched.length,held:set.items.length-matched.length});
        this.close();parent.group='Selected';parent.query=parent.kindFilter='';parent.render();
      })))
      .addButton(b=>b.setButtonText(t('Remove set')).onClick(()=>this.execute(async()=>{
        if (await this.plugin.confirm(t('Remove set'),set.name,t('Remove set'))) save(sets.filter(item=>item!==set));
      })));
  }
}

function renderStashButton(modal,host,item,box,status) {
  const button=resolutionButton(host,modal.t('Stash and pull'),()=>{
    if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
    return new ResolutionFlow(modal,item,box,status).useWholeNote(item,false,true);
  });
  button.disabled=Boolean(modal.busy);
}
async function recordTeamStash(app,review,receipt,record,check) {
  check();
  const stash={version:review.version,pageId:review.id};
  // The backup stays readable even when a three-way draft isn't safe.
  if (review.verifiedModel && typeof review.draft==='string' && review.draft!==review.original && review.draft!==review.remote) {
    const path=receipt.backup+'.merged.md';
    await app.vault.create(path,review.draft);
    check();
    stash.draft=path;stash.hash=await digest(review.draft);
  }
  receipt.stash=stash;
  check();await record(receipt);check();
}

function alertEditedNote(plugin,profile,pages) {
  const file=plugin.app?.workspace?.getActiveFile?.();
  if (!file || !pathIn(file.path,plugin.data.settings.source)) return;
  const entry=profile.pages['file:'+file.path];
  const page=entry && pages.get(entry.id),version=page?.version?.number;
  if (!Number.isSafeInteger(version) || !Number.isSafeInteger(entry?.version) || version<=entry.version ||
      page.status!=='current' || String(page.id)!==entry.id) return;
  const key=JSON.stringify([connectionContext(plugin),file.path,entry.id,version]);
  if (plugin.lastTeamAlert===key) return;
  plugin.lastTeamAlert=key;
  const message=plugin.t('New team edit · {name} · v{before} → v{after}. Check changes before publishing.',
    {name:file.name,before:entry.version,after:version});
  if(typeof document==='undefined' || !canReviewPath(plugin,file)) {new Notice(message,10000);return;}
  const fragment=document.createDocumentFragment();
  fragment.append(message+' ');
  const button=document.createElement('button');
  button.textContent=plugin.t('Check changes');fragment.append(button);
  const context=connectionContext(plugin),path=file.path;
  const notice=new Notice(fragment,12000);
  button.addEventListener('click',()=>{
    if(context===connectionContext(plugin) && file.path===path && !plugin.unloaded) void showPathReview(plugin,file,'refresh');
    notice.hide();
  });
}

// Per-connection relative paths. Restrictions accumulate down the tree.
const TEAM_PROTECTED='This folder is pull-only. Review folder rules before uploading.';
const TEAM_GLOBAL='This command can change protected folders. Use a scoped upload or review folder rules.';
function readTeamRules(plugin) {
  const rules=plugin.data.connections?.[plugin.data.activeConnectionId]?.folderRules??[];
  if (!Array.isArray(rules) || rules.length>100 || rules.some(rule=>
    !plainRecord(rule) || !['manual','pull'].includes(rule.mode) || typeof rule.path!=='string' ||
    !rule.path.endsWith('/') || rule.path.includes('\n') || canonicalSyncExclusions(rule.path)!==rule.path))
    throw new SyncError('Check folder rules before syncing.');
  return rules;
}
function teamRestricted(config,path,mode,ancestors=false) {
  if (!config?.folderRules?.length || !path) return false;
  const value=syncPathFold(path).replace(/\/$/,'');
  return config.folderRules.some(rule=>{
    if (mode && rule.mode!==mode) return false;
    const root=syncPathFold(config.source+'/'+rule.path.slice(0,-1));
    return pathIn(value,root) || ancestors && pathIn(root,value);
  });
}
function teamCheckPaths(config,profile,paths) {
  if (!config?.folderRules?.length) return;
  for (const path of paths) {
    const entry=profile?.pages?.['file:'+path];
    const old=entry?.renamedFrom??entry?.structureMove?.from;
    if (teamRestricted(config,path,'pull') || teamRestricted(config,old,'pull')) throw new SyncError(TEAM_PROTECTED);
  }
}
function teamCheckGlobal(config) {
  if (config?.folderRules?.some(rule=>rule.mode==='pull')) throw new SyncError(TEAM_GLOBAL);
}
class FolderRulesModal extends ConnectionScopedModal {
  constructor(parent){super(parent.plugin);this.parent=parent;}
  onOpen(){
    const {contentEl:host,plugin,parent}=this,{t}=parent;
    this.opened=true;
    const connection=plugin.data.connections[plugin.data.activeConnectionId];
    let checkOnOpen=connection.checkOnOpen===true,order=connection.orderAfterUpload!==false,quick=connection.quickChecks===true;
    const watching=new Set(connection.watchedFolders??[]),initialWatch=[...watching];
    const current=readTeamRules(plugin), draft=new Map(current.map(rule=>[syncPathFold(rule.path),rule]));
    const folders=new Map(draft);
    for(const path of initialWatch) if(typeof path==='string' && !folders.has(path)) folders.set(path,{path});
    for (const item of exclusionSourceEntries(plugin.app,plugin.data.settings.source)) {
      if (item.directory && item.selectable) folders.set(syncPathFold(item.rule),{path:item.rule});
    }
    host.createEl('h2',{text:t('Folder rules')});
    host.createEl('p',{text:t('Rules include subfolders. Manual skips automatic transfers. Pull-only also blocks broad remote management. Use exclusions to skip both directions.')});
    new Setting(host).setName(t('Fast automatic checks'))
      .setDesc(t('Reuse empty attachment lists for up to 15 minutes on unchanged pages. A new attachment may appear later. Full checks and uploads always recheck.'))
      .addToggle(toggle=>toggle.setValue(quick).onChange(value=>{quick=value;}));
    new Setting(host).setName(t('Check version when opening a note')).setDesc(t('Use recent checks or read page metadata. No automatic download.'))
      .addToggle(toggle=>toggle.setValue(checkOnOpen).onChange(value=>{checkOnOpen=value;}));
    new Setting(host).setName(t('Order numbered pages after upload'))
      .addToggle(toggle=>toggle.setValue(order).onChange(value=>{order=value;}));
    const hint=t('Filter folders');
    const search=host.createEl('input',{cls:'cfs-team-search',attr:{type:'search',placeholder:hint,'aria-label':hint}});
    host.createEl('p',{cls:'cfs-field-hint',text:t('Watch folders to get a separate alert during scheduled checks.')});
    const list=host.createDiv({cls:'cfs-resolution-list'});
    const status=host.createDiv({attr:{role:'status'}});
    const render=()=>{
      list.empty();
      const entries=[...folders].filter(([key])=>key.includes(syncPathFold(search.value.trim())));
      for (const [key,{path}] of entries.slice(0,100)) {
        const row=list.createDiv({cls:'cfs-team-rule'});row.createSpan({text:path});
        const choice=row.createEl('select',{attr:{'aria-label':path}});
        for(const [value,name] of [['','Inherit'],['pull','Pull only'],['manual','Manual only']])
          choice.createEl('option',{text:t(name)}).value=value;
        const toggle=row.createEl('label');
        const watch=toggle.createEl('input',{attr:{type:'checkbox','aria-label':t('Watch folder')+' · '+path}});
        watch.checked=watching.has(key);
        watch.addEventListener('change',()=>{if(watch.checked)watching.add(key);else watching.delete(key);});
        toggle.createSpan({text:t('Watch folder')});
        choice.value=draft.get(key)?.mode??'';
        choice.addEventListener('change',()=>{
          if (choice.value) draft.set(key,{path:path.normalize('NFC'),mode:choice.value});else draft.delete(key);
        });
      }
      status.textContent=t('Showing {count} of {total} folders',{count:Math.min(entries.length,100),total:entries.length});
    };
    search.addEventListener('input',render);render();
    const save=resolutionButton(host,t('Save folder rules'),async()=>{
      if (!this.opened || save.disabled || parent.busy) return;
      save.disabled=true;
      try {
        this.checkConnection();
        const next=[...draft.values()];
        const alerts=[...watching];
        if (alerts.length>100 || next.length>100) throw new SyncError('Use at most 100 folder rules.');
        const rulesChanged=!freshEqual(current,next);
        if (quick===(connection.quickChecks===true) && freshEqual(initialWatch,alerts) && !rulesChanged && checkOnOpen===(connection.checkOnOpen===true) && order===(connection.orderAfterUpload!==false)) {this.close();return;}
        if (rulesChanged && !await plugin.confirm(t('Save folder rules'),[t('Automatic transfers will be turned off. Check changes again.'),
            ...next.map(rule=>rule.path+' · '+t(rule.mode==='pull'?'Pull only':'Manual only'))].join('\n'),t('Save folder rules'))) return;
        await plugin.exclusive(async()=>{
          this.checkConnection();assertFreshConnectionWrite(plugin);
          const profile=activePathProfile(plugin);
          if (!this.opened || !parent.opened || parent.busy || !freshEqual(readTeamRules(plugin),current) ||
              profile?.syncRecovery || profile?.pageOrder || profile?.remoteTrash) throw new SyncError(CONNECTION_STALE);
          assertNoLocalPathJob(profile);
          const entry=plugin.data.connections[plugin.data.activeConnectionId];
          const before=structuredClone(entry);
          entry.quickChecks=quick;entry.folderRules=next;entry.watchedFolders=alerts;entry.checkOnOpen=checkOnOpen;entry.orderAfterUpload=order;
          const {autoPublish}=plugin.data.settings, schedule=plugin.data.downloadSchedule;
          if (rulesChanged) {
            plugin.data.settings.autoPublish=false;
            delete plugin.data.downloadSchedule;
          }
          plugin.connectionEpoch=(plugin.connectionEpoch??0)+1;
          try { await plugin.persist(); }
          catch (error) {
            // An uncertain save must not unlock any previously protected path.
            plugin.data.connections[plugin.data.activeConnectionId]=before;
            if (rulesChanged) {
              plugin.data.settings.autoPublish=autoPublish;
              if (schedule) plugin.data.downloadSchedule=schedule;
            }
            try {await plugin.persist();} catch {plugin.persistenceHold=true;}
            throw error;
          } finally {
            if (rulesChanged || plugin.persistenceHold) plugin.automatic?.configure();
            else void plugin.automatic?.configureClock?.();
          }
        });
        this.close();parent.connectionContext=connectionContext(plugin);parent.orderAfterUpload=order;
        parent.invalidateReview('Folder rules saved. Check changes again.');
      } catch(error) {status.textContent=localizedError(error,plugin.language);}
      finally {save.disabled=false;}
    });
    save.addClass('mod-cta');
  }
  onClose(){this.opened=false;this.contentEl.empty();}
}

function teamStructureRows(review) {
  return review.rows.filter(row=>row.recovery || row.outgoing?.move || row.outgoing?.renamedFrom ||
    row.incoming?.proposedPath || row.kind==='folder' && row.group!=='Unchanged');
}

// This is a navigator, not a second writer. In particular a saved old path
// isn't proof that a remote page still exists or can be deleted.
class TeamStructureModal extends ConnectionScopedModal {
  constructor(parent){super(parent.plugin);this.parent=parent;this.review=parent.review;}
  onOpen() {
    const {parent,review,contentEl:host}=this,{t}=parent;
    const rows=teamStructureRows(review);
    const safe=new Set(routineRemoteLocationRows(review));
    const valid=()=>parent.opened && parent.review===review && !parent.busy &&
      !parent.plugin.unloaded && this.connectionContext===connectionContext(parent.plugin);
    host.createEl('h2',{text:t('Moves and connections')});
    host.createEl('p',{text:t('Select a row to inspect it. Uncertain links and old folders need separate review.')});
    const hint=t('Search old or new path');
    const search=host.createEl('input',{cls:'cfs-team-search',attr:{type:'search',placeholder:hint,'aria-label':hint}});
    const list=host.createDiv({cls:'cfs-resolution-list'});
    const bar=host.createDiv({cls:'cfs-resolution-buttons'});
    const pick=resolutionButton(bar,'',()=>{
      if (!valid()) return;
      for (const row of matches) if (safe.has(row)) parent.selected.add(row.key);
      this.close();parent.showGroup('Selected');
    });
    let matches;
    const render=()=>{
      const query=syncPathFold(search.value.trim().replaceAll('\\','/'));
      matches=rows.filter(row=>syncPathFold(syncSearchText(row)).includes(query));
      const count=matches.filter(row=>safe.has(row)).length;
      pick.textContent=t('Add verified team moves ({count})',{count});pick.disabled=!count;
      list.empty();
      if (!matches.length) list.createEl('p',{text:t('No documents match this view.')});
      for(const row of matches) {
        const move=row.recovery;
        const button=resolutionButton(list,'',()=>{
          if (!valid()) return;
          this.close(); parent.query=parent.kindFilter='';parent.searchInput?.setValue('');
          parent.restoreInspection=row.key;parent.showGroup(syncDisplayGroup(row));
        });
        button.addClass('cfs-team-move');
        const from=move?.from??row.outgoing?.renamedFrom??row.path;
        const to=move?.to??row.incoming?.proposedPath??row.path;
        const info=move && recoveryDisplay(t,move);
        button.createEl('strong',{text:info?.reason??t(changeKind(row)[1])});
        button.createSpan({text:from && to && from!==to?from+' → '+to:from||to||row.title});
        button.createEl('small',{text:[info?.identity,info?.preservation,
          row.group==='Outgoing'?t('Push to Confluence'):safe.has(row)?t('Follow Confluence'):t('Review individually')].filter(Boolean).join(' · ')});
      }
    };
    search.addEventListener('input',render);render();
    resolutionButton(bar,t('Close'),()=>this.close());
  }
  onClose(){this.contentEl.empty();}
}

// Retention affects index entries only, never the backup files in the vault.
function retainedRestoreCopies(records) {
  let regular=0;
  const stashes=new Map(),manual=new Map(),keep=[];
  for(let i=records.length-1;i>=0;i--) {
    const receipt=records[i];
    if (receipt?.stash || receipt?.manual===true) {
      const counts=receipt.stash?stashes:manual;
      const id=receipt.connectionId??'default', count=counts.get(id)??0;
      if(count>=100) continue;
      counts.set(id,count+1);
    } else if (++regular>100) continue;
    keep.push(receipt);
  }
  return keep.reverse();
}

// Render a bounded number of interactive rows, including in secondary dialogs.
function teamPagedList(host,rows,t,render) {
  const limit=50;
  const draw=start=>{
    host.empty();host.scrollTop=0;
    if(rows.length>limit) {
      const nav=host.createDiv({cls:'cfs-resolution-buttons'});
      resolutionButton(nav,t('Previous'),()=>draw(start-limit)).disabled=!start;
      nav.createSpan({text:(start+1)+'–'+Math.min(rows.length,start+limit)+' / '+rows.length});
      resolutionButton(nav,t('Next'),()=>draw(start+limit)).disabled=start+limit>=rows.length;
    }
    for (const row of rows.slice(start,start+limit)) render(host,row);
  };
  draw(0);
}

function teamInspect(panel,row) {
  const {parent,review}=panel;
  if (!parent.opened || parent.busy || parent.review!==review ||
      panel.connectionContext!==connectionContext(parent.plugin)) return;
  panel.close();parent.query=parent.kindFilter='';parent.searchInput?.setValue('');
  parent.restoreInspection=row.key;parent.showGroup(syncDisplayGroup(row));
}
function teamIssue(row) {
  const group=syncDisplayGroup(row);
  if(group==='Recovery') return 'Review connection changes';
  if(group==='Both') return 'Compare and merge';
  if(group==='Kept') return 'PC edits kept';
  if(group==='Unavailable') return 'Recheck access';
  if(row.blocker==='pull-only') return 'Folder rules';
  if(row.blocker==='occupied-local-path') return 'Open local document';
  return attentionStep(row)[0];
}
class TeamDiagnosticsModal extends ConnectionScopedModal {
  constructor(parent){super(parent.plugin);this.parent=parent;this.review=parent.review;}
  onOpen(){
    const {parent,review,contentEl:host}=this,{t}=parent;
    host.createEl('h2',{text:t('Diagnostics')});
    const groups=new Map();
    for (const row of review.rows) {
      if (!['Conflict','Recovery'].includes(row.group)) continue;
      const issue=teamIssue(row);
      if(!groups.has(issue)) groups.set(issue,[]);
      groups.get(issue).push(row);
    }
    for(const [issue,rows] of groups) {
      const section=host.createEl('details',{cls:'cfs-team-step'});
      section.createEl('summary',{text:t(issue)+' · '+rows.length});
      const list=section.createDiv({cls:'cfs-resolution-list'});
      teamPagedList(list,rows,t,(body,row)=>{
        const btn=resolutionButton(body,'',()=>teamInspect(this,row));
        btn.addClass('cfs-team-move');
        btn.createEl('strong',{text:changePath(row)||row.title});
        btn.createSpan({text:(row.reason?t(row.reason):t(changeKind(row)[1]))+' → '+t(issue)});
      });
      section.open=groups.size===1 || rows.length<=3;
    }
    if (groups.has('Review connection changes')) resolutionButton(host,t('Moves and connections'),()=>{
      if(parent.review===review && !parent.busy && parent.opened) {this.close();new TeamStructureModal(parent).open();}
    });
  }
  onClose(){this.contentEl.empty();}
}

function rememberTeamPages(plugin,pages,incremental=false) {
  const context=connectionContext(plugin),scope=syncCheckIdentity(plugin),now=Date.now();
  const prior=plugin.teamVersions;
  const versions=incremental && prior?.context===context && prior.scope===scope ? prior.versions : new Map();
  // Per-note reads must neither discard nor renew the rest of the snapshot.
  if (incremental) for(const [id,value] of versions) {
    if (!(now>=value.checked && now-value.checked<120000)) versions.delete(id);
  }
  for (const [id,page] of pages) {
    if(page?.status==='current' && String(page.id)===id && Number.isSafeInteger(page.version?.number))
      versions.set(id,{id,checked:now,status:'current',version:{number:page.version.number}});
    else versions.delete(id);
  }
  plugin.teamVersions={context,scope,versions};
}
function rememberTeamVersions(plugin,review) {
  const pages=new Map();
  for(const row of review.rows) {
    const info=incomingVersionInfo.get(row.incoming);
    if(info?.status==='current' && row.id) pages.set(row.id,{id:row.id,status:'current',version:{number:row.incoming.version}});
  }
  rememberTeamPages(plugin,pages);
}
async function checkTeamFile(plugin,file) {
  const {app}=plugin, path=file.path, context=connectionContext(plugin);
  const valid=()=>!plugin.unloaded && !plugin.running && context===connectionContext(plugin) &&
    file===app.workspace.getActiveFile?.() && file.path===path && canReviewPath(plugin,file);
  try {
    if (!valid()) return;
    const profile=activePathProfile(plugin),entry=profile?.pages?.['file:'+path];
    if (!entry?.id || mappingInterrupted(entry)) return;
    const cache=plugin.teamVersions,scope=syncCheckIdentity(plugin);
    const age=Date.now()-cache?.versions.get(entry.id)?.checked;
    if (cache?.context===context && cache.scope===scope && age>=0 && age<120000) return alertEditedNote(plugin,profile,cache.versions);
    const rules=plugin.data.connections?.[plugin.data.activeConnectionId];
    if (!rules?.checkOnOpen || !connectionReadiness(plugin).ready || plugin.persistenceHold || freshPending(plugin.data)) return;
    if(plugin.lastOpenCheck && Date.now()-plugin.lastOpenCheck<5000) return;
    plugin.lastOpenCheck=Date.now();
    const page=await plugin.withConnection(async({client,profile:live})=>{
      if(!client.readOnly || live.pages['file:'+path]?.id!==entry.id) return;
      return client.page(entry.id,undefined,false);
    },{readOnly:true,ephemeralProfile:true});
    if(!valid() || !page || scope!==syncCheckIdentity(plugin) || String(page.parentId)!==entry.parent || page.title!==entry.title) return;
    const pages=new Map([[entry.id,page]]);
    rememberTeamPages(plugin,pages,true);alertEditedNote(plugin,profile,pages);
  } catch { /* Advisory only. A failed metadata request cannot establish deletion. */ }
}

async function renderTeamResume(modal,host) {
  const {plugin,t}=modal,context=connectionContext(plugin);
  if (!plugin.app?.loadLocalStorage || plugin.data.settings.downloadOnly || modal.review || modal.busy || interruptedReview(plugin)) return;
  try {
    const key=await teamSetKey(plugin)+':remaining';
    const pending=plugin.app.loadLocalStorage(key);
    if(!Array.isArray(pending) || !pending.length || pending.length>10000 || !pending.every(token=>typeof token==='string' && /^[a-f0-9]{64}$/.test(token)) ||
       context!==connectionContext(plugin) || !modal.opened || modal.review || modal.busy || !modal.contentEl.contains(host)) return;
    const card=host.createDiv({cls:'cfs-resolution-buttons'});
    syncTool(modal,card,'Review unfinished plan','list-checks',async()=>{
      await modal.load(false);
      const review=modal.review;
      if(!review || review.pageOrder?.pending || !modal.opened || modal.busy || context!==connectionContext(plugin)) return;
      const tokens=await teamSetTokens(review,review.rows);
      if(modal.review!==review || !modal.opened || modal.busy || context!==connectionContext(plugin)) return;
      const wanted=new Set(pending);
      modal.selected=new Set(tokens.filter(([,token])=>wanted.has(token)).map(([id])=>id));
      modal.status=t('Rechecked previous selection · {count} still match. Completed or changed items were not selected.',{count:modal.selected.size});
      modal.showGroup(modal.selected.size?'Selected':'Changes');
      if(!modal.selected.size) plugin.app.saveLocalStorage(key,null);
    },t('Review unfinished plan')+' · '+pending.length);
    syncTool(modal,card,'Dismiss plan','x',()=>{plugin.app.saveLocalStorage(key,null);card.remove();});
  } catch { /* Optional recovery hint. */ }
}
