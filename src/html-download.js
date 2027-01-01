// Only a reference produced by the storage converter can select an attachment.
// Never treat a pasted URL, a title alone or an old attachment as authorization.
async function planOfflineHtml(app,client,profile,row,entry,links,url) {
  const records=row.imageRecords.filter(item=>MANAGED_HTML.test(item.title));
  if (!records.length || entry?.htmlLinkRepair) return;
  const web=await reviewWorkingText(client,row.body,url,row.imageRecords);
  const refs=new Set(localSyntax(app,row.path,web).references.map(ref=>ref.target));
  const selected=records.filter(item=>refs.has(htmlReferenceUrl(url,item)));
  if (!selected.length && !entry?.htmlDownload) return;
  if (selected.length!==1 || links.size>1) throw htmlLinkIssue('format');
  const record=selected[0],match=MANAGED_HTML.exec(record.title);
  if (!record.comment || !record.comment.startsWith(match[1]) || record.version!==1 ||
      record.size<1 || record.size>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('attachment');
  const existing=links.values().next().value;
  if (links.has(record.title)) return;
  if (existing && !entry.htmlBindings?.[existing.localPath]?.downloaded) return;
  const name=workingComponent(match[2]);
  if (!/^[a-z0-9_-][a-z0-9_.-]*\.html?$/i.test(name) || /^(con|prn|aux|nul|com\d|lpt\d)\./i.test(name))
    throw htmlLinkIssue('path');
  const path=entry?.htmlDownload?.path ?? existing?.localPath ?? parentPath(row.path)+'/'+name;
  if (parentPath(path)!==parentPath(row.path) || !/\.html?$/i.test(path) || vaultPath(path)!==path) throw htmlLinkIssue('path');
  if (existing && path!==parentPath(row.path)+'/'+name) throw htmlLinkIssue('attachment');
  if (entry?.htmlDownload?.previous) {
    const binding=entry.htmlBindings?.[path];
    if (!binding?.downloaded || binding.hash!==entry.htmlDownload.previous) throw htmlLinkIssue('baseline');
  }
  const relative=syncRecoveryRelative(row.path,path);
  const local=new Map([[record.title,{path:relative,localPath:path,hash:record.comment,version:1}]]);
  await linkedHtmlText(row.body,url,row.imageRecords,local,true);
  const preview=rewriteHtmlReference(web,htmlReferenceUrl(url,record),relative);
  const intent={path,record,previous:existing?.hash??entry?.htmlDownload?.previous??null,
    id:row.id,version:row.version,bodyHash:row.bodyHash,target:publicationTarget(client.config)};
  if (entry?.htmlDownload && !freshEqual(entry.htmlDownload,intent)) throw htmlLinkIssue('changed');
  await offlineHtmlState(app,client,profile,row,intent,!!entry?.htmlDownload);
  row.htmlDownload=intent;
  row.remote=web;
  row.offlinePreview=preview;
  if (existing) row.htmlLinks=[existing];
}

async function offlineHtmlState(app,client,profile,row,intent,resuming) {
  const {path,record,previous}=intent,{vault}=app;
  assertSyncIncluded(client.config,path);
  assertLocalPathOwnership(client.config,path);
  if (client.config.downloadHtml!==true || intent.target!==publicationTarget(client.config) ||
      Object.entries(profile.pages).some(([key,other])=>key!=='file:'+row.path &&
        [...Object.keys(other.htmlBindings??{}),other.htmlDownload?.path].some(p=>p && syncPathFold(p)===syncPathFold(path))))
    throw htmlLinkIssue('occupied');
  const file=workingDestination(vault,path);
  if (vault.getFolderByPath(parentPath(path))) {
    const {files,folders}=await vault.adapter.list(parentPath(path));
    const hits=[...files,...folders].filter(p=>syncPathFold(p)===syncPathFold(path));
    if (hits.length!==(file?1:0) || file && hits[0]!==path) throw htmlLinkIssue('occupied');
  }
  if (!file) {
    if (previous || await vault.adapter.stat(path)) throw htmlLinkIssue('path');
    return {};
  }
  if (!previous && !resuming || file.stat.size>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('occupied');
  if ((await vault.adapter.stat(path))?.type!=='file') throw htmlLinkIssue('path');
  const data=await vault.readBinary(file),hash=await digest(data);
  // Hold the guide too, before a pending editor change can leave a web-only link.
  const text=offlineHtmlText(data);
  if (!editorMatches(app,path,text)) throw htmlLinkIssue('contents');
  if (resuming && hash===record.comment && data.byteLength===record.size) return {file,done:true};
  if (!previous || hash!==previous) throw htmlLinkIssue('contents');
  return {file,text};
}

// Vault.process is a compare-and-swap for text. Only replace byte-exact UTF-8.
function offlineHtmlText(data) {
  try { return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(data); }
  catch { throw htmlLinkIssue('contents'); }
}

async function stageOfflineHtml(app,client,profile,row,guard) {
  const intent=row.htmlDownload,{record}=intent;
  const resume=!!profile.pages['file:'+row.path]?.htmlDownload;
  const current=await offlineHtmlState(app,client,profile,row,intent,resume);
  const files=await client.attachments(row.id);
  if (!freshEqual(conversionImageRecords(files),row.imageRecords)) throw htmlLinkIssue('attachment');
  const file=files.find(item=>attachmentEntry(item).id===record.id);
  const data=current.done?null:await client.downloadAttachment(row.id,file);
  if (!current.done && (data?.byteLength!==record.size || await digest(data)!==record.comment)) throw htmlLinkIssue('contents');
  if (data) offlineHtmlText(data);
  await guard();
  await offlineHtmlState(app,client,profile,row,intent,resume);
  return data;
}

async function finishOfflineHtml(app,client,profile,save,row,data,guard,recordBackup,policy) {
  const intent=row.htmlDownload,{path,record}=intent,key='file:'+row.path,entry=profile.pages[key];
  const resume=!!entry.htmlDownload;
  if (!resume) {
    entry.htmlDownload=structuredClone(intent);
    try { await save(); } catch(error) { delete entry.htmlDownload;throw error; }
  }
  const guide=app.vault.getFileByPath(row.path);
  const check=()=>{
    if (profile.pages[key]!==entry || entry.id!==row.id || entry.version!==row.version ||
        entry.bodyHash!==row.bodyHash || !freshEqual(entry.htmlDownload,intent) ||
        client.config.downloadHtml!==true || app.vault.getFileByPath(row.path)!==guide)
      throw htmlLinkIssue('changed');
    client.config.checkLocalPathWrite?.();
  };
  await guard();check();
  await checkedHtmlBody(client,row);
  if (!freshEqual(conversionImageRecords(await client.attachments(row.id)),row.imageRecords)) throw htmlLinkIssue('changed');
  const text=await app.vault.read(guide);
  if (await digest(text)!==entry.sourceHash || !editorMatches(app,row.path,text)) throw htmlLinkIssue('changed');
  const state=await offlineHtmlState(app,client,profile,row,intent,resume);
  await guard();check();
  if (!editorMatches(app,row.path,text) || await app.vault.read(guide)!==text) throw htmlLinkIssue('changed');
  check();
  if (!state.done) {
    if (!data) throw htmlLinkIssue('changed');
    if (!state.file) await app.vault.createBinary(path,data);
    else await app.vault.process(state.file,current=>{
      check();
      if (current!==state.text || state.file.path!==path || !editorMatches(app,path,current)) throw htmlLinkIssue('contents');
      return offlineHtmlText(data);
    });
  }
  await guard();check();
  if (!(await offlineHtmlState(app,client,profile,row,intent,true)).done) throw htmlLinkIssue('contents');
  const plan=await prepareHtmlBinding(app,client,profile,row.path,path,check);
  if (plan.attachmentId!==record.id || plan.before!==text) throw htmlLinkIssue('changed');
  await commitPreparedHtmlBinding(app,client,profile,save,plan,recordBackup,check,policy);
}

// A reader can also publish a new version of the HTML on the same page.
// Advance only an existing download binding backed by the confirmed inventory.
function refreshDownloadedHtml(entry,note) {
  for (const [path,binding] of Object.entries(entry.htmlBindings??{})) {
    const asset=note.assets?.get(path);
    if (!binding.downloaded || !asset || asset.hash===binding.hash) continue;
    const matches=entry.importImages?.filter(item=>item.title===asset.name && item.version===1 &&
      item.comment===asset.hash && item.size===asset.data.byteLength);
    if (matches?.length===1) {
      const {id,title,size,version}=matches[0];
      entry.htmlBindings[path]={id,title,size,version,hash:asset.hash,downloaded:true};
    }
  }
}

function renderOfflineHtmlSetting(container, t, settings, busy, change) {
  new Setting(container).setName(t('Download offline HTML with guides'))
    .setDesc(t('Save HTML beside the guide. Open only trusted files.'))
    .addToggle(toggle => toggle.setValue(settings.downloadHtml === true).setDisabled(busy).onChange(change));
}

// Only the active connection's managed guides can offer an open action.
// Resolve the actual file from the current note, never from the attachment title.
function offlineHtmlGuides(plugin) {
  const profile = activePathProfile(plugin), settings = plugin.data.settings;
  return Object.entries(profile?.pages ?? {}).filter(([key, entry]) =>
    key.startsWith('file:') && /\.md$/i.test(key) && visibleSourcePath(key.slice(5), settings.source) &&
    !isSyncExcluded(settings, key.slice(5)) && !mappingInterrupted(entry) &&
    entry.remoteAttachments?.some(item => MANAGED_HTML.test(item.title))
  ).map(([key]) => key.slice(5)).sort();
}

async function openOfflineHtml(plugin, path, check) {
  check();
  const {app} = plugin, profile = activePathProfile(plugin);
  const config = validatedConfig(plugin.data.settings);
  if (!offlineHtmlGuides(plugin).includes(path)) throw htmlLinkIssue('changed');
  const entry = profile.pages['file:' + path], guide = app.vault.getFileByPath(path);
  if (!guide) throw htmlLinkIssue('path');
  const baseline = htmlBindingBase(entry);
  const original = await app.vault.read(guide);
  if (await digest(original) !== entry.sourceHash || !editorMatches(app, path, original)) throw htmlLinkIssue('changed');
  const links = await publishedHtmlLinks(app, config, guide, original, entry, entry.remoteAttachments);
  if (links.size !== 1) throw new SyncError('No verified local HTML link. Enable offline HTML for this connection and get the latest documents. Keep any local edits.');
  const [link] = links.values();
  const verify = await verifyHtmlBeforeWrite(app, config, guide, [link]);
  if (await app.vault.read(guide) !== original || htmlBindingBase(entry) !== baseline) throw htmlLinkIssue('changed');
  check();
  if (activePathProfile(plugin)?.pages['file:' + path] !== entry || mappingInterrupted(entry) ||
      app.vault.getFileByPath(path) !== guide || !editorMatches(app, path, original) ||
      app.metadataCache.getFirstLinkpathDest(link.localPath, '')?.path !== link.localPath) throw htmlLinkIssue('changed');
  verify();
  // Opening an unsupported extension through a workspace leaf can leave an empty tab.
  if (typeof app.openWithDefaultApp === 'function') return app.openWithDefaultApp(link.localPath);
  await app.workspace.openLinkText(link.localPath, '', false);
}

function renderOfflineHtmlTool(modal, host) {
  const {plugin, t} = modal;
  const paths = offlineHtmlGuides(plugin);
  if (!paths.length) return;
  const context = connectionContext(plugin);
  const open = async path => {
    if (button.disabled) return;
    button.disabled = true;
    try {
      await openOfflineHtml(plugin, path, () => {
        assertConnection(plugin, context);
        if (!modal.opened || modal.busy || !modal.contentEl.contains(button)) throw new SyncError(CONNECTION_STALE);
      });
    } catch (error) {
      new Notice(localizedError(error, plugin.language));
    } finally {
      button.disabled = Boolean(modal.busy);
    }
  };
  const button = syncTool(modal, host, 'Open HTML', 'file-code', () => {
    if (paths.length === 1) return open(paths[0]);
    const picker = new Modal(plugin.app);
    picker.contentEl.createEl('h2', {text:t('Choose a guide to open its local HTML file.')});
    for (const path of paths) {
      new Setting(picker.contentEl).setName(path).addButton(item => {
        item.setButtonText(t('Open HTML')).onClick(() => { picker.close(); return open(path); });
        item.buttonEl.setAttribute('aria-label', t('Open HTML') + ' · ' + path);
      });
    }
    picker.open();
  });
}
