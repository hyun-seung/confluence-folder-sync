function rewriteHtmlReference(text,target,relative) {
  const protectedRanges=syncRecoveryProtected(text),edits=[];
  for (const match of text.matchAll(/!?\[(?:[^\]\\\r\n]|\\.)*\]\(\s*(<[^>\r\n]*>|[^\s()]+)(?:[ \t]+(?:"[^"\r\n]*"|'[^'\r\n]*'))?\s*\)/dg)) {
    if (protectedRanges.some(([a,b])=>match.index<b && match.index+match[0].length>a)) continue;
    let escaped=0;for(let at=match.index-1;at>=0&&text[at]==='\\';at--)escaped++;
    if (escaped%2) continue;
    const raw=match[1].startsWith('<')?match[1].slice(1,-1):match[1];
    if (raw!==target) continue;
    const [start,end]=match.indices[1];
    edits.push({start,end});
  }
  let after=text;
  for (const edit of edits.reverse()) after=after.slice(0,edit.start)+'<'+relative+'>'+after.slice(edit.end);
  const beforeRefs=syncRecoveryReferences(text),afterRefs=syncRecoveryReferences(after);
  if (!edits.length || beforeRefs.length!==afterRefs.length || beforeRefs.some((ref,index)=>
      afterRefs[index].target!==(ref.target===target?relative:ref.target))) throw htmlLinkIssue('format');
  return after;
}

function htmlBindingBase(entry) {
  const base=structuredClone(entry);delete base.htmlLinkRepair;return JSON.stringify(base);
}
function assertHtmlBindingCurrent(client,profile,plan,check) {
  check();assertSyncIncluded(client.config,plan.path);assertSyncIncluded(client.config,plan.htmlPath);
  if (plan.target!==publicationTarget(client.config) || profile.pages['file:'+plan.path]?.id!==plan.id ||
      htmlBindingBase(profile.pages['file:'+plan.path])!==plan.base) throw htmlLinkIssue('changed');
  if (Object.values(profile.pages).filter(entry=>entry.id===plan.id).length!==1) throw htmlLinkIssue('baseline');
  const owners=client.config.workingOwners?.(plan.id);
  if (owners && (owners.length!==1 || owners[0].target!==plan.target || owners[0].path!=='file:'+plan.path)) throw htmlLinkIssue('baseline');
}
// checkedBody reads the live page itself and compares identity, location,
// space, current status and version against this reviewed snapshot.
async function checkedHtmlBody(client,review) {
  const body=await checkedBody(client,{id:review.id,title:review.title,parentId:review.parent,
    version:{number:review.version},type:'page'});
  if (await digest(body)!==review.bodyHash) throw htmlLinkIssue('changed');
  return body;
}
async function checkHtmlBinding(app,client,profile,plan,check=()=>{}) {
  if (plan.after!==rewriteHtmlReference(plan.before,plan.reference,plan.relative)) throw htmlLinkIssue('changed');
  assertHtmlBindingCurrent(client,profile,plan,check);
  const note=app.vault.getFileByPath(plan.path),file=app.vault.getFileByPath(plan.htmlPath);
  if (!note || !file || file.stat.size>MAX_ATTACHMENT_BYTES || !exactHtmlPath(plan.path,plan.relative,file)) throw htmlLinkIssue('path');
  const original=await app.vault.read(note);
  if (![plan.before,plan.after].includes(original) || !editorMatches(app,plan.path,original)) throw htmlLinkIssue('changed');
  const data=await app.vault.readBinary(file);
  if (data.byteLength!==plan.size || await digest(data)!==plan.hash) throw htmlLinkIssue('contents');
  const body=await checkedHtmlBody(client,plan);
  const records=conversionImageRecords(await client.attachments(plan.id));
  if (!sameAttachmentInventory(JSON.parse(plan.base).remoteAttachments,records)) throw htmlLinkIssue('attachment');
  const matches=records.filter(record=>record.id===plan.attachmentId && record.title===plan.attachmentTitle && record.comment===plan.hash && record.size===plan.size &&
    record.version===1 && MANAGED_HTML.exec(record.title)?.[1]===plan.hash.slice(0,24));
  if (matches.length!==1) throw htmlLinkIssue('attachment');
  const links=new Map([[matches[0].title,{path:plan.relative,localPath:plan.htmlPath,hash:plan.hash,version:1}]]);
  await linkedHtmlText(body,client.pageUrl(plan.id),records,links,true);
  // Other inputs can change while the remote proof is in flight.
  for (const [path,hash] of plan.assetHashes) {
    assertSyncIncluded(client.config,path);const asset=app.vault.getFileByPath(path);
    if (!asset || asset.stat.size>MAX_ATTACHMENT_BYTES || await digest(await app.vault.readBinary(asset))!==hash) throw htmlLinkIssue('changed');
  }
  check();
  if (app.vault.getFileByPath(plan.path)!==note || app.vault.getFileByPath(plan.htmlPath)!==file ||
      !editorMatches(app,plan.path,original) || await app.vault.read(note)!==original ||
      await digest(await app.vault.readBinary(file))!==plan.hash) throw htmlLinkIssue('changed');
  assertHtmlBindingCurrent(client,profile,plan,check);
  return {note,original};
}

async function prepareHtmlBinding(app,client,profile,path,htmlPath,check=()=>{}) {
  check();assertSyncIncluded(client.config,path);assertSyncIncluded(client.config,htmlPath);
  const entry=profile.pages['file:'+path];
  if (!entry?.id || !entry.remoteAttachments || mappingInterrupted({...entry,htmlDownload:null,htmlLinkRepair:null}) || entry.pending || entry.uploadIntents)
    throw htmlLinkIssue('baseline');
  if (entry.htmlLinkRepair) {
    const plan=structuredClone(entry.htmlLinkRepair);
    if (plan.htmlPath!==htmlPath) throw htmlLinkIssue('pending');
    await checkHtmlBinding(app,client,profile,plan,check);return plan;
  }
  const note=app.vault.getFileByPath(path),file=app.vault.getFileByPath(htmlPath);
  if (!note || !file || !/\.html?$/i.test(file.name) || file.stat.size>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('path');
  const before=await app.vault.read(note),data=await app.vault.readBinary(file),hash=await digest(data);
  if (data.byteLength>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('contents');
  const records=conversionImageRecords(await client.attachments(entry.id));
  const matches=records.filter(record=>record.comment===hash && record.size===data.byteLength && record.version===1 &&
    MANAGED_HTML.exec(record.title)?.[1]===hash.slice(0,24));
  if (!matches.length) throw htmlLinkIssue('contents');
  const url=client.pageUrl(entry.id),refs=localSyntax(app,path,before).references;
  const legacy=legacyHtmlLink(before,entry,client);
  // A byte-identical historical copy is not the target of a current ID link.
  // Legacy page URLs have no ID evidence and still require a unique digest.
  const references=new Set(refs.map(ref=>ref.target));
  const candidates=legacy?matches:matches.filter(item=>references.has(htmlReferenceUrl(url,item)));
  if (candidates.length!==1) throw htmlLinkIssue('attachment');
  const attachment=candidates[0];
  const targets=[...references].filter(target=>target===htmlReferenceUrl(url,attachment) || legacy && target===url);
  if (targets.length!==1) throw htmlLinkIssue('attachment');
  const relative=syncRecoveryRelative(path,htmlPath),after=rewriteHtmlReference(before,targets[0],relative);
  const prepared=await preparedNotes(app,client.config,check,new Set([path]),profile);
  const current=prepared.notes.find(item=>item.path===path);
  if (!current || current.original!==before || [...current.assets.values()].some(asset=>/\.html?$/i.test(asset.file.name)))
    throw htmlLinkIssue('baseline');
  const sourceHash=await digest(before),clean=current.inputHash===(entry.migratedInputHash??entry.inputHash);
  if (sourceHash===entry.sourceHash && !clean) throw htmlLinkIssue('baseline');
  const baselineSource=clean?await digest(after):entry.sourceHash;
  const hashes=[...current.assets].map(([key,asset])=>[key,asset.hash]);hashes.push([htmlPath,hash]);hashes.sort(([a],[b])=>a.localeCompare(b));
  if (current.diagrams?.size) throw htmlLinkIssue('baseline');
  const plan={path,htmlPath,id:entry.id,title:entry.title,parent:entry.parent,version:entry.version,bodyHash:entry.bodyHash,
    target:publicationTarget(client.config),base:htmlBindingBase(entry),before,after,relative,hash,size:data.byteLength,
    attachmentId:attachment.id,attachmentTitle:attachment.title,reference:targets[0],assetHashes:[...current.assets].map(([path,asset])=>[path,asset.hash]),baselineSource,baselineInput:await publicationInputHash(baselineSource,hashes,new Map())};
  await checkHtmlBinding(app,client,profile,plan,check);
  return plan;
}

async function applyHtmlBinding(app,client,profile,save,plan,recordBackup,check=()=>{},policy={}) {
  // Recompute the review from current bytes before committing any local change.
  const fresh=await prepareHtmlBinding(app,client,profile,plan.path,plan.htmlPath,check);
  if (JSON.stringify(fresh)!==JSON.stringify(plan)) throw htmlLinkIssue('changed');
  return commitPreparedHtmlBinding(app,client,profile,save,fresh,recordBackup,check,policy);
}

// Only call immediately after a fresh prepare, with no intervening user wait.
async function commitPreparedHtmlBinding(app,client,profile,save,plan,recordBackup,check,policy) {
  assertHtmlBindingCurrent(client,profile,plan,check);
  const entry=profile.pages['file:'+plan.path];
  if (!entry.htmlLinkRepair) {
    if (contentBackupPolicy(policy).contentBackup) {
      await saveNoteBackup(app,client.config,plan.path,plan.before,plan.after,recordBackup,policy);
      await checkHtmlBinding(app,client,profile,plan,check);
    }
    entry.htmlLinkRepair=structuredClone(plan);
    try { await save(); }
    catch(error) { delete entry.htmlLinkRepair;throw error; }
  }
  const journalCheck=()=>{
    assertHtmlBindingCurrent(client,profile,plan,check);
    if (profile.pages['file:'+plan.path]!==entry || !freshEqual(entry.htmlLinkRepair,plan)) throw htmlLinkIssue('changed');
  };
  const {note,original}=await checkHtmlBinding(app,client,profile,plan,check);
  journalCheck();
  if (original!==plan.after) await app.vault.process(note,text=>{
    journalCheck();
    if (text!==original || note.path!==plan.path || !editorMatches(app,plan.path,text)) throw htmlLinkIssue('changed');
    return plan.after;
  });
  check();
  if (await app.vault.read(note)!==plan.after || app.vault.getFileByPath(plan.path)!==note) throw htmlLinkIssue('changed');
  journalCheck();
  entry.sourceHash=plan.baselineSource;entry.migratedInputHash=plan.baselineInput;
  entry.htmlBindings={...entry.htmlBindings,[plan.htmlPath]:{id:plan.attachmentId,title:plan.attachmentTitle,hash:plan.hash,size:plan.size,version:1,
    ...(entry.htmlDownload?.path===plan.htmlPath?{downloaded:true}:{})}};
  delete entry.htmlDownload;
  delete entry.htmlLinkRepair;
  try { await save(); }
  catch(error) {
    for (const key of Object.keys(entry)) delete entry[key];
    Object.assign(entry,JSON.parse(plan.base));entry.htmlLinkRepair=structuredClone(plan);throw error;
  }
  return 1;
}

class HtmlLinkModal extends ConnectionScopedModal {
  constructor(parent,row) { super(parent.plugin);this.parent=parent;this.path=row.path;this.review=parent.review; }
  onOpen() {
    const {contentEl:host,plugin}=this,t=plugin.t.bind(plugin);
    host.createEl('h2',{text:t('Choose local HTML')});
    host.createEl('p',{text:t('Save the downloaded HTML in this connection folder, then choose it here. Only a copy matching the published attachment can be linked. The guide text and HTML contents are kept.')});
    const status=host.createEl('p',{attr:{role:'status'}});
    const config=validatedConfig(plugin.data.settings);
    const files=[],folders=[plugin.app.vault.getFolderByPath(config.source)];
    while(folders.length) for (const file of folders.pop()?.children??[]) {
      if (isSyncExcluded(config,file.path)) continue;
      if (Array.isArray(file.children)) folders.push(file);
      else if (/\.html?$/i.test(file.name)) files.push(file);
    }
    const select=host.createEl('select',{attr:{'aria-label':t('Local HTML file')}});
    select.createEl('option',{text:t('Choose a file'),attr:{value:''}});
    for (const file of files.sort((a,b)=>a.path.localeCompare(b.path))) select.createEl('option',{text:file.path,attr:{value:file.path}});
    const preview=host.createDiv();let plan;
    const guard=()=>{this.checkConnection();if (!this.opened || this.parent.busy || this.parent.review!==this.review) throw htmlLinkIssue('changed');};
    const settings=new Setting(host);
    settings.addButton(button=>{button.setButtonText(t('Verify HTML file')).onClick(async()=>{
      if (this.busy || !select.value) return;
      const chosen=select.value;
      this.busy=true;select.disabled=true;button.setDisabled(true);plan=null;preview.empty();apply.setDisabled(true);
      try {
        guard();plan=await plugin.withConnection(({client,profile})=>prepareHtmlBinding(plugin.app,client,profile,this.path,chosen,guard),{readOnly:true});
        guard();preview.createEl('p',{text:t('Verified HTML · {size} bytes',{size:plan.size})});
        preview.createEl('p',{text:plan.path+' → '+plan.relative});
        preview.createEl('p',{text:t('Only the guide link will change. Confluence will not be updated.')});
        apply.setDisabled(false);status.textContent='';
      } catch(error) { status.textContent=localizedError(error,plugin.language); }
      finally {this.busy=false;select.disabled=false;button.setDisabled(false);}
    });});
    let apply;
    settings.addButton(button=>{apply=button;button.setButtonText(t('Apply HTML link')).setDisabled(true).onClick(async()=>{
      if (this.busy || !plan) return;this.busy=true;button.setDisabled(true);
      try {
        guard();await plugin.withConnection(({client,profile,save})=>applyHtmlBinding(plugin.app,client,profile,save,plan,receipt=>plugin.recordBackup(receipt),guard),{readOnly:true});
        this.close();await this.parent.load();
      } catch(error) { status.textContent=localizedError(error,plugin.language); }
      finally {this.busy=false;button.setDisabled(false);}
    });});
    select.addEventListener('change',()=>{plan=null;preview.empty();apply.setDisabled(true);});
  }
  open() {this.opened=true;return super.open();}
  onClose() {this.opened=false;}
}
