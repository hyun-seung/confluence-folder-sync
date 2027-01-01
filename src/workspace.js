// Display hints come from the existing page response. Keep them outside
// fingerprints, download reports and persisted connection settings.
const incomingVersionInfo=new WeakMap();
function reviewVersionTime(version) {
  const time=version?.createdAt;
  return typeof time==='string' && /^\d{4}-\d{2}-\d{2}T/.test(time) && Number.isFinite(Date.parse(time)) ?
    new Date(time).toLocaleString() : '';
}

// Only paths already referenced by this PC can be restored. Never resolve a
// local file from a name supplied by Confluence, or cache it across PCs.
async function publishedHtmlLinks(app,config,file,original,entry,records) {
  const links=new Map();
  if (entry?.htmlLinkRepair) throw htmlLinkIssue('pending');
  if (entry?.htmlDownload && config.downloadHtml!==true) throw htmlLinkIssue('download');
  if (!file || !original || !entry || !/\.html?/i.test(original)) return links;
  const {references}=localSyntax(app,file.path,original);
  const local=references.filter(ref=>!/^([a-z][a-z+.-]*:|\/\/)/i.test(ref.target));
  if (!local.some(ref=>/\.html?(?:#|$)/i.test(ref.target))) return links;
  if (!entry.remoteAttachments?.some(item=>MANAGED_HTML.test(item.title)))
    throw htmlLinkIssue('attachment');
  const hashes=new Map();
  for (const ref of local) {
    const html=/\.html?(?:#|$)/i.test(ref.target);
    const target=vaultReference(ref,file,app,config.source)?.file;
    if (html && !exactHtmlPath(file.path,ref.target,target)) throw htmlLinkIssue('path');
    if (!target || target.extension.toLowerCase()==='md') continue;
    const path=target.path;
    if (hashes.has(path)) continue;
    if (isSyncExcluded(config,path)) throw htmlLinkIssue('excluded');
    if (target.stat.size>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('contents');
    const data=await app.vault.readBinary(target);
    const hash=await digest(data);
    if (target.path!==path || app.vault.getFileByPath(path)!==target || data.byteLength>MAX_ATTACHMENT_BYTES)
      throw htmlLinkIssue('attachment');
    hashes.set(path,hash);
    if (!html) continue;
    const name=localHtmlAssetName(entry,target,hash);
    const prior=entry.remoteAttachments.filter(item=>item.title===name);
    const matches=records.filter(item=>item.title===name);
    const current=matches[0];
    const relative=syncRecoveryRelative(file.path,path);
    if (prior.length!==1 && sameAttachmentInventory(entry.remoteAttachments,records)) throw htmlLinkIssue('contents');
    if (prior.length!==1 || matches.length!==1 || links.has(name) || current.version!==1 ||
        current.id!==prior[0].id || current.version!==prior[0].version || current.size!==prior[0].size ||
        current.size!==data.byteLength || current.comment && current.comment!==hash ||
        vaultReference({target:relative},file,app,config.source)?.file!==target) throw htmlLinkIssue('attachment');
    links.set(name,{path:relative,localPath:path,hash,version:current.version});
  }
  const proof=await publicationInputHash(entry.sourceHash,[...hashes].sort(([a],[b])=>a.localeCompare(b)),new Map());
  if (!links.size || !entry.sourceHash || proof!==(entry.migratedInputHash??entry.inputHash))
    throw htmlLinkIssue('baseline');
  return links;
}

async function linkedHtmlText(body,url,records,links,webLinks) {
  for (const link of links.values()) link.used=false;
  const text=await fromStorage(body,url,links,webLinks,records);
  if ([...links.values()].some(link=>!link.used)) throw htmlLinkIssue('format');
  return text;
}

async function verifyHtmlBeforeWrite(app,config,file,links) {
  const stamps=[];
  for (const link of links) {
    const asset=app.vault.getFileByPath(link.localPath);
    assertSyncIncluded(config,link.localPath);
    if (!asset || asset.stat.size>MAX_ATTACHMENT_BYTES) throw htmlLinkIssue('attachment');
    stamps.push({asset,link,stamp:JSON.stringify(asset.stat)});
    if (await digest(await app.vault.readBinary(asset))!==link.hash) throw htmlLinkIssue('attachment');
  }
  return ()=>{
    for (const {asset,link,stamp} of stamps) {
      if (asset.path!==link.localPath || JSON.stringify(asset.stat)!==stamp ||
          vaultReference({target:link.path},file,app,config.source)?.file!==asset)
        throw htmlLinkIssue('attachment');
    }
  };
}

function workingComponent(title) {
  if (typeof title !== "string" || normalized(title) !== title || title.length > 180 ||
      new TextEncoder().encode(title).byteLength > 240 || newVaultFolderPath("", title) !== title) {
    throw new SyncError("This title cannot be used as a portable local filename. Rename the Confluence item before downloading it into the working folder.");
  }
  return title;
}

async function workingText(body, url, ticket, imageRecords = []) {
  return (ticket ? "---\nconfluence-sync-import: " + ticket + "\n---\n\n" : "") + await fromStorage(body, url, new Map(), true, imageRecords);
}

// Read only the destination ancestry. Missing folders are plans, never preview writes.
function workingDestination(vault, path, folder = false) {
  const parts = path.split("/");
  let prefix = "";
  for (let index = 0; index < parts.length; index++) {
    const parent = prefix;
    prefix = prefix ? prefix + "/" + parts[index] : parts[index];
    const parentFolder = parent ? vault.getFolderByPath(parent) : vault.getRoot?.() ?? vault.getFolderByPath("");
    const folded = syncPathFold(prefix);
    if (parentFolder?.children?.some(item => syncPathFold(item.path) === folded && item.path !== prefix)) {
      throw new Error("A file or folder already uses that name.");
    }
    const occupied = vault.getAbstractFileByPath(prefix);
    if (occupied && (occupied.path !== prefix || (index < parts.length - 1 || folder) && !Array.isArray(occupied.children))) {
      throw new Error("A file or folder already uses that name.");
    }
    if (index === parts.length - 1) {
      if (occupied && !folder && Array.isArray(occupied.children)) throw new Error("A file or folder already uses that name.");
      return occupied ?? null;
    }
  }
  return null;
}

function workingRestoreBaseline(entry) {
  const baseline = {};
  for (const name of ["version", "bodyHash", "outputHash", "sourceHash", "inputHash", "migratedInputHash", "remoteAttachments",
    "importImages", "importFormatRevision", "formatRevision", "workingCopy"]) {
    if (entry[name] !== undefined) baseline[name] = structuredClone(entry[name]);
  }
  return baseline;
}

function workingOwnersCheck(client, profile, id, path) {
  const owners = Object.entries(profile.pages).filter(([, entry]) => entry.id === id);
  const allOwners = client.config.workingOwners?.(id) ?? [];
  if (owners.length !== 1 || owners[0][0] !== "file:" + path || allOwners.length > 1 ||
      allOwners.some(owner => owner.target !== publicationTarget(client.config) || owner.key && owner.key !== "file:" + path)) {
    throw new Error("The destination note already has a mapping.");
  }
  guardMappedPath(profile, path);
}

function workingRestorationCount(rows) {
  return rows.filter(row => {
    const input = row.incoming ?? row;
    return input.restoreMissing && input.original === null;
  }).length;
}

async function reviewWorkingFolder(app, client, profile, freshReads = false, options = {}) {
  const pageIds = options.pageIds ? new Set(options.pageIds) : null;
  // A new read owner for this invocation only. Writers always retain the raw client.
  if (freshReads || pageIds || !(client instanceof ReviewReads)) client = new ReviewReads(client instanceof ReviewReads ? client.client : client, { includeBodies: true, bodyIds: pageIds });
  else client.includeBodies = true;
  assertNoLocalPathJob(profile);
  const exclusionKey = syncExclusionKey(client.config), scope = syncExclusionGuard(client.config, exclusionKey);
  scope();
  reportReview(client, { phase: "catalog", done: 0, total: null });
  const catalog = await client.catalog();
  // A review can reuse a verified baseline. Writers and replacement previews
  // still read the selected bodies independently.
  const quick = new Map();
  if (options.quick && !pageIds && !freshReads) {
    for (const entry of Object.values(profile.pages)) {
      if (!(client.config.downloadHtml===true && entry.remoteAttachments?.some(item=>MANAGED_HTML.test(item.title))) &&
          !options.verifyIds?.has(entry.id) && entry.workingCopy && entry.importFormatRevision===IMPORT_FORMAT_REVISION &&
          entry.bodyHash && entry.sourceHash && entry.remoteAttachments && !entry.syncContentReview &&
          !mappingInterrupted(entry) && !entry.renamedFrom && !entry.structureMove && !entry.remoteRemoved &&
          Number.isSafeInteger(entry.version) && entry.version > 0) quick.set(entry.id,entry);
    }
    client.bodyIds = new Set([...catalog.keys()].filter(id=>{
      const version=catalog.get(id)?.version?.number;
      return !quick.has(id) || (version!=null && version!==quick.get(id).version);
    }));
  }
  // A page retry still reserves all names, verifies ownership and checks
  // ancestor pages. Unrelated linked notes aren't part of this content scan.
  const targets = options.recheckIds ?? options.retryIds ?? (options.accessSkip?.size ?
    [...catalog.keys()].filter(id=>!options.accessSkip.has(id) || options.verifyIds?.has(id)) : null);
  const retryIds = targets && !pageIds ? new Set(targets) : null;
  if (retryIds) {
    for (const id of retryIds) {
      const parent=catalog.get(id)?.parentId;
      if (parent!=null && catalog.has(String(parent))) retryIds.add(String(parent));
    }
    client.bodyIds = new Set([...catalog.keys()].filter(id=>retryIds.has(id) && (!client.bodyIds || client.bodyIds.has(id))));
  }
  const remote = await remotePages(client, catalog, profile, options.partial);
  // Outside a focused review, hold back unrelated bodies and attachment
  // inventories even if other team members have changed those documents.
  // Still reserve every name below and let the recovery pass verify moves.
  const outside=new Set();
  if (retryIds && (options.reviewPath || options.selectionOnly)) {
    const missingBodies=[];
    for (const [id,page] of remote.pages) {
      if (retryIds.has(id) || remote.nameErrors.has(id)) continue;
      if (options.selectionOnly) { outside.add(id); continue; }
      const trail=namedLogicalTrail(remote.trails.get(id),remote.logicalNames.get(id));
      const path=client.config.source+'/'+trail.map(part=>part.title).join('/')+'.md';
      if (!teamInPath({path},options.reviewPath)) outside.add(id);
      else {
        retryIds.add(id);
        if (!quick.has(id) && typeof page.body?.storage?.value!=='string') missingBodies.push(id);
      }
    }
    await client.preloadChangedBodies(missingBodies,options.partial);
  }
  if (quick.size) {
    const changed=[];
    for (const [id,page] of remote.pages) {
      if (retryIds && !retryIds.has(id) && !options.accessSkip?.size) continue;
      const entry=quick.get(id);
      if (entry && !remote.nameErrors.has(id) && !client.bodyIds.has(id) &&
          page.status==='current' && String(page.spaceId)===client.spaceId &&
          page.title===entry.title && String(page.parentId)===entry.parent &&
          Number.isSafeInteger(page.version?.number) && page.version.number!==entry.version &&
          typeof page.body?.storage?.value!=='string') changed.push(id);
    }
    scope();
    await client.preloadChangedBodies(changed,options.partial);
  }
  const skipped = new Set(outside);
  if (retryIds) for (const [id,page] of remote.pages) {
    const entry=quick.get(id);
    if (!retryIds.has(id) && entry && page.status==='current' && String(page.spaceId)===client.spaceId &&
        entry.version===page.version?.number && entry.title===page.title && entry.parent===String(page.parentId))
      skipped.add(id);
  }
  await client.check?.(); scope();
  if (options.prefetchAttachments) {
    const ids = [...remote.pages.keys()].filter(id => !skipped.has(id) && !remote.nameErrors.has(id) && (!pageIds || pageIds.has(id)));
    let done = 0;
    reportReview(client, { phase: 'attachmentMetadata', done, total: ids.length });
    await mapConcurrent(ids, async id => {
      scope();
      try { await client.attachments(id); }
      catch (error) { if (error.name === 'AbortError') throw error; /* Report the cached error on this document. */ }
      reportReview(client, { phase: 'attachmentMetadata', done: ++done, total: ids.length });
    });
  }
  const source = client.config.source;
  reportReview(client, { phase: 'folders', total: null });
  const mappingProof = () => JSON.stringify([profile.pages, profile.folders]);
  const beforeMappings = mappingProof(), ownersById = syncMappingsById(profile.pages);
  const ownerProvider = client.config.workingOwners, ownerSnapshot = ownerProvider?.reviewSnapshot?.();
  const folderPaths = () => visibleVaultFolders(app.vault, source).filter(path => path.startsWith(source + '/'));
  const visibleFolders = folderPaths(), folderProof = JSON.stringify(visibleFolders), foldersByName = new Map();
  for (const path of visibleFolders) {
    const folded = syncPathFold(path);
    if (!foldersByName.has(folded)) foldersByName.set(folded, []);
    foldersByName.get(folded).push(path);
  }
  const root = workingDestination(app.vault, source, true);
  const localFiles = root ? sourceMarkdownFiles(root, source, client.config) : [];
  const localPaths = new Map(localFiles.map(file => [syncPathFold(file.path), file.path]));
  const titles = new Map(localFiles.map(file => [sourcePageTitle(profile,file).toLowerCase(), file.path]));
  const plannedPaths = new Map();
  const rows = [];
  let inspected = 0;
  reportReview(client, { phase: "incoming", done: 0, total: remote.pages.size });
  for (const [id, page] of remote.pages) {
    await client.check?.(); scope();
    reportReview(client, { phase: "incoming", done: inspected++, total: remote.pages.size, current: page.title, detail: "Reading page content" });
    const row = { id, title: page.title, version: page.version.number, parent: String(page.parentId), status: "Conflict" };
    try {
      if (remote.nameErrors.has(id)) throw remote.nameErrors.get(id);
      row.nameProofs = remote.logicalNames.get(id) ?? [];
      const owners = ownersById.get(String(id)) ?? [];
      if (owners.length > 1) throw new Error("The destination note already has a mapping.");
      const allOwners = ownerSnapshot ? ownerSnapshot.get(id) : client.config.workingOwners?.(id) ?? [];
      if (allOwners.length > 1 || allOwners.some(owner => owner.target !== publicationTarget(client.config))) {
        throw new Error("The destination note already has a mapping.");
      }
      const [key, entry] = owners[0] ?? [];
      if (!entry?.syncContentReview) incomingVersionInfo.set(row,{base:entry?.version,updatedAt:reviewVersionTime(page.version),status:page.status,author:teamAuthor(page.version),timestamp:Date.parse(page.version.createdAt)||0});
      row.path = key?.startsWith("file:" + source + "/") ? key.slice(5) : undefined;
      row.interrupted = Boolean(entry?.workingImport);
      row.publishPending = Boolean(row.path && !entry?.workingImport && (mappingInterrupted(entry) || entry.renamedFrom));
      if (entry && (!key.startsWith("file:" + source + "/") || entry.pending || entry.creating || entry.renamedFrom || Object.keys(entry.uploadIntents ?? {}).length)) {
        throw new Error("The link has an unfinished publish. Resolve it before reviewing edits.");
      }
      const trail = remote.trails.get(id);
      if (trail.slice(0,-1).some(item=>item.type==='page' && remote.excludedIds.has(String(item.id)))) {
        throw new SyncError('A required parent document is excluded. Review sync exclusions.');
      }
      row.folders = [];
      let directory = source;
      for (const ancestor of trail.slice(0, -1)) {
        directory += "/" + workingComponent(row.nameProofs.find(name => name.id === String(ancestor.id))?.localName ?? ancestor.title);
        const mapping = { id: numericId(ancestor.id), title: ancestor.title, parent: String(ancestor.parentId), remoteKind: ancestor.type, ...(ancestor.type === "folder" ? { localName: row.nameProofs.find(name => name.id === String(ancestor.id))?.localName ?? ancestor.title, nameProof: row.nameProofs.find(name => name.id === String(ancestor.id))?.proof ?? null } : {}) };
        const prior = profile.folders["dir:" + directory];
        if (profile.retiredFolders?.['dir:' + directory]?.id === mapping.id) throw new SyncError(PREVIOUS_FOLDER_HELD);
        const foldedDirectory = syncPathFold(directory);
        const reserved = plannedPaths.get(foldedDirectory);
        if (reserved && reserved !== mapping.id) throw new Error("The matching Confluence folder hierarchy is missing or ambiguous.");
        plannedPaths.set(foldedDirectory, mapping.id);
        if (foldersByName.get(foldedDirectory)?.some(path => path !== directory)) throw new Error("A file or folder already uses that name.");
        if (prior && (prior.id !== mapping.id || prior.creating)) throw new Error("The matching Confluence folder hierarchy is missing or ambiguous.");
        const occupied = app.vault.getAbstractFileByPath(directory);
        if (occupied && !app.vault.getFolderByPath(directory)) throw new Error("A file or folder already uses that name.");
        row.folders.push({ path: directory, mapping });
      }
      const leaf=mappedPageName(entry??resetPageNames.get(client.config)?.get(id),page);
      if (!entry && leaf!==page.title) row.localName=leaf;
      const newPath = directory + "/" + leaf + ".md";
      row.path = key ? key.slice(5) : newPath;
      // An existing ID with a new title/location is a connection move, not a
      // second download. Keep its current path until the reviewed recovery has
      // preserved the file, its comparison baseline, and incoming local links.
      if (entry && (entry.title !== page.title || entry.parent !== row.parent ||
          row.path !== newPath && row.nameProofs.some(name => name.proof))) {
        row.blocker = "remote-structure";
        row.proposedPath = newPath;
        throw new SyncError("Review connection and location changes before downloading this document. The existing local file and edits are kept.");
      }
      if (!visibleSourcePath(row.path, source) || !/\.md$/i.test(row.path)) throw new Error("The linked local Markdown file is unavailable.");
      assertSyncIncluded(client.config, row.path);
      guardMappedPath(profile, row.path);
      const folded = syncPathFold(row.path);
      if (plannedPaths.has(folded) && plannedPaths.get(folded) !== id ||
          localPaths.has(folded) && localPaths.get(folded) !== row.path ||
          titles.has(normalized(page.title).toLowerCase()) && titles.get(normalized(page.title).toLowerCase()) !== row.path) {
        throw new Error("A file or folder already uses that name.");
      }
      plannedPaths.set(folded, id);
      titles.set(normalized(page.title).toLowerCase(), row.path);
      const file = workingDestination(app.vault, row.path);
      if (!entry && app.vault.getAbstractFileByPath(row.path)) {
        row.blocker = "occupied-local-path";
        throw new Error("A file or folder already uses that name.");
      }
      if (file && file.extension?.toLowerCase() !== "md") throw new Error("A file or folder already uses that name.");
      // Keep every remote name/path reservation above, including unselected pages.
      // Only selected documents need another content review before the raw writer.
      if (pageIds && !pageIds.has(id)) continue;
      if (outside.has(id) || file && skipped.has(id)) continue;
      skipped.delete(id);
      row.restoreMissing = Boolean(entry && (!file && !entry.workingImport || entry.workingImport?.restoreMissing));
      reportReview(client, { phase: 'localRead', total: null, current: row.path });
      row.original = file ? await app.vault.read(file) : null;
      if (file && !editorMatches(app, row.path, row.original)) throw new Error("Save the open editor before publication.");
      scope(); assertSyncIncluded(client.config, row.path);
      const legacyHtml=legacyHtmlLink(row.original,entry,client);
      if (file && entry && !entry.htmlLinkRepair && !legacyHtml && quick.get(id)===entry && entry.version===row.version &&
          page.status==='current' && String(page.spaceId)===client.spaceId &&
          await digest(row.original)===entry.sourceHash &&
          (typeof page.body?.storage?.value!=='string' || await digest(page.body.storage.value)===entry.bodyHash)) {
        const files=await client.attachments(id);
        const inventory=attachmentInventory(files);
        if (sameAttachmentInventory(entry.remoteAttachments,inventory) &&
            (!entry.importImages || freshEqual(entry.importImages,conversionImageRecords(files)))) {
          row.status='Unchanged'; row.bodyHash=entry.bodyHash; row.inventory=inventory;
          row.fingerprint=await digest(JSON.stringify(row)); rows.push(row);
          reportReview(client,{phase:'incoming',done:inspected,total:remote.pages.size,current:page.title});
          continue;
        }
      }
      reportReview(client, { phase: 'pageContent', total: null, current: page.title });
      row.body = await checkedBody(client, page, undefined, trail);
      scope(); assertSyncIncluded(client.config, row.path);
      row.bodyHash = await digest(row.body);
      reportReview(client, { phase: 'attachmentMetadata', total: null, current: page.title });
      const files = await client.attachments(id);
      row.inventory = attachmentInventory(files);
      row.imageRecords = conversionImageRecords(files);
      reportReview(client, { phase: 'conversion', total: null, current: page.title });
      const url=client.pageUrl(id);
      try {
        const links=await publishedHtmlLinks(app,client.config,file,row.original,entry,row.imageRecords);
        if (client.config.downloadHtml===true && !freshReads && !entry?.syncContentReview)
          await planOfflineHtml(app,client,profile,row,entry,links,url);
        if (entry?.htmlDownload && !row.htmlDownload) throw htmlLinkIssue('download');
        if (!row.htmlDownload && links.size) {
          row.remote=await linkedHtmlText(row.body,url,row.imageRecords,links,true);
          row.htmlLinks=[...links.values()];
        }
      } catch(error) {
        // A local-only HTML edit must remain eligible to publish. Never use
        // the fallback text to restore over a link we could not verify.
        if (entry?.htmlDownload || (client.config.downloadHtml===true && error.htmlIssue!=='contents') ||
            error.publicationBlocker!=='html-link' || error.htmlIssue==='pending' || entry?.version!==row.version || entry.bodyHash!==row.bodyHash ||
            !sameAttachmentInventory(entry.remoteAttachments,row.inventory) ||
            entry.importImages && !freshEqual(row.imageRecords,entry.importImages)) throw error;
        row.htmlUnverified=true;
      }
      row.remote ??= await reviewWorkingText(client,row.body,url,row.imageRecords);
      row.entryHash = await digest(JSON.stringify(entry ?? null));
      if (entry?.workingImport) {
        const intent = entry.workingImport;
        if (intent.restoreMissing && (!/^[a-f0-9-]{36}$/.test(intent.ticket) || intent.path !== row.path || intent.id !== id)) {
          throw new Error("The missing-note recovery ticket is invalid. Keep any existing file and review its connection.");
        }
        if (intent.target !== publicationTarget(client.config) || intent.bodyHash !== row.bodyHash || (intent.version ?? entry.version) !== row.version ||
            JSON.stringify(intent.inventory) !== JSON.stringify(row.inventory) ||
            file && await digest(row.original) !== intent.sourceHash) throw new Error("An interrupted working copy changed. Keep the file and review its connection before retrying.");
        if (file && await digest(await workingText(row.body, client.pageUrl(id), intent.ticket, row.imageRecords)) !== intent.sourceHash) {
          throw new SyncError("Recover this older import's link before updating its formatting. The existing file is retained.");
        }
        row.status = "Resume download";
      } else if (!entry) row.status = "New remote page";
      else if (!file) row.status = "Restore missing local note";
      else {
        const localChanged = await digest(row.original) !== entry.sourceHash;
        const assetsChanged = !sameAttachmentInventory(entry.remoteAttachments,row.inventory) ||
          Boolean(entry.importImages && !freshEqual(row.imageRecords,entry.importImages));
        const remoteChanged = row.version !== entry.version || row.bodyHash !== entry.bodyHash || assetsChanged;
        row.status = remoteChanged ? localChanged ? "Conflict" : "Remote changes" : localChanged ? "Local changes" : "Unchanged";
        if ((localChanged || remoteChanged) && entry.workingCopy && !entry.syncContentReview &&
            !assetsChanged && !row.inventory.length && entry.bodyHash && entry.sourceHash &&
            syncRecoveryComparable(row.original) === syncRecoveryComparable(row.remote) &&
            (entry.migratedInputHash ?? entry.inputHash) === await publicationInputHash(entry.sourceHash,[],new Map())) {
          // Matching Markdown may differ in import marker or line endings.
          // Never infer attachment equality or rewrite the user's bytes.
          row.comparisonOnly = true;
          row.status = 'Remote changes';
        } else if (localChanged && !assetsChanged && row.bodyHash === entry.bodyHash) {
          row.status = 'Local changes';
        }
        const comparable = row.original.replace(/^---\r?\nconfluence-sync-import: [a-f0-9-]{36}\r?\n---\r?\n\r?\n/, "");
        if (row.htmlDownload && row.status==='Unchanged') {
          row.status='Formatting update';
          row.htmlOnly=true;
          const reference=legacyHtml?url:htmlReferenceUrl(url,row.htmlDownload.record);
          row.offlinePreview=rewriteHtmlReference(row.original,reference,syncRecoveryRelative(row.path,row.htmlDownload.path));
        }
        if (legacyHtml && !localChanged && !remoteChanged && !row.htmlUnverified && row.remote!==comparable &&
            row.remote.replace(/#cfs-html-\d+-[a-f0-9]{24}(?=>\))/g,'')===comparable) {
          row.status="Formatting update";
          row.htmlRepair=true;
        }
        if (!row.htmlUnverified && !localChanged && !remoteChanged && entry.workingCopy && (entry.importFormatRevision ?? 0) < IMPORT_FORMAT_REVISION && row.remote !== comparable) {
          row.status = "Formatting update";
        }
        if (!row.htmlUnverified && (row.status==="Local changes" || row.status==="Conflict")) row.resolutionProof=await resolutionProof(row);
        if (row.status === "Conflict") {
          row.blocker = "both-changed";
          row.reason = "Both the local note and the Confluence page changed.";
        }
      }
    } catch (error) {
      if (error.name === "AbortError") throw error;
      row.status = row.interrupted ? "Interrupted working download" : "Conflict";
      if (error.publicationBlocker==='html-link') { row.blocker='html-link';row.htmlIssue=error.htmlIssue; }
      if (error.blockingFolder) row.blockingFolder = error.blockingFolder;
      if (options.partial && !row.interrupted && !row.blocker && error instanceof ApiError &&
          ([403,404,429].includes(error.status) || error.status>=500)) row.blocker='unavailable';
      if (accessFailure(error)) row.accessFailure=accessFailure(error);
      row.reason = localizedError(error, client.config.language ?? "en");
    }
    row.fingerprint = await digest(JSON.stringify(row));
    if (!pageIds || pageIds.has(id)) rows.push(row);
    reportReview(client, { phase: "incoming", done: inspected, total: remote.pages.size, current: page.title, detail: "" });
  }
  reportReview(client, { phase: "incoming", done: inspected, total: remote.pages.size, detail: "" });
  scope();
  reportReview(client, { phase: 'folders', total: null });
  const htmlPaths=new Map();
  for (const row of rows) if (row.htmlDownload) {
    const key=syncPathFold(row.htmlDownload.path),other=htmlPaths.get(key);
    if (other) {
      for (const item of [other,row]) {
        item.status='Conflict';item.blocker='html-link';item.htmlIssue='occupied';
        item.reason=localizedError(htmlLinkIssue('occupied'),client.config.language??'en');
      }
    } else htmlPaths.set(key,row);
  }
  const folderRows = await reviewWorkingFolders(app, client, profile, catalog, remote.unavailable);
  if (options.partial) {
    const blocked = new Map();
    for (const [id,error] of remote.unavailable) {
      const reason = localizedError(error,client.config.language);
      blocked.set(id,reason);
      if (!pageIds || pageIds.has(id)) rows.push({id,title:catalog.get(id)?.title??id,status:'Conflict',blocker:'unavailable',reason});
    }
    for (const page of rows) if(page.status==='Conflict') blocked.set(page.id,page.reason);
    for (const folder of folderRows) {
      const failed=folder.ancestors?.find(item=>blocked.has(item.id));
      if (failed && folder.status!=='Unchanged') {
        if (folder.status==='New remote folder') folder.blockedBy=failed.id;
        folder.deferredStatus=folder.status;
        folder.status='Conflict'; folder.reason=blocked.get(failed.id);
      }
      if(folder.status==='Conflict') blocked.set(folder.id,folder.reason);
    }
    for (const row of rows) {
      const ancestor = row.folders?.find(folder=>blocked.has(folder.mapping.id));
      if (ancestor && INCOMING_STATUSES.includes(row.status)) {
        if (row.status!=='Restore missing local note') row.blockedBy=ancestor.mapping.id;
        row.deferredStatus=row.status;
        row.status='Conflict'; row.blocker='unavailable'; row.reason=blocked.get(ancestor.mapping.id);
      }
    }
  }
  if (mappingProof() !== beforeMappings || JSON.stringify(folderPaths()) !== folderProof || client.config.workingOwners !== ownerProvider) {
    throw new SyncError('Local folders or saved connections changed during review. Check changes again.');
  }
  ownerSnapshot?.check();
  return { target: publicationTarget(client.config), exclusionKey, context: client.config.connectionContext ?? null, rows, folderRows, sourceMissing: !root,
    ...(options.recheckIds || options.accessSkip?.size ? {deferredContent:skipped} : {}), ...(options.partial ? {partial:true} : {}) };
}

function workingContentConflict(row, prior, review) {
  return { id: row.id, path: row.path, original: row.original, remote: row.remote, version: row.version,
        baseVersion: prior.version, title: row.title, parent: row.parent, bodyHash: row.bodyHash, inventory: row.inventory,
        entryHash: row.entryHash, htmlDownload:row.htmlDownload, htmlLinks:row.htmlLinks, workingAncestors: row.folders.map(folder=>folder.mapping),
        imageRecords: row.imageRecords, nameProofs: row.nameProofs, target: review.target, exclusionKey: review.exclusionKey ?? "",
        exclusionTrail: [...row.folders.map(folder => ({ id: folder.mapping.id, title: folder.mapping.title,
          parentId: folder.mapping.parent, type: folder.mapping.remoteKind })), { id: row.id, title: row.title, parentId: row.parent, type: "page" }] };
}

async function applyWorkingFolder(app, client, profile, save, review, selected, recordBackup, check = () => {}, progress = () => {}, options = {}, control = {}) {
  const policy = contentBackupPolicy(options);
  const previous = client.check;
  const scope = syncExclusionGuard(client.config, review.exclusionKey ?? "");
  client.check = async () => { scope(); await previous?.(); await check(); scope(); };
  try { return await applyReviewedWorkingFolder(app, client, profile, save, review, selected, recordBackup, progress, policy, control); }
  finally { client.check = previous; }
}

async function applyReviewedWorkingFolder(app, client, profile, save, review, selected, recordBackup, progress, policy, control = {}) {
  assertNoLocalPathJob(profile);
  if (profile.linkRepair) throw new SyncError(LINK_REPAIR_STALE);
  const guard = async () => {
    await client.check?.();
    if (publicationTarget(client.config) !== review.target || (client.config.connectionContext ?? null) !== review.context) {
      throw new SyncError(CONNECTION_STALE);
    }
  };
  await guard();
  const current = FRESH_WRITES.get(client)?.reviewed?.(review) ?? await reviewWorkingFolder(app, client, profile, FRESH_WRITES.has(client), {
    pageIds: selected.filter(key => !String(key).startsWith('folder:')), prefetchAttachments: true, partial:review.partial,
  });
  if (current.target !== review.target || current.context !== review.context) throw new SyncError(CONNECTION_STALE);
  const requestedFolders = [...new Set(selected)].filter(key => String(key).startsWith('folder:'));
  const ids = [...new Set(selected)].filter(key => !String(key).startsWith('folder:'));
  const folderKeys = new Set(), idSet=new Set(ids);
  const foldersByKey=uniqueSyncRows(current.folderRows),priorFolders=uniqueSyncRows(review.folderRows??[]);
  const pagesById=uniqueSyncRows(current.rows,row=>row.id),priorPages=uniqueSyncRows(review.rows,row=>row.id);
  const addFolder = key => {
    if (folderKeys.has(key)) return;
    const row = foldersByKey.get(key);
    if (row===null) throw new SyncError(LOCAL_PATH_STALE);
    if (!row) return;
    if (row.status === 'Conflict') throw new SyncError(row.reason ?? LOCAL_PATH_STALE);
    folderKeys.add(key); for (const dependency of row.dependencies.filter(key => key.startsWith('folder:'))) addFolder(dependency);
  };
  for (const key of requestedFolders) {
    const row = foldersByKey.get(key), prior = priorFolders.get(key);
    if (!row || !prior || !FOLDER_INCOMING_STATUSES.includes(row.status) || row.fingerprint !== prior.fingerprint) throw new SyncError(LOCAL_PATH_STALE);
    addFolder(key);
  }
  for (const id of ids) {
    const row = pagesById.get(id);
    for (const folder of row?.folders ?? []) {
      const key = 'folder:' + folder.mapping.id;
      if (foldersByKey.has(key)) addFolder(key);
      if (folder.mapping.remoteKind === 'page' && !idSet.has(folder.mapping.id) && !folderPageDependency(profile, folder.mapping.id, client.config.source, { ...folder.mapping, path: folder.path })) throw new SyncError('Select and import the parent document before its folders.');
    }
  }
  if (selected.length && foldersByKey.has('folder:root')) addFolder('folder:root');
  const folderRows = current.folderRows.filter(row => folderKeys.has(row.key)).sort((a, b) => a.path.split('/').length - b.path.split('/').length);
  for (const row of folderRows) for (const dependency of row.dependencies.filter(key => key.startsWith('page:'))) {
    const id = dependency.slice(5);
    if (!idSet.has(id) && !folderDependencyReady(profile, row, id, client.config.source)) throw new SyncError('Select and import the parent document before its folders.');
  }
  const applyFolders = async readyOnly => {
    for (const row of folderRows) {
      if (row.handled || row.status === 'Unchanged') continue;
      if (row.ancestors.some(item=>control.failures?.has(item.id))) continue;
      if (row.dependencies.some(key => key.startsWith('page:') && !folderDependencyReady(profile, row, key.slice(5), client.config.source))) { if (readyOnly) continue; throw new SyncError('Select and import the parent document before its folders.'); }
      const started=Date.now();
      reportReview(client,{phase:'folders',current:row.path,total:null});
      await applyWorkingFolderRow(app, client, profile, save, row, guard); row.handled = true;
      reportReview(client,{savedFolder:row.path,duration:Date.now()-started});
      if (control.counts) control.counts.folders++;
    }
  };
  if (!ids.length && !requestedFolders.length) throw new Error("Select at least one eligible note.");
  const rows = ids.map(id => {
    const row = pagesById.get(id), prior=priorPages.get(id);
    if (!row || !prior || !INCOMING_STATUSES.includes(row.status) ||
        row.fingerprint !== prior.fingerprint) throw new Error("The Confluence page or destination changed. Review the latest version again.");
    return row;
  });
  rows.sort((a, b) => a.path.split("/").length - b.path.split("/").length);
  await applyFolders(true);
  let completed = 0;
  await progress(0, rows.length);
  for (const row of rows) {
    await guard(); assertSyncIncluded(client.config, row.path);
    if (row.folders.some(item=>control.failures?.has(item.mapping.id))) continue;
    const started=Date.now();
    reportReview(client,{phase:'revalidation',current:row.path,total:null});
    // Replacements perform their live checks in resolveConflict, at the backup and write boundaries.
    const replacing=!row.comparisonOnly && (row.status==='Remote changes' || row.status==='Formatting update');
    if (!replacing && !FRESH_WRITES.has(client)) {
      await checkWorkingAncestors(client, row.folders.map(folder=>folder.mapping), row.nameProofs);
      const [latest,files] = await mapConcurrent([
        () => client.page(row.id, undefined, true), () => client.attachments(row.id),
      ], read=>read());
      confirmParent("page", latest, { id: row.id }, row.parent, row.title, client.spaceId);
      if (latest.version.number !== row.version || await digest(latest.body?.storage?.value ?? "") !== row.bodyHash ||
          JSON.stringify(attachmentInventory(files)) !== JSON.stringify(row.inventory) ||
          JSON.stringify(conversionImageRecords(files)) !== JSON.stringify(row.imageRecords)) {
        throw new Error("The Confluence page or destination changed. Review the latest version again.");
      }
    }
    const key = "file:" + row.path;
    const prior = profile.pages[key];
    if (await digest(JSON.stringify(prior ?? null)) !== row.entryHash) throw new Error("The Confluence page or its link changed. Review the latest version again.");
    const htmlData=row.htmlDownload ? await stageOfflineHtml(app,client,profile,row,guard) : null;
    if (row.htmlOnly) {
      if (!prior || prior.sourceHash!==await digest(row.original)) throw htmlLinkIssue('changed');
      await control.verifyLocalInputs?.(row,false);
    } else if (row.comparisonOnly) {
      const file=app.vault.getFileByPath(row.path);
      const tree=await preparedNotes(app,client.config,guard,new Set([row.path]),profile);
      const note=tree.notes.find(item=>item.path===row.path);
      if (!file || !note || note.problem || note.original!==row.original ||
          note.inputHash!==await publicationInputHash(note.sourceHash,[],new Map())) throw new SyncError(LATEST_IMPORT_STALE);
      await guard();
      workingOwnersCheck(client,profile,row.id,row.path);
      if (await app.vault.read(file)!==row.original || file.path!==row.path || !editorMatches(app,row.path,row.original) ||
          profile.pages[key]!==prior || await digest(JSON.stringify(prior))!==row.entryHash) throw new SyncError(LATEST_IMPORT_STALE);
      const next={...prior,version:row.version,bodyHash:row.bodyHash,sourceHash:note.sourceHash,
        migratedInputHash:note.inputHash,importImages:row.imageRecords,importFormatRevision:IMPORT_FORMAT_REVISION,requiresReview:true};
      delete next.inputHash; delete next.outputHash;
      client.config.checkLocalPathWrite?.();
      profile.pages[key]=next;
      try { await save(); } catch(error) { profile.pages[key]=prior; throw error; }
    } else if (replacing) {
      const conflict = workingContentConflict(row, prior, review);
      reportReview(client, { phase: "backups", current: row.path, total: null });
      await resolveConflict(app, client, profile, save, conflict, row.remote, recordBackup, policy,
        control.verifyLocalInputs ? after => control.verifyLocalInputs(row, after) : undefined,control.failures);
      if (control.failures?.has(row.id)) continue;
    } else {
      const priorFingerprint = JSON.stringify(prior ?? null);
      const ticket = prior?.workingImport?.ticket ?? crypto.randomUUID();
      reportReview(client, { phase: 'conversion', total: null, current: row.path });
      const text = await workingText(row.body, client.pageUrl(row.id), ticket, row.imageRecords);
      const sourceHash = await digest(text);
      await guard();
      if (JSON.stringify(profile.pages[key] ?? null) !== priorFingerprint) throw new Error("The Confluence page or its link changed. Review the latest version again.");
      if (prior?.workingImport && prior.workingImport.sourceHash !== sourceHash) {
        // An old journal may adopt the new conversion only before its file exists.
        if (app.vault.getAbstractFileByPath(row.path)) throw new Error("An interrupted working copy changed. Keep the file and review its connection before retrying.");
        prior.workingImport = { ...prior.workingImport, sourceHash, imageRecords: row.imageRecords, importFormatRevision: IMPORT_FORMAT_REVISION };
      }
      await guard();
      workingDestination(app.vault, client.config.source, true);
      const destination = workingDestination(app.vault, row.path);
      if (row.original === null && destination) throw new Error("The local note changed after review. Review it again.");
      if (prior) workingOwnersCheck(client, profile, row.id, row.path);
      const restore = row.status === "Restore missing local note";
      let journalFingerprint;
      if (restore) {
        const previous = structuredClone(prior);
        const addedFolders = [];
        for (const folder of row.folders) if (!profile.folders["dir:" + folder.path]) {
          profile.folders["dir:" + folder.path] = { ...folder.mapping, ticket: "working-" + ticket };
          addedFolders.push("dir:" + folder.path);
        }
        profile.pages[key] = { ...prior, requiresReview: true, workingImport: {
          ticket, target: review.target, id: row.id, path: row.path, version: row.version,
          bodyHash: row.bodyHash, sourceHash, inventory: row.inventory,
          imageRecords: row.imageRecords, importFormatRevision: IMPORT_FORMAT_REVISION,
          restoreMissing: true, previous: workingRestoreBaseline(prior),
        } };
        journalFingerprint = JSON.stringify(profile.pages[key]);
        try { await save(); } catch (error) {
          profile.pages[key] = previous;
          for (const path of addedFolders) delete profile.folders[path];
          try { await save(); } catch {
            throw new SyncError("The missing-note recovery journal could not be saved or restored. Reopen the review before retrying.");
          }
          throw error;
        }
      } else if (!prior) {
        for (const folder of row.folders) profile.folders["dir:" + folder.path] ??= { ...folder.mapping, ticket: "working-" + ticket };
        profile.pages[key] = { id: row.id, title: row.title, parent: row.parent, version: row.version, requiresReview: true,
          ...(row.localName?{localName:row.localName}:{}),
          workingImport: { ticket, target: review.target, bodyHash: row.bodyHash, sourceHash, inventory: row.inventory,
            imageRecords: row.imageRecords, importFormatRevision: IMPORT_FORMAT_REVISION } };
        journalFingerprint = JSON.stringify(profile.pages[key]);
        await save(); // Persist ownership before creating the editable note.
      } else {
        journalFingerprint = JSON.stringify(profile.pages[key]);
        await save(); // Confirm an interrupted journal is durable before any retry write.
      }
      // Preparing one Markdown file polls the guard for every directory in
      // the index. Keep those polls local. Fetch fresh logical names at the
      // journal and filesystem boundaries, never from a previous review.
      const checkJournal = async () => {
        await guard(); assertSyncIncluded(client.config, row.path);
        workingOwnersCheck(client, profile, row.id, row.path);
        if (JSON.stringify(profile.pages[key]) !== journalFingerprint) throw new Error("The Confluence page or its link changed. Review the latest version again.");
      };
      const fresh = FRESH_WRITES.get(client);
      const journalGuard = async () => {
        await checkJournal();
        if (!fresh && row.nameProofs?.length) {
          await checkLogicalNames(client, row.nameProofs);
          await checkJournal();
        }
      };
      const localGuard = async () => {
        await checkJournal();
        workingDestination(app.vault, client.config.source, true);
        const file = workingDestination(app.vault, row.path);
        if (row.original === null && file) throw new Error("The local note changed after review. Review it again.");
      };
      const boundary = async () => {
        await localGuard();
        if (fresh) await fresh.fence(row);
        else {
          await checkLogicalNames(client, row.nameProofs);
          await localGuard();
        }
      };
      const finalWrite = path => {
        if (!fresh) return;
        fresh.local(); client.config.checkLocalPathWrite?.();
        assertSyncIncluded(client.config, row.path); workingOwnersCheck(client, profile, row.id, row.path);
        if (JSON.stringify(profile.pages[key]) !== journalFingerprint) throw new SyncError(LOCAL_PATH_STALE);
        workingDestination(app.vault, path, path !== row.path);
        if (row.original === null && app.vault.getAbstractFileByPath(row.path)) throw new SyncError(LOCAL_PATH_STALE);
      };
      await makeVaultFolders(app.vault, parentPath(row.path), client.config.source, localGuard, finalWrite, boundary);
      await localGuard();
      let file = app.vault.getFileByPath(row.path);
      reportReview(client, { phase: "imports", current: row.path, done: completed, total: rows.length });
      if (!file) {
        await boundary(); finalWrite(row.path);
        try { file = await app.vault.create(row.path, text); }
        catch (error) {
          if (!control.failures || error.name==='AbortError' || error instanceof SyncError) throw error;
          await journalGuard();
          if (await app.vault.adapter.stat(row.path) || app.vault.getAbstractFileByPath(row.path) ||
              app.workspace.getLeavesOfType('markdown').some(({view})=>view.file?.path===row.path)) throw error;
          await journalGuard();
          control.failures.add(row.id);
          continue;
        }
      }
      else if (await app.vault.read(file) !== text) throw new Error("A file or folder already uses that name.");
      // Local verification is read-only. Check remote aliases once it has
      // finished, immediately before committing the baseline.
      await checkJournal();
      reportReview(client, { phase: "finalChecks", current: row.path, total: null });
      const tree = await preparedNotes(app, client.config, checkJournal, new Set([row.path]), profile);
      const note = tree.notes.find(item => item.path === row.path);
      if (!note || note.problem || note.sourceHash !== sourceHash || !editorMatches(app, row.path, text)) throw new Error("The local note changed after review. Review it again.");
      const entry = profile.pages[key];
      const pending = structuredClone(entry);
      await journalGuard();
      if (entry.workingImport?.restoreMissing) entry.lastLocalRestore = structuredClone(entry.workingImport.previous);
      delete entry.outputHash;
      delete entry.inputHash;
      delete entry.migratedInputHash;
      Object.assign(entry, { version: row.version, bodyHash: row.bodyHash, sourceHash, migratedInputHash: note.inputHash,
        remoteAttachments: row.inventory, importImages: row.imageRecords, importFormatRevision: IMPORT_FORMAT_REVISION,
        workingCopy: true, requiresReview: true });
      delete entry.workingImport;
      delete entry.syncContentReview;
      try { await save(); } catch (error) { profile.pages[key] = pending; throw error; }
    }
    if (row.htmlDownload) await finishOfflineHtml(app,client,profile,save,row,htmlData,guard,recordBackup,
      row.htmlOnly?policy:{contentBackup:false});
    await FRESH_WRITES.get(client)?.committed(row);
    if (control.counts) control.counts[row.comparisonOnly?'matched':row.original===null?'created':'updated']++;
    reportReview(client,{savedFolder:parentPath(row.path),duration:Date.now()-started});
    completed++;
    await progress(completed, rows.length);
    await guard();
  }
  await applyFolders(false);
  return completed + requestedFolders.filter(key=>folderRows.some(row=>row.key===key && row.handled)).length;
}

async function recoverWorkingImport(app, client, profile, save, id, check = () => {}) {
  assertNoLocalPathJob(profile);
  const scope = syncExclusionGuard(client.config);
  const guard = async () => { scope(); await client.check?.(); await check(); scope(); };
  await guard();
  const owners = Object.entries(profile.pages).filter(([, entry]) => entry.id === id);
  if ((client.config.workingOwners?.(id) ?? []).some(owner => owner.target !== publicationTarget(client.config))) throw new Error("The destination note already has a mapping.");
  if (owners.length !== 1) throw new Error("The destination note already has a mapping.");
  const [key, entry] = owners[0];
  const intent = entry.workingImport;
  const path = key.slice(5);
  assertSyncIncluded(client.config, path);
  if (!intent || intent.target !== publicationTarget(client.config) || !visibleSourcePath(path, client.config.source)) throw new SyncError(CONNECTION_STALE);
  if (intent.restoreMissing && (!/^[a-f0-9-]{36}$/.test(intent.ticket) || intent.path !== path || intent.id !== id)) {
    throw new Error("The missing-note recovery ticket is invalid. Keep any existing file and review its connection.");
  }
  workingOwnersCheck(client, profile, id, path);
  const fingerprint = JSON.stringify(entry);
  const remote = await remotePages(client, await client.catalog(), profile);
  if (!remote.pages.has(id)) throw new Error("The selected page is unavailable in this folder.");
  const originalBody = await checkedBody(client, remote.pages.get(id), intent.version ?? entry.version, remote.trails.get(id));
  if (await digest(originalBody) !== intent.bodyHash) throw new Error("The Confluence page or its link changed. Review the latest version again.");
  const file = app.vault.getFileByPath(path);
  const text = file ? await app.vault.read(file) : null;
  const marker = "---\nconfluence-sync-import: " + intent.ticket + "\n---\n\n";
  if (!file || !text.startsWith(marker) || !editorMatches(app, path, text)) {
    throw new SyncError("The interrupted note's ownership ticket is missing or its editor has unsaved changes. Keep the note and restore its import ticket before recovery.");
  }
  await guard();
  const tree = await preparedNotes(app, client.config, guard, new Set([path]), profile);
  const note = tree.notes.find(item => item.path === path);
  if (!note || note.problem || await app.vault.read(file) !== text || JSON.stringify(entry) !== fingerprint) throw new Error("The local note changed after review. Review it again.");
  await guard();
  const previous = structuredClone(entry);
  if (intent.restoreMissing) entry.lastLocalRestore = structuredClone(intent.previous);
  delete entry.outputHash;
  delete entry.inputHash;
  delete entry.migratedInputHash;
  Object.assign(entry, { version: intent.version ?? entry.version, bodyHash: intent.bodyHash, sourceHash: intent.sourceHash, remoteAttachments: intent.inventory,
    importImages: intent.imageRecords ?? [], importFormatRevision: intent.importFormatRevision ?? 0,
    workingCopy: true, requiresReview: true });
  if (note.sourceHash === intent.sourceHash) entry.migratedInputHash = note.inputHash;
  delete entry.workingImport;
  try { await save(); } catch (error) { profile.pages[key] = previous; throw error; }
}

class WorkingFolderModal extends ConnectionScopedModal {
  constructor(plugin) { super(plugin); resetContentBackupChoice(this); this.t = (message, values) => plugin.t(message, values); this.selected = new Set(); }
  onOpen() { resetContentBackupChoice(this); this.opened = true; this.cancelled = false; if (!requireConnectionEntry(this.plugin, this)) return; this.contentEl.addClass("cfs-working"); this.render(); }
  onClose() { this.opened = false; this.contentEl.empty(); }
  guard() { assertRemoteConnection(this.plugin, this); if (!this.opened) { const error = new Error("Snapshot cancelled."); error.name = "AbortError"; throw error; } }
  render() {
    const { contentEl, t } = this;
    contentEl.empty();
    contentEl.createEl("h2", { text: t("Working folder sync") });
    if (this.review || activePathProfile(this.plugin)?.localFolderCleanup) renderLocalFolderCleanupEntry(contentEl, this.plugin, this.busy, () => { this.checkConnection(); this.close(); });
    contentEl.createEl("p", { text: t("Working folder: {path}", { path: this.plugin.data.settings.source }) });
    contentEl.createEl("p", { cls: "cfs-field-hint", text: t("Attachments stay as source links. Review formatting before publishing edited notes.") });
    renderHelp(contentEl, t, "Attachments and formatting", [
      "No attachment files are downloaded. Editing and publishing converts Markdown; check rich content and image links first.",
    ]);
    new Setting(contentEl)
      .addButton(button => button.setButtonText(t("Review working-folder changes")).setDisabled(this.busy).onClick(() => this.load()))
      .addButton(button => button.setButtonText(t("Review publication")).setDisabled(this.busy).onClick(() => {
        try { activateRemoteConnection(this.plugin, this); this.guard(); this.close(); void this.plugin.run("publish"); } catch (error) { this.status = localizedError(error, this.plugin.language); }
      }));
    if (this.status) contentEl.createEl("p", { text: this.status, attr: { role: "status" } });
    if (!this.review) return;
    for (const row of this.review.rows) {
      const item = new Setting(contentEl).setName(row.title).setDesc(t(row.status) + " · " + (row.path ?? "") + (row.reason ? " · " + t(row.reason) : ""));
      const eligible = ["New remote page", "Remote changes", "Resume download", "Formatting update", "Restore missing local note"].includes(row.status);
      item.addToggle(toggle => toggle.setValue(this.selected.has(row.id)).setDisabled(this.busy || !eligible).onChange(value => {
        if (value) this.selected.add(row.id); else this.selected.delete(row.id);
        this.render();
      }));
      if (row.status === "Conflict" && row.path && row.original !== undefined && row.body) {
        item.addButton(button => button.setButtonText(t("Resolve text conflict")).setDisabled(this.busy).onClick(() => this.resolve(row.id)));
      }
      if (row.interrupted) item.addButton(button => button.setButtonText(t("Recover working-copy link")).setDisabled(this.busy).onClick(() => this.recover(row.id)));
      if (row.status === "Remote changes" || row.status === "Conflict" || row.status === "Formatting update") {
        const details = contentEl.createEl("details");
        details.createEl("summary", { text: t("Version differences") });
        details.createEl("pre", { cls: "cfs-diff", text: lineChange(row.original ?? "", row.remote ?? "", this.plugin.language) });
      }
    }
    renderContentBackupChoice(this, contentEl, this.review.rows.some(row => this.selected.has(row.id) && this.app.vault.getFileByPath(row.path)));
    new Setting(contentEl)
      .addButton(button => button.setButtonText(t("Select downloadable notes")).setDisabled(this.busy).onClick(() => {
        this.selected = new Set(this.review.rows.filter(row => ["New remote page", "Remote changes", "Resume download", "Formatting update", "Restore missing local note"].includes(row.status)).map(row => row.id)); this.render();
      }))
      .addButton(button => button.setButtonText(t("Download selected into working folder")).setDisabled(this.busy || !this.selected.size).setCta().onClick(() => this.apply()));
  }
  async load() {
    if (this.busy || !this.opened) return;
    resetContentBackupChoice(this); this.busy = true;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      this.review = await this.plugin.withConnection(({ client, profile }) => reviewWorkingFolder(this.app, client, profile));
      this.guard(); this.selected.clear(); this.status = null;
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async resolve(id) {
    if (this.busy || !this.opened) return;
    this.busy = true;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const review = await this.plugin.withConnection(async ({ client, profile }) => {
        const remote = await remotePages(client, await client.catalog(), profile);
        if (!remote.pages.has(id)) throw new Error("The selected page is unavailable in this folder.");
        return prepareConflict(this.app, client, profile, remote.pages.get(id));
      });
      this.guard(); this.close(); new ConflictModal(this.plugin, review).open();
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async recover(id) {
    if (this.busy || !this.opened) return;
    this.busy = true;
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      if (!await this.plugin.confirm(this.t("Recover working-copy link"),
        this.t("Recover only the recorded page link and comparison baseline? The current note is retained. Local or remote edits remain subject to conflict review."), this.t("Apply changes"))) return;
      this.guard();
      await this.plugin.operation("Recover working-copy link", ({ client, profile, save }) =>
        recoverWorkingImport(this.app, client, profile, save, id, () => this.guard()));
      this.guard(); this.review = null; this.selected.clear(); this.status = this.t("Working-copy link recovered. Review changes again before downloading or publishing.");
    } catch (error) { this.status = localizedError(error, this.plugin.language); }
    finally { this.busy = false; if (this.opened) this.render(); }
  }
  async apply() {
    if (this.busy || !this.opened || !this.selected.size) return;
    this.busy = true;
    const ids = [...this.selected];
    try {
      activateRemoteConnection(this.plugin, this); this.guard();
      const policy = reviewedContentBackup(this);
      if (!await this.plugin.confirm(this.t("Download selected into working folder"),
        this.t("Save {count} reviewed notes in the working folder? Conflicts are left for manual resolution.", { count: ids.length }) + "\n" + contentBackupConfirmation(this, policy) +
        (workingRestorationCount(this.review.rows.filter(row => ids.includes(row.id))) ? "\n\n" + this.t(
          "Recreate {count} missing local notes at their original paths using the latest reviewed Confluence content and links.",
          { count: workingRestorationCount(this.review.rows.filter(row => ids.includes(row.id))) }) : ""), this.t("Apply changes"))) return;
      this.guard();
      const count = await this.plugin.operation("Working folder sync", ({ client, profile, save }) =>
        applyWorkingFolder(this.app, client, profile, save, this.review, ids, receipt => this.plugin.recordBackup(receipt), () => this.guard(), undefined, policy));
      this.guard(); this.review = null; this.selected.clear(); this.status = this.t("{count} working notes downloaded. Edit these files and review publication to upload changes.", { count });
    } catch (error) { this.status = localizedError(error, this.plugin.language); this.review = null; this.selected.clear(); }
    finally { this.busy = false; if (!this.review) resetContentBackupChoice(this); if (this.opened) this.render(); }
  }
}
