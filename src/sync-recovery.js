const SYNC_RECOVERY_STALE = 'Files, Confluence or connection settings changed. Review the connection and location changes again.';
const SYNC_RECOVERY_PENDING = 'Finish the interrupted connection and location changes before syncing.';
function syncRecoveryRaw(client) { return client instanceof ReviewReads?client.client:client; }
function syncRecoveryFields({syncRecovery,...fields}) { return fields; }
function syncRecoveryBase(profile) { return structuredClone(syncRecoveryFields(profile)); }
function syncRecoveryScope(config) { return {target:publicationTarget(config),context:config.connectionContext??null,exclusionKey:syncExclusionKey(config),settingsProof:pathSettingsProof(config)}; }
function syncRecoveryScopeCheck(config,scope,resume=false) {
  if(publicationTarget(config)!==scope.target||pathSettingsProof(config)!==scope.settingsProof||syncExclusionKey(config)!==scope.exclusionKey||!resume&&(config.connectionContext??null)!==scope.context)throw new SyncError(SYNC_RECOVERY_STALE);
}
function syncRecoveryOwner(config,index,key,entry,kind='page') {
  assertMappedOwner(config,index,key,entry,kind);
  assertSyncIncluded(config,kind==='page'?key.slice(5):key.slice(4)+'/');
}
function assertMappedOwner(config,index,key,entry,kind='page') {
  const path=key.slice(kind==='page'?5:4);
  if(!visibleSourcePath(path,config.source)||!entry?.id||mappingInterrupted(entry)||entry.remoteRemoved||entry.syncContentReview||entry.nameIntent)throw new SyncError('Finish the existing change or content review before recovering this connection.');
  if(index.get(String(entry.id))?.length!==1)throw new SyncError('This item has ambiguous ownership.');
  assertLocalPathOwnership(config,path,kind);
  const owners=(kind==='page'?config.workingOwners:config.folderOwners)?.(String(entry.id))??[];
  if(owners.some(owner=>owner.target!==publicationTarget(config)||(owner.path??owner.key)!==key||owner.retired))throw new SyncError('Another saved connection owns this Confluence item.');
}
function syncRecoveryAttachmentEqual(before,after) {
  if(!Array.isArray(before))return false;
  const key=items=>items.map(item=>[item.title,item.size,item.version]).sort(([a],[b])=>a.localeCompare(b));
  return JSON.stringify(key(before))===JSON.stringify(key(after));
}
function syncRecoveryComparable(text) { return String(text).replace(/^---\r?\nconfluence-sync-import: [a-f0-9-]{36}\r?\n---\r?\n\r?\n/,'').replace(/\r\n/g,'\n'); }
function syncRecoveryDeferred(entry){return entry.renamedFrom||entry.structureMove||mappingInterrupted(entry)||entry.pending||entry.creating||entry.syncContentReview||!entry.sourceHash||!entry.bodyHash||!(entry.migratedInputHash??entry.inputHash);}
async function syncRecoveryOldProof(reads,id){
  // Look up current and trashed status together. Catalog absence alone is ambiguous.
  try{const client=syncRecoveryRaw(reads);
    const old=typeof client.trashStatus==='function' ? await client.trashStatus('page',id) : await reads.read('page',[id,undefined,false]);
    if(old?.type && old.type!=='page' || old?.spaceId!=null && String(old.spaceId)!==String(client.spaceId))
      throw new SyncError(SYNC_RECOVERY_STALE);
    if(!old||String(old.id)!==String(id)||typeof old.status!=='string')throw new SyncError('The previous page connection could not be verified. Check its URL and permissions again.');
    if(old.status==='current')throw new SyncError('The old page is still current outside this folder. Review its move instead of replacing its connection.');
    if(['trashed','deleted'].includes(old.status) && (!client.spaceId || String(old.spaceId)!==String(client.spaceId)))
      throw new SyncError(SYNC_RECOVERY_STALE);
    return {kind:'non-current',id:String(id),status:old.status,title:old.title??null,parent:old.parentId??null,version:old.version?.number??null};
  }catch(error){if(error instanceof ApiError&&error.status===404)return {kind:'unavailable',status:404};throw error;}
}
function syncRecoveryDestinations(source,manifest) {
  const occupied=new Map(manifest.map(item=>[syncPathFold(source+item.path),item]));
  return (path,kind)=>{
    const item=occupied.get(syncPathFold(path));
    if(item&&(source+item.path!==path||item.kind!==kind))throw new SyncError('A file or folder already uses that name.');
  };
}
async function syncRecoveryTarget(reads,profile,catalog,id,{names,foldersById,mappedIds,proofOnly=false}) {
  const config=reads.config,trail=authorityTrail(catalog,id,config.folderId),ancestors=[];
  if([...(config.workingOwners?.(String(id))??[]),...(config.folderOwners?.(String(id))??[])].some(owner=>owner.target!==publicationTarget(config)||owner.retired))throw new SyncError('Another saved connection owns this Confluence item.');
  let directory=config.source;
  for(const item of trail.slice(0,-1)) {
    if([...(config.workingOwners?.(String(item.id))??[]),...(config.folderOwners?.(String(item.id))??[])].some(owner=>owner.target!==publicationTarget(config)||owner.retired))throw new SyncError('Another saved connection owns this Confluence item.');
    let logical;
    if(item.type==='folder') {
      if(!names.has(String(item.id))) {
        const owned=foldersById.get(String(item.id))??[];
        if(owned.length>1)throw new SyncError('This item has ambiguous ownership.');
        const remote=await reads.get(API+'/folders/'+item.id);confirmParent('folder',remote,{id:String(item.id)},String(item.parentId),normalized(item.title),reads.spaceId);
        const name=owned.length?await recoverableFolderName(reads,remote,owned[0][1]):await readFolderName(reads,remote);
        names.set(String(item.id),{...name,remote});
      }
      logical=names.get(String(item.id));
    }
    directory+='/'+workingComponent(logical?.localName??item.title);
    const mapping={id:String(item.id),title:item.title,parent:String(item.parentId),remoteKind:item.type,
      ...(item.type==='folder'?{localName:logical.localName,nameProof:logical.proof,...(logical.recoveredName?{recoveredName:logical.recoveredName}:{})}:{})};
    assertSyncIncluded(config,directory+'/');assertLocalPathOwnership(config,directory,'folder');
    ancestors.push({key:'dir:'+directory,path:directory,mapping});
  }
  const listed=trail.at(-1);if(!['page','folder'].includes(listed.type))throw new SyncError(SYNC_RECOVERY_STALE);
  const page=listed.type==='page'?await reads.page(id,undefined,true):await reads.get(API+'/folders/'+id);confirmParent(listed.type,page,{id},String(listed.parentId),normalized(listed.title),reads.spaceId);
  let leafName=page.title,leafLogical=null;
  if (listed.type==='page') {
    const owners=mappedIds.get(String(id));
    if (owners?.length===1 && owners[0][1].localName) leafName=mappedPageName(owners[0][1],page);
  }
  if(listed.type==='folder'){
    const owned=foldersById.get(String(id))??[];
    if(owned.length>1)throw new SyncError('This item has ambiguous ownership.');
    leafLogical=owned.length?await recoverableFolderName(reads,page,owned[0][1]):await readFolderName(reads,page);leafName=leafLogical.localName;
  }else if(!Number.isSafeInteger(page.version?.number)||page.version.number<1||typeof page.body?.storage?.value!=='string')throw new SyncError(SYNC_RECOVERY_STALE);
  const inventoryFiles=listed.type==='page'?await reads.attachments(id):[],inventory=attachmentInventory(inventoryFiles),imageRecords=conversionImageRecords(inventoryFiles);
  const path=directory+'/'+workingComponent(leafName)+(listed.type==='page'?'.md':'');assertSyncIncluded(config,path+(listed.type==='folder'?'/':''));assertLocalPathOwnership(config,path,listed.type);
  const logicalNames=ancestors.filter(item=>item.mapping.remoteKind==='folder').map(item=>({id:item.mapping.id,localName:item.mapping.localName,proof:item.mapping.nameProof}));
  assertRemoteSyncIncluded(config,id,trail,profile,logicalNames);
  const bodyHash=listed.type==='page'?await digest(page.body.storage.value):null,version=page.version?.number??null;
  return {id,path,kind:listed.type,title:page.title,parent:String(page.parentId),version,bodyHash,inventory,imageRecords,leafLogical,
    remoteText:!proofOnly&&listed.type==='page'?await reviewWorkingText(reads,page.body.storage.value,reads.pageUrl(id),imageRecords):null,ancestors,
    proof:{id,kind:listed.type,title:page.title,parent:String(page.parentId),version,bodyHash,inventory,imageRecords,leafLogical:leafLogical?{localName:leafLogical.localName,proof:leafLogical.proof}:null,
      ancestors:ancestors.map(item=>{const mapping={...item.mapping};delete mapping.recoveredName;return [item.key,mapping];}),trail:trail.map(item=>[String(item.id),item.type,item.title,String(item.parentId)])}};
}
function syncRecoveryDrift(profile,catalog,app,config) {
  const changedFolders=new Set(Object.entries(profile.folders??{}).filter(([key,entry])=>{
    const item=catalog.get(String(entry.id));return !item||!entry.title||item.title!==entry.title||String(item.parentId)!==entry.parent;
  }).map(([,entry])=>String(entry.id)));
  return Object.entries(profile.pages??{}).some(([key,entry])=>{
    if(syncRecoveryDeferred(entry))return false;
    const item=catalog.get(String(entry.id));if(!item||item.title!==entry.title||String(item.parentId)!==entry.parent||!app.vault.getFileByPath(key.slice(5)))return true;
    try{return authorityTrail(catalog,String(entry.id),config.folderId).some(item=>changedFolders.has(String(item.id)));}catch{return true;}
  })||changedFolders.size>0;
}
function syncRecoveryStructureDrift(profile,catalog,config){
  if(Object.entries(profile.folders??{}).some(([,entry])=>{const item=catalog.get(String(entry.id));return !item||item.title!==entry.title||String(item.parentId)!==entry.parent;}))return true;
  return Object.entries(profile.pages??{}).some(([,entry])=>{if(syncRecoveryDeferred(entry))return false;const item=catalog.get(String(entry.id));if(!item||item.title!==entry.title||String(item.parentId)!==entry.parent)return true;try{authorityTrail(catalog,String(entry.id),config.folderId);return false;}catch{return true;}});
}
async function prepareSyncRecovery(app,client,profile,options={}) {
  const config=client.config,scope=syncRecoveryScope(config),choices=structuredClone(options.choices??{}),localChoices=structuredClone(options.localChoices??{});
  const before=syncRecoveryBase(profile),beforeHash=await digest(JSON.stringify(before));
  const guard=async()=>{await client.check?.();syncRecoveryScopeCheck(config,scope);};await guard();
  if(profile.syncRecovery)return {...scope,pending:true,rows:structuredClone(profile.syncRecovery.plan.rows),rewrites:structuredClone(profile.syncRecovery.plan.rewrites),fingerprint:profile.syncRecovery.plan.fingerprint};
  try{assertLocalPathWritersReady(profile);}catch(error){
    const deferred={...scope,choices,localChoices,beforeHash,rows:[],rewrites:[],manifest:null,deferReason:localizedError(error,config.language)};deferred.fingerprint=await digest(JSON.stringify(deferred));return deferred;
  }
  if(typeof assertSyncIndexReady==='function')await assertSyncIndexReady(app,config,guard);
  const reads=client instanceof ReviewReads?client:new ReviewReads(client,{includeBodies:true}),rows=[];let catalog;
  try{catalog=await reads.catalog();}catch(error){if(error.name==='AbortError')throw error;
    for(const [kind,entries,prefix] of [['page',profile.pages,'file:'],['folder',profile.folders,'dir:']])for(const [key,entry] of Object.entries(entries??{}))if(kind!=='page'||!syncRecoveryDeferred(entry))rows.push({key,kind,mode:'unavailable',from:key.slice(prefix.length),to:key.slice(prefix.length),oldId:entry.id,id:entry.id,oldUrl:reads.pageUrl(entry.id),url:reads.pageUrl(entry.id),selectable:false,dependencies:[],candidates:[],evidence:[],reason:localizedError(error,config.language)});
    const unavailable={...scope,choices,localChoices,beforeHash,rows,rewrites:[],manifest:null};unavailable.fingerprint=await digest(JSON.stringify(unavailable));return unavailable;}
  const result={...scope,choices,localChoices,beforeHash,rows,rewrites:[],manifest:null};
  // Confluence can change the logical folder name without changing the title
  // or parent. Reuse the metadata already fetched by this review.
  const aliasChanges = new Set();
  await mapConcurrent(Object.entries(profile.folders??{}), async ([key,entry])=>{
    const id=String(entry.id), item=catalog.get(id);
    if(item?.type!=='folder'||entry.structureMove||isSyncExcluded(config,key.slice(4)+'/'))return;
    try {
      const name=await readFolderName(reads,item);
      if(name.localName!==(entry.localName??key.split('/').at(-1)))aliasChanges.add(id);
    } catch(error) { if(error.name==='AbortError')throw error; } // ordinary rows report denied reads
  });
  if(!aliasChanges.size&&!syncRecoveryDrift(profile,catalog,app,config)){result.fingerprint=await digest(JSON.stringify(result));return result;}
  const manifest=await localPathManifest(app,config.source,guard);result.manifest=manifest;
  if(!manifest){if(syncRecoveryStructureDrift(profile,catalog,config))for(const [key,entry] of Object.entries(profile.pages??{}))if(!syncRecoveryDeferred(entry))rows.push({key,kind:'page',mode:'unavailable',from:key.slice(5),to:key.slice(5),oldId:entry.id,id:entry.id,selectable:false,dependencies:[],candidates:[],evidence:[],reason:'The current PC folder is unavailable. Restore its folder before applying connection changes.'});result.fingerprint=await digest(JSON.stringify(result));return result;}
  let removalCatalog;
  const locals=[];
  for(const item of manifest.filter(item=>item.kind==='file'&&/\.md$/i.test(item.path))) {
    const path=config.source+item.path;if(isSyncExcluded(config,path))continue;
    const file=app.vault.getFileByPath(path);if(!file)throw new SyncError(SYNC_RECOVERY_STALE);
    const text=await app.vault.read(file);if(!editorMatches(app,path,text))throw new SyncError('Save the open editor before publication.');
    locals.push({path,text,hash:await digest(text)});
  }
  const names=new Map(),targetCache=new Map(),folderRows=new Map(),foldersById=syncMappingsById(profile.folders);
  const checkDestination=syncRecoveryDestinations(config.source,manifest);
  const mappedIds=syncMappingsById(profile.pages);
  const target=id=>{if(!targetCache.has(id))targetCache.set(id,syncRecoveryTarget(reads,profile,catalog,id,{names,foldersById,mappedIds}));return targetCache.get(id);};
  for(const [key,entry] of Object.entries(profile.pages??{})) {
    if(syncRecoveryDeferred(entry))continue;
    const from=key.slice(5),item=catalog.get(String(entry.id)),file=app.vault.getFileByPath(from);
    let affected=!item||!file||item.title!==entry.title||String(item.parentId)!==entry.parent;
    if(!affected)try{affected=authorityTrail(catalog,String(entry.id),config.folderId).some(node=>{
      if(aliasChanges.has(String(node.id)))return true;
      const own=foldersById.get(String(node.id))?.[0];return own&&(own[1].title!==node.title||String(node.parentId)!==own[1].parent);
    });}catch{affected=true;}
    if(!affected)continue;
    const row={key,kind:'page',mode:'unavailable',from,to:from,oldId:String(entry.id),id:String(entry.id),oldUrl:reads.pageUrl(entry.id),url:reads.pageUrl(entry.id),
      selectable:false,dependencies:[],candidates:[],localCandidates:[],evidence:[],localEdits:false,contentReviewRequired:false};
    try {
      syncRecoveryOwner(config,mappedIds,key,entry);
      const local=locals.find(item=>item.path===from);row.localText=local?.text??null;row.localEdits=Boolean(local&&local.hash!==entry.sourceHash);
      let current;
      if(item) {
        current=await target(String(entry.id));
        if(!file) {
          const possible=locals.filter(local=>!profile.pages['file:'+local.path]&&entry.sourceHash&&local.hash===entry.sourceHash);
          for(const candidate of possible){
            let inputMatch=false;
            try{const projected={...profile,pages:{...profile.pages,['file:'+candidate.path]:entry}};
              const tree=await preparedNotes(app,config,guard,new Set([candidate.path]),projected),note=tree.notes.find(note=>note.path===candidate.path);
              inputMatch=Boolean(note&&!note.problem&&note.inputHash===(entry.migratedInputHash??entry.inputHash));}catch{}
            row.localCandidates.push({path:candidate.path,hashMatch:true,inputMatch,selectable:inputMatch});
          }
          const structureChanged=current.path!==from||current.title!==entry.title||current.parent!==entry.parent||current.ancestors.some(ancestor=>{
            const owned=foldersById.get(ancestor.mapping.id)?.[0];return owned&&(owned[0]!==ancestor.key||owned[1].title!==ancestor.mapping.title||owned[1].parent!==ancestor.mapping.parent);
          });
          if(!structureChanged&&!row.localCandidates.some(candidate=>candidate.selectable))continue;
          const picked=localChoices[key],candidate=row.localCandidates.find(candidate=>candidate.path===(typeof picked==='string'?picked:picked?.path));
          if(!picked?.confirmed||!candidate?.selectable){row.mode='ambiguous';row.reason='The original local file is missing. Select and confirm its verified moved copy; no title-only connection is made.';rows.push(row);continue;}
          row.mode='local-move';row.to=candidate.path;row.localText=locals.find(item=>item.path===candidate.path).text;row.localEdits=false;
          row.nextEntry={...structuredClone(entry),renamedFrom:from,requiresReview:true};row.remoteProof=current.proof;row.remoteText=current.remoteText;
          row.evidence=['The exact original source and publication input hashes match.','The existing Confluence page ID is retained.'];row.selectable=true;
          rows.push(row);continue;
        }
        row.mode='same-id';row.evidence=['The existing Confluence page ID is unchanged.'];
      } else {
        // A 404 is unavailability, not proof that the old page was deleted.
        row.missingPage=true;
        row.oldRemoteProof=await syncRecoveryOldProof(reads,entry.id);
        let incomplete=false;
        const picked=choices[key],pickedId=typeof picked==='string'?picked:picked?.id;
        for(const candidate of catalog.values())if(candidate.type==='page'&&(!mappedIds.has(String(candidate.id))||String(candidate.id)===String(pickedId))) {
          const id=String(candidate.id);if((config.workingOwners?.(id)??[]).length)continue;
          let inspected;try{inspected=await target(id);}catch(error){if(error.name==='AbortError')throw error;incomplete=true;continue;}
          const bodyMatch=Boolean(entry.bodyHash&&entry.bodyHash===inspected.bodyHash),attachmentMatch=syncRecoveryAttachmentEqual(entry.remoteAttachments,inspected.inventory);
          if(!bodyMatch&&normalized(candidate.title)!==normalized(entry.title)&&inspected.path!==from&&id!==String(pickedId))continue;
          row.candidates.push({id,title:inspected.title,path:inspected.path,url:reads.pageUrl(id),selectable:true,bodyMatch,attachmentMatch,
            evidence:[bodyMatch?'The stored baseline body hash matches.':'The stored baseline body differs.',attachmentMatch?'Attachment metadata is consistent; this does not prove attachment byte identity.':'Attachment metadata differs.'],
            reason:'Content or path consistency is candidate evidence, not proof of document identity. Confirm the old and new URLs.'});
        }
        if (!incomplete && !row.candidates.length && ['trashed','deleted'].includes(row.oldRemoteProof.status)) {
          row.removalCatalog=removalCatalog??=await pcCatalogHash(catalog);
          row.removalProof=await digest(JSON.stringify(entry));
        }
        const chosen=row.candidates.find(candidate=>candidate.id===String(pickedId));
        // Show body/evidence before identity confirmation, so the decision can
        // actually be based on the selected candidate's reviewed contents.
        if(chosen){row.remoteText=(await target(chosen.id)).remoteText;row.evidence=chosen.evidence;}
        if(!chosen||!picked?.confirmed){row.mode=row.candidates.length?'ambiguous':'unavailable';row.reason='The previous page is unavailable. A missing page or matching title does not authorize a replacement connection.';rows.push(row);continue;}
        current=await target(chosen.id);row.mode='replace-id';row.id=current.id;row.url=chosen.url;row.evidence=chosen.evidence;
      }
      row.to=current.path;row.remoteText=current.remoteText;row.remoteProof=current.proof;row.ancestors=current.ancestors;
      if(syncPathFold(row.to)===syncPathFold(from)&&row.to!==from)throw new SyncError('A case or Unicode-equivalent path change needs an explicit intermediate rename before recovery.');
      for(const ancestor of current.ancestors)checkDestination(ancestor.path,'folder');
      checkDestination(row.to,'file');
      const destination=app.vault.getAbstractFileByPath(row.to);
      if(row.to!==from&&destination)throw new SyncError('Both old and new paths exist. Keep both and review their connection.');
      if(!file)throw new SyncError('The linked local Markdown file is unavailable. Choose its verified moved copy before recovering its connection.');
      const nextEntry={...structuredClone(entry),id:row.id,title:current.title,parent:current.parent,repairedFrom:from,requiresReview:true};
      if(row.mode==='same-id') {
        if(entry.bodyHash===current.bodyHash&&sameAttachmentInventory(entry.remoteAttachments,current.inventory))nextEntry.version=current.version;
      } else {
        nextEntry.version=current.version;
        const sameText=syncRecoveryComparable(row.localText)===syncRecoveryComparable(current.remoteText),sameInventory=syncRecoveryAttachmentEqual(entry.remoteAttachments,current.inventory);
        if(sameText&&sameInventory) {
          Object.assign(nextEntry,{bodyHash:current.bodyHash,outputHash:current.bodyHash,sourceHash:await digest(row.localText),remoteAttachments:current.inventory,importImages:current.imageRecords});
          const tree=await preparedNotes(app,config,guard,new Set([from]),profile),note=tree.notes.find(note=>note.path===from);
          if(note&&!note.problem)nextEntry.migratedInputHash=note.inputHash;
        } else {
          let baseText=null;try{const old=await reads.page(entry.id,entry.version,true);if(await digest(old.body?.storage?.value??'')===entry.bodyHash)baseText=await workingText(old.body.storage.value,reads.pageUrl(entry.id),undefined,entry.importImages??[]);}catch{}
          row.contentReviewRequired=true;nextEntry.syncContentReview={schema:1,oldId:row.oldId,newId:row.id,baseText,remoteVersion:current.version,remoteBodyHash:current.bodyHash,
            remoteInventory:current.inventory,localHash:await digest(row.localText),reason:'replacement-content'};
        }
      }
      row.nextEntry=nextEntry;row.selectable=true;rows.push(row);
      for(const ancestor of current.ancestors) {
        const owned=foldersById.get(ancestor.mapping.id)??[];
        if(owned.length>1)throw new SyncError('This item has ambiguous ownership.');
        if(owned.length) {
          const [folderKey,folder]=owned[0],folderFrom=folderKey.slice(4);
          if(folderKey!==ancestor.key||folder.title!==ancestor.mapping.title||folder.parent!==ancestor.mapping.parent||JSON.stringify(folder.nameProof??null)!==JSON.stringify(ancestor.mapping.nameProof??null)) {
            if(!folderRows.has(folderKey))folderRows.set(folderKey,{key:folderKey,kind:'folder',mode:'same-id',from:folderFrom,to:ancestor.path,oldId:folder.id,id:folder.id,
              selectable:true,dependencies:[],evidence:['The existing Confluence folder ID is unchanged.'],nextEntry:{...structuredClone(folder),...ancestor.mapping},oldUrl:reads.pageUrl(folder.id),url:reads.pageUrl(folder.id)});
            row.dependencies.push(folderKey);
          }
        }
      }
    } catch(error){if(error.name==='AbortError')throw error;row.selectable=false;row.reason=localizedError(error,config.language);if(!rows.includes(row))rows.push(row);}
  }
  for(const [key,entry] of Object.entries(profile.folders??{}))if(!folderRows.has(key)&&!entry.structureMove){
    try{
      const current=await target(String(entry.id)),to=entry.remoteKind==='page'?current.path.replace(/\.md$/i,''):current.path;
      if(to===key.slice(4)&&entry.title===current.title&&entry.parent===current.parent)continue;
      const mapping={...structuredClone(entry),title:current.title,parent:current.parent,...(current.kind==='folder'?{remoteKind:'folder',localName:current.leafLogical.localName,nameProof:current.leafLogical.proof}:{}),...(current.leafLogical?.recoveredName?{recoveredName:current.leafLogical.recoveredName}:{})};
      folderRows.set(key,{key,kind:'folder',mode:'same-id',from:key.slice(4),to,oldId:entry.id,id:entry.id,selectable:true,dependencies:[],evidence:['The existing Confluence folder ID is unchanged.'],nextEntry:mapping,
        ancestors:current.ancestors,remoteProof:current.proof,oldUrl:reads.pageUrl(entry.id),url:reads.pageUrl(entry.id)});
    }catch(error){if(error.name==='AbortError')throw error;folderRows.set(key,{key,kind:'folder',mode:'unavailable',from:key.slice(4),to:key.slice(4),oldId:entry.id,id:entry.id,selectable:false,dependencies:[],candidates:[],evidence:[],reason:localizedError(error,config.language)});}
  }
  const reviewedPages=new Set(rows.map(row=>row.key));
  const movedParents=uniqueSyncRows([...folderRows.values()],row=>row.to);
  for(const row of folderRows.values()) {
    try{syncRecoveryOwner(config,foldersById,row.key,profile.folders[row.key],'folder');
      if(syncPathFold(row.to)===syncPathFold(row.from)&&row.to!==row.from)throw new SyncError('A case or Unicode-equivalent path change needs an explicit intermediate rename before recovery.');
      for(const path of [...ancestors(row.to,config.source),row.to])checkDestination(path,'folder');
      row.dependencies=Object.keys(profile.pages).filter(key=>pathIn(key.slice(5),row.from)&&reviewedPages.has(key));
      row.dependencies.push(...Object.keys(profile.folders).filter(key=>key!==row.key&&pathIn(key.slice(4),row.from)&&folderRows.has(key)));
      // An empty descendant has no page dependency to hold it back when its
      // new parent cannot move (for example, it contains a local draft).
      for(const path of ancestors(row.to,config.source)){
        const parent=movedParents.get(path);
        if(parent&&!row.dependencies.includes(parent.key))row.dependencies.push(parent.key);
      }
      if(profile.folders[row.key].remoteKind==='page')row.dependencies.push(...Object.keys(profile.pages).filter(key=>profile.pages[key].id===row.id));
      const absent=Object.keys(profile.pages).filter(key=>pathIn(key.slice(5),row.from)&&!reviewedPages.has(key));
      if(absent.length)throw new SyncError('Select all linked descendants before changing their parent folder connection.');
    }catch(error){if(error.name==='AbortError')throw error;row.selectable=false;row.reason=localizedError(error,config.language);}
    if (!catalog.has(String(row.id)) && profile.folders[row.key]?.remoteKind==='folder') {
      row.missingFolder=true;
    }
    rows.push(row);
  }
  // Two remote moves can claim the same empty destination on another PC.
  // Do not allow selection order to decide which ID owns it.
  const destinations=uniqueSyncRows(rows.filter(row=>row.selectable),row=>syncPathFold(row.to));
  for(const row of rows) {
    if(row.selectable && !destinations.get(syncPathFold(row.to))) {
      row.selectable=false;
      row.reason=localizedError(new SyncError('Multiple moves have the same destination on this PC. Check the page IDs and give each item a distinct path in Confluence.'),config.language);
    }
    if (row.missingFolder) row.movingNotes=rows.filter(note=>note.kind==='page' && note.selectable && note.mode==='same-id' &&
      pathIn(note.from,row.from) && !pathIn(note.to,row.from)).length;
    row.fingerprint=await digest(JSON.stringify(row));
  }
  const linkRows=options.selectedKeys?syncRecoverySelect(result,options.selectedKeys):rows;
  const moves=linkRows.filter(row=>row.selectable&&row.kind==='page'&&row.mode!=='local-move'&&row.from!==row.to).map(row=>({from:row.from,to:row.to,id:row.id,hash:locals.find(item=>item.path===row.from)?.hash}));
  try{result.rewrites=moves.length?await syncRecoveryLinkPlan(app,config,manifest,moves,guard):[];}catch(error){if(error.name==='AbortError')throw error;result.linkIssue=localizedError(error,config.language);}
  await guard();if(beforeHash!==await digest(JSON.stringify(syncRecoveryBase(profile))))throw new SyncError(SYNC_RECOVERY_STALE);
  result.fingerprint=await digest(JSON.stringify(result));return result;
}

function syncRecoverySelect(review,keys) {
  if(!Array.isArray(keys)||!keys.length||keys.length>500||new Set(keys).size!==keys.length)throw new SyncError('Select between 1 and 500 connection changes.');
  const byKey=uniqueSyncRows(review.rows);
  const rows=keys.map(key=>{const row=byKey.get(key);if(!row?.selectable)throw new SyncError(SYNC_RECOVERY_STALE);return row;});
  const selected=new Set(keys);for(const row of rows)for(const key of row.dependencies??[])if(!selected.has(key))throw new SyncError('Select the related parent and child connection changes together.');
  return rows;
}
async function syncRecoveryPlan(app,client,profile,review,keys,guard) {
  const rows=syncRecoverySelect(review,keys),next=syncRecoveryBase(profile),moves=[];
  for(const row of rows)delete next[row.kind==='folder'?'folders':'pages'][row.key];
  for(const row of rows) {
    const group=row.kind==='folder'?'folders':'pages',key=(row.kind==='folder'?'dir:':'file:')+row.to;
    if(next[group][key]&&(row.kind!=='folder'||String(next[group][key].id)!==String(row.id)))throw new SyncError('The destination note already has a mapping.');
    next[group][key]=structuredClone(row.nextEntry);
    for(const ancestor of row.ancestors??[]) {
      const existing=next.folders[ancestor.key],other=Object.entries(next.folders).find(([key,item])=>item.id===ancestor.mapping.id&&key!==ancestor.key);
      if(other||existing&&existing.id!==ancestor.mapping.id)throw new SyncError('Select the related parent and child connection changes together.');
      if(!existing)next.folders[ancestor.key]=structuredClone(ancestor.mapping);
    }
    if(row.kind==='page'&&row.from!==row.to&&row.mode!=='local-move')moves.push({from:row.from,to:row.to,id:row.id,hash:await digest(row.localText)});
  }
  const slots=new Map();for(const group of ['pages','folders'])for(const key of Object.keys(next[group]))pathSlot(slots,key.slice(group==='pages'?5:4),key);
  const rewrites=moves.length?await syncRecoveryLinkPlan(app,client.config,review.manifest,moves,guard):[],cleanInputs=[];
  if(rewrites.length){const tree=await preparedNotes(app,client.config,guard,new Set(rewrites.map(item=>item.path)),profile);
    for(const rewrite of rewrites){const old=profile.pages['file:'+rewrite.path],note=tree.notes.find(note=>note.path===rewrite.path);
      if(old&&old.sourceHash===rewrite.beforeHash&&note&&!note.problem&&note.inputHash===(old.migratedInputHash??old.inputHash))cleanInputs.push(rewrite.path);}}
  // An empty folder has no page row to supply its missing parent directories.
  const scaffolds=[...new Set(rows.flatMap(row=>row.kind==='folder'?[...ancestors(row.to,client.config.source),row.to]:ancestors(row.to,client.config.source)))].sort((a,b)=>a.split('/').length-b.split('/').length);
  return {...syncRecoveryScope(client.config),beforeHash:review.beforeHash,rows:structuredClone(rows),choices:review.choices,localChoices:review.localChoices,selected:[...keys],
    manifest:review.manifest,moves,rewrites,cleanInputs,scaffolds,next};
}
async function syncRecoveryPersist(client,profile,save) {
  if(typeof client.config.verifySyncRecoveryPersistence!=='function')throw new SyncError('The recovery record cannot be verified. No local change was started.');
  await save();if(await client.config.verifySyncRecoveryPersistence(structuredClone(profile))===false)throw new SyncError(SYNC_RECOVERY_PENDING);
}
async function syncRecoveryBackup(app,client,profile,plan,ticket,guard) {
  const path=client.config.inbox+'/Mappings/sync-recovery-'+ticket+'.json';
  const text=JSON.stringify({schema:'confluence-sync-recovery/v1',ticket,target:plan.target,profile:syncRecoveryBase(profile),plan},null,2)+'\n';
  await makeVaultFolders(app.vault,parentPath(path),client.config.inbox,guard);await guard();await app.vault.create(path,text);await guard();
  const file=app.vault.getFileByPath(path);if(!file||await app.vault.read(file)!==text)throw new SyncError(SYNC_RECOVERY_STALE);
  return {path,hash:await digest(text)};
}
async function readSyncRecoveryBackup(app,client,job) {
  if(!job.backup?.path||!job.backup.path.startsWith(client.config.inbox+'/Mappings/')||pathIn(job.backup.path,client.config.source))throw new SyncError(SYNC_RECOVERY_STALE);
  const file=app.vault.getFileByPath(job.backup.path),text=file&&await app.vault.read(file);if(typeof text!=='string'||await digest(text)!==job.backup.hash)throw new SyncError(SYNC_RECOVERY_STALE);
  let backup;try{backup=JSON.parse(text);}catch{throw new SyncError(SYNC_RECOVERY_STALE);}
  if(backup.schema!=='confluence-sync-recovery/v1'||backup.ticket!==job.ticket||!backup.plan||!backup.profile||await digest(JSON.stringify(backup.profile))!==backup.plan.beforeHash)throw new SyncError(SYNC_RECOVERY_STALE);
  return backup;
}
async function syncRecoveryValidateBackup(app,client,job) {
  const backup=await readSyncRecoveryBackup(app,client,job);
  if(JSON.stringify(backup.plan)!==JSON.stringify(job.plan))throw new SyncError(SYNC_RECOVERY_STALE);
}
async function syncRecoveryPhysical(app,client,job,guard) {
  if(typeof assertSyncIndexReady==='function')await assertSyncIndexReady(app,client.config,guard);
  const manifest=await localPathManifest(app,client.config.source,guard);if(!manifest)throw new SyncError(SYNC_RECOVERY_STALE);
  const checkDestination=syncRecoveryDestinations(client.config.source,manifest);
  // Older v1 backups record only the leaf for empty folders. Validate the
  // implied parents without changing the signed-off plan or its backup.
  const scaffolds=new Set(job.plan.scaffolds);
  for(const path of job.plan.scaffolds)for(const parent of ancestors(path,client.config.source))scaffolds.add(parent);
  for(const path of scaffolds)checkDestination(path,'folder');
  for(const move of job.plan.moves)checkDestination(move.to,'file');
  const actual=new Map(manifest.filter(item=>item.kind==='file').map(item=>[client.config.source+item.path,item.hash])),expected=new Map(),located=new Map();
  for(const item of job.plan.manifest.filter(item=>item.kind==='file')) {
    const path=client.config.source+item.path,move=job.plan.moves.find(move=>move.from===path),rewrite=job.plan.rewrites.find(item=>item.path===path);
    let current=path;
    if(move){const from=actual.has(move.from),to=actual.has(move.to);if(from===to||!to&&(job.finalProfile||job.doneMoves.includes(move.from)))throw new SyncError('Both or neither recovery paths exist. Keep both files and review the interrupted change.');current=from?move.from:move.to;located.set(path,current);}
    const hash=actual.get(current);if(hash!==item.hash&&hash!==rewrite?.afterHash)throw new SyncError('A local note changed during recovery. Keep the file and review the saved change before continuing.');
    if(rewrite&&(job.finalProfile||job.doneLinks.includes(rewrite.path))&&hash!==rewrite.afterHash)throw new SyncError('A local note changed during recovery. Keep the file and review the saved change before continuing.');
    expected.set(current,hash);
  }
  if(actual.size!==expected.size||[...actual].some(([path,hash])=>expected.get(path)!==hash))throw new SyncError(SYNC_RECOVERY_STALE);
  const allowed=new Set([...job.plan.manifest.filter(item=>item.kind==='folder').map(item=>client.config.source+item.path),...scaffolds]);
  if(manifest.some(item=>item.kind==='folder'&&!allowed.has(client.config.source+item.path)))throw new SyncError(SYNC_RECOVERY_STALE);
  const folders=new Set(manifest.filter(item=>item.kind==='folder').map(item=>client.config.source+item.path));
  if(job.plan.manifest.some(item=>item.kind==='folder'&&!folders.has(client.config.source+item.path)))throw new SyncError(SYNC_RECOVERY_STALE);
  if(job.plan.scaffolds.some(path=>(job.finalProfile||job.doneFolders.includes(path))&&!folders.has(path)))throw new SyncError(SYNC_RECOVERY_STALE);
  return {manifest,located};
}
async function syncRecoveryRemote(client,profile,job) {
  const raw=syncRecoveryRaw(client),reads=new ReviewReads(raw,{includeBodies:true}),catalog=await reads.catalog(),names=new Map();
  const pages=job.plan.rows.filter(row=>row.remoteProof);
  await reads.preloadPages(pages.filter(row=>row.remoteProof.kind==='page').map(row=>row.id));
  // Never reuse an earlier proof. The write guard needs a fresh body hash
  // and attachment inventory, but no Markdown preview.
  const foldersById=syncMappingsById(profile.folders);
  const mappedIds=syncMappingsById(profile.pages);
  await mapConcurrent(pages,async row=>{
    const actual=await syncRecoveryTarget(reads,profile,catalog,row.id,{names,foldersById,mappedIds,proofOnly:true});
    if(JSON.stringify(actual.proof)!==JSON.stringify(row.remoteProof))throw new SyncError(SYNC_RECOVERY_STALE);
  });
  for(const row of job.plan.rows.filter(row=>row.mode==='replace-id'))if(JSON.stringify(await syncRecoveryOldProof(reads,row.oldId))!==JSON.stringify(row.oldRemoteProof))throw new SyncError(SYNC_RECOVERY_STALE);
}
function syncRecoveryResult(job,verified=false) {
  return {updated:job.plan.rows.length,moved:job.plan.moves.filter(move=>job.doneMoves.includes(move.from)).length,rebound:job.plan.rows.filter(row=>row.mode==='replace-id').length,
    links:job.plan.rewrites.filter(item=>job.doneLinks.includes(item.path)).length,remaining:verified?[]:job.plan.rows.map(row=>({key:row.key,path:row.to,reason:SYNC_RECOVERY_PENDING})),
    backupPaths:[job.backup.path],verified};
}
async function applySyncRecovery(app,client,profile,save,review,keys,control={}) {
  const raw=syncRecoveryRaw(client);if(profile.syncRecovery)return resumeSyncRecovery(app,raw,profile,save,control);
  assertLocalPathWritersReady(profile);
  if(typeof raw.config.verifySyncRecoveryPersistence!=='function')throw new SyncError('The recovery record cannot be verified. No local change was started.');
  const guard=async()=>{await raw.check?.();await control.check?.();syncRecoveryScopeCheck(raw.config,review);};await guard();
  const fresh=await prepareSyncRecovery(app,new ReviewReads(raw,{includeBodies:true}),profile,{choices:review.choices,localChoices:review.localChoices});
  const chosen=syncRecoverySelect(review,keys);syncRecoverySelect(fresh,keys);
  // Inbound links may be in an unselected note. Their reviewed bytes must be
  // pinned too, otherwise a fresh plan could silently approve a different edit.
  if(fresh.beforeHash!==review.beforeHash||JSON.stringify(fresh.manifest)!==JSON.stringify(review.manifest))throw new SyncError(SYNC_RECOVERY_STALE);
  for(const row of chosen)if(fresh.rows.find(item=>item.key===row.key)?.fingerprint!==row.fingerprint)throw new SyncError(SYNC_RECOVERY_STALE);
  const plan=await syncRecoveryPlan(app,raw,profile,fresh,keys,guard),ticket=crypto.randomUUID();
  for(const entry of Object.values(plan.next.folders))if(entry.recoveredName)entry.recoveredName.ticket=ticket;
  const backup=await syncRecoveryBackup(app,raw,profile,plan,ticket,guard);
  await guard();if(await digest(JSON.stringify(syncRecoveryBase(profile)))!==review.beforeHash)throw new SyncError(SYNC_RECOVERY_STALE);
  profile.syncRecovery={schema:1,ticket,target:plan.target,settingsProof:plan.settingsProof,phase:'prepared',plan,backup,doneMoves:[],doneLinks:[],doneFolders:[],
    actions:[...plan.scaffolds.map(path=>({kind:'folder',path,state:'planned'})),...plan.moves.map(move=>({kind:'move',path:move.from,state:'planned'})),...plan.rewrites.map(item=>({kind:'links',path:item.path,state:'planned'}))]};
  await syncRecoveryPersist(raw,profile,save);
  return resumeSyncRecovery(app,raw,profile,save,control);
}
async function resumeSyncRecovery(app,client,profile,save,control={}) {
  const raw=syncRecoveryRaw(client),job=profile.syncRecovery;
  if(!job||job.schema!==1||!/^[-a-f0-9]{36}$/.test(job.ticket)||!['prepared','files','committing'].includes(job.phase))throw new SyncError(SYNC_RECOVERY_STALE);
  syncRecoveryScopeCheck(raw.config,job.plan,true);
  if(typeof raw.config.verifySyncRecoveryPersistence!=='function')throw new SyncError(SYNC_RECOVERY_PENDING);
  const planState=JSON.stringify(job.plan),identityState=JSON.stringify([job.ticket,job.target,job.settingsProof,job.backup]);
  let finalState=JSON.stringify(job.finalProfile??null);
  // Verify the saved digest once per resume, then compare the entire live
  // mapping snapshot synchronously before reusing its ownership indexes.
  const baseState=JSON.stringify(syncRecoveryFields(profile));
  const indexes={page:syncMappingsById(profile.pages),folder:syncMappingsById(profile.folders)};
  if(await digest(baseState)!==job.plan.beforeHash)throw new SyncError(SYNC_RECOVERY_STALE);
  const guard=async()=>{await raw.check?.();await control.check?.();syncRecoveryScopeCheck(raw.config,job.plan,true);
    if(profile.syncRecovery!==job||JSON.stringify(job.plan)!==planState||JSON.stringify(job.finalProfile??null)!==finalState||JSON.stringify([job.ticket,job.target,job.settingsProof,job.backup])!==identityState||JSON.stringify(syncRecoveryFields(profile))!==baseState)throw new SyncError(SYNC_RECOVERY_STALE);
    for(const row of job.plan.rows){syncRecoveryOwner(raw.config,indexes[row.kind],row.key,profile[row.kind==='folder'?'folders':'pages'][row.key],row.kind);assertLocalPathOwnership(raw.config,row.to,row.kind);}
    for(const rewrite of job.plan.rewrites)assertLocalPathOwnership(raw.config,rewrite.to);};
  const action=(kind,path,state)=>{const item=job.actions?.find(item=>item.kind===kind&&item.path===path);if(item)item.state=state;};
  await guard();
  if(job.finalProfile){let committed=false;try{committed=await raw.config.verifySyncRecoveryPersistence(job.finalProfile)!==false;}catch{}
    if(committed){await guard();await syncRecoveryValidateBackup(app,raw,job);await syncRecoveryPhysical(app,raw,job,guard);await syncRecoveryRemote(raw,profile,job);await guard();replacePathRecord(profile,job.finalProfile);return syncRecoveryResult(job,true);}}
  await guard();await syncRecoveryValidateBackup(app,raw,job);
  if(await raw.config.verifySyncRecoveryPersistence(structuredClone(profile))===false)throw new SyncError(SYNC_RECOVERY_PENDING);
  await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);
  job.phase='files';await syncRecoveryPersist(raw,profile,save);
  for(const folder of job.plan.scaffolds){
    await guard();await syncRecoveryPhysical(app,raw,job,guard);
    action('folder',folder,'started');await syncRecoveryPersist(raw,profile,save);
    await makeVaultFolders(app.vault,folder,raw.config.source,guard,()=>{raw.config.checkLocalPathWrite?.();},async()=>{
      await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);await guard();
    });
    action('folder',folder,'done');if(!job.doneFolders.includes(folder))job.doneFolders.push(folder);await syncRecoveryPersist(raw,profile,save);
  }
  for(const move of job.plan.moves){
    // Only local evidence is needed to locate a previously completed move.
    // Recheck the whole remote plan after saving intent, before each write.
    await guard();const physical=await syncRecoveryPhysical(app,raw,job,guard);
    if(physical.located.get(move.from)===move.from){
      // A background move owns the working tree and its recovery record.
      // Typing in another tab outside those paths must not invalidate it.
      const roots=[raw.config.source,job.backup.path],state=indexedPathState(app,roots);
      action('move',move.from,'started');await syncRecoveryPersist(raw,profile,save);
      await guard();await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);
      if(indexedPathState(app,roots)!==state||app.vault.getAbstractFileByPath(move.to))throw new SyncError(SYNC_RECOVERY_STALE);
      raw.config.expectedSyncRename?.(move.from,move.to,job.ticket);
      try{await app.vault.rename(app.vault.getFileByPath(move.from),move.to);}finally{raw.config.finishSyncRename?.(job.ticket);}
    }
    await syncRecoveryPhysical(app,raw,job,guard);action('move',move.from,'done');if(!job.doneMoves.includes(move.from))job.doneMoves.push(move.from);await syncRecoveryPersist(raw,profile,save);
  }
  for(const rewrite of job.plan.rewrites){
    await guard();await syncRecoveryPhysical(app,raw,job,guard);
    const file=app.vault.getFileByPath(rewrite.to),text=file&&await app.vault.read(file);if(text!==rewrite.before&&text!==rewrite.after)throw new SyncError(SYNC_RECOVERY_STALE);
    if(text!==rewrite.after){action('links',rewrite.path,'started');await syncRecoveryPersist(raw,profile,save);await guard();await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);
      await app.vault.process(file,current=>{raw.config.checkLocalPathWrite?.();if(current!==rewrite.before||file.path!==rewrite.to||!editorMatches(app,file.path,current))throw new SyncError(SYNC_RECOVERY_STALE);return rewrite.after;});}
    action('links',rewrite.path,'done');if(!job.doneLinks.includes(rewrite.path))job.doneLinks.push(rewrite.path);await syncRecoveryPersist(raw,profile,save);
  }
  await guard();await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);
  const next=structuredClone(job.plan.next);
  const afterTree=job.plan.cleanInputs?.length?await preparedNotes(app,raw.config,guard,new Set(job.plan.rewrites.filter(item=>job.plan.cleanInputs.includes(item.path)).map(item=>item.to)),next):null;
  for(const rewrite of job.plan.rewrites){
    const old=profile.pages['file:'+rewrite.path],entry=next.pages['file:'+rewrite.to];
    const note=afterTree?.notes.find(note=>note.path===rewrite.to);
    if(entry&&old&&job.plan.cleanInputs?.includes(rewrite.path)&&note&&!note.problem){entry.sourceHash=rewrite.afterHash;entry.migratedInputHash=note.inputHash;entry.requiresReview=true;}
  }
  next.lastSyncRecovery={schema:1,ticket:job.ticket,target:job.target,backup:job.backup,updated:job.plan.rows.length,moved:job.plan.moves.length,rebound:job.plan.rows.filter(row=>row.mode==='replace-id').length,
    links:job.plan.rewrites.length,completedAt:new Date().toISOString(),previousPaths:job.plan.rows.filter(row=>row.from!==row.to).map(row=>({kind:row.kind,from:row.from,to:row.to,id:row.id}))};
  job.phase='committing';job.finalProfile=next;finalState=JSON.stringify(next);await syncRecoveryPersist(raw,profile,save);await guard();await syncRecoveryRemote(raw,profile,job);await syncRecoveryPhysical(app,raw,job,guard);
  const pending=structuredClone(profile);replacePathRecord(profile,next);
  try{await syncRecoveryPersist(raw,profile,save);}catch(error){replacePathRecord(profile,pending);throw error;}
  return syncRecoveryResult(job,true);
}
