// Diagnostic evidence lives only as long as the review. Never turn a title
// match into page ownership or reuse it to approve a publication.
const duplicateNotes = new WeakMap();
function suggestedPageTitle(path,title,source,names) {
  const [,prefix,body]=/^(\d+[.\-]\s*)?(.+)$/.exec(title)??[];
  if (!body) return '';
  const parents=parentPath(path).slice(source.length+1).split('/').reverse();
  let qualifier='';
  for (const part of parents) {
    const name=part.replace(/^\d+[.\-]\s*/, '').trim();
    if (!name) continue;
    qualifier=qualifier?name+' '+qualifier:name;
    const value=normalized((prefix??'')+qualifier+' '+body);
    if (!names.has(syncPathFold(value))) {
      try { return checkedPageTitle(value); } catch { /* Try another parent or request manual input. */ }
    }
  }
  return '';
}

function attentionStep(row) {
  const cause=row.blocker || row.incoming?.blocker || row.outgoing?.blocker;
  if (duplicateNotes.get(row)?.reserved) return ['Publishing title already in use','Check the existing connection if this is the same document. For a separate document, choose a new publishing title below.','duplicates'];
  if (duplicateNotes.has(row)) return ['Duplicate document title','Compare the paths below. Keep the connected note and distinguish the other names.','duplicates'];
  if (row.incoming?.interrupted || cause==='working-import')
    return ['Interrupted download','Review the saved link before resuming this download. Keep your PC copy.','mapping'];
  if ([cause,row.incoming?.blocker,row.outgoing?.blocker].includes('html-link'))
    return ['Check the HTML attachment',HTML_ISSUES[row.incoming?.htmlIssue??row.outgoing?.htmlIssue] ?? HTML_ISSUES.attachment,'html'];
  if (cause==='local-only') return ['Local only','Keep the publication flag to skip uploads. To share this note, review its contents and remove the flag in the local document before checking again.','local'];
  if (cause==='access-denied' || cause==='unavailable') return ['Could not check','Check access and try again. An unavailable page may still exist.','access'];
  if (cause==='pull-only') return ['Folder rules','This folder only accepts downloads. Keep local edits and check the folder rule before publishing.','rules'];
  if (cause==='alias-unconfirmed') return ['Review folder names','Check the actual folder titles in Confluence before publishing.','names'];
  if (cause==='remote-structure' || row.recovery) return ['Review connection changes',
    row.recovery?.localCandidates?.length?'Choose the moved PC note below and confirm its identity.':
    row.recovery?.candidates?.length?'Compare the replacement candidates below before confirming a connection.':
    'Compare the previous path and page ID with the current location. Keep both copies until the link is verified.','location'];
  if (cause==='occupied-local-path') return ['PC path already in use','Open the existing note. If it is the same document, review the connection. Otherwise move it to a different path and check again.','mapping'];
  if (['ambiguous-links','missing-baseline','remote-removed','sync-content-review'].includes(cause))
    return ['Review saved document links','Match the PC path to the correct page ID. Do not connect notes by title alone.','mapping'];
  if (cause==='local-assets' || cause==='remote-attachments')
    return ['Attachments and formatting','Check the images and attachments on both sides. Keep both copies until you know which files to use.','compare'];
  if (cause==='review-changed' || cause==='remote-version' || cause==='both-changed')
    return ['Check the latest version','Compare the latest PC and Confluence versions before choosing what to keep.','compare'];
  return ['Next step','Save any open edits and check this item again. If it is still blocked, check the PC path and saved page link.','mapping'];
}

function attentionButton(modal,host,label,run,params) {
  const review=modal.review,context=connectionContext(modal.plugin);
  const button=resolutionButton(host,modal.t(label,params),async()=>{
    if (!modal.opened || modal.busy || !button.isConnected || modal.review!==review) return;
    try {
      assertConnection(modal.plugin,context);
      if (modal.connectionContext!==context) throw new SyncError(CONNECTION_STALE);
      await run(button);
    } catch (error) { new Notice(localizedError(error,modal.plugin.language)); }
  });
  button.disabled=Boolean(modal.busy);
  return button;
}

function renderAttention(modal,host,row) {
  const {t,plugin}=modal, [title,hint,kind]=attentionStep(row);
  const box=host.createDiv({cls:'cfs-attention'});
  box.createEl('strong',{text:t(title)});
  box.createEl('p',{text:t(hint)});
  const controls=box.createDiv({cls:'cfs-attention-actions'});
  const action=(label,run)=>attentionButton(modal,controls,label,run);
  const path=row.recovery?.from || row.path;
  const original=row.incoming?.original;
  if (kind==='html' && (original?.includes(HTML_REFERENCE) || original?.includes('pageId='+row.id) ||
      row.incoming?.htmlIssue==='pending' || row.outgoing?.htmlIssue==='pending'))
    action('Choose local HTML',()=>new HtmlLinkModal(modal,row).open());
  if (kind==='duplicates') renderDuplicateHelp(modal,box,row);
  if (kind==='access') action('Open access details',()=>new AccessModal(plugin).open());
  const failed=row.incoming?.accessFailure??row.outgoing?.accessFailure;
  if (failed) renderAccessHelp(modal,box,failed,false);
  if (kind==='rules' && plugin.data.connections?.[plugin.data.activeConnectionId])
    action('Folder rules',()=>new FolderRulesModal(modal).open());
  if (kind==='names') action('Review folder names',()=>new FolderNameAlignmentModal(plugin).open());
  if (kind==='location' && !row.recovery && modal.review.rows.some(item=>item.group==='Recovery'))
    action('Review connection changes',()=>modal.showGroup('Recovery'));
  if (kind==='mapping' || kind==='location' && !row.recovery || kind==='duplicates' && (row.id || duplicateNotes.get(row)?.reserved))
    action('Review saved document links',()=>{
      const panel=new MappingModal(plugin);
      panel.filter=path || row.id || row.title;
      panel.open();
      return panel.load(path);
    });
  if (path && modal.app.vault.getFileByPath(path)) action('Open local document',()=>{
    const file=modal.app.vault.getFileByPath(path);
    if (file) return modal.app.workspace.getLeaf(false).openFile(file);
  });
  if (row.kind!=='folder' && !row.recovery && /^\d+$/.test(row.id))
    action('Open current connection',()=>{
      const {origin}=confluenceTarget(plugin.data.settings.folderUrl);
      window.open(origin+'/wiki/pages/viewpage.action?pageId='+row.id,'_blank','noopener');
    });
  const retry=kind==='access'?'Recheck access':'Recheck this item';
  action(retry,button=>recheckAttention(modal,row,button,retry));
  box.appendChild(controls);
}

async function recheckAttention(modal,row,button,retry) {
  const {t,plugin}=modal;
  if ((modal.mermaidDrafts.size || modal.orderSelection?.size || modal.selectedRows('Recovery').length) &&
      !await confirmSyncTask(modal,t(retry),t('Refresh and discard unsaved diagram settings, move and ordering choices?'),t(retry))) return;
  if (!button.isConnected || !modal.opened || modal.busy || !modal.review?.rows.includes(row)) return;
  assertConnection(plugin,modal.connectionContext);
  modal.query=modal.kindFilter='';modal.userGroupChosen=false;modal.initialGroupChosen=false;
  await modal.recheck(false,modal.incomingOnly,row);
}

const TITLE_REVIEW_STALE='The note, duplicate paths or connection changed. Check changes again before saving titles.';
const TITLE_RESERVED='Choose a different title. This name is already used or reserved.';
const TITLE_INVALID='Enter a portable title without .md, path separators or reserved characters.';

function checkedPageTitle(title) {
  try {
    if (typeof title!=='string' || /\.md$/i.test(title) || /[\[\]#^|]/.test(title)) throw new Error();
    return workingComponent(title);
  } catch { throw new SyncError(TITLE_INVALID); }
}

// Before publishing, the preference is scoped to one local path. Once claimed,
// the page ID and its existing mapping own the local name.
function sourcePageTitle(profile,file) {
  const key='file:'+file.path, entry=profile?.pages?.[key];
  const local=normalized(file.basename??file.path.split('/').at(-1).replace(/\.md$/i,''));
  if (entry?.id) return entry.localName===local ? workingComponent(entry.title) : local;
  const pending=profile?.pageTitles?.[key];
  return pending===undefined ? local : checkedPageTitle(pending);
}

// Claim only after publication or recovery has independently verified the page.
function claimPageTitle(profile,key,entry) {
  const title=profile.pageTitles?.[key];
  if (title===undefined) return;
  if (!entry.id || entry.title!==title) throw new SyncError(TITLE_REVIEW_STALE);
  entry.localName=normalized(key.split('/').at(-1).replace(/\.md$/i,''));
  delete profile.pageTitles[key];
  if (!Object.keys(profile.pageTitles).length) delete profile.pageTitles;
}

function mappedPageName(entry,page) {
  return entry?.localName && entry.id===String(page.id) && entry.title===page.title ?
    workingComponent(entry.localName) : workingComponent(page.title);
}

function titleBlocker(row) {
  return ['duplicate-title','reserved-title'].includes(row.outgoing?.blocker);
}

function indexDuplicateTitles(review,tree,profile,catalog) {
  const groups=new Map(), names=new Set();
  for (const row of review.rows) {
    if (!row.outgoing || row.outgoing.path!==row.path || row.recovery || row.blocker) continue;
    const conflict=row.group==='Conflict' && titleBlocker(row);
    const pending=row.group==='Outgoing' && profile.pageTitles?.['file:'+row.path];
    if (!conflict && !pending) continue;
    const title=row.outgoing.title,key=title.toLowerCase();
    if (!groups.has(key)) groups.set(key,{title,peers:[],names,reserved:false});
    if (row.outgoing.blocker==='reserved-title') groups.get(key).reserved=true;
  }
  if (!groups.size) return;
  const notes=uniqueSyncRows(tree.notes,note=>note.path), byPath=uniqueSyncRows(review.rows);
  for (const {path,title} of tree.namespaceNotes??tree.notes) {
    names.add(syncPathFold(title));
    const info=groups.get(title.toLowerCase());
    if (!info) continue;
    const note=notes.get(path),entry=profile.pages['file:'+path],row=byPath.get('file:'+path);
    const locked=!!entry || !note || !row || !!row.id || !!row.incoming || !!row.blocker || row.outgoing?.path!==path ||
      !(row.group==='Outgoing' || row.group==='Conflict' && titleBlocker(row));
    const lockReason=entry?.id?'Already connected · Keep this title':
      row?.blocker==='pull-only'?'Download only · Title kept':
      row?.outgoing?.blocker==='local-only'?'Local only':
      row?.incoming?'Review saved document links':'Review this path in the full folder check';
    info.peers.push({path,id:entry?.id,title,file:note?.file,hash:note?.sourceHash,locked,lockReason});
    if (!locked) duplicateNotes.set(row,info);
  }
  for (const path of tree.hierarchy??[]) names.add(syncPathFold(path.split('/').at(-1)));
  for (const remote of catalog.values()) if (remote.title) names.add(syncPathFold(remote.title));
  // Allow an already connected sibling to open the same form, without hiding
  // its own recovery, permissions or text conflict actions.
  for (const row of review.rows) {
    if (row.group!=='Conflict' || !row.id || row.blocker || row.recovery || !titleBlocker(row) ||
        row.incoming && row.incoming.status!=='Unchanged') continue;
    const info=groups.get(row.outgoing.title.toLowerCase());
    if (info?.peers.some(peer=>!peer.locked)) duplicateNotes.set(row,info);
  }
}

function titleGroups(review,row,all) {
  const first=duplicateNotes.get(row);
  if (!first) throw new SyncError(TITLE_REVIEW_STALE);
  const groups=new Set([first]);
  if (all && row.group==='Conflict') for (const other of review.rows) {
    const info=duplicateNotes.get(other);
    if (info && other.group==='Conflict') groups.add(info);
  }
  return [...groups];
}

function titleChoices(groups,values) {
  const seen=new Set(groups[0].names),changes=[];
  for (const info of groups) {
    let taken=info.reserved || info.peers.some(peer=>peer.locked);
    for (const peer of info.peers) {
      if (peer.locked) continue;
      if (!values.has(peer.path)) throw new SyncError(TITLE_REVIEW_STALE);
      try {
        const title=checkedPageTitle(normalized(values.get(peer.path).trim()));
        if (title===peer.title) {
          if (taken) throw new SyncError(TITLE_RESERVED);
          taken=true;
          continue;
        }
        if (seen.has(syncPathFold(title))) throw new SyncError(TITLE_RESERVED);
        seen.add(syncPathFold(title));
        changes.push({peer,title,info});
      } catch (error) { error.titlePath=peer.path;throw error; }
    }
  }
  if (!changes.length) throw new SyncError('Enter a new Confluence title.');
  return changes;
}

async function savePageTitles(plugin,review,row,values,check,all=false) {
  const groups=titleGroups(review,row,all);
  const stale=()=>{throw new SyncError(TITLE_REVIEW_STALE);};
  if (!review.rows.includes(row) || review.mode==='incoming') stale();
  const changes=titleChoices(groups,values);
  const {app,data}=plugin, {vault}=app;
  const currentConfig=()=>({...validatedConfig(data.settings),connectionId:data.activeConnectionId,folderRules:readTeamRules(plugin)});
  const config=currentConfig();
  const target=publicationTarget(config), prior=data.profiles[target];
  const profile=prior??{pages:{},folders:{},imports:{}};
  const state=JSON.stringify(profile);
  const guard=()=>{
    check();
    if (plugin.data!==data || data.profiles[target]!==prior || data.settings.autoPublish || data.settings.downloadOnly ||
        review.target!==target || review.settingsProof!==syncExecutionSettings(currentConfig()) || data.folderRebuild ||
        freshPending(data) || cleanupPending(data) || plugin.renameEvents?.length ||
        profile.linkRepair || profile.reconnect || profile.renameConflicts?.length) stale();
  };
  guard();checkConnectionScopes(data,config);assertLocalPathWritersReady(profile);
  if (!(await assertSyncIndexReady(app,config,guard)).verified) throw syncIndexStale();
  const paths=new Set(changes.map(({peer})=>peer.path));
  teamCheckPaths(config,profile,paths);
  const texts=new Map();
  const reviewed=uniqueSyncRows(review.rows);
  for (const {peer,info} of changes) {
    const item=reviewed.get('file:'+peer.path);
    if (!item || duplicateNotes.get(item)?.peers!==info.peers || item.id || item.incoming ||
        !['Conflict','Outgoing'].includes(item.group)) stale();
    assertSyncIncluded(config,peer.path);
    if (profile.pages['file:'+peer.path] || vault.getFileByPath(peer.path)!==peer.file ||
        physicalPathOwners(data.profiles,peer.path).some(owner=>owner.target!==target)) stale();
    const {mtime,size}=peer.file.stat??{};
    const text=await vault.read(peer.file);
    if (await digest(text)!==peer.hash) stale();
    texts.set(peer,{text,mtime,size});
  }
  guard();
  if (state!==JSON.stringify(profile)) stale();
  const root=vault.getFolderByPath(config.source);
  if (!root) stale();
  const files=sourceMarkdownFiles(root,config.source,config), titles=new Set();
  const siblings=new Map(groups.map(info=>[info.title.toLowerCase(),new Set()]));
  for (const file of files) {
    const current=sourcePageTitle(profile,file);
    siblings.get(current.toLowerCase())?.add(file.path);
    if (!paths.has(file.path)) titles.add(syncPathFold(current));
  }
  for (const info of groups) {
    const current=siblings.get(info.title.toLowerCase());
    if (current.size!==info.peers.length || !info.peers.every(p=>current.has(p.path) &&
        p.id===profile.pages['file:'+p.path]?.id)) stale();
  }
  for (const folder of sourceFolderPaths(root,config.source,config)) titles.add(syncPathFold(folder.split('/').at(-1)));
  const next={...profile.pageTitles};
  for (const {peer,title} of changes) {
    if (titles.has(syncPathFold(title))) throw new SyncError(TITLE_RESERVED);
    const {text,mtime,size}=texts.get(peer);
    if (vault.getFileByPath(peer.path)!==peer.file || peer.file.path!==peer.path ||
        peer.file.stat?.mtime!==mtime || peer.file.stat?.size!==size || !editorMatches(app,peer.path,text)) stale();
    if (title===normalized(peer.file.basename)) delete next['file:'+peer.path];
    else next['file:'+peer.path]=title;
  }
  const before=profile.pageTitles;
  if (Object.keys(next).length) profile.pageTitles=next; else delete profile.pageTitles;
  data.profiles[target]=profile;
  try { await plugin.persist(); }
  catch (error) {
    if (data.profiles[target]===profile) {
      if (!prior) delete data.profiles[target];
      else if (before) profile.pageTitles=before;
      else delete profile.pageTitles;
    }
    throw error;
  }
}

function renderDuplicateHelp(modal,box,row) {
  const {plugin,t,review}=modal,groups=titleGroups(review,row,true);
  const form=box.createDiv({cls:'cfs-title-form'});
  const fields=new Map(),names=new Set(groups[0].names);
  const appendGroup=(host,info)=>{
    if (groups.length>1) host.createEl('strong',{text:info.title});
    for (const peer of info.peers) {
      const line=host.createDiv({cls:'cfs-title-row'});
      line.createEl('bdi',{text:peer.path,attr:{title:peer.path}});
      if (peer.locked) {
        line.createSpan({text:t(peer.lockReason)});
        continue;
      }
      const suggestion=row.group==='Outgoing'?peer.title:
        suggestedPageTitle(peer.path,normalized(peer.file.basename),plugin.data.settings.source,names);
      if (suggestion) names.add(syncPathFold(suggestion));
      const field=line.createEl('input',{attr:{type:'text','aria-label':t('Confluence title for {path}',{path:peer.path}),
        placeholder:t('Enter a new Confluence title.')}});
      field.value=suggestion;field.disabled=!!modal.busy;
      fields.set(peer.path,field);
      const hint=line.createDiv({cls:'cfs-title-error',attr:{role:'alert'}});
      field.addEventListener('input',()=>{field.removeAttribute('aria-invalid');hint.textContent='';});
    }
  };
  appendGroup(form,groups[0]);
  if (!fields.size) return;
  let all=false;
  if (groups.length>1) {
    const more=form.createDiv();
    const toggle=attentionButton(modal,form,'Include other duplicate titles ({count})',button=>{
      all=!all;
      if (all && !more.hasChildNodes()) {
        for (const field of fields.values()) names.add(syncPathFold(field.value.trim()));
        for (const group of groups.slice(1)) appendGroup(more,group);
      }
      more.hidden=!all;
      button.setAttribute('aria-expanded',String(all));
      button.textContent=all?t('Review this title only'):t('Include other duplicate titles ({count})',{count:groups.length-1});
    },{count:groups.length-1});
    toggle.setAttribute('aria-expanded','false');
    toggle.addClass('cfs-more-titles');
  }
  form.createEl('p',{text:t('Only the Confluence titles are saved on this PC. Local names and links stay unchanged. Review uploads separately.')});
  if (plugin.data.settings.autoPublish) {
    form.createEl('p',{text:t('Turn off automatic publication before changing page titles.')});
    return;
  }
  const status=form.createDiv({attr:{role:'status'}});
  const save=attentionButton(modal,form,'Review Confluence titles',async button=>{
    const batch=all, included=batch?groups:[groups[0]];
    const values=new Map();
    for (const group of included) for (const peer of group.peers) if (!peer.locked) {
      const input=fields.get(peer.path);
      input.removeAttribute('aria-invalid');input.nextElementSibling.textContent='';
      values.set(peer.path,input.value);
    }
    status.textContent='';
    let started=false,transfer;
    try {
      const changes=titleChoices(included,values);
      const message=[t('Local files keep their names. Nothing will be uploaded now.'),
        ...changes.map(({peer,title})=>peer.path+' → '+title)];
      if (modal.mermaidDrafts.size || modal.orderSelection?.size || modal.selectedRows('Recovery').length)
        message.push(t('Refresh and discard unsaved diagram settings, move and ordering choices?'));
      button.disabled=true;
      if (!await confirmSyncTask(modal,t('Review Confluence titles'),message.join('\n\n'),t('Save titles and recheck'))) return;
      const guard=()=>{
        assertConnection(plugin,modal.connectionContext);
        if (modal.review!==review || !modal.opened || !button.isConnected || modal.cancelled ||
            batch!==all || [...values].some(([path,value])=>fields.get(path).value!==value)) throw new SyncError(TITLE_REVIEW_STALE);
      };
      guard();
      if (modal.busy) return;
      started=true;modal.busy=true;
      await plugin.exclusive(()=>savePageTitles(plugin,review,row,values,guard,batch),{fresh:true});
      guard();
      transfer=selectionRecheck(review,modal.selected,t('Confluence titles saved on this PC. Review uploads to publish them.'));
      transfer.changedKey='file:'+changes[0].peer.path;
    } catch(error) {
      const field=fields.get(error.titlePath);
      const message=localizedError(error,plugin.language);
      if (field) {
        field.setAttribute('aria-invalid','true');
        field.nextElementSibling.textContent=message;
        field.focus();
      } else status.textContent=message;
    } finally {
      if (started) modal.busy=false;
      button.disabled=false;
    }
    if (transfer) {
      modal.query=modal.kindFilter='';
      await modal.load(false,false,null,null,transfer,review.reviewPath);
    }
  });
  save.addClass('mod-cta');
}
