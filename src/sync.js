// Index one snapshot of saved connections. Keep duplicate owners visible to
// both the incoming review and move recovery. Rebuild after each write.
function syncMappingsById(mappings) {
  const index = new Map();
  for (const pair of Object.entries(mappings ?? {})) {
    const id = String(pair[1].id);
    if (!index.has(id)) index.set(id, []);
    index.get(id).push(pair);
  }
  return index;
}

// Preserve ambiguity. A repeated ID or key must never pick whichever row
// happened to arrive first or last.
function uniqueSyncRows(rows, identify = row=>row.key) {
  const index=new Map();
  for (const row of rows) {
    const key=identify(row);
    index.set(key,index.has(key)?null:row);
  }
  return index;
}

function parentPath(path) {
  const lastSlash = path.lastIndexOf("/");
  return lastSlash === -1 ? "" : path.slice(0, lastSlash);
}

function ancestors(path, stop) {
  const result = [];
  for (let folder = parentPath(path); folder && folder !== stop; folder = parentPath(folder)) result.unshift(folder);
  return result;
}

function localSlug(text) {
  return normalized(text.trim().toLowerCase()).replace(/[^\p{L}\p{N}_ -]/gu, "").replace(/\s+/g, "-");
}

function visibleSourcePath(path, source) {
  return typeof path === "string" && path.startsWith(source + "/") &&
    path.slice(source.length + 1).split("/").every(part => part && !part.startsWith("."));
}

function vaultReference(reference, file, app, source) {
  const url = /^[a-z][a-z+.-]*:/i.test(reference.target) || reference.target.startsWith("//");
  if (url) return null;
  const [path, anchor] = reference.target.split("#", 2);
  let decoded;
  try {
    decoded = decodeURIComponent(path);
  } catch {
    return null;
  }
  const target = decoded ? app.metadataCache.getFirstLinkpathDest(decoded, file.path) : file;
  if (!target?.extension || !visibleSourcePath(target.path, source)) return null;
  try { return { file: target, anchor: anchor ? decodeURIComponent(anchor) : anchor }; } catch { return null; }
}

// Walk only the selected branch; never enumerate the vault-wide file registry.
function sourceMarkdownFiles(folder, source, config) {
  if (folder.path !== source || !Array.isArray(folder.children)) {
    throw new Error("The source folder hierarchy changed. Reload the review.");
  }
  const files = [];
  const stack = [folder];
  const seen = new Set([source]);
  while (stack.length) {
    const current = stack.pop();
    for (const child of current.children) {
      const path = child?.path;
      if (typeof path !== "string" || !path.startsWith(source + "/") || parentPath(path) !== current.path) {
        throw new Error("The source folder hierarchy changed. Reload the review.");
      }
      const name = path.slice(current.path.length + 1);
      if (name.startsWith(".") || config && isSyncExcluded(config, path + "/")) continue;
      if (!name || seen.has(path)) throw new Error("The source folder hierarchy changed. Reload the review.");
      seen.add(path);
      if (Array.isArray(child.children)) stack.push(child);
      else if ((!config || !isSyncExcluded(config, path)) && typeof child.extension === "string" && child.extension.toLowerCase() === "md") files.push(child);
    }
  }
  return files;
}

function unchangedSourcePaths(note, source) {
  return note.file.path === note.path && visibleSourcePath(note.path, source) &&
    Array.from(note.assets, ([path, asset]) => asset.file.path === path && visibleSourcePath(path, source)).every(Boolean);
}

function publishedAssetName(file,hash) {
  return 'cfs-'+hash.slice(0,24)+'-'+file.name.replace(/[^a-zA-Z0-9_.-]/g,'_').slice(-100);
}

function localHtmlAssetName(entry,file,hash) {
  const binding=entry?.htmlBindings?.[file.path];
  if (binding?.hash===hash && binding.version===1 && MANAGED_HTML.exec(binding.title)?.[1]===hash.slice(0,24) &&
      entry.remoteAttachments?.some(item=>item.id===binding.id && item.title===binding.title && item.version===1 && item.size===binding.size))
    return binding.title;
  return publishedAssetName(file,hash);
}

async function publicationInputHash(sourceHash, assetHashes, diagrams) {
  const inputs = [sourceHash, assetHashes];
  if (diagrams?.size) inputs.push([MERMAID_RENDER_REVISION, Array.from(diagrams, ([index, asset]) => [index, asset.hash])]);
  return digest(JSON.stringify(inputs));
}

function noteMermaidMode(config, profile, path) {
  const entry = profile?.pages?.["file:" + path];
  const override = entry?.id ? entry.mermaidMode : undefined;
  if (override !== undefined && !["image", "code"].includes(override)) {
    throw new SyncError("The saved Mermaid setting is invalid. Review the note's setting before publishing.");
  }
  return override ?? config.mermaidMode;
}

function checkNoteMermaidMode(note, config, profile) {
  if (note.mermaidMode !== undefined && note.mermaidMode !== noteMermaidMode(config, profile, note.path)) {
    throw new SyncError("The note's Mermaid setting changed. Review publication again.");
  }
}

async function saveNoteMermaidPreference(plugin, path, mode, expected, confirmedCode = false, check = () => {}, expectedId) {
  return plugin.exclusive(async () => {
    assertFreshConnectionWrite(plugin);
    assertConnection(plugin, expected);
    check();
    if (!["inherit", "image", "code"].includes(mode)) throw new SyncError("Choose a supported Mermaid publication mode.");
    const config = validatedConfig(plugin.data.settings);
    assertSyncIncluded(config, path);
    const target = publicationTarget(config);
    const profile = plugin.data.profiles[target];
    assertLocalPathWritersReady(profile);
    const entry = profile?.pages?.["file:" + path];
    const file = plugin.app.vault.getFileByPath(path);
    if (profile?.movedTo || !visibleSourcePath(path, config.source) || !file || file.path !== path ||
        file.extension?.toLowerCase() !== "md" || !entry?.id || mappingInterrupted(entry) || entry.renamedFrom) {
      throw new SyncError("Choose an owned linked note without an unfinished operation before changing Mermaid mode.");
    }
    guardMappedPath(profile, path);
    numericId(entry.id);
    if (expectedId !== undefined && entry.id !== expectedId) throw new SyncError("The mapping changed. Preview it again.");
    const owners = mappingOwners(plugin.data.profiles, config, entry.id);
    if (owners.length !== 1 || owners[0].target !== target || owners[0].path !== "file:" + path) {
      throw new SyncError("The page is already linked to another note or source profile.");
    }
    const next = mode === "inherit" ? undefined : mode;
    if (entry.mermaidMode === next) return false;
    if ((next ?? config.mermaidMode) === "code" && !confirmedCode) {
      throw new SyncError("Confirm source-only publication before changing this note's Mermaid mode.");
    }
    assertFreshConnectionWrite(plugin);
    const previous = structuredClone(entry);
    if (next === undefined) delete entry.mermaidMode;
    else entry.mermaidMode = next;
    entry.requiresReview = true;
    plugin.data.settings.autoPublish = false;
    plugin.connectionEpoch = (plugin.connectionEpoch ?? 0) + 1;
    try {
      await plugin.persist();
    } catch {
      for (const key of Object.keys(entry)) delete entry[key];
      Object.assign(entry, previous);
      try { await plugin.persist(); }
      catch { throw new SyncError("The Mermaid setting save outcome is uncertain. Reopen this window and inspect the note before publishing."); }
      throw new SyncError("The prior Mermaid setting was restored. Automatic publishing stays off.");
    }
    plugin.automatic?.configure();
    return true;
  });
}

// Cache only Markdown syntax for identical input. Resolve links, assets and
// renderer settings afresh. Never share a rendered diagram or a write plan.
const localSyntaxCaches=new WeakMap();
function localSyntax(app,path,source) {
  let cache=localSyntaxCaches.get(app);
  if(!cache){cache={items:new Map(),size:0};localSyntaxCaches.set(app,cache);}
  let value=cache.items.get(path);
  if(value){cache.items.delete(path);cache.size-=value.size;}
  if(!value || source!==value.source){
    const references=[];
    const units=markdownLines(source,ref=>references.push(ref));
    const size=source.length*4+units.reduce((n,token)=>n+384*(1+(token.children?.length??0)),0);
    value={source,units,references,size};
  }
  const limit=16*1024*1024;
  if(value.size<=limit){
    while(cache.items.size>=1024 || cache.size+value.size>limit){
      const oldest=cache.items.keys().next().value;
      cache.size-=cache.items.get(oldest).size;cache.items.delete(oldest);
    }
    cache.items.set(path,value);cache.size+=value.size;
  }
  return {units:value.units.map(token=>token.type==='fence'?{...token}:token),references:value.references};
}
async function preparedNotes(app, config, check, onlyPaths, profile, limits, progress = () => {}, localScope=null) {
  const exclusionKey = syncExclusionKey(config), scope = syncExclusionGuard(config, exclusionKey);
  const guard = async () => { scope(); config.checkPreparation?.(); await check?.(); scope(); };
  await guard();
  let renderer;
  if (typeof assertSyncIndexReady === 'function') await assertSyncIndexReady(app, config, guard);
  const folder = app.vault.getFolderByPath(config.source);
  if (!folder) throw new Error("The selected source folder does not exist in this vault.");
  const notes = [];
  const folders = new Set(onlyPaths ? [] : sourceFolderPaths(folder, config.source, config));
  const titles = new Map();
  const binaries = new Map();
  let binaryBytes = 0;
  const files = sourceMarkdownFiles(folder, config.source, config).filter(file => {
    if (onlyPaths && !onlyPaths.has(file.path)) return false;
    if (!localScope || localScope(file.path)) return true;
    // Reserve every title, even when skipping Markdown and binary conversion.
    const key=sourcePageTitle(profile,file).toLowerCase();
    titles.set(key,(titles.get(key)??0)+1);
    return false;
  });
  progress({ phase: "local", done: 0, total: files.length });
  for (const file of files.sort((a, b) => a.path.localeCompare(b.path))) {
    await guard();
    progress({ phase: "localRead", done: notes.length, total: files.length, current: file.path, detail: "Reading Markdown" });
    for (const path of ancestors(file.path, config.source)) folders.add(path);
    const path = file.path;
    assertSyncIncluded(config, path);
    if (!visibleSourcePath(path, config.source)) throw new Error("The source folder hierarchy changed. Reload the review.");
    const title = sourcePageTitle(profile,file);
    titles.set(title.toLowerCase(), (titles.get(title.toLowerCase()) ?? 0) + 1);
    let problem = title.length > 255 ? new SyncError("A source title exceeds the Confluence maximum: {title}", { title: title.slice(0, 100) }) : null;
    let source;
    if (limits && file.stat?.size > limits.maxSourceBytes) throw new SyncError("This document is too large for conversion preview.");
    try { source = await app.vault.read(file); } catch (error) { problem = error; source = ""; }
    await guard();
    if (file.path !== path) throw new Error("The source folder hierarchy changed. Reload the review.");
    if (limits && source.length > limits.maxSourceChars) throw new SyncError("This document is too large for conversion preview.");
    progress({ phase: 'conversion', current: path, detail: 'Converting document content' });
    const assets = new Map();
    const diagrams = new Map();
    const {references,units}=localSyntax(app,path,source);
    const mermaidMode = noteMermaidMode(config, profile, path);
    const mermaidCount = units.filter(token => token.type === "fence" && token.info.trim().split(/\s+/)[0].toLowerCase() === "mermaid").length;
    if (limits && mermaidMode === "image" && mermaidCount > limits.maxDiagrams) throw new SyncError("This document's attachments exceed the preview limit.");
    let mermaidIssue = null;
    if (mermaidMode === "image") {
      for (const [index, token] of units.entries()) {
        if (token.type !== "fence" || token.info.trim().split(/\s+/)[0].toLowerCase() !== "mermaid") continue;
        await guard();
        try {
          progress({ phase: "diagrams", current: file.path, detail: "Rendering a Mermaid diagram" });
          renderer ??= localMermaid(app);
          const asset = await renderer.render(token.content.replace(/\n$/, ""));
          await guard();
          if (limits && binaryBytes + asset.data.byteLength > limits.maxAssetBytes) throw new SyncError("This document's attachments exceed the preview limit.");
          binaryBytes += asset.data.byteLength;
          token.cfsDiagram = { ...asset, sourceHash: await digest(token.content.replace(/\n$/, "")) };
          diagrams.set(index, asset);
        } catch (error) {
          if (error.name === "AbortError") throw error;
          const code = typeof error.code === "string" ? error.code.replace(/^MERMAID_/, "") : "";
          const message = typeof MERMAID_MESSAGES !== "undefined" && Object.hasOwn(MERMAID_MESSAGES, code) ? MERMAID_MESSAGES[code] : MERMAID_ERROR;
          mermaidIssue ??= { code: Object.hasOwn(typeof MERMAID_MESSAGES === "undefined" ? {} : MERMAID_MESSAGES, code) ? "MERMAID_" + code : "MERMAID_UNKNOWN", message };
          problem ??= new SyncError(message);
        }
      }
    }
    progress({ phase: 'conversion', current: path, detail: 'Converting document content' });
    for (const reference of references) {
      const target = vaultReference(reference, file, app, config.source);
      if (/\.html?(?:#|$)/i.test(reference.target) && !/^(?:[a-z][a-z+.-]*:|\/\/)/i.test(reference.target) &&
          profile?.pages?.['file:'+path]?.remoteAttachments?.some(item=>MANAGED_HTML.test(item.title)) &&
          !exactHtmlPath(path,reference.target,target?.file)) {
        problem ??= htmlReferenceError('path');
        continue;
      }
      if (!target) continue;
      if (isSyncExcluded(config, target.file.path)) {
        if (target.file.extension?.toLowerCase() !== "md" || !profile?.pages?.["file:" + target.file.path]?.id) {
          problem ??= new SyncError("A referenced file is excluded from sync: {path}", { path: target.file.path });
        }
        continue;
      }
      if (target.file.extension?.toLowerCase() === "md") continue;
      const assetPath = target.file.path;
      let asset = binaries.get(assetPath);
      if (!asset) {
        if (limits && (binaries.size >= limits.maxAssets || binaryBytes + target.file.stat.size > limits.maxAssetBytes)) {
          throw new SyncError("This document's attachments exceed the preview limit.");
        }
        if (target.file.stat.size > MAX_ATTACHMENT_BYTES) {
          problem = new SyncError("An attachment exceeds this plugin's 25 MiB limit: {name}", { name: target.file.name });
          continue;
        }
        let data;
        progress({ phase: "localAttachments", current: assetPath, detail: "Reading a local attachment" });
        await guard(); assertSyncIncluded(config, assetPath);
        try { data = await app.vault.readBinary(target.file); } catch (error) { problem = error; continue; }
        await guard(); assertSyncIncluded(config, assetPath);
        if (limits && binaryBytes + data.byteLength > limits.maxAssetBytes) throw new SyncError("This document's attachments exceed the preview limit.");
        if (target.file.path !== assetPath || !visibleSourcePath(assetPath, config.source)) {
          throw new Error("The source folder hierarchy changed. Reload the review.");
        }
        if (data.byteLength > MAX_ATTACHMENT_BYTES) {
          problem = new SyncError("An attachment exceeds this plugin's 25 MiB limit: {name}", { name: target.file.name });
          continue;
        }
        const hash = await digest(data);
        asset = { data, hash, file: target.file, name: publishedAssetName(target.file,hash) };
        binaries.set(assetPath, asset);
        binaryBytes += data.byteLength;
      }
      assets.set(assetPath, {...asset,name:localHtmlAssetName(profile?.pages?.["file:"+path],target.file,asset.hash)});
    }
    progress({ phase: 'conversion', current: path, detail: 'Converting document content' });
    const sourceHash = await digest(source);
    const assetHashes = Array.from(assets, ([path, asset]) => [path, asset.hash])
      .sort(([left], [right]) => left.localeCompare(right));
    const inputHash = await publicationInputHash(sourceHash, assetHashes, diagrams);
    const dependencies = references.map(reference => vaultReference(reference, file, app, config.source))
      .filter(target => target?.file.extension?.toLowerCase() === "md" && !isSyncExcluded(config, target.file.path)).map(target => target.file.path);
    notes.push({ file, path, title, original: source, units, assets, diagrams, sourceHash, inputHash, dependencies, problem, mermaidMode, mermaidCount, mermaidIssue, exclusionKey });
    progress({ phase: "local", done: notes.length, total: files.length, current: path, detail: "" });
  }
  for (const note of notes) {
    if (!unchangedSourcePaths(note, config.source)) throw new Error("The source folder hierarchy changed. Reload the review.");
    if (titles.get(note.title.toLowerCase()) > 1) {
      note.problem = new SyncError("Duplicate page title in the source folder: {title}", { title: note.title });
      note.problem.publicationBlocker = 'duplicate-title';
    }
  }
  await guard();
  const indexed=sourceMarkdownFiles(folder,config.source,config);
  const namespaceNotes=localScope ? indexed.map(file=>({path:file.path,title:sourcePageTitle(profile,file)})) : undefined;
  return { notes, namespaceNotes, namingNotes: indexed.map(file => sourcePageTitle(profile,file)), exclusionKey, hierarchy: sourceFolderPaths(folder, config.source, config), folders: Array.from(folders).sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b)) };
}

function htmlReferenceError(code='attachment') { return htmlLinkIssue(code); }
function checkHtmlReferences(client,app,profile,note) {
  const entry=profile.pages['file:'+note.path];
  if (entry?.htmlLinkRepair) throw htmlLinkIssue('pending');
  if (entry?.htmlDownload) throw htmlLinkIssue('download');
  if (legacyHtmlLink(note.original,entry,client) && note.inputHash!==entry.migratedInputHash)
    throw htmlReferenceError();
  if (!note.original?.includes(HTML_REFERENCE)) return;
  for (const ref of localSyntax(app,note.path,note.original).references) linkedHtmlReference(client,entry,ref.target);
}
function linkedHtmlReference(client,entry,target) {
  if (!/^https?:\/\//i.test(target) || !target.includes(HTML_REFERENCE)) return;
  const url=entry?.id && client.pageUrl(entry.id);
  const records=url && entry.remoteAttachments?.filter(record=>htmlReferenceUrl(url,record)===target);
  if (records?.length!==1 || entry.remoteAttachments.filter(record=>record.title===records[0].title).length!==1) {
    throw htmlReferenceError();
  }
  return records[0];
}

function resolvedStorage(note, app, client, ids, entry, htmlRefs) {
  if (entry?.htmlLinkRepair) throw htmlLinkIssue('pending');
  if (entry?.htmlDownload) throw htmlLinkIssue('download');
  if (legacyHtmlLink(note.original,entry,client) && note.inputHash!==entry.migratedInputHash)
    throw htmlReferenceError();
  assertSyncExclusionKey(client.config, note.exclusionKey ?? ""); assertSyncIncluded(client.config, note.path);
  return toStorage(note.units, reference => {
    const target = vaultReference(reference, note.file, app, client.config.source);
    const label = reference.labelHtml ?? textMarkup(reference.label);
    if (target) {
      const page = ids.get(target.file.path);
      if (page) {
        const url = client.pageUrl(page) + (target.anchor ? "#" + encodeURIComponent(localSlug(target.anchor)) : "");
        return '<a href="' + xml(url) + '">' + label + "</a>";
      }
      assertSyncIncluded(client.config, target.file.path);
      const asset = note.assets.get(target.file.path);
      if (asset) {
        const attachment = '<ri:attachment ri:filename="' + asset.name + '" />';
        if (reference.embed && IMAGE_FILE.test(target.file.name)) {
          return '<ac:image ac:alt="' + xml(reference.label) + '">' + attachment + "</ac:image>";
        }
        return '<ac:link>' + attachment + '<ac:link-body>' + label + '</ac:link-body></ac:link>';
      }
    }
    if (/^https?:\/\//i.test(reference.target)) {
      const attachment=linkedHtmlReference(client,entry,reference.target);
      if (attachment) htmlRefs?.add(attachment);
      if (attachment) return '<ac:link><ri:attachment ri:filename="'+xml(attachment.title)+'" /><ac:link-body>'+label+'</ac:link-body></ac:link>';
      const url = webLink(reference.target, client.config.origin);
      if (url) return '<a href="' + xml(url) + '">' + label + "</a>";
    }
    return label;
  });
}

function confirmParent(kind, remote, expected, parent, title, spaceId) {
  const id = numericId(remote.id);
  if (remote.status !== "current" || String(remote.parentId) !== parent || String(remote.spaceId) !== spaceId ||
      normalized(remote.title) !== title || (expected?.id && id !== expected.id)) {
    throw new SyncError("Confluence {kind} changed position, name or status: {title}", { kind, title });
  }
  return id;
}

function validateVersion(remote, entry) {
  const version = remote.version.number;
  if (version === entry.version) return false;
  if (entry.pending && version === entry.version + 1 && remote.version.message === entry.pending.message) return true;
  const error = new SyncError("Confluence page has an independent edit: {title}. Run Preview Confluence changes.", { title: remote.title });
  error.publicationBlocker = "remote-version";
  throw error;
}

async function confirmedPublicationHash(client, id, version, message, parent, title) {
  const stored = await client.page(id, version, true);
  confirmParent("page", stored, { id }, parent, title, client.spaceId);
  if (stored.version.number !== version || stored.version.message !== message) {
    throw new Error("Confluence did not confirm the expected update.");
  }
  const body = stored.body?.storage?.value;
  if (typeof body !== "string") throw new Error("Confluence did not return the page's storage body.");
  return digest(body);
}

// Confluence can annotate the generated link with the attachment version.
// Ignore only this metadata on an unchanged, verified HTML attachment.
// Neither arbitrary whitespace in text nor code samples are normalized.
async function verifiedSameBody(client,page,entry,note,body,files) {
  confirmParent('page',page,entry,entry.parent,entry.title,client.spaceId);
  const stored=await checkedBody(client,page);
  if (page.version.number!==entry.version || await digest(stored)!==entry.bodyHash)
    throw new Error("The Confluence page changed. Review the conflict again.");
  if (!sameAttachmentInventory(entry.remoteAttachments,attachmentInventory(files))) return false;
  const verified=new Set();
  for (const asset of publicationAssets(note)) {
    const matches=files.filter(file=>file.title===asset.name);
    if (matches.length!==1 || matches[0].comment!==asset.hash || matches[0].fileSize!==asset.data.byteLength) return false;
    if (/\.html?$/i.test(asset.name) && matches[0].version.number===1) verified.add(asset.name);
  }
  if (stored===body) return true;
  if (!verified.size) return false;
  const canonical=stored.replace(/<!\[CDATA\[[\s\S]*?\]\]>|<ac:link><ri:attachment ri:filename="(cfs-[a-f0-9]{24}-[a-zA-Z0-9_.-]+)"(?: ri:version-at-save="1")? ?\/>/g,
    (match,name)=>verified.has(name)?'<ac:link><ri:attachment ri:filename="'+name+'" />':match);
  return canonical===body;
}

async function samePublishedOutput(client,page,entry,note,body,hash,files) {
  if (hash===(entry.outputHash??entry.bodyHash)) return true;
  if (!entry.bodyHash || (entry.outputHash && !entry.pending) || entry.renamedFrom || entry.structureMove ||
      ![...note.assets.values()].some(asset=>/\.html?$/i.test(asset.name) &&
        entry.remoteAttachments?.some(item=>item.title===asset.name))) return false;
  return verifiedSameBody(client,page,entry,note,body,files??await client.attachments(entry.id));
}

function placeholder(entry) {
  return "<p>Confluence Folder Sync pending " + entry.ticket + "</p>";
}

class Publisher {
  constructor(client, app, profile, save, authoritative = false, structure = false) {
    assertNoLocalPathJob(profile);
    this.client = client;
    this.app = app;
    this.profile = profile;
    this.authoritative = authoritative;
    this.structure = structure;
    this.fallbacks = new Map(fallbackFolders(profile).map(({entry}) => [entry.id,entry]));
    this.exclusionKey = syncExclusionKey(client.config);
    this.save = async () => { assertSyncExclusionKey(client.config, this.exclusionKey); await save(); assertSyncExclusionKey(client.config, this.exclusionKey); };
  }

  async inspect(kind, entries, key, title, parent, catalog) {
    if (pendingFolderImports(this.profile) || this.profile.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
    assertSyncExclusionKey(this.client.config, this.exclusionKey); assertSyncIncluded(this.client.config, key.slice(kind === "page" ? 5 : 4) + (kind === "folder" ? "/" : ""));
    if (kind === "page") guardMappedPath(this.profile, key.slice(5));
    if (this.profile.linkRepair) throw new SyncError(LINK_REPAIR_STALE);
    if (this.profile.reconnect?.state === "pending") throw new SyncError("Finish Reload from Confluence before publishing.");
    const recorded = entries[key] ?? (kind === "folder" ? this.profile.retiredFolders?.[key] : undefined);
    if (recorded?.syncContentReview) {
      const error = new SyncError('Review the replaced Confluence document contents before publishing. Local edits are kept.');
      error.publicationBlocker = 'sync-content-review'; throw error;
    }
    if (recorded?.id && this.client.config?.pendingRemoteItem?.(recorded.id)) throw new SyncError('Another saved connection has an interrupted operation for this Confluence item.');
    if (recorded?.remoteRemoved) {
      const error = new SyncError('This linked item was moved to Confluence trash. Keep the local copy or explicitly review its connection before publishing again.');
      error.publicationBlocker = 'remote-removed'; throw error;
    }
    if (kind === "page" && recorded?.id && syncExclusionKey(this.client.config)) assertRemoteSyncIncluded(this.client.config, recorded.id, pageTrails(catalog, this.client.config.folderId).get(recorded.id), this.profile);
    if (recorded?.structureMove && !this.structure) throw new SyncError("Review moved parent-page folders with Local folder structure before publishing.");
    if (recorded?.trashPending || recorded?.authoritative && !this.authoritative) throw new SyncError(AUTHORITY_PENDING);
    if (recorded?.workingImport) {
      const error = new SyncError("Finish or recover the working-folder download before publishing this note.");
      error.publicationBlocker = "working-import";
      throw error;
    }
    if (kind === "page" && recorded?.id) {
      const alias = Object.values(this.profile.folders).find(entry => entry.remoteKind === "page" && entry.id === recorded.id);
      if (alias && !(this.structure && alias.structureMove && recorded.structureMove) && (title !== alias.title || parent !== alias.parent)) {
        throw new SyncError("A page used as a parent folder cannot be moved or renamed locally. Restore its original path before publishing.");
      }
    }
    if (kind === "folder" && recorded?.remoteKind === "page") {
      if (!catalog.has(recorded.id) || catalog.get(recorded.id).type !== "page") throw new Error("The matching Confluence folder hierarchy is missing or ambiguous.");
      const remote = await this.client.page(recorded.id);
      if (this.structure && recorded.structureMove) {
        const owners = Object.values(this.profile.pages).filter(entry => entry.id === recorded.id);
        if (owners.length !== 1 || !owners[0].structureMove) throw new SyncError("The matching Confluence folder hierarchy is missing or ambiguous.");
        const entry = owners[0], recovered = entry.pending && remote.version.number === entry.version + 1 && remote.version.message === entry.pending.message;
        confirmParent("page", remote, recorded, recovered ? entry.pending.parent : entry.parent,
          recovered ? entry.pending.title : entry.title, this.client.spaceId);
        validateVersion(remote, entry);
      } else confirmParent("page", remote, recorded, parent, title, this.client.spaceId);
      return remote;
    }
    if (recorded?.id) {
      if ((!parent && !(kind === "page" && recorded.renamedFrom)) || !catalog.has(recorded.id)) {
        throw new SyncError("A mapped item is outside the configured folder: {title}", { title });
      }
      const remote = kind === "page" ? await this.client.page(recorded.id) :
        await this.client.get(API + "/folders/" + recorded.id);
      const recovery = kind === "page" && recorded.pending && remote.version.number === recorded.version + 1 &&
        remote.version.message === recorded.pending.message;
      const expectedParent = recovery ? recorded.pending.parent ?? parent : recorded.renamedFrom ? recorded.parent : parent;
      const expectedTitle = recovery ? recorded.pending.title ?? title : recorded.renamedFrom ? recorded.title : title;
      confirmParent(kind, remote, recorded, expectedParent, expectedTitle, this.client.spaceId);
      if (this.fallbacks.size && kind === 'page') {
        structureOwner(this.client,this.profile,key,recorded);
        // Moving one document out of a folder must also validate its old branch.
        const trail = authorityTrail(catalog,recorded.id,this.client.config.folderId);
        if (String(trail.at(-1).parentId) !== expectedParent) throw new SyncError(FOLDER_NAME_STALE);
        for (const item of trail.slice(0,-1)) {
          const previous = this.fallbacks.get(String(item.id));
          if (previous) await requireConfirmedAlias(this.client,previous,catalog);
        }
      }
      if (kind === "page") validateVersion(remote, recorded);
      if (kind === "page" && recorded.renamedFrom && title !== remote.title) {
        const matches = await this.client.pageTitles(title);
        if (matches.some(item => String(item.id) !== recorded.id)) {
          throw new SyncError("An existing Confluence item is not linked to this source: {title}", { title });
        }
      }
      return remote;
    }

    const matches = kind === "page" ? await this.client.pageTitles(title) :
      Array.from(catalog.values()).filter(item => parent && String(item.parentId) === parent &&
        normalized(item.title).toLowerCase() === title.toLowerCase());
    if (!matches.length) {
      if (recorded?.creating) throw new SyncError("The previous create result is unknown: {title}", { title });
      return null;
    }
    if (kind === "page" && recorded?.creating && matches.length === 1 && parent) {
      const candidate = await this.client.page(matches[0].id, undefined, true);
      if (candidate.version.number === 1 && candidate.body.storage.value.trim() === placeholder(recorded)) {
        confirmParent(kind, candidate, recorded, parent, title, this.client.spaceId);
        return candidate;
      }
    }
    throw new SyncError("An existing Confluence item is not linked to this source: {title}", { title });
  }

  async plan(tree, catalog) {
    assertRemoteWrite(this.client);
    assertSyncExclusionKey(this.client.config, tree.exclusionKey ?? "");
    for (const note of tree.notes) {
      assertSyncIncluded(this.client.config, note.path);
      for (const path of note.assets.keys()) assertSyncIncluded(this.client.config, path);
      if (note.problem) throw note.problem;
      checkHtmlReferences(this.client,this.app,this.profile,note);
      checkPublicationOptOut(note);
      checkNoteMermaidMode(note, this.client.config, this.profile);
    }
    const nameError = await publicationNamespace(this.client, tree, catalog, this.profile);
    const scopedNameError = publicationNamespaceForTree(nameError, tree);
    if (scopedNameError) throw scopedNameError;
    this.folderProofs = new Map();
    const folders = new Map([[this.client.config.source, this.client.config.folderId]]);
    for (const path of tree.folders) {
      const remote = await this.inspect("folder", this.profile.folders, "dir:" + path,
        tree.folderNames[path].title, folders.get(parentPath(path)), catalog);
      this.folderProofs.set(path, remote ? await reviewFolderName(this.client, remote, this.profile.folders['dir:' + path] ?? this.profile.retiredFolders?.['dir:' + path], folderLocalName(path), catalog) : { proof: null });
      folders.set(path, remote ? numericId(remote.id) : null);
    }
    for (const note of tree.notes) {
      await this.inspect("page", this.profile.pages, "file:" + note.file.path, note.title,
        folders.get(parentPath(note.file.path)), catalog);
    }
  }

  async claim(kind, entries, key, title, parent, catalog, check) {
    if (kind==='page' && entries===this.profile.pages && this.profile.pageTitles?.[key]!==undefined &&
        this.profile.pageTitles[key]!==title) throw new SyncError(TITLE_REVIEW_STALE);
    const originalCheck = check;
    check = async () => { if (this.sourceHierarchy && JSON.stringify(sourceFolderPaths(this.app.vault.getFolderByPath(this.client.config.source), this.client.config.source, this.client.config)) !== JSON.stringify(this.sourceHierarchy)) throw new SyncError(AUTHORITY_STALE); assertSyncExclusionKey(this.client.config, this.exclusionKey); assertSyncIncluded(this.client.config, key.slice(kind === "page" ? 5 : 4) + (kind === "folder" ? "/" : "")); await originalCheck?.(); assertSyncExclusionKey(this.client.config, this.exclusionKey); };
    let remote = await this.inspect(kind, entries, key, title, parent, catalog);
    await check();
    const retired = kind === "folder" ? this.profile.retiredFolders?.[key] : null;
    const restoring = retired && !entries[key];
    const entry = entries[key] ??= retired ? structuredClone(retired) : { ticket: crypto.randomUUID() };
    if (restoring) {
      delete entry.movedTo;
      delete this.profile.retiredFolders[key];
      await this.save();
    }
    if (!remote) {
      await check?.();
      entry.creating = true;
      if (kind === "folder") { entry.creatingTitle = title; entry.creatingParent = parent; }
      await this.save();
      let requested = false;
      try {
        await check?.();
        await this.beforeMutation?.(kind, key);
        requested = true;
        remote = await this.client.create(kind, title, parent, placeholder(entry));
      } catch (error) {
        if (!requested || (error instanceof ApiError && [400, 401, 403, 404, 413, 429].includes(error.status))) {
          delete entry.creating;
          await this.save();
        }
        throw error;
      }
      confirmParent(kind, remote, entry, parent, title, this.client.spaceId);
    }
    if (!entry.id) {
      entry.id = numericId(remote.id);
      if (kind === "page") {
        entry.version = remote.version.number;
        entry.title = title;
        if (entries===this.profile.pages) claimPageTitle(this.profile,key,entry);
        entry.parent = parent;
      }
      if (kind === "folder") { entry.title = title; entry.parent = parent; }
      delete entry.creating;
      await this.save();
    }
    if (kind === "folder" && entry.remoteKind !== "page") {
      const naming = this.folderNames?.[key.slice(4)];
      const ownerCheck = async () => {
        await check();
        const owners = this.client.config.folderOwners?.(entry.id);
        if (this.profile.folders[key] !== entry || Object.values(this.profile.folders).filter(item => item.id === entry.id).length !== 1 ||
            owners && (owners.length !== 1 || owners[0].target !== publicationTarget(this.client.config) || owners[0].path !== key || owners[0].retired)) throw new SyncError('This item has ambiguous ownership.');
      };
      await publishFolderName(this.client, entry, remote, naming?.localName ?? folderLocalName(key.slice(4)), this.save, ownerCheck, this.folderProofs?.get(key.slice(4)));
    }
    if (kind === "folder") this.folderProofs?.set(key.slice(4), { proof: entry.nameProof ?? null });
    catalog.set(entry.id, remote);
    return entry;
  }

  finishStructureMove(entry) {
    if (!this.structure) return;
    for (const alias of Object.values(this.profile.folders)) if (alias.remoteKind === "page" && alias.id === entry.id && alias.structureMove) {
      alias.title = entry.title; alias.parent = entry.parent; delete alias.structureMove;
    }
    delete entry.structureMove; delete entry.renamedFrom;
  }

  async publish(tree, catalog, control = {}) {
    assertNoLocalPathJob(this.profile);
    if (pendingFolderImports(this.profile) || this.profile.workingRootImport) throw new SyncError(LOCAL_PATH_PENDING);
    for (const note of tree.notes) {
      if (note.problem) throw note.problem;
      checkHtmlReferences(this.client,this.app,this.profile,note);
      checkPublicationOptOut(note);
    }
    this.sourceHierarchy = tree.hierarchy;
    const namespaceError = await publicationNamespace(this.client, tree, catalog, this.profile);
    teamCheckPaths(this.client.config,this.profile,tree.notes.flatMap(note=>[note.path,...note.assets.keys()]));
    if (tree.folders.some(path=>teamRestricted(this.client.config,path,'pull'))) throw new SyncError(TEAM_PROTECTED);
    const scopedNamespaceError = publicationNamespaceForTree(namespaceError, tree);
    if (scopedNamespaceError) throw scopedNamespaceError;
    this.folderNames = tree.folderNames;
    this.beforeMutation = control.beforeMutation;
    const originalCheck = control.check;
    control = { ...control, check: async note => {
      assertSyncExclusionKey(this.client.config, this.exclusionKey);
      for (const item of note ? [note] : tree.notes) { assertSyncIncluded(this.client.config, item.path); for (const path of item.assets.keys()) assertSyncIncluded(this.client.config, path); }
      await originalCheck?.(note); assertSyncExclusionKey(this.client.config, this.exclusionKey);
    } };
    assertRemoteWrite(this.client);
    assertSyncExclusionKey(this.client.config, tree.exclusionKey ?? "");
    for (const note of tree.notes) {
      assertSyncIncluded(this.client.config, note.path);
      for (const path of note.assets.keys()) assertSyncIncluded(this.client.config, path);
      if (note.problem) throw note.problem;
      checkNoteMermaidMode(note, this.client.config, this.profile);
    }
    const folders = new Map([[this.client.config.source, this.client.config.folderId]]);
    const ids = new Map(Object.entries(this.profile.pages)
      .filter(([key, entry]) => key.startsWith("file:" + this.client.config.source + "/") && entry.id && catalog.has(entry.id))
      .map(([key, entry]) => [key.slice(5), entry.id]));
    let linked = 0;
    for (const path of tree.folders) {
      control.stage?.({ phase: "preparingPublication", current: path, done: linked++, total: tree.folders.length + tree.notes.length });
      await control.check?.();
      const entry = await this.claim("folder", this.profile.folders, "dir:" + path,
        tree.folderNames[path].title, folders.get(parentPath(path)), catalog, () => control.check?.());
      folders.set(path, entry.id);
    }
    for (const note of tree.notes) {
      control.stage?.({ phase: "preparingPublication", current: note.path, done: linked++, total: tree.folders.length + tree.notes.length });
      await control.check?.(note);
      const entry = await this.claim("page", this.profile.pages, "file:" + note.file.path, note.title,
        folders.get(parentPath(note.file.path)), catalog, () => control.check?.(note));
      ids.set(note.file.path, entry.id);
    }
    let changed = 0;
    for (const [index, note] of tree.notes.entries()) {
      control.stage?.({ phase: "updates", done: index, total: tree.notes.length, current: note.path });
      await control.progress?.(index, tree.notes.length, note.path);
      await control.check?.(note);
      const entry = this.profile.pages["file:" + note.file.path];
      const page = await this.client.page(entry.id);
      await control.check?.(note);
      const parent = folders.get(parentPath(note.file.path));
      const recovery = entry.pending && page.version.number === entry.version + 1 && page.version.message === entry.pending.message;
      confirmParent("page", page, entry, recovery ? entry.pending.parent ?? parent : entry.renamedFrom ? entry.parent : parent,
        recovery ? entry.pending.title ?? note.title : entry.renamedFrom ? entry.title : note.title, this.client.spaceId);
      if (validateVersion(page, entry)) {
        const recoveredInput = entry.pending.preserveMigrated ? entry.pending.inputHash : null;
        await control.check?.(note);
        const storedBodyHash = await confirmedPublicationHash(this.client, entry.id, page.version.number,
          entry.pending.message, entry.pending.parent ?? parent, entry.pending.title ?? note.title);
        const recoveredFiles = await this.client.attachments(entry.id);
        const inventory = attachmentInventory(recoveredFiles);
        const imageRecords = conversionImageRecords(recoveredFiles);
        const managed = new Set([...publicationAssets(note).map(asset => asset.name), ...Object.keys(entry.uploadIntents ?? {})]);
        await control.check?.(note);
        entry.inputHash = entry.pending.inputHash;
        entry.formatRevision = entry.pending.formatRevision ?? 0;
        entry.importImages = imageRecords;
        entry.remoteAttachments = mergePublishedAttachments(entry,inventory,managed);
        delete entry.uploadIntents;
        entry.version = page.version.number;
        entry.bodyHash = storedBodyHash;
        entry.outputHash = entry.pending.bodyHash;
        entry.sourceHash = entry.pending.sourceHash;
        refreshDownloadedHtml(entry,note);
        entry.title = entry.pending.title ?? note.title;
        entry.parent = entry.pending.parent ?? parent;
        delete entry.pending;
        if (recoveredInput) entry.migratedInputHash = recoveredInput;
        else delete entry.migratedInputHash;
        delete entry.renamedFrom;
        delete entry.requiresReview;
        this.finishStructureMove(entry);
        await this.save();
      }
      const relocation = page.title !== note.title || String(page.parentId) !== parent;
      const preserveMigrated = preservePublishedBody(entry, note);
      if (preservePublishedBody(entry, note) && !relocation && !entry.pending && !entry.uploadIntents && !this.forcePaths?.has(note.path)) {
        if (this.structure && entry.renamedFrom) { this.finishStructureMove(entry); await this.save(); }
        continue;
      }
      const body = preservePublishedBody(entry, note) ? await checkedBody(this.client, page, undefined, pageTrails(catalog, this.client.config.folderId).get(String(page.id))) :
        resolvedStorage(note, this.app, this.client, ids, entry);
      const bodyHash = await digest(body);
      if (!relocation && !this.forcePaths?.has(note.path) &&
          await samePublishedOutput(this.client,page,entry,note,body,bodyHash)) {
        const unfinished = Boolean(entry.pending || entry.uploadIntents);
        if (unfinished) {
          const files = await this.client.attachments(entry.id);
          if (attachmentsConflict(entry, note, files)) {
            throw new Error("Confluence attachments changed. Review the conflict before publishing.");
          }
          await control.check?.(note);
          const managed = new Set(Object.keys(entry.uploadIntents ?? {}));
          const inventory = attachmentInventory(files);
          entry.remoteAttachments = mergePublishedAttachments(entry,inventory,managed);
          delete entry.pending;
          delete entry.uploadIntents;
        }
        const matchedStorage=!preserveMigrated && bodyHash!==(entry.outputHash??entry.bodyHash);
        if (entry.sourceHash !== note.sourceHash || unfinished || matchedStorage || this.authoritative && entry.authoritative || this.structure && entry.renamedFrom) {
          if (matchedStorage) {
            entry.outputHash=bodyHash;
            entry.formatRevision=MARKDOWN_FORMAT_REVISION;
            delete entry.migratedInputHash;
          }
          entry.sourceHash = note.sourceHash;
          entry.inputHash = note.inputHash;
          if (this.authoritative) delete entry.authoritative;
          this.finishStructureMove(entry);
          await this.save();
        }
        continue;
      }
      const assets = Array.from(new Map(publicationAssets(note).map(asset => [asset.name, asset])).values());
      const remoteFiles = assets.length || entry.remoteAttachments ? await this.client.attachments(entry.id) : [];
      if (attachmentsConflict(entry, note, remoteFiles)) {
        throw new Error("Confluence attachments changed. Review the conflict before publishing.");
      }
      if (assets.length) {
        const existing = new Map(remoteFiles.map(asset => [asset.title, asset]));
        for (const asset of assets) {
          await control.check?.(note);
          const found = existing.get(asset.name);
          if (!found) {
            entry.uploadIntents ??= {};
            entry.uploadIntents[asset.name] = { hash: asset.hash, size: asset.data.byteLength };
            await this.save();
            await control.check?.(note);
            control.stage?.({ phase: "attachments", total: null, current: note.path, detail: "Uploading an attachment" });
            await control.beforeMutation?.("page", "file:" + note.path);
            await this.client.upload(entry.id, asset);
          }
          else if (found.comment !== asset.hash || found.fileSize !== asset.data.byteLength) {
            throw new SyncError("An attachment name exists with different content: {title}", { title: note.title });
          }
        }
      }
      if (entry.remoteAttachments && attachmentsConflict(entry, note, await this.client.attachments(entry.id))) {
        throw new Error("Confluence attachments changed. Review the conflict before publishing.");
      }
      const message = "Confluence Folder Sync " + entry.ticket + " " + bodyHash.slice(0, 24);
      await control.check?.(note);
      entry.pending = { bodyHash, sourceHash: note.sourceHash, message, title: note.title, parent,
        preserveMigrated, inputHash: note.inputHash, formatRevision: preserveMigrated ? entry.formatRevision ?? 0 : MARKDOWN_FORMAT_REVISION,
        ...(this.authoritative && entry.authoritative ? { requestState: "prepared" } : {}) };
      await this.save();
      await control.check?.(note);
      if (this.authoritative && entry.authoritative) {
        entry.pending.requestState = "started";
        await this.save();
        try { await control.check?.(note); }
        catch (error) { entry.pending.requestState = "not-started"; await this.save(); throw error; }
      }
      let result;
      control.stage?.({ phase: "updates", done: index, total: tree.notes.length, current: note.path, detail: "Updating the Confluence page" });
      await control.beforeMutation?.("page", "file:" + note.path);
      try { result = await this.client.update(page, body, message, relocation ? { title: note.title, parent } : undefined); }
      catch (error) {
        if (this.authoritative && entry.authoritative && error instanceof ApiError && [400, 401, 403, 404, 409, 413, 429].includes(error.status)) {
          entry.pending.requestState = "denied"; await this.save();
        }
        throw error;
      }
      // A successful PUT may leave the current version untouched. Accept
      // only an independently verified no-op, never a lost response or move.
      let unchangedVersion=false;
      if (numericId(result.id)===entry.id && result.version.number===page.version.number &&
          !relocation && !this.authoritative && !this.structure && !entry.uploadIntents) {
        confirmParent('page',result,entry,parent,note.title,this.client.spaceId);
        await control.check?.(note);
        unchangedVersion=await verifiedSameBody(this.client,page,entry,note,body,await this.client.attachments(entry.id));
      }
      if (numericId(result.id) !== entry.id || (!unchangedVersion && result.version.number !== page.version.number + 1) ||
          (relocation && (result.title !== note.title || String(result.parentId) !== parent))) {
        throw new Error("Confluence did not confirm the expected update.");
      }
      await control.check?.(note);
      control.stage?.({ phase: "finalChecks", total: null, current: note.path, detail: "Verifying the saved page" });
      const storedBodyHash = unchangedVersion ? entry.bodyHash : await confirmedPublicationHash(this.client, entry.id, result.version.number,
        message, parent, note.title);
      if (this.authoritative && entry.authoritative || this.structure) { entry.pending.confirmedBodyHash = storedBodyHash; await this.save(); }
      const updateInventory = !unchangedVersion && (!entry.remoteAttachments || assets.length || Object.keys(entry.uploadIntents ?? {}).length);
      const recordImages = !unchangedVersion && (entry.workingCopy || note.diagrams?.size || entry.importImages);
      const finalFiles = updateInventory || recordImages ? await this.client.attachments(entry.id) : [];
      const inventory = attachmentInventory(finalFiles);
      const imageRecords = recordImages ? conversionImageRecords(finalFiles) : null;
      await control.check?.(note);
      if (updateInventory) {
        if (!entry.remoteAttachments) {
          entry.remoteAttachments = inventory;
        } else {
          const managed = new Set([...assets.map(asset => asset.name), ...Object.keys(entry.uploadIntents ?? {})]);
          entry.remoteAttachments = mergePublishedAttachments(entry,inventory,managed);
        }
      }
      entry.version = result.version.number;
      if (imageRecords) entry.importImages = imageRecords;
      refreshDownloadedHtml(entry,note);
      entry.bodyHash = storedBodyHash;
      entry.outputHash = bodyHash;
      if (!preserveMigrated) entry.formatRevision = MARKDOWN_FORMAT_REVISION;
      entry.sourceHash = note.sourceHash;
      delete entry.uploadIntents;
      entry.inputHash = note.inputHash;
      if (entry.localName && normalized(note.file.basename)!==entry.localName) delete entry.localName;
      entry.title = note.title;
      entry.parent = parent;
      delete entry.pending;
      if (!preserveMigrated) delete entry.migratedInputHash;
      delete entry.renamedFrom;
      delete entry.requiresReview;
      if (this.authoritative) delete entry.authoritative;
      this.finishStructureMove(entry);
      await this.save();
      if (!unchangedVersion) changed++;
    }
    control.stage?.({ phase: "finalChecks", done: tree.notes.length, total: tree.notes.length, current: "", detail: "" });
    await control.progress?.(tree.notes.length, tree.notes.length, "");
    return changed;
  }
}


function contentTrails(catalog, root, kinds = ["page", "folder"]) {
  const trails = new Map();
  for (const [id, item] of catalog) {
    if (!kinds.includes(item.type) || item.status !== "current" && !(item.type === "folder" && item.status === undefined)) continue;
    const seen = new Set();
    const trail = [];
    let current = item;
    while (current) {
      const currentId = numericId(current.id);
      if (seen.has(currentId)) throw new Error("Confluence returned a cyclic parent hierarchy.");
      seen.add(currentId);
      trail.unshift(current);
      const parent = String(current.parentId);
      if (parent === root) {
        trails.set(id, trail);
        break;
      }
      current = catalog.get(parent);
      if (current && (current.status !== undefined && current.status !== "current" || !["page", "folder"].includes(current.type))) break;
    }
  }
  return trails;
}

function pageTrails(catalog, root) { return contentTrails(catalog, root, ["page"]); }

async function checkedBody(client, item, version, suppliedTrail) {
  const scope = syncExclusionGuard(client.config); scope(); assertRemoteSyncIncluded(client.config, item.id, String(item.parentId) === client.config.folderId ? [item] : undefined);
  let trail = suppliedTrail;
  if (syncExclusionKey(client.config)) {
    if (suppliedTrail === undefined && typeof client.catalog !== "function") throw new SyncError("Review the current Confluence hierarchy before reading this page.");
    trail ??= pageTrails(await client.catalog(), client.config.folderId).get(String(item.id));
    scope();
    if (!trail) throw new Error("The selected page is unavailable in this folder.");
    assertRemoteSyncIncluded(client.config, item.id, trail, undefined, await logicalTrailNames(client, trail));
  }
  if (trail) {
    const listed = trail.at(-1);
    if (!listed || String(listed.id) !== String(item.id) || listed.title !== item.title || String(listed.parentId) !== String(item.parentId)) {
      throw new Error("A page changed during this run. Run the command again.");
    }
  }
  const page = await client.page(item.id, version, true);
  if (String(page.id) !== String(item.id) || String(page.spaceId) !== client.spaceId ||
      page.version.number !== (version ?? item.version.number) ||
      (version === undefined && (page.title !== item.title || String(page.parentId) !== String(item.parentId) || page.status !== "current"))) {
    throw new Error("A page changed during this run. Run the command again.");
  }
  scope(); assertRemoteSyncIncluded(client.config, item.id, String(item.parentId) === client.config.folderId ? [item] : undefined);
  const value = page.body?.storage?.value;
  if (typeof value !== "string") throw new Error("Confluence did not return the page's storage body.");
  return value;
}

function readableComponent(item) {
  let title = normalized(item.title).replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, "-").replace(/^[. ]+|[. ]+$/g, "");
  title = Array.from(title).slice(0, 45).join("").trim();
  return (title || "Confluence") + " -- " + numericId(item.id);
}

async function makeVaultFolders(vault, target, inbox, check = () => {}, beforeCreate = () => {}, writeFence = async () => {}) {
  if (!pathIn(target, inbox)) throw new Error("The import path is outside the configured import folder.");
  const parts = target.split("/");
  let folder;
  for (const part of parts) {
    await check();
    folder = folder ? folder + "/" + part : part;
    if (vault.getFolderByPath(folder)) continue;
    if (vault.getAbstractFileByPath(folder)) throw new SyncError("A file occupies the import folder path: {path}", { path: folder });
    await writeFence(folder);
    beforeCreate(folder);
    try {
      await vault.createFolder(folder);
    } catch (error) {
      if (!vault.getFolderByPath(folder)) throw error;
    }
  }
}

function attachmentName(entry) {
  const name = normalized(entry.title).replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, "-").trim();
  return entry.id + "-v" + entry.version + "-" + (Array.from(name).slice(-100).join("").replace(/[. ]+$/g, "") || "attachment");
}

async function copyRemotePage(vault, client, page, trail, body, destination, mode = "full", check = () => client.check?.(), namedTrail, approvedNames) {
  if (!["full", "text-only"].includes(mode)) throw new Error("Choose a valid snapshot mode.");
  const exclusionKey = syncExclusionKey(client.config), originalCheck = check;
  const nameProofs = approvedNames ?? await logicalTrailNames(client, trail);
  if (!namedTrail && nameProofs.some(name => name.proof)) {
    const names = snapshotNames(new Map(trail.map(item => [String(item.id), item])));
    namedTrail = trail.map(item => nameProofs.find(name => name.id === String(item.id))?.localName ?? names.get(String(item.id)));
  }
  check = async () => { assertSyncExclusionKey(client.config, exclusionKey); await checkLogicalNames(client, nameProofs); assertRemoteSyncIncluded(client.config, page.id, trail, undefined, nameProofs); await originalCheck?.(); assertSyncExclusionKey(client.config, exclusionKey); };
  await check();
  const textOnly = mode === "text-only";
  const directory = namedTrail ? [destination, ...namedTrail.slice(0, -1)].join("/") : destination + "/" + trail.map(readableComponent).join("/");
  const id = numericId(page.id);
  const version = page.version.number;
  const url = client.pageUrl(id);
  const attachments = textOnly ? [] : await client.attachments(id);
  const inventory = attachmentInventory(attachments);
  const seen = new Set();
  if (inventory.some(asset => asset.size > MAX_ATTACHMENT_BYTES)) {
    throw new SyncError("A Confluence attachment exceeds the 25 MiB limit for {title}.", { title: page.title });
  }
  await check();
  await makeVaultFolders(vault, directory, client.config.inbox, check);
  const assetDirectory = directory + "/Attachments" + (namedTrail ? "/" + id : "");
  if (attachments.length) await makeVaultFolders(vault, assetDirectory, client.config.inbox, check);
  const links = new Map();
  for (const attachment of attachments) {
    const entry = attachmentEntry(attachment);
    if (seen.has(entry.title)) throw new Error("Confluence returned duplicate attachment names.");
    seen.add(entry.title);
    const name = attachmentName(entry);
    const path = assetDirectory + "/" + name;
    await check();
    const data = await client.downloadAttachment(id, attachment);
    await check();
    const prior = vault.getFileByPath(path);
    await check();
    if (!prior) await vault.createBinary(path, data);
    else if (await digest(await vault.readBinary(prior)) !== await digest(data)) {
      throw new SyncError("An existing local attachment has different content: {name}", { name });
    }
    links.set(entry.title, { path: "Attachments/" + (namedTrail ? id + "/" : "") + encodeURIComponent(name), image: IMAGE_FILE.test(entry.title) });
  }
  const notice = textOnly ? translate(client.config.language ?? "en",
    "Text-only copy: images and attachment files were not downloaded. Attachment references link to the source Confluence page.") + "\n\n" : "";
  const markdown = "# " + markdownText(page.title) + "\n\n[Confluence · version " + version + "](" + url + ")\n\n" + notice +
    await fromStorage(body, url, links, textOnly, conversionImageRecords(attachments)) + (links.size ? "\n## Confluence attachments\n\n" +
      Array.from(links, ([title, link]) => "- [" + markdownText(title) + "](<" + link.path + ">)").join("\n") + "\n" : "");
  const path = directory + "/" + (namedTrail ? namedTrail.at(-1) : "v" + version) + ".md";
  await check();
  const existing = vault.getFileByPath(path);
  if (existing && await vault.read(existing) !== markdown) {
    throw new SyncError("An existing local file has different contents: {path}", { path });
  }
  await check();
  const file = existing ?? await vault.create(path, markdown);
  return { file, inventory };
}

async function remotePages(client, catalog, profile, partial = false) {
  const exclusionKey = syncExclusionKey(client.config), guard = syncExclusionGuard(client.config, exclusionKey);
  guard();
  const allTrails = pageTrails(catalog, client.config.folderId), nameCache = new Map(), logicalNames = new Map(), nameErrors = new Map(), excludedIds = new Set();
  const excludedFolders = excludedFolderPrefixes(client.config);
  // Resolve independent branches concurrently. Each trail still checks
  // ancestor exclusions in order before requesting a child's properties.
  await mapConcurrent([...allTrails], async ([id, trail]) => {
    guard();
    if (exclusionKey && remoteSyncExcluded(client.config, id, trail, profile)) { excludedIds.add(id); return; }
    try {
      const names = await logicalTrailNames(client, trail, nameCache, excludedFolders);
      if (!names || (exclusionKey && remoteSyncExcluded(client.config, id, namedLogicalTrail(trail, names), profile))) excludedIds.add(id);
      else logicalNames.set(id, names);
    }
    catch (error) { if (error.name === 'AbortError') throw error; nameErrors.set(id, error); }
  });
  guard();
  const trails = new Map([...allTrails].filter(([id]) => !excludedIds.has(id)));
  const ids = Array.from(trails.keys());
  const unavailable = new Map();
  // Only incremental imports can isolate missing reads. Full replacements,
  // snapshots and publication still require a complete, verifiable tree.
  if (partial && client instanceof ReviewReads) {
    await client.preloadPages(ids,true);
    for (const id of ids) {
      const result = client.metadata.get(id);
      if (result?.missing || result?.error instanceof ApiError && [403,404].includes(result.error.status))
        unavailable.set(id, result.error);
    }
  }
  const pages = await client.currentPages(ids.filter(id=>!unavailable.has(id)));
  guard();
  for (const [id, page] of pages) {
    const listed = trails.get(id)?.at(-1);
    if (!listed || String(page.id) !== String(id) || page.title !== listed.title || String(page.parentId) !== String(listed.parentId)) {
      throw new Error("A page moved during this run. Run the command again.");
    }
  }
  return { trails, pages, exclusionKey, excludedIds, logicalNames, nameErrors, unavailable };
}

function snapshotNames(items) {
  const names = new Map();
  const reserved = new Map();
  const parents = new Set([...items.values()].map(item => String(item.parentId)));
  for (const item of [...items.values()].sort((a, b) => String(a.id).localeCompare(String(b.id)))) {
    const parent = String(item.parentId);
    if (!reserved.has(parent)) reserved.set(parent, new Set(["snapshot index.md", "attachments"]));
    const used = reserved.get(parent);
    let stem = normalized(item.title).replace(/[\\/:*?"<>|#^[\]\x00-\x1f]/g, "-").replace(/^[. ]+|[. ]+$/g, "");
    stem = Array.from(stem).slice(0, 90).join("").trim() || "Confluence";
    while (new TextEncoder().encode(stem).byteLength > 180) stem = Array.from(stem).slice(0, -1).join("");
    stem = stem.replace(/[. ]+$/, "") || "Confluence";
    if (/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(stem)) stem = "Confluence " + stem;
    const slots = name => [...(item.type === "page" ? [name + ".md"] : []),
      ...(item.type !== "page" || parents.has(String(item.id)) ? [name] : [])].map(value => normalized(value).toLowerCase());
    let name = stem;
    let attempt = 0;
    while (slots(name).some(slot => used.has(slot))) name = stem + " -- " + numericId(item.id).slice(-32) + (++attempt > 1 ? "-" + attempt : "");
    for (const slot of slots(name)) used.add(slot);
    names.set(String(item.id), name);
  }
  return names;
}

async function downloadSnapshot(vault, client, remote, selectedId, mode = "full", check = () => {}) {
  if (!["full", "text-only"].includes(mode)) throw new Error("Choose a valid snapshot mode.");
  const exclusionKey = syncExclusionKey(client.config);
  assertSyncExclusionKey(client.config, remote.exclusionKey ?? "");
  const guard = async () => { assertSyncExclusionKey(client.config, exclusionKey); await client.check?.(); await check(); assertSyncExclusionKey(client.config, exclusionKey); };
  const language = client.config.language ?? "en";
  const t = (message, values) => translate(language, message, values);
  const copies = [];
  const selection = selectedId ? [[selectedId, remote.pages.get(selectedId)]] : Array.from(remote.pages);
  if (selection.some(([, page]) => !page)) throw new Error("The selected page is unavailable in this folder.");
  if (!selection.length) throw new Error("The selected folder contains no pages.");
  const items = new Map(selection.flatMap(([id]) => remote.trails.get(id) ?? []).map(item => [String(item.id), item]));
  const names = snapshotNames(items);
  const siblingNames = new Map(), logicalById = new Map();
  for (const proofs of remote.logicalNames?.values() ?? []) for (const proof of proofs) logicalById.set(proof.id, proof);
  const parentIds = new Set([...items.values()].map(item => String(item.parentId)));
  for (const item of items.values()) {
    if (item.type === 'page' && !parentIds.has(String(item.id))) continue;
    const proof = logicalById.get(String(item.id)), name = proof?.proof ? proof.localName : names.get(String(item.id));
    if (proof?.proof && ['attachments', 'snapshot index.md'].includes(syncPathFold(name))) throw new SyncError('This folder name conflicts with snapshot support files: {name}. Use working-folder import instead.', { name });
    const key = String(item.parentId) + '/' + syncPathFold(name), previous = siblingNames.get(key);
    if (previous && previous !== String(item.id)) throw new SyncError(FOLDER_NAME_STALE);
    siblingNames.set(key, String(item.id)); if (proof?.proof) names.set(String(item.id), proof.localName);
  }
  for (const [id] of selection) assertRemoteSyncIncluded(client.config, id, remote.trails.get(id));
  if (selection.some(([, page]) => !page)) throw new Error("The selected page is unavailable in this folder.");
  if (!selection.length) throw new Error("The selected folder contains no pages.");
  const date = new Date().toISOString().replace(/[:.]/g, "-");
  const destination = client.config.inbox + "/Snapshots/" + date + " " + crypto.randomUUID().slice(0, 8);
  try {
    reportReview(client, { phase: "snapshots", done: 0, total: selection.length });
    for (const [id, page] of selection) {
      reportReview(client, { phase: "snapshots", done: copies.length, total: selection.length, current: page.title });
      await guard();
      const trail = remote.trails.get(id);
      if (remote.nameErrors?.has(id)) throw remote.nameErrors.get(id);
      await checkLogicalNames(client, remote.logicalNames?.get(id));
      const body = await checkedBody(client, page, undefined, trail);
      const copy = await copyRemotePage(vault, client, page, trail, body, destination, mode, guard, trail.map(item => names.get(String(item.id))), remote.logicalNames?.get(id));
      copies.push(copy.file);
      reportReview(client, { phase: "snapshots", done: copies.length, total: selection.length, current: page.title });
      await guard();
    }
    const summary = t(mode === "text-only" ? "{count} text-only copies saved" : "{count} current copies saved", { count: copies.length });
    if (copies.length === 1) return { file: copies[0], summary };
    const links = copies.map(file => {
      const route = file.path.slice(destination.length + 1);
      return "- [" + markdownText(route.replace(/\.md$/, "")) + "](<" + encodeURI(route).replace(/#/g, "%23") + ">)";
    });
    await guard();
    const file = await vault.create(destination + "/Snapshot index.md",
      "# " + t("Confluence snapshot") + "\n\n" + summary + "\n\n" + links.join("\n") + "\n");
    await guard();
    return { file, summary };
  } catch (error) {
    const stopped = new SyncError("Snapshot stopped after {count} copies. {reason} Check {path} for saved files.",
      { count: copies.length, reason: localizedError(error, language), path: destination });
    if (error?.name === "AbortError") stopped.name = "AbortError";
    throw stopped;
  }
}

async function incoming(app, client, catalog, profile, save, importNew) {
  const language = client.config.language ?? "en";
  const t = (message, values) => translate(language, message, values);
  const exclusionKey = syncExclusionKey(client.config), guard = syncExclusionGuard(client.config, exclusionKey);
  const { trails, pages, excludedIds, logicalNames, nameErrors } = await remotePages(client, catalog, profile);
  const linked = new Map(Object.entries(profile.pages).filter(([key, entry]) =>
    key.startsWith("file:" + client.config.source + "/") && entry.id).map(([key, entry]) =>
    [entry.id, { ...entry, path: key.slice(5) }]));
  const changes = [];
  let newCount = 0;
  let changedCount = 0;
  let importedCount = 0;
  let baselines = 0;
  const remoteAttachments = new Map();
  if (!importNew) {
    const trackedIds = Array.from(pages.keys()).filter(id => !nameErrors.has(id) && (linked.has(id) || profile.imports[id]));
    await mapConcurrent(trackedIds, async id => {
      await checkLogicalNames(client, logicalNames.get(id));
      assertRemoteSyncIncluded(client.config, id, trails.get(id), profile, logicalNames.get(id));
      remoteAttachments.set(id, attachmentInventory(await client.attachments(id)));
    });
  }
  for (const [id, page] of pages) {
    guard(); if (nameErrors.has(id)) throw nameErrors.get(id); await checkLogicalNames(client, logicalNames.get(id)); assertRemoteSyncIncluded(client.config, id, trails.get(id), profile, logicalNames.get(id));
    const local = linked.get(id) ?? profile.imports[id];
    const label = "[" + markdownText(page.title) + "](" + client.pageUrl(id) + ")";
    if (!local) {
      newCount++;
      if (importNew) {
        const body = await checkedBody(client, page, undefined, trails.get(id));
        const copy = await copyRemotePage(app.vault, client, page, trails.get(id), body,
          client.config.inbox + "/Imported pages", "full", () => client.check?.(), undefined, logicalNames.get(id));
        profile.imports[id] = { path: copy.file.path, version: page.version.number, title: page.title,
          parent: String(page.parentId), remoteAttachments: copy.inventory };
        await save();
        importedCount++;
      }
      changes.push("- " + t("New") + " · " + label);
      continue;
    }
    const version = page.version.number;
    const moved = String(page.parentId) !== local.parent;
    const renamed = page.title !== local.title;
    const inventory = remoteAttachments.get(id);
    let fileChanges = [];
    guard();
    if (inventory) {
      if (local.remoteAttachments) {
        fileChanges = attachmentDiff(local.remoteAttachments, inventory);
      } else {
        const entry = linked.has(id) ? profile.pages["file:" + local.path] : profile.imports[id];
        entry.remoteAttachments = inventory;
        baselines++;
      }
    }
    if (version === local.version && !moved && !renamed && !fileChanges.length) continue;
    changedCount++;
    if (importNew) continue;
    const details = ["### " + label, "- " + t("Confluence version {before} → {after}", { before: local.version, after: version }),
      "- " + t("Local path: {path}", { path: markdownText(local.path) })];
    const file = app.vault.getFileByPath(local.path);
    if (linked.has(id)) assertSyncIncluded(client.config, local.path);
    const localText = file ? await app.vault.read(file) : null;
    guard();
    const both = linked.has(id) && localText !== null && local.sourceHash && await digest(localText) !== local.sourceHash;
    guard();
    if (both) details.push("- " + t("Both the local note and the Confluence page changed."));
    if (moved) details.push("- " + t("The Confluence parent changed."));
    if (renamed) details.push("- " + t("The Confluence title changed."));
    for (const file of fileChanges) {
      const versionLabel = file.before ? "v" + file.before + " → v" + file.version : "v" + file.version;
      details.push("- " + t("Attachment " + file.kind.toLowerCase()) + " · " + markdownText(file.title) + " · " + versionLabel);
    }
    if (version !== local.version) {
      const url = client.pageUrl(id);
      const latest = await fromStorage(await checkedBody(client, page, undefined, trails.get(id)), url);
      try {
        details.push(lineChange(await fromStorage(await checkedBody(client, page, local.version, trails.get(id)), url), latest, language));
      } catch (error) {
        if (!(error instanceof ApiError) || ![403, 404].includes(error.status)) throw error;
        details.push(t("The previous version cannot be read."), codeFence(latest, "markdown"));
      }
      if (both) details.push(t("Current local text compared with Confluence:"), lineChange(localText, latest, language));
    }
    changes.push(details.join("\n\n"));
  }

  const missing = new Set([...linked.keys(), ...Object.keys(profile.imports)]);
  for (const id of pages.keys()) missing.delete(id);
  for (const id of [...missing]) if (excludedIds.has(id) || remoteSyncExcluded(client.config, id, undefined, profile)) missing.delete(id);
  for (const id of missing) changes.push("- " + t("Outside the selected hierarchy or unavailable") + " · " + client.pageUrl(id));
  const summary = t("{new} new · {changed} changed · {imported} imported · {missing} unavailable",
    { new: newCount, changed: changedCount, imported: importedCount, missing: missing.size });
  const title = importNew ? "Confluence import report" : "Confluence change preview";
  const date = new Date().toISOString().replace(/[:.]/g, "-");
  const path = client.config.inbox + "/" + title + " " + date + " " + crypto.randomUUID().slice(0, 8) + ".md";
  const instructions = importNew ?
    "New pages and their attachments are saved under Imported pages." :
    "Review the differences and copy the changes you want to incorporate into the original note.";
  if (baselines) {
    guard(); await save();
    changes.unshift(t("Recorded current attachment versions for {count} previously tracked pages.", { count: baselines }));
  }
  guard();
  await makeVaultFolders(app.vault, client.config.inbox, client.config.inbox, guard);
  guard();
  const file = await app.vault.create(path, "# " + t(title) + "\n\n" + summary + "\n\n" + t(instructions) +
    (changes.length ? "\n\n" + changes.join("\n\n") : "") + "\n");
  return { file, summary };
}

