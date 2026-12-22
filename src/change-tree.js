// UI projections never become write plans. Selection is by the reviewed keys,
// including off-page descendants of a folder, limited to the active filter.
function changePath(row) {
  return row.path || row.recovery?.to || row.recovery?.from || '';
}
function changeKind(row) {
  if (row.incoming?.blocker === 'unavailable') return ['?', 'Unable to verify'];
  if (row.group === 'Conflict') return ['!', 'Needs attention'];
  if (row.incoming?.restoreMissing) return ['D', 'Local copy missing'];
  if (row.group === 'Unchanged') return ['=', 'Unchanged'];
  if (row.group === 'Recovery' || row.outgoing?.move || row.outgoing?.renamedFrom) return ['R','Move or reconnect'];
  if (row.outgoing?.status === 'New' || row.incoming?.original === null ||
      row.incoming?.status === 'New remote folder') return ['A','Added'];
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
    branch.open = true;
    const summary = branch.createEl('summary');
    summary.createSpan({text:path.split('/').at(-1),attr:{title:path}});
    summary.createSpan({cls:'cfs-branch-count',text:String(members.length)});
    const eligible = members.filter(row=>modal.eligible(row));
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
        const clear = selected();
        for (const row of eligible) {
          if (clear) modal.selected.delete(row.key);
          else modal.selected.add(row.key);
        }
        // Preserve collapsed branches, scroll position and keyboard focus.
        for (const row of eligible) modal.rowToggles.get(row.key)?.setValue(!clear);
        modal.updateActions();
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

function inspectChange(modal, row, button) {
  const host = modal.inspector, t = modal.t;
  if (!host || !modal.review || !modal.review.rows.includes(row)) return;
  modal.inspectButton?.setAttribute('aria-pressed','false');
  modal.inspectButton = button;
  button.setAttribute('aria-pressed','true');
  modal.inspectedKey = row.key;
  host.empty(); host.hidden = false;
  const [mark,kind] = changeKind(row);
  const header = host.createDiv({cls:'cfs-inspect-head'});
  header.createEl('strong',{text:mark+' · '+t(kind)});
  header.createEl('button',{text:t('Close'),attr:{type:'button'}}).addEventListener('click',()=>{
    host.hidden = true; host.empty(); modal.inspectedKey = null;
    button.setAttribute('aria-pressed','false'); button.focus();
  });
  const from = row.outgoing?.renamedFrom || row.recovery?.from || row.path;
  const to = row.recovery?.to || row.incoming?.proposedPath || row.path;
  host.createEl('p',{cls:'cfs-inspect-path',text:from && to && from!==to ? from+' → '+to : to || from || row.title});
  if (row.id) host.createEl('p',{cls:'cfs-field-hint',text:'Confluence · '+row.id+(row.incoming?.version?' · v'+row.incoming.version:'')});
  const local = row.recovery?.localText ?? row.incoming?.original ?? modal.review.newLocalText?.get(row.path);
  const remote = row.recovery?.remoteText ?? row.incoming?.remote;
  if (typeof remote==='string' || row.outgoing?.status==='New' && typeof local==='string') {
    renderTextDiff(host,syncRecoveryComparable(local??''),syncRecoveryComparable(remote??''),t);
  } else if (row.reason) host.createEl('p',{text:t(row.reason)});
  if (row.group==='Outgoing' && row.outgoing?.content && row.outgoing?.move)
    host.createEl('p',{text:t('Update content')});
  host.scrollTop = 0;
}
function changeInspectorButton(modal,item,row) {
  const [mark,label] = changeKind(row);
  const button = item.createEl('button',{cls:'cfs-inspect-button',attr:{type:'button','aria-pressed':'false',
    'aria-label':modal.t('Inspect change')+' · '+(changePath(row)||row.title)}});
  button.createSpan({cls:'cfs-change-mark',text:mark});
  button.createSpan({text:modal.t(label)});
  button.addEventListener('click',()=>inspectChange(modal,row,button));
  if (modal.inspectedKey===row.key) inspectChange(modal,row,button);
}

// Vault events are hints only. They must never advance a comparison baseline
// or grant permission to write. The authoritative review also checks disk.
function noteLocalActivity(plugin, file, oldPath) {
  if (!plugin.syncTaskStatusEl || plugin.unloaded || plugin.running || !plugin.syncSummary) return;
  const settings = plugin.data.settings;
  if (![file?.path,oldPath].some(path=>visibleSourcePath(path,settings.source) && !isSyncExcluded(settings,path))) return;
  if (plugin.syncSummary.context !== connectionContext(plugin) || plugin.syncSummary.dirty) return;
  plugin.syncSummary.dirty = true;
  plugin.syncSummary.text = plugin.t('Local changes detected · Refresh');
  updateSyncTaskStatus(plugin);
}

function registerPathReview(plugin) {
  if (!plugin.app.workspace?.on) return;
  plugin.registerEvent(plugin.app.workspace.on('file-menu',(menu,file)=>{
    const path = file?.path, settings = plugin.data.settings;
    if (settings.downloadOnly || !settings.source || !visibleSourcePath(path,settings.source) ||
        !(file.extension?.toLowerCase()==='md' || Array.isArray(file.children)) ||
        isSyncExcluded(settings,path+(Array.isArray(file.children)?'/':''))) return;
    const context = connectionContext(plugin);
    menu.addItem(item=>item.setTitle(plugin.t('Review in Confluence Sync')).setIcon('arrow-right-left')
      .onClick(async()=>{
        if (plugin.unloaded || context!==connectionContext(plugin) || file.path!==path) return;
        const modal = await openSyncChanges(plugin);
        if (!modal || context!==connectionContext(plugin)) return;
        if (modal.busy || modal.selected.size || modal.requestedImportIds) {
          new Notice(plugin.t('Finish or refresh the current changes review before opening another selection.'));
          return;
        }
        modal.query = 'path:' + path;
        modal.group = 'All'; modal.userGroupChosen = true;
        await modal.load(false);
      }));
  }));
}
