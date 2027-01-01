// UI projections never become write plans. Selection is by the reviewed keys,
// including off-page descendants of a folder, limited to the active filter.
function changePath(row) {
  return row.path || row.recovery?.to || row.recovery?.from || '';
}
function changeKind(row) {
  const missing=missingItem(row.recovery);
  if (missing) return [missing.confirmed?'D':'?',missingLabel(missing)];
  if (syncDisplayGroup(row)==='Kept') return ['✓','PC edits kept'];
  if (syncDisplayGroup(row)==='Both') return ['!','Both edited'];
  if (syncDisplayGroup(row)==='Unavailable') return ['?', 'Unable to verify'];
  if (row.group==='Conflict' && (duplicateNotes.has(row) || row.outgoing?.blocker==='local-only' && !row.blocker && !row.incoming?.blocker))
    return ['!',attentionStep(row)[0]];
  if (row.group === 'Conflict') return ['!', 'Needs attention'];
  if (row.group==='Unchanged') return ['=','Unchanged'];
  if (row.incoming?.restoreMissing) return ['D', 'Local copy missing'];
  if (row.group==='Recovery' && !row.recovery?.selectable) return ['?', 'Needs attention'];
  if (row.recovery?.mode==='replace-id') return ['R','Replace document connection'];
  const from=row.recovery?.from??row.outgoing?.renamedFrom, to=row.recovery?.to??row.path;
  if (from && to && from!==to) {
    if (parentPath(from)===parentPath(to)) return ['R','Renamed'];
    return ['R',from.split('/').at(-1)===to.split('/').at(-1)?'Moved':'Moved and renamed'];
  }
  if (row.group === 'Recovery' || row.outgoing?.move || row.outgoing?.renamedFrom) return ['R','Move or reconnect'];
  if (row.outgoing?.status === 'New' || row.incoming?.original === null ||
      row.incoming?.status === 'New remote folder') return ['A','Added'];
  if (row.group==='Outgoing' && row.outgoing?.diagramReview) return ['≈','Unchanged source · Check diagram'];
  return ['M','Modified'];
}
function changeFolders(rows, source) {
  const folders = new Map();
  for (const row of rows) {
    const path = changePath(row);
    if (!visibleSourcePath(path,source)) continue;
    const parents = ancestors(path,source);
    if (row.kind === 'folder') parents.push(path);
    for (const parent of parents) {
      if (!folders.has(parent)) folders.set(parent,[]);
      folders.get(parent).push(row);
    }
  }
  return folders;
}
function changeTree(modal, page) {
  const source = modal.plugin.data.settings.source, t = modal.t;
  const folders = changeFolders(page.matching,source);
  const nodes = new Map([[source,modal.rowsEl]]);
  modal.branchControls = [];
  const container = path => {
    if (nodes.has(path)) return nodes.get(path);
    const members = folders.get(path);
    if (!members) return modal.rowsEl;
    const branch = container(parentPath(path)).createEl('details',{cls:'cfs-branch'});
    branch.dataset.path=path;
    branch.open = !modal.collapsedFolders.has(path);
    branch.addEventListener('toggle',()=>{
      if (!modal.rowsEl?.contains(branch)) return;
      if (branch.open) modal.collapsedFolders.delete(path);
      else modal.collapsedFolders.add(path);
      modal.updateFoldButton();
    });
    const summary = branch.createEl('summary');
    summary.createSpan({text:path.split('/').at(-1),attr:{title:path}});
    summary.createSpan({cls:'cfs-branch-count',text:String(members.length)});
    const eligible = members.filter(row=>bulkSyncEligible(modal,row));
    if (eligible.length) {
      const button = summary.createEl('button',{cls:'cfs-branch-select',attr:{type:'button'}});
      button.disabled = Boolean(modal.busy);
      const selected = () => eligible.every(row=>modal.selected.has(row.key));
      const update = () => {
        button.textContent = t(selected() ? 'Clear folder ({count})' : 'Select folder ({count})',{count:eligible.length});
        button.setAttribute('aria-label',path + ' · ' + button.textContent);
      };
      modal.branchControls.push(update);
      button.addEventListener('click',event=>{
        event.preventDefault(); event.stopPropagation();
        if (modal.busy) return;
        if (modal.rowsEl?.contains(button)) modal.setReviewRows(eligible,!selected());
      });
    }
    const body = branch.createDiv({cls:'cfs-branch-body'});
    nodes.set(path,body);
    return body;
  };
  modal.rowToggles = new Map();
  return row => {
    const path = changePath(row);
    return container(row.kind === 'folder' ? path : parentPath(path));
  };
}

function renderChangeEntry(modal,parent,row) {
  const {t}=modal,path=changePath(row),[mark,label]=changeKind(row);
  const item=parent.createDiv({cls:'cfs-sync-row',attr:{'data-direction':syncDisplayGroup(row)}});
  const from=row.recovery?.from??row.outgoing?.renamedFrom;
  const location=from && from!==path ? from+' → '+path : path;
  const title=path?.split('/').at(-1) || row.title;
  if (modal.eligible(row)) {
    const toggle=item.createEl('input',{attr:{type:'checkbox','aria-label':t('Select document: {title}',{title:location||title})}});
    toggle.checked=modal.selected.has(row.key);
    toggle.disabled=Boolean(modal.busy);
    toggle.addEventListener('change',()=>{
      if (modal.busy || modal.rowToggles.get(row.key)!==toggle) return;
      if (toggle.checked) modal.selected.add(row.key);
      else modal.selected.delete(row.key);
      if (modal.group==='Selected') {
        const index=modal.reviewPage.rows.indexOf(row);
        modal.renderRows();
        const next=modal.reviewPage.rows[index]??modal.reviewPage.rows.at(-1);
        const focused=modal.rowToggles.get(next?.key);
        (focused?.getClientRects().length ? focused : next ? modal.inspector : modal.tabButtons.get('Selected')).focus();
      } else modal.updateActions();
    });
    modal.rowToggles.set(row.key,toggle);
  }
  else modal.resolutionSelection?.add(item,row);
  const button=item.createEl('button',{cls:'cfs-inspect-button',attr:{type:'button','aria-pressed':'false',
    title:location||title,'aria-label':[t('Inspect change'),location||title,t(modal.groupLabels[syncDisplayGroup(row)]??row.group),t(label)].join(' · ')}});
  modal.inspectButtons.set(row.key,button);
  button.createSpan({cls:'cfs-change-mark',text:mark});
  const name=button.createSpan({cls:'cfs-entry-name'});
  name.createSpan({text:title});
  if (modal.flatList && path && parentPath(path)!==modal.plugin.data.settings.source)
    name.createSpan({cls:'cfs-entry-from',text:parentPath(path)});
  if (from && from!==path) name.createSpan({cls:'cfs-entry-from',text:t('From {path}',{path:from.replace(modal.plugin.data.settings.source+'/','')})});
  if (row.recovery?.localEdits) name.createSpan({cls:'cfs-entry-local',text:t('Unpublished local edits are kept.')});
  const status=(row.group==='Incoming'?'↓ ':row.group==='Outgoing'?'↑ ':'')+t(label);
  button.createSpan({cls:'cfs-entry-kind',text:status});
  button.addEventListener('click',()=>inspectChange(modal,row,true));
  button.addEventListener('keydown',event=>{
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || modal.busy) return;
    if (event.key===' ' && modal.rowToggles.has(row.key)) {
      event.preventDefault();
      if (!event.repeat) modal.rowToggles.get(row.key).click();
    } else if (['ArrowDown','ArrowUp'].includes(event.key)) {
      event.preventDefault();
      navigateChange(modal,row,event.key==='ArrowDown'?1:-1,false);
    }
  });
}

function navigateChange(modal,row,step,fromInspector) {
  if (modal.busy || !modal.reviewPage) return;
  const {rows,start,matching}=modal.reviewPage,index=rows.indexOf(row);
  if (index<0 || !matching[start+index+step]) return;
  modal.inspectorClosed=false;
  if (!rows[index+step]) {
    modal.rowPage+=step;
    modal.renderRows(step<0?'last':'first');
  } else inspectChange(modal,rows[index+step]);
  const button=modal.inspectButton;
  for (let branch=button.closest('.cfs-branch');branch;branch=branch.parentElement.closest('.cfs-branch')) branch.open=true;
  button.scrollIntoView({block:'nearest',inline:'nearest'});
  if (fromInspector) {
    const action=modal.inspector.querySelector(step===1?'.cfs-next-item':'.cfs-previous-item');
    (action.disabled?modal.inspector:action).focus({preventScroll:true});
  } else button.focus({preventScroll:true});
}

function inspectChange(modal,row,explicit=false) {
  const host=modal.inspector,t=modal.t,button=modal.inspectButtons.get(row.key);
  if (!host || !button || !modal.reviewPage?.rows.includes(row)) return;
  modal.inspectButton?.setAttribute('aria-pressed','false');
  modal.inspectButton=button; modal.inspectedKey=row.key; modal.inspectorClosed=false;
  button.setAttribute('aria-pressed','true');
  host.empty();host.hidden=false;
  if (explicit) host.addClass('cfs-detail-open');
  const [mark,kind]=changeKind(row), page=modal.reviewPage, position=page.start+page.rows.indexOf(row);
  const header=host.createDiv({cls:'cfs-inspect-head'});
  header.createEl('strong',{text:mark+' · '+t(kind)});
  modal.inspectSelection=null;
  const toggle=modal.rowToggles.get(row.key);
  if (toggle) {
    const select=modal.inspectSelection=header.createEl('button',{cls:'cfs-select-item',attr:{type:'button'}});
    select.disabled=Boolean(modal.busy);
    select.addEventListener('click',()=>toggle.click());
    updateInspectSelection(modal);
  }
  const nav=header.createDiv({cls:'cfs-item-nav'});
  const previous=nav.createEl('button',{cls:'cfs-previous-item',text:'‹',attr:{type:'button','aria-label':t('Previous item'),title:t('Previous item')}});
  previous.disabled=modal.busy || position===0;
  previous.addEventListener('click',()=>navigateChange(modal,row,-1,true));
  nav.createSpan({text:(position+1)+' / '+page.matching.length,attr:{role:'status'}});
  const next=nav.createEl('button',{cls:'cfs-next-item',text:'›',attr:{type:'button','aria-label':t('Next item'),title:t('Next item')}});
  next.disabled=modal.busy || position===page.matching.length-1;
  next.addEventListener('click',()=>navigateChange(modal,row,1,true));
  nav.createEl('button',{text:t('Back to list'),attr:{type:'button'}}).addEventListener('click',()=>{
    host.hidden=true;host.empty();host.classList.remove('cfs-detail-open');
    modal.inspectedKey=null;modal.inspectorClosed=true;modal.inspectSelection=null;
    button.setAttribute('aria-pressed','false');button.focus();
  });
  host.createEl('h3',{cls:'cfs-item-title',text:changePath(row).split('/').at(-1)||row.title});
  const hold=modal.review.holds?.reasons.get(row.key);
  if (hold && !modal.selected.has(row.key)) host.createEl('p',{cls:'cfs-selection-reason',text:hold});
  if (row.group==='Recovery' && !row.recovery.selectable && !missingItem(row.recovery)) renderAttention(modal,host,row);
  if (row.group==='Recovery') renderSyncRecoveryRow(modal,host,row);
  else renderChangeDetails(modal,host,row);
  renderPathOptions(modal,host,row);
  host.scrollTop=0;
  if (explicit && button.getClientRects().length===0) host.focus();
}

function reviewExclusionRules(source,row) {
  const path=row.path;
  if (!source || !visibleSourcePath(path,source) || row.group==='Recovery' || row.outgoing?.renamedFrom ||
      row.outgoing?.move || row.incoming?.proposedPath && row.incoming.proposedPath!==path) return [];
  const paths=[path,...ancestors(path,source).reverse()];
  return paths.flatMap(item=>{
    const rule=item.slice(source.length+1)+(item===path && row.kind!=='folder'?'':'/');
    try { return !/[\r\n]/.test(rule) && canonicalSyncExclusions(rule)===normalized(rule)?[normalized(rule)]:[]; }
    catch { return []; }
  });
}

function renderPathOptions(modal,host,row) {
  const path=row.recovery?.from || row.path,t=modal.t;
  const count=path && row.kind!=='folder' ? connectionBackups(modal.plugin,path).length : 0;
  if (count || path && row.kind!=='folder' && modal.app.vault.getFileByPath(path)?.extension==='md')
    new Setting(host).addButton(button=>button.setButtonText(count?t('Note backups ({count})',{count}):t('Back up this note'))
    .setDisabled(modal.busy).onClick(()=>modal.openHistory(path)));
  const rules=reviewExclusionRules(modal.plugin.data.settings.source,row);
  if (!rules.length) return;
  const options=host.createEl('details',{cls:'cfs-review-exclusions'});
  options.createEl('summary',{text:t('Exclude a file or folder from sync')});
  options.createEl('p',{cls:'cfs-field-hint',text:t('Choose a path to preview. Folder rules include all children.')});
  let chosen=rules[0];
  new Setting(options).addDropdown(input=>{
    input.selectEl.setAttribute('aria-label',t('Path to exclude'));
    for (const rule of rules) input.addOption(rule,rule);
    input.setValue(chosen).setDisabled(modal.busy).onChange(value=>{chosen=value;});
  }).addButton(button=>button.setButtonText(t('Review exclusion')).setDisabled(modal.busy)
    .onClick(()=>{if (rules.includes(chosen)) modal.openExclusions(chosen);}));
}

function updateInspectSelection(modal) {
  if (!modal.inspectSelection) return;
  const selected=modal.selected.has(modal.inspectedKey);
  modal.inspectSelection.textContent=modal.t(selected?'Deselect item':'Select item');
  modal.inspectSelection.setAttribute('aria-pressed',String(selected));
}

// Display only. Keep exact spelling and normalization for case-sensitive moves.
function renderPathComparison(host,from,to,t) {
  if (!from || !to || from===to) {
    if (from || to) host.createEl('p',{cls:'cfs-inspect-path',text:to||from});
    return;
  }
  const left=from.split('/'),right=to.split('/');
  let common=0;
  while (common<Math.min(left.length,right.length)-1 && left[common]===right[common]) common++;
  const block=host.createDiv({cls:'cfs-path-comparison'});
  if (common) block.createDiv({cls:'cfs-path-parent',text:left.slice(0,common).join('/')+'/'});
  for (const [parts,label,side] of [[left,'Previous path','old'],[right,'New path','new']]) {
    const path=parts.slice(common).join('/');
    const line=block.createDiv({cls:'cfs-path-'+side,attr:{title:parts.join('/')}});
    line.createSpan({text:t(label)});
    line.createEl('bdi',{text:path});
  }
}

function renderChangeDetails(modal,host,row) {
  const {t}=modal,input=row.incoming,output=row.outgoing;
  const from=output?.renamedFrom || row.path,to=input?.proposedPath || row.path;
  renderPathComparison(host,from,to,t);
  if (row.group==='Incoming' && input?.htmlDownload) {
    const {path,record,previous}=input.htmlDownload;
    host.createEl('p',{text:[t(previous?'Update downloaded HTML':'Download offline HTML'),path,record.size.toLocaleString()+' B'].join(' · ')});
    host.createEl('p',{text:t('The guide will link to this local file. Open it manually only if you trust the publisher.')});
  } else if (row.group==='Incoming' && input?.htmlRepair)
    host.createEl('p',{text:t('Restore the HTML attachment reference in this guide. No HTML file will be downloaded.')});
  if (row.group==='Outgoing' && output?.htmlAssets?.length) {
    const list=host.createEl('ul');
    for (const asset of output.htmlAssets) list.createEl('li',{text:[
      t(asset.reuse?'Keep existing HTML attachment':'Upload new HTML attachment'),asset.name,asset.size.toLocaleString()+' B'
    ].join(' · ')});
  }
  if (row.group!=='Conflict' && input?.original?.includes(HTML_REFERENCE))
    resolutionButton(host,t('Choose local HTML'),()=>new HtmlLinkModal(modal,row).open()).disabled=Boolean(modal.busy);
  const kept=syncDisplayGroup(row)==='Kept';
  const action=resolutionItem(row);
  const detail=kept?t('Nothing was overwritten. Use Check changes to review an upload.'):
    output?.move && row.group==='Outgoing' ? t('Move document')+(output.content?' · '+t('Update content'):'') : row.reason ? t(row.reason) : '';
  if (row.group==='Outgoing' && input?.status==='Local changes' && !output?.move && !output?.renamedFrom) {
    const rollback=rollbackItem(row);
    if (rollback) renderRollback(modal,host,rollback);
    else {
      const candidate=resolutionItem({...row,group:'Conflict'});
      if (candidate?.proof) renderStashButton(modal,host,candidate,host,host.createDiv({attr:{role:'status'}}));
    }
  }
  if (!action && row.group==='Conflict') renderAttention(modal,host,row);
  if (row.outgoing && row.path && row.outgoing.title && row.outgoing.title!==normalized(row.path.split('/').at(-1).replace(/\.md$/i,''))) {
    host.createEl('p',{cls:'cfs-page-title',text:t('Confluence title · {title}',{title:row.outgoing.title})});
    if (row.group==='Outgoing' && duplicateNotes.has(row)) {
      const edit=host.createEl('details');
      edit.createEl('summary',{text:t('Review Confluence titles')});
      renderDuplicateHelp(modal,edit,row);
    }
  }
  if (action) renderResolutionActions(modal,host,action);
  else if (row.group!=='Conflict' || detail && detail!==t(row.group) && !duplicateNotes.has(row))
    host.createEl('p',{cls:'cfs-sync-direction',text:[t(kept?'PC edits kept':row.group),detail].filter(Boolean).join(' · ')});
  if (row.id) {
    const info=incomingVersionInfo.get(input);
    if (row.kind!=='folder' && /^\d+$/.test(row.id) && info?.status==='current')
      resolutionButton(host,t('View edit history'),event=>host.contains(event.currentTarget) && openNoteTimeline(modal,row)).disabled=Boolean(modal.busy);
    const version=info?.base && info.base<input.version ? 'v'+info.base+' → v'+input.version : input?.version?'v'+input.version:'';
    host.createEl('p',{cls:'cfs-field-hint',text:['Confluence',version,info?.updatedAt,info?.author,row.id].filter(Boolean).join(' · ')});
  }
  if (row.group==='Incoming' && row.kind!=='folder' && !input?.comparisonOnly && input?.version && typeof input.remote==='string') {
    const single=resolutionButton(host,t('Import just this note'),()=>{
      if (modal.opened && !modal.busy && host.contains(single)) return modal.applyDirection('Incoming',row);
    });
    single.addClass('cfs-import-one');
    single.disabled=Boolean(modal.busy);
  }
  if (row.kind==='folder') host.createEl('p',{cls:'cfs-field-hint',text:t('Folder')+
    (input?.comparison?' · '+t(input.comparison.reason)+' · '+input.comparison.actualTitle:'')});
  if (row.group==='Outgoing' && ['New','Changed'].includes(output?.status))
    new Setting(host).addButton(button=>button.setButtonText(t('Preview conversion')).setDisabled(modal.busy)
      .onClick(()=>openPublicationPreview(modal,modal.review.publication,row.path)));
  if (row.group==='Conflict') {
    if (duplicateNotes.has(row)) return;
    if (row.blocker==='ambiguous-links' || row.blocker==='review-changed') return;
    if (!action && ['Conflict','Remote changes','Formatting update'].includes(input?.status) && input.path && input.original!==undefined && typeof input.body==='string')
      new Setting(host).addButton(button=>button.setButtonText(t('Resolve text conflict')).setDisabled(modal.busy).onClick(()=>modal.resolve(row.id)));
  }
  if (input?.interrupted) new Setting(host).addButton(button=>button.setButtonText(t('Recover working-copy link'))
    .setDisabled(modal.busy).onClick(()=>modal.recover(row.id)));
  modal.renderMermaidOptions(host,row);
  const local=input?.original??modal.review.newLocalText?.get(row.path);
  if (row.group==='Outgoing' && typeof local!=='string') return;
  if (typeof input?.remote==='string' || output?.status==='New' && typeof local==='string')
    renderVersionReader(host,local,input?.offlinePreview??input?.remote,input?.version,t,{
      peers:action?.category==='Both',
      direction:kept?'Kept':row.group,review:modal.review,view:modal,document:{plugin:modal.plugin,path:input?.path??row.path}
    });
}

// Vault events are hints only. They must never advance a comparison baseline
// or grant permission to write. The authoritative review also checks disk.
function noteLocalActivity(plugin, file, oldPath) {
  dirtyExplorer(plugin,file,oldPath);
  if (!plugin.syncTaskStatusEl || plugin.unloaded || plugin.running || !plugin.syncSummary) return;
  const settings = plugin.data.settings;
  if (![file?.path,oldPath].some(path=>visibleSourcePath(path,settings.source) && !isSyncExcluded(settings,path))) return;
  if (plugin.syncSummary.context !== connectionContext(plugin) || plugin.syncSummary.dirty) return;
  plugin.syncSummary.dirty = true;
  const review = plugin.syncTaskSessions?.get('changes');
  if (review?.checkStamp) updateCheckStamp(review);
  plugin.syncSummary.text = plugin.t('Local changes detected · Refresh');
  updateSyncTaskStatus(plugin);
}

function canReviewPath(plugin,file) {
  const path=file?.path,settings=plugin.data.settings,folder=Array.isArray(file?.children);
  return Boolean(!plugin.unloaded && !settings.downloadOnly && settings.source &&
    (folder || file?.extension?.toLowerCase()==='md') &&
    (folder && path===settings.source || visibleSourcePath(path,settings.source)) &&
    !isSyncExcluded(settings,path+(folder?'/':'')));
}

function currentPathTarget(plugin,file,path,scope) {
  return canReviewPath(plugin,file) && file.path===path && explorerScope(plugin)===scope &&
    (!plugin.app.vault?.getAbstractFileByPath || plugin.app.vault.getAbstractFileByPath(path)===file);
}

// A shortcut may navigate the last check, never turn an explorer hint into a
// transfer or silently replace the user's selections with a new scan.
function lastPathReview(plugin) {
  const state=plugin.explorerHints,modal=plugin.syncTaskSessions?.get('changes');
  if (state?.owner!==plugin || state.scope!==explorerScope(plugin) || !modal?.opened ||
      modal.connectionContext!==connectionContext(plugin) || modal.busy || modal.requestedImportIds ||
      modal.review?.pageOrder?.pending || !state.reviewed?.has(modal.review?.rows)) return null;
  return modal.review;
}

function staleReviewPath(plugin,path) {
  const state=plugin.explorerHints;
  if (!state?.dirty) return false;
  for (const [changed,mark] of state.entries)
    if (mark==='·' && (pathIn(changed,path) || pathIn(path,changed))) return true;
  return false;
}

async function showPathReview(plugin,file,mode='last') {
  if (!canReviewPath(plugin,file)) return;
  const path=file.path,scope=explorerScope(plugin),review=lastPathReview(plugin);
  const modal=await openSyncChanges(plugin,{revealReview:review});
  if (!modal || !currentPathTarget(plugin,file,path,scope) || modal.busy || modal.requestedImportIds) return;
  const folder=Array.isArray(file.children);
  if (mode==='refresh') {
    if (modal.selected.size || modal.review?.pageOrder?.pending || modal.orderSelection?.size || modal.mermaidDrafts?.size) {
      new Notice(plugin.t('Finish or refresh the current changes review before opening another selection.'));
      return;
    }
    modal.kindFilter='';
    modal.query='path:'+path;
    modal.group='All'; modal.userGroupChosen=true;
    await modal.load(false,false,null,null,null,path);
    return;
  }
  if (!review || review!==lastPathReview(plugin) || modal.review!==review || !modal.rowsEl ||
      staleReviewPath(plugin,path)) {
    new Notice(plugin.t('Check changes again to review this path. Your selection has been kept.'));
    return;
  }
  modal.kindFilter='';
  modal.query=path===plugin.data.settings.source?'':'path:'+path;
  modal.searchInput?.setValue(modal.query);
  modal.inspectedKey=null; modal.inspectorClosed=false; modal.rowPage=0;
  modal.inspector?.classList.remove('cfs-detail-open');
  for (const parent of [...ancestors(path,plugin.data.settings.source),path]) modal.collapsedFolders.delete(parent);
  modal.showGroup(mode==='changes' && folder?'Changes':'All');
  modal.rowsEl.scrollTop=0;
  if (!folder && modal.reviewPage.matching.length===1) {
    // showGroup already rendered the sole comparison, including its diff.
    modal.inspector.addClass('cfs-detail-open');
    modal.inspector.focus();
  } else modal.rowsEl.focus();
}

function reviewActiveNote(plugin,checking) {
  const file=plugin.app.workspace.getActiveFile?.();
  if (!canReviewPath(plugin,file) || !lastPathReview(plugin) || staleReviewPath(plugin,file.path)) return false;
  if (!checking) void showPathReview(plugin,file);
  return true;
}

function registerPathReview(plugin) {
  if (!plugin.app.workspace?.on) return;
  plugin.registerEvent(plugin.app.workspace.on('file-menu',(menu,file)=>{
    if (!canReviewPath(plugin,file)) return;
    const path=file.path,scope=explorerScope(plugin);
    const add=(title,icon,mode)=>menu.addItem(item=>item.setTitle(plugin.t(title)).setIcon(icon)
      .onClick(()=>currentPathTarget(plugin,file,path,scope) && showPathReview(plugin,file,mode)));
    if (lastPathReview(plugin) && !staleReviewPath(plugin,path))
      add('Show last Confluence review for this path','list-tree','last');
    add('Review in Confluence Sync','arrow-right-left','refresh');
  }));
}

// Badges are a projection of the last review. They hold no content, credentials
// or write permissions. Virtualized explorer rows can be recycled at any time.
function explorerScope(plugin) {
  const settings = plugin.data.settings;
  return JSON.stringify([connectionContext(plugin),syncReviewModeKey(plugin),settings.excludedPaths,settings.downloadOnly]);
}

function explorerMarks(entries,source,checkedFolders) {
  const marks = new Map();
  for (const [path,mark] of entries) {
    if (!visibleSourcePath(path,source)) continue;
    for (const key of [source,...ancestors(path,source),path]) {
      const current = marks.get(key);
      if (!current) marks.set(key,{mark,count:1});
      else {
        current.count++;
        if (mark !== current.mark) current.mark = [mark,current.mark].includes('!') ? '!' : '•';
      }
    }
  }
  for (const path of checkedFolders??[]) if (!marks.has(path)) marks.set(path,{mark:'=',count:0});
  return marks;
}

function reviewExplorer(plugin,rows) {
  const state = plugin.explorerHints;
  if (state?.owner !== plugin) return;
  const entries = new Map(),checkedFolders=new Set(),source=plugin.data.settings.source;
  let complete=true;
  for (const row of rows) {
    const path = row.recovery?.from || changePath(row);
    if (!visibleSourcePath(path,source)) { if(row.group!=='Unchanged') complete=false; continue; }
    if (isSyncExcluded(plugin.data.settings,path+(row.kind==='folder'?'/':''))) continue;
    if (row.group === 'Unchanged') {
      if(row.kind==='folder') checkedFolders.add(path);
      for(const folder of ancestors(path,source)) checkedFolders.add(folder);
      checkedFolders.add(source);
      continue;
    }
    const mark = syncDisplayGroup(row)==='Kept'?'✓':row.group==='Conflict' || row.group==='Recovery' && !row.recovery?.selectable ? '!' :
      row.group==='Recovery' ? 'R' : row.group==='Incoming' ? '↓' : '↑';
    entries.set(path,entries.has(path) && entries.get(path)!==mark ? '!' : mark);
  }
  state.checkedFolders=complete?checkedFolders:null;
  state.scope=explorerScope(plugin); state.entries=entries; state.reviewed=new WeakSet([rows]);
  state.dirty=false; state.schedule(true);
}

function dirtyExplorer(plugin,file,oldPath) {
  const state=plugin.explorerHints;
  if (state?.owner !== plugin || !state.ready || plugin.unloaded || plugin.running) return;
  const settings=plugin.data.settings;
  if (!settings.source || !settings.folderUrl) return;
  if (state.scope!==explorerScope(plugin)) reviewExplorer(plugin,[]);
  let changed=false;
  for (const path of [oldPath,file?.path]) {
    if (!visibleSourcePath(path,settings.source) || isSyncExcluded(settings,path)) continue;
    if (path===oldPath || Array.isArray(file?.children)) {
      for (const key of state.entries.keys()) if (pathIn(key,path)) state.entries.delete(key);
    }
    if (state.entries.get(path)!=='·') { state.entries.set(path,'·'); changed=true; }
  }
  if (changed) { state.checkedFolders=null; state.dirty=true; state.schedule(true); }
}

function bindExplorerMark(plugin,badge,row,path,scope) {
  badge.setAttribute('role','button');
  badge.tabIndex=0;
  const activate=event=>{
    if (event.type==='keydown' && !['Enter',' '].includes(event.key)) return;
    event.stopPropagation(); event.preventDefault();
    if (event.repeat || plugin.unloaded || !badge.isConnected || badge.parentElement!==row ||
        row.getAttribute('data-path')!==path || explorerScope(plugin)!==scope) return;
    const file=plugin.app.vault.getAbstractFileByPath(path);
    if (canReviewPath(plugin,file)) void showPathReview(plugin,file,badge.dataset.kind==='='?'last':'changes');
  };
  badge.addEventListener('mousedown',event=>event.stopPropagation());
  badge.addEventListener('click',activate);
  badge.addEventListener('keydown',activate);
}

function paintExplorer(root,marks,plugin,bindings) {
  const scope=explorerScope(plugin), t=key=>plugin.t(key);
  const labels={'=':'No changes at last check','✓':'PC edits kept','↓':'To import','↑':'To upload','R':'Move or reconnect','!':'Needs attention',
    '·':'Local changes detected · Refresh','•':'Changed items'};
  for (const row of root.querySelectorAll('.nav-file-title[data-path], .nav-folder-title[data-path]')) {
    const path=row.getAttribute('data-path'),mark=marks.get(path);
    let badge=row.querySelector(':scope > .cfs-explorer-mark');
    if (!mark) { badge?.remove(); continue; }
    const old=bindings.get(badge);
    if (badge && (old?.path!==path || old.scope!==scope)) { badge.remove(); badge=null; }
    if (!badge) {
      badge=row.ownerDocument.createElement('span');
      badge.className='cfs-explorer-mark';
      bindings.set(badge,{path,scope});
      if (!plugin.data.settings.downloadOnly && (row.classList.contains('nav-folder-title') || /\.md$/i.test(path)))
        bindExplorerMark(plugin,badge,row,path,scope);
      row.appendChild(badge);
    }
    const text=mark.mark+(mark.count>1 ? ' '+mark.count : '');
    if (badge.textContent!==text) badge.textContent=text;
    if (badge.dataset.kind!==mark.mark) badge.dataset.kind=mark.mark;
    const title='Confluence · '+t(labels[mark.mark])+(mark.count?' ('+mark.count+')':'')+
      (badge.tabIndex===0?' · '+t('Open changes for this path'):'');
    if (badge.title!==title) { badge.title=title; badge.setAttribute('aria-label',title); }
  }
}

function registerExplorerHints(plugin) {
  const workspace=plugin.app.workspace;
  if (!workspace?.getLeavesOfType || typeof MutationObserver!=='function') return;
  const observers=new Map(),bindings=new WeakMap();
  let timer,disposed=false,marks=new Map(),dirty=false;
  const state=plugin.explorerHints={owner:plugin,scope:explorerScope(plugin),entries:new Map(),schedule};
  const remove=root=>{
    observers.get(root)?.disconnect(); observers.delete(root);
    for (const badge of root.querySelectorAll('.cfs-explorer-mark')) badge.remove();
  };
  function refresh() {
    timer=null;
    if (disposed || plugin.unloaded) return;
    const scope=explorerScope(plugin);
    if (state.scope!==scope) {
      state.scope=scope; state.entries.clear(); state.checkedFolders=null; state.reviewed=null; dirty=true;
      updateSyncTaskStatus(plugin);
    }
    if (dirty) { marks=explorerMarks(state.entries,plugin.data.settings.source,state.checkedFolders); dirty=false; }
    const roots=new Set(marks.size ? workspace.getLeavesOfType('file-explorer').map(leaf=>leaf.view?.containerEl).filter(Boolean) : []);
    for (const root of observers.keys()) if (!roots.has(root)) remove(root);
    for (const root of roots) {
      if (!observers.has(root)) {
        const observer=new MutationObserver(()=>schedule());
        observers.set(root,observer);
      }
      const observer=observers.get(root);
      observer.disconnect();
      paintExplorer(root,marks,plugin,bindings);
      observer.observe(root,{subtree:true,childList:true,attributes:true,attributeFilter:['data-path']});
    }
  }
  function schedule(rebuild=false) {
    dirty ||= rebuild;
    if (!timer && !disposed) timer=setTimeout(refresh,80);
  }
  plugin.registerEvent(workspace.on('layout-change',()=>schedule()));
  plugin.register(()=>{disposed=true;clearTimeout(timer);for (const root of observers.keys()) remove(root);
    state.entries.clear();plugin.explorerHints=null;});
  workspace.onLayoutReady(()=>{state.ready=true;schedule();});
}
