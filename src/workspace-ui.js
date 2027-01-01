// Navigation never owns a transfer. Every action below reuses the current
// controller or the existing settings dialogs, including their connection guards.
function openSyncHome(plugin) {
  if (hasSyncChangesWorkspace(plugin) && (plugin.syncTaskSessions.get('changes')?.opened ||
      connectionReadiness(plugin).ready && !plugin.data.folderRebuild)) {
    return openSyncChanges(plugin, {target:'tab', revealReview:plugin.syncTaskSessions.get('changes')?.review});
  }
  new SyncDashboard(plugin).open();
}

function syncIcon(host, name) {
  if (!name || typeof setIcon !== 'function') return;
  const icon = host.createSpan({cls:'cfs-ui-icon',attr:{'aria-hidden':'true'}});
  setIcon(icon, name);
  host.prepend(icon);
}

function syncTool(modal, host, label, icon, action, text = modal.t(label)) {
  const context = connectionContext(modal.plugin);
  const button = host.createEl('button',{cls:'cfs-tool',text,attr:{type:'button',title:modal.t(label)}});
  syncIcon(button, icon);
  button.disabled = Boolean(modal.busy);
  button.addEventListener('click', () => {
    if (modal.busy || !modal.opened || !modal.contentEl.contains(button)) return;
    try {
      assertConnection(modal.plugin,context);
      action();
    } catch (error) {
      modal.status = localizedError(error,modal.plugin.language);
      modal.render();
    }
  });
  return button;
}

function renderSyncHeader(modal) {
  const {plugin,contentEl,t} = modal;
  const bar = contentEl.createDiv({cls:'cfs-hub-bar'});
  const brand = bar.createEl('h2',{text:'Confluence Sync'});
  syncIcon(brand,'arrow-right-left');
  const name = activeConnectionName(plugin), source = plugin.data.settings.source;
  const context = bar.createDiv({cls:'cfs-sync-context'});
  if (modal.workspaceView && plugin.data.connections) {
    const button = syncTool(modal,context,'Add or manage connections','chevrons-up-down',()=>{
      new ConnectionsModal(plugin,()=>{ if (modal.opened) modal.render(); }).open();
    },name);
    button.setAttribute('aria-label',t('Add or manage connections')+' · '+name);
    button.title = button.getAttribute('aria-label');
  } else context.createEl('strong',{text:name});
  context.createSpan({text:source,attr:{title:t('PC: {path}',{path:source})}});
  if (plugin.data.settings.downloadOnly) bar.createSpan({cls:'cfs-mode',text:t('Download only')});
  const utilities = bar.createDiv({cls:'cfs-hub-tools'});
  renderOfflineHtmlTool(modal,utilities);
  syncTool(modal,utilities,'Activity and backups','history',()=>modal.openHistory());
  syncTool(modal,utilities,'Open setup wizard','settings-2',()=>{
    openConnectionSetup(plugin,()=>{ if (modal.opened) modal.render(); });
  });
  renderSyncChangesWindowAction(modal,utilities);
}

// Keep the existing action buttons (including confirmation and cancellation).
// Extra guidance is only useful before a review, not above every comparison.
function renderSyncActions(modal, allowTransfers) {
  const toolbar = new Setting(modal.contentEl);
  const home = !modal.review && !modal.busy && allowTransfers;
  toolbar.settingEl.addClass('cfs-scan-tools');
  if (home) toolbar.settingEl.addClass('cfs-start-actions');
  const action = (label, icon, hint, callback, primary = false) => toolbar.addButton(button => {
    button.setButtonText(modal.t(label)).setDisabled(modal.busy).onClick(callback);
    if (primary) button.setCta();
    syncIcon(button.buttonEl,icon);
    if (home) {
      button.buttonEl.dataset.hint = modal.t(hint);
      button.buttonEl.setAttribute('aria-description',modal.t(hint));
    }
  });
  action('Check changes','refresh-cw','Compare this folder with Confluence.',()=>modal.recheck(),true);
  if (!allowTransfers) return;
  modal.canReviewUploads = true;
  if (home && !modal.plugin.data.settings.downloadOnly)
    action('Sync plan','arrow-right-left','Check both directions, then review each step.',async()=>{
      const context=connectionContext(modal.plugin);
      await modal.load(false);
      if (modal.opened && !modal.backgrounded && modal.review && !modal.review.pageOrder?.pending &&
          !modal.busy && context===connectionContext(modal.plugin)) new TeamPlanModal(modal).open();
    });
  action('Review latest download','arrow-down-to-line','Review team edits and moves.',()=>applyLatestImportFromModal(modal));
  action('Review uploads','arrow-up-from-line','Choose local changes to publish.',()=>modal.reviewUploads());
}

function renderSyncTools(modal,{showDownloads,pendingReload,titleOnly}) {
  const {contentEl,plugin,t,busy} = modal;
  const downloadOnly = plugin.data.settings.downloadOnly;
  const advanced = contentEl.createEl('details',{cls:'cfs-advanced-entry'});
  advanced.createEl('summary',{text:t('More sync tools')});
  advanced.open = Boolean(modal.advancedOpen);
  advanced.addEventListener('toggle',()=>{
    if (contentEl.contains(advanced)) modal.advancedOpen = advanced.open;
  });
  const group = label => {
    const details = advanced.createEl('details',{cls:'cfs-tool-section'});
    details.createEl('summary',{text:t(label)});
    return details;
  };
  const open = callback => () => {
    if (modal.busy || !modal.opened || !contentEl.contains(advanced)) return;
    try { activateRemoteConnection(plugin,modal); callback(); }
    catch (error) { modal.status=localizedError(error,plugin.language); modal.render(); }
  };
  const action = (label,callback,disabled=false) => button =>
    button.setButtonText(t(label)).setDisabled(busy || disabled).onClick(callback);

  const timing=plugin.lastAutoTiming;
  if (timing && timing.context===connectionContext(plugin)) {
    const details=group('Last automatic check');
    details.createEl('p',{text:timing.time+' · '+timingHighlights(t,timing.summary,timing.folder)});
    renderReviewTimings({t,lastSlowFolder:timing.folder},details,timing.summary);
  }
  const scope = group('Check scope and exclusions');
  if (plugin.app?.loadLocalStorage && plugin.app.saveLocalStorage)
    void renderCheckSchedule(group('Scheduled checks on this PC'),plugin,busy);
  if (!downloadOnly) new Setting(scope).setName(t('Additional checks'))
    .setDesc(t('Check downloads to skip upload preparation. Check all content if a normal review missed an edit.'))
    .addButton(action('Check downloads',()=>modal.recheck(false,true)))
    .addButton(action('Check all content',()=>modal.recheck(true)));
  if (plugin.data.connections?.[plugin.data.activeConnectionId])
    new Setting(scope).setName(t('Folder rules')).addButton(action('Folder rules',()=>new FolderRulesModal(modal).open()));
  new Setting(scope).setName(t('Excluded rules: {count}',{count:syncExclusionRules(plugin.data.settings).length})).addButton(action('Sync exclusions',()=>modal.openExclusions()));
  new Setting(scope).setName(t('Connection and access')).addButton(action('Open access details',open(()=>new AccessModal(plugin).open())));

  const recovery = group('Recovery and new copies');
  if (showDownloads && !downloadOnly) renderDownloadControls(modal,{inline:true,resetHost:modal.review ? recovery : contentEl});
  renderSyncRecoveryTools(modal,recovery,{pendingReload,grouped:true});
  new Setting(recovery).setName(t('Connections and recovery'))
    .setDesc(t('Inspect or release saved page links on this PC.'))
    .addButton(action('Manage connections',open(()=>new MappingModal(plugin).open())));

  new Setting(advanced).setDesc(t('Backup copies do not update working notes or page links.'))
    .addButton(action('Page versions and snapshots',open(()=>new SyncDashboard(plugin,{versionsOnly:true}).open())));

  if (!downloadOnly) {
    const remote = group('Confluence management and full publication');
    renderRemoteItemsEntry(remote,plugin,busy,()=>{ modal.checkConnection(); modal.close(); });
    new Setting(remote).setName(t('Apply local folder structure')).setDesc(t('Move linked pages and review old empty folders.'))
      .addButton(action('Review folder structure',open(()=>new StructureModal(plugin).open()),titleOnly));
    new Setting(remote).setName(t('Publish entire folder from this PC'))
      .setDesc(t('Advanced · manual review and backup before replacing remote edits.'))
      .addButton(action('Review whole folder',open(()=>new AuthoritativeModal(plugin).open()),titleOnly));
    if (modal.review && !titleOnly &&
        (modal.recoveryResult || modal.review.incoming?.folderRows?.some(row => row.previousFolder))) {
      new Setting(remote).setName(t('Previous items need a separate cleanup review.'))
        .addButton(action('Review old empty folders',open(()=>{
          const panel = new StructureModal(plugin); panel.open(); void panel.load(true);
        })));
    }
  }
  if (modal.review && !modal.review.pageOrder?.pending)
    renderLocalFolderCleanupEntry(recovery,plugin,busy,()=>{modal.checkConnection();modal.close();});
}

function revealSyncTab(modal) {
  const strip = modal.tabsEl, tab = modal.tabButtons?.get(modal.group);
  if (!tab || !strip?.isConnected) return;
  const active=tab.getBoundingClientRect(), frame=strip.getBoundingClientRect();
  if (active.top<frame.top) strip.scrollTop+=active.top-frame.top;
  else if (active.bottom>frame.bottom) strip.scrollTop+=active.bottom-frame.bottom;
  if (active.left<frame.left) strip.scrollLeft+=active.left-frame.left;
  else if (active.right>frame.right) strip.scrollLeft+=active.right-frame.right;
}

function renderReviewDivider(modal,split) {
  const handle=split.createDiv({cls:'cfs-review-divider',attr:{role:'separator',tabindex:'0','aria-orientation':'vertical',
    'aria-label':modal.t('Resize document list'),'aria-valuemin':'28','aria-valuemax':'65',title:modal.t('Drag or use arrow keys. Double-click to reset.')}});
  const set=value=>{
    const width=modal.listWidth=Math.max(28,Math.min(65,Math.round(value)));
    split.style.setProperty('--cfs-list-width',width+'%');
    handle.setAttribute('aria-valuenow',String(width));
  };
  set(modal.listWidth??38);
  handle.addEventListener('pointerdown',event=>{
    if (event.button===0 && !modal.busy) {handle.setPointerCapture(event.pointerId);event.preventDefault();}
  });
  handle.addEventListener('pointermove',event=>{
    if (!handle.hasPointerCapture(event.pointerId) || modal.busy) return;
    const rect=split.getBoundingClientRect();
    if (rect.width) set((event.clientX-rect.left)*100/rect.width);
  });
  handle.addEventListener('dblclick',()=>set(38));
  handle.addEventListener('keydown',event=>{
    if (event.altKey || event.metaKey || event.ctrlKey || modal.busy) return;
    const next={ArrowLeft:modal.listWidth-3,ArrowRight:modal.listWidth+3,Home:28,End:65,Enter:38};
    if (Object.hasOwn(next,event.key)) { event.preventDefault();set(next[event.key]); }
  });
}

function renderReviewOutcome(modal,top,bench,counts) {
  const {review,t}=modal;
  if (modal.busy || review.pageOrder?.pending) return;
  const missing=review.holds?.missing;
  if (missing?.length) {
    const details=top.createEl('details',{cls:'cfs-missing-selections'});
    details.createEl('summary',{text:t('Cannot match {count} previous selections. Check location and access.',{count:missing.length})});
    details.addEventListener('toggle',()=>{
      if (!details.open || details.childElementCount>1) return;
      for (const path of missing) details.createEl('div',{text:path});
    });
  }
  if (review.rechecked || modal.latestResult?.review===review) {
    const remaining=['Both','Unavailable','Conflict','Recovery','Kept','Diagrams','Incoming','Outgoing'].filter(group=>counts[group]);
    if (remaining.length) {
      const bar=top.createDiv({cls:'cfs-outcome-actions'});
      for (const group of remaining) {
        const label=modal.groupLabels[group];
        resolutionButton(bar,t(label)+' · '+counts[group],()=>{
          if (!modal.opened || modal.busy || modal.review!==review || !bar.isConnected) return;
          modal.kindFilter=modal.query='';modal.searchInput.setValue('');
          modal.showGroup(group);modal.tabButtons.get(group)?.focus();
        });
      }
    }
  }
  if (review.rows.length!==counts.Unchanged || review.accessSkipped || review.reviewPath ||
      review.recheckKeys?.size || missing?.length || review.aliasLinks || review.publication?.nameIssue ||
      review.pageOrder?.plans?.length || review.recovery?.deferReason || review.recovery?.rows?.length ||
      modal.latestResult?.scoped || modal.group!=='Changes' || modal.selected.size ||
      modal.query || modal.kindFilter || modal.restoreInspection || reviewRecoveryReports.has(review)) return;
  const summary=modal.quietSummary=modal.contentEl.createDiv({cls:'cfs-quiet-summary'});
  bench.before(summary);
  modal.contentEl.classList.add('cfs-clean');
  if (modal.checkStamp) summary.appendChild(modal.checkStamp);
  summary.createEl('strong',{text:t(modal.incomingOnly?'No downloads at last check':'No changes at last check')});
  resolutionButton(summary,t('Show checked items ({count})',{count:review.rows.length}),()=>{
    if (modal.busy || !summary.isConnected || modal.review!==review) return;
    modal.showGroup('All');modal.tabButtons.get('All')?.focus();
  });
}

function renderSyncNavigation(modal,host) {
  const icons = {Changes:'list-filter',Recheck:'list-restart',Diagrams:'image',Selected:'list-checks',Incoming:'arrow-down',Outgoing:'arrow-up',
    Recovery:'folder-sync',Kept:'shield-check',Both:'git-merge',Unavailable:'cloud-off',Conflict:'triangle-alert',All:'files',Unchanged:'check-check'};
  const nav = host.createDiv({cls:'cfs-review-nav'});
  nav.appendChild(modal.tabsEl);
  if (reviewTimes.has(modal.review)) {
    modal.checkStamp = nav.createDiv({cls:'cfs-check-stamp',attr:{role:'status'}});
    updateCheckStamp(modal);
  }
  const orientation = () => {
    const tabs = modal.tabsEl;
    if (!tabs?.isConnected) return;
    const vertical = tabs.ownerDocument.defaultView.getComputedStyle(tabs).flexDirection==='column';
    tabs.setAttribute('aria-orientation', vertical ? 'vertical' : 'horizontal');
    revealSyncTab(modal);
  };
  const Observer = host.ownerDocument.defaultView.ResizeObserver;
  if (Observer) {
    modal.navObserver = new Observer(orientation);
    modal.navObserver.observe(modal.tabsEl);
  }
  for (const [key,button] of modal.tabButtons) syncIcon(button,icons[key]);
  return host.createDiv({cls:'cfs-review-main'});
}

// A background task can replace the status-bar summary. Keep the displayed
// check time tied to this review without persisting any additional state.
const reviewTimes = new WeakMap();
function updateCheckStamp(modal) {
  const time = reviewTimes.get(modal.review);
  if (!time || !modal.checkStamp) return;
  const summary = modal.plugin.syncSummary;
  const dirty = summary?.context===connectionContext(modal.plugin) && summary.dirty;
  modal.checkStamp.classList.toggle('is-stale', Boolean(dirty));
  modal.checkStamp.textContent = dirty ? modal.t('Local changes detected · Refresh') :
    modal.t('Last check · {time}',{time});
}
