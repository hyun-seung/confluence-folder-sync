// A rebuild leaves the live connection pointing at its original path. Only the
// private staged profile is writable until both folder moves have been verified.
const REBUILD_PENDING = 'Resume the folder reset or restore the previous folder first.';
const REBUILD_EMPTY = 'No documents were found. The previous folder has been kept.';
const REBUILD_INVALID = 'The folder reset could not be verified. Keep both folders and check their contents.';
function requireRebuild(value) {
  if (!value) throw new SyncError(REBUILD_INVALID);
}

async function rebuildPathCheck(vault, path) {
  if (!vault.adapter.getBasePath) return;
  const fs = require('node:fs/promises'), paths = require('node:path');
  let current = vault.adapter.getBasePath();
  requireRebuild(paths.isAbsolute(current) && !(await fs.lstat(current)).isSymbolicLink());
  for (const part of path.split('/')) {
    requireRebuild(part && part !== '..' && part !== '.' && !/[\\:]/.test(part));
    current = paths.join(current, part);
    let stat;
    try { stat = await fs.lstat(current); }
    catch (error) { if (error.code === 'ENOENT') return; throw error; }
    requireRebuild(!stat.isSymbolicLink() && (stat.isDirectory() || stat.isFile()));
  }
}

async function rebuildManifest(app, root, check) {
  await rebuildPathCheck(app.vault, root);
  const manifest = await localPathManifest(app, root, check, path => rebuildPathCheck(app.vault, path));
  if (manifest === null && app.workspace.getLeavesOfType('markdown').some(({view}) =>
    view.file?.path && freshOverlap(root,view.file.path))) throw new SyncError('An open note still points to the missing folder. Save it elsewhere and close it before resetting.');
  return manifest;
}

async function prepareRebuildParents(plugin,config,job,check) {
  const {vault}=plugin.app, parent=parentPath(job.source);
  if (!parent || vault.getFolderByPath(parent)) return false;
  await makeVaultFolders(vault,parent,parent,check,()=>config.checkLocalPathWrite?.(),async path=>{
    await verifyRebuild(plugin,config,job,check);
    await rebuildPathCheck(vault,path);
    requireRebuild(!workingDestination(vault,path,true) && !await vault.adapter.stat(path));
  });
  return true;
}

// Only a same-path reset can replace the entire active mapping. Old journals
// are opaque backup data here, never instructions for the new download.
function rebuildAdmission(plugin,client) {
  const {config}=client, target=publicationTarget(config);
  const profile=plugin.data.profiles[target] ?? {};
  requireRebuild(!profile.movedTo && !profile.freshArchive);
  checkFreshConnection(plugin,config,target);
  const move=profile.localPathOperation?.plan;
  return {target,profile:{},journals:{retained:false,observations:[]},
    endpoints:[config.source,move?.fromSource,move?.toSource].filter(path=>typeof path==='string' && path)};
}

function rebuildHasPending(profile) {
  if (!profile) return false;
  try {
    freshUnknown(profile);
    assertLocalPathWritersReady(profile);
    return Object.values(profile.pages ?? {}).some(entry=>entry.workingImport);
  } catch {
    // Unrecognized state must be archived too. It grants no write permissions.
    return true;
  }
}

// A missing ID, an excluded path, or a different hash never authorizes trash.
function rebuildProtected(job, profile, config) {
  if (job.original === null) return [];
  const folders = new Set(job.remote.folders.map(row => row[2]?.id).filter(Boolean));
  const ids = new Set(job.remote.pages.map(row => row[0]));
  if (job.retirePending) {
    const seen = new Set();
    for (const entry of Object.values(profile.pages ?? {})) {
      if (seen.has(entry?.id)) ids.delete(entry?.id);
      seen.add(entry?.id);
    }
  }
  return job.original.filter(item => {
    if (!item.path) return false;
    const path = job.source + item.path;
    if (isSyncExcluded(config,path + (item.kind === 'folder' ? '/' : ''))) return true;
    if (item.kind === 'folder') return !folders.has(profile.folders?.['dir:' + path]?.id);
    const entry = profile.pages?.['file:' + path];
    if (job.retirePending && entry) {
      // A stale record (including a local rename) cannot authorize trash.
      try { freshUnknown({pages:{['file:'+path]:entry}}); } catch { return true; }
    }
    return !entry || !ids.has(entry.id) || entry.sourceHash !== item.hash || mappingInterrupted(entry) ||
      entry.remoteRemoved || entry.syncContentReview || !visibleSourcePath(path, job.source);
  });
}

// A cancelled location job is local-only. Verify its original backup, but never
// execute its plan or require today's Confluence tree to match that stale plan.
// Only the admission check sees the projected base. The live record stays in
// place until the new folder and links are committed together.
async function verifiedRebuildBase(plugin,client,profile,ticket) {
  const {config}=client, recovery=profile.syncRecovery;
  requireRebuild(client.readOnly === true && recovery?.schema === 1 &&
    /^[a-f0-9-]{36}$/.test(ticket) && recovery.ticket === ticket &&
    ['prepared','files','committing'].includes(recovery.phase) &&
    recovery.target === publicationTarget(config) && recovery.settingsProof === pathSettingsProof(config) &&
    recovery.backup?.path === config.inbox + '/Mappings/sync-recovery-' + ticket + '.json' &&
    recovery.plan?.rows?.length && !plugin.data.folderRebuild);
  syncRecoveryScopeCheck(config,recovery.plan,true);
  const base = syncRecoveryBase(profile);
  assertLocalPathWritersReady(base);
  requireRebuild(await digest(JSON.stringify(base)) === recovery.plan.beforeHash);
  await rebuildPathCheck(plugin.app.vault,recovery.backup.path);
  await syncRecoveryValidateBackup(plugin.app,client,recovery);
  return base;
}

function rebuildModeMatches(plugin,config,job) {
  const recovery = plugin.data.profiles[job.target]?.syncRecovery;
  // Older resets without a recovery ticket were exclusively download-only.
  const downloadOnly = Object.hasOwn(job,'downloadOnly') ? job.downloadOnly : true;
  if (downloadOnly !== (config.downloadOnly === true) || downloadOnly !== (plugin.data.settings.downloadOnly === true)) return false;
  if (job.retirePending) return !job.recoveryTicket || recovery?.ticket === job.recoveryTicket;
  if (!job.recoveryTicket) return !recovery;
  return recovery?.ticket === job.recoveryTicket && recovery.target === job.target &&
    recovery.settingsProof === job.settingsProof && Object.hasOwn(job,'downloadOnly');
}

function rebuildScope(plugin, config, job) {
  freshAssertReady(plugin);
  const data = plugin.data;
  requireRebuild(!plugin.unloaded && rebuildModeMatches(plugin,config,job) &&
    job.schema === 1 && /^[a-f0-9-]{36}$/.test(job.ticket) && job.connectionId === data.activeConnectionId &&
    job.target === publicationTarget(config) && job.source === config.source && job.settingsProof === pathSettingsProof(config) &&
    job.destination === 'CFS-stage-' + job.ticket && job.previous === config.inbox + '/Previous-' + job.ticket &&
    job.newTarget === publicationTarget({...config,source:job.destination}) && !data.profiles[job.newTarget] &&
    !freshOverlap(job.source, config.inbox) && !freshOverlap(job.destination, config.inbox) && !freshOverlap(job.destination, job.source));
  for (const path of [job.source, job.destination, job.previous]) {
    requireRebuild(vaultPath(path) === path && !physicalPathOwners(freshOwnerProfiles(data.profiles,job.target),path,'folder').length);
    for (const [id,peer] of Object.entries(data.connections)) if (id !== job.connectionId)
      requireRebuild(![peer.settings.source,peer.settings.inbox].some(p => freshOverlap(p,path)));
  }
}

// The rest of the vault stays editable while this background job runs.
// Include ancestors and case/Unicode aliases of every protected location.
function rebuildIndex(plugin,job) {
  return indexedPathState(plugin.app,[job.source,job.destination,job.previous,job.backup.path]);
}

function rebuildApproval(job) {
  const {ticket,target,connectionId,source,settingsProof,previous,destination,keepBackup,original,remote} = job;
  return {ticket,target,connectionId,source,settingsProof,previous,destination,keepBackup,original,remote,
    ...(job.retirePending ? {retirePending:true} : {}),
    ...(job.recoveryTicket ? {recoveryTicket:job.recoveryTicket} : {}),
    ...(Object.hasOwn(job,'downloadOnly') ? {downloadOnly:job.downloadOnly} : {})};
}

async function verifyRebuild(plugin, config, job, check) {
  await check();
  rebuildScope(plugin, config, job);
  requireRebuild(job === plugin.data.folderRebuild && job.backup.path === config.inbox + '/Mappings/' + job.ticket + '.json');
  await rebuildPathCheck(plugin.app.vault, job.backup.path);
  const file = plugin.app.vault.getFileByPath(job.backup.path), text = file && await plugin.app.vault.read(file);
  requireRebuild(text && await digest(text) === job.backup.hash);
  const record = JSON.parse(text);
  requireRebuild(record.schema === 'confluence-folder-reset/v1' && freshEqual(record.plan,rebuildApproval(job)) &&
    freshEqual(record.profile,plugin.data.profiles[job.target] ?? null));
  await freshValidateBase(plugin);
  await check();
  rebuildScope(plugin, config, job);
}

async function beginRebuild(plugin, client, options) {
  const {config} = client, {check,confirm,keepBackup,recoveryTicket} = options;
  requireRebuild(!freshPending(plugin.data));
  const ticket = crypto.randomUUID(), destination = 'CFS-stage-' + ticket;
  const reset = !recoveryTicket || options.startOver === true;
  const preview = await prepareFreshFolder(plugin,client,destination,recoveryTicket,reset);
  if (!preview.remote.pages.length) throw new SyncError(REBUILD_EMPTY);
  const profile = plugin.data.profiles[preview.oldTarget] ?? null;
  const retirePending = reset && rebuildHasPending(profile);
  requireRebuild(!preview.retained && preview.destinationState === 'absent');
  const job = {schema:1,ticket,connectionId:config.connectionId,target:preview.oldTarget,newTarget:preview.newTarget,
    source:config.source,settingsProof:pathSettingsProof(config),destination,previous:config.inbox + '/Previous-' + ticket,
    ...(retirePending ? {retirePending:true} : {}),
    ...(recoveryTicket ? {recoveryTicket} : {}),downloadOnly:config.downloadOnly === true,
    keepBackup:keepBackup === true,remote:preview.remote,rootReady:false,profile:{pages:{},folders:{},imports:{}},phase:'downloading'};
  rebuildScope(plugin,config,job);
  job.original = await rebuildManifest(plugin.app,job.source,check);
  requireRebuild(!await rebuildManifest(plugin.app,job.previous,check));
  if (job.original === null) job.keepBackup=false;
  const protectedItems = rebuildProtected(job,profile ?? {},config);
  if (!await confirm(job,protectedItems)) return null;
  await check();
  config.checkLocalPathWrite?.();
  rebuildScope(plugin,config,job);
  requireRebuild(preview.stateHash === await digest(JSON.stringify(plugin.data)) &&
    freshEqual(job.original,await rebuildManifest(plugin.app,job.source,check)) &&
    !await rebuildManifest(plugin.app,job.destination,check) && !await rebuildManifest(plugin.app,job.previous,check));
  if (recoveryTicket && !reset) await verifiedRebuildBase(plugin,client,profile,recoveryTicket);
  await rebuildPathCheck(plugin.app.vault,config.inbox + '/Mappings');
  job.backup = await mappingPathBackup(plugin.app,config,{schema:'confluence-folder-reset/v1',ticket,
    profile,plan:rebuildApproval(job)},check);
  config.checkLocalPathWrite?.();
  plugin.data.freshPersistence = 1;
  plugin.data.folderRebuild = job;
  await plugin.persist();
  return job;
}

// Infer a lost rename response from all three paths. A changed or unexpected
// tree stops the exchange. Never retry a rename over an existing destination.
async function rebuildPosition(plugin, config, job, check) {
  const index = rebuildIndex(plugin,job);
  const [source,stage,previous] = await Promise.all([job.source,job.destination,job.previous]
    .map(path => rebuildManifest(plugin.app,path,check)));
  await verifyRebuild(plugin,config,job,check);
  requireRebuild(job.phase === 'ready' && job.staged?.length && (job.original === null || job.original?.length) && index === rebuildIndex(plugin,job));
  // An explicitly absent original is part of the approved plan. There is no
  // first move, and a new occupant must never be treated as the old tree.
  if (job.original && !previous && freshEqual(source,job.original) && freshEqual(stage,job.staged)) return 'original';
  if (freshEqual(previous,job.original)) {
    if (!source && freshEqual(stage,job.staged)) return 'between';
    if (!stage && freshEqual(source,job.staged)) return 'installed';
  }
  throw new SyncError(REBUILD_INVALID);
}

async function rebuildMove(plugin, job, from, to, manifest, check) {
  const {vault} = plugin.app;
  // The index can lag a destination created during the last backup read.
  // Recheck the disk after verification, including on offline rollback.
  const index = rebuildIndex(plugin,job);
  await rebuildPathCheck(vault,to);
  requireRebuild(!await vault.adapter.stat(to));
  await check();
  requireRebuild(plugin.data.folderRebuild === job && !plugin.unloaded && !plugin.persistenceHold &&
    index === rebuildIndex(plugin,job) && vault.getFolderByPath(from) && !vault.getAbstractFileByPath(to));
  plugin.expectedPathRenames.push(...manifest.map(item=>({from:from+item.path,to:to+item.path,ticket:job.ticket})));
  try { await vault.rename(vault.getFolderByPath(from),to); }
  finally { plugin.expectedPathRenames = plugin.expectedPathRenames.filter(event=>event.ticket!==job.ticket); }
}

function rebuildPreviewError(blockers, language, destination) {
  // A single inaccessible parent can also block every document underneath it.
  const reasons = new Map(), folders = new Map();
  for (const row of blockers) {
    const reason = translate(language, row.reason || FRESH_CHANGED).replaceAll(destination + '/', '');
    if (row.blockingFolder) {
      if (!folders.has(row.blockingFolder)) folders.set(row.blockingFolder, {reason, count:0});
      folders.get(row.blockingFolder).count++;
      continue;
    }
    if (!reasons.has(reason)) reasons.set(reason, []);
    const items = reasons.get(reason);
    if (items.length < 3) items.push(row.title + ' [' + row.id + ']');
  }
  const lines = [...folders.values()].map(({reason,count}) => reason + ' · ' + translate(language,'{count} affected items',{count}));
  for (const [reason, items] of reasons) lines.push(items.join(', ') + ' — ' + reason);
  if (lines.length > 5) lines.splice(5, lines.length, '…');
  if (folders.size && !reasons.size) return new SyncError('Could not verify {folders} folders affecting {count} items. Your local folder was kept.\n{details}',
    {folders:folders.size,count:blockers.length,details:lines.join('\n')});
  return new SyncError('Cannot download {count} items. Check these entries in Confluence.\n{details}',
    { count: blockers.length, details: lines.join('\n') });
}

function rebuildNameChanges(job) {
  return job.remote.folders.filter(([, , mapping]) => {
    const value = mapping?.nameProof?.value;
    return mapping?.remoteKind === 'folder' && (mapping.nameProof?.ignored || value &&
      (value.remoteTitle !== mapping.title || value.parentId !== mapping.parent));
  });
}

function rebuildCurrentTitleSummary(plan, t, rootId) {
  const ignored = rebuildNameChanges(plan).filter(([, , mapping]) => mapping.nameProof.ignored);
  if (!ignored.length) return '';
  const ids = new Set(ignored.map(([, , mapping]) => mapping.id));
  const pages = plan.remote.pages.filter(row => row[8].some(name => ids.has(name.id))).length;
  const reasons = {root:'Different root folder',space:'Different space',folder:'Different folder ID',format:'Invalid alias metadata'};
  const paths = ignored.slice(0,5).map(([,path,mapping]) =>
    plan.source + path.slice(plan.destination.length) + ' [' + mapping.id + '] · ' + t(reasons[mapping.nameProof.ignored]));
  if (ignored.length > paths.length) paths.push('…');
  return [t('Root folder ID {rootId} · Use current Confluence names instead of saved aliases for {folders} folders affecting {pages} documents.',
    {rootId,folders:ignored.length,pages}), ...paths, t(TITLE_ONLY_WARNING)].join('\n');
}

async function installRebuildNames(client, job, profile) {
  for (const [, path, mapping] of rebuildNameChanges(job)) {
    const entry = profile.folders['dir:' + job.source + path.slice(job.destination.length)];
    requireRebuild(entry?.id === mapping.id && entry.title === mapping.title && entry.parent === mapping.parent &&
      entry.localName === mapping.localName && freshEqual(entry.nameProof, mapping.nameProof));
    const remote = {id: entry.id, title: entry.title, parentId: entry.parent};
    if (entry.nameProof?.ignored) {
      requireRebuild(entry.localName===workingComponent(entry.title) &&
        ['root','folder','space','format'].includes(entry.nameProof.ignored) &&
        /^[a-f0-9]{64}$/.test(entry.nameProof.fingerprint));
    } else folderNameOwnedValue(client, remote, mapping.nameProof, entry);
    entry.recoveredName = { ...await folderNameReceipt(client, remote, entry.nameProof, entry.localName), ticket: job.ticket };
  }
}

function rebuildClient(plugin, client, job, source, profile) {
  const profiles = freshOwnerProfiles(plugin.data.profiles,job.target);
  profiles[publicationTarget({...client.config,source})] = profile;
  const projected = freshClient(client,source,profiles,job.target);
  if (source === job.destination && rebuildNameChanges(job).length) REBUILD_NAME_READS.add(projected.config);
  return projected;
}

async function verifyRebuildRemote(plugin, client, job, installed) {
  const source = installed ? job.source : job.destination;
  const profile = installed ? transferProfile(job.profile,job.destination,source) : job.profile;
  // The installed copy must pass ordinary owner and proof checks, including after a restart.
  if (installed) await installRebuildNames(client, job, profile);
  const projected = rebuildClient(plugin,client,job,source,profile);
  const review = await reviewWorkingFolder(plugin.app,projected,profile,true,{prefetchAttachments:true});
  const proof = freshRemoteProof(review);
  const relative = (rows,root) => rows.map(([id,path,...rest])=>[id,path.slice(root.length),...rest]);
  if ([...review.rows,...review.folderRows].some(row=>row.status!=='Unchanged') ||
      !freshEqual(relative(proof.pages,source),relative(job.remote.pages,job.destination)) ||
      !freshEqual(relative(proof.folders,source).map(row=>row.slice(0,3)),relative(job.remote.folders,job.destination).map(row=>row.slice(0,3))))
    throw new SyncError(FRESH_CHANGED);
  await freshRootProof(projected);
  return profile;
}

async function retireRebuildFolder(plugin, config, job, old, check) {
  const {vault} = plugin.app;
  if (job.original === null) return {created:true};
  if (job.keepBackup) return {kept:job.previous};
  try {
    const protectedItems = rebuildProtected(job,old,config);
    const index = rebuildIndex(plugin,job);
    requireRebuild(freshEqual(await rebuildManifest(plugin.app,job.previous,check),job.original) &&
      freshEqual(await rebuildManifest(plugin.app,job.source,check),job.staged));
    await freshValidateBase(plugin);
    await check();
    config.checkLocalPathWrite?.();
    requireRebuild(index === rebuildIndex(plugin,job));
    // Never trash a populated directory. An unindexed file could have arrived
    // since the manifest was read. Only move an individually rechecked note.
    const protectedSet = new Set(protectedItems);
    for (const item of job.original) {
      if (item.kind !== 'file' || protectedSet.has(item)) continue;
      const path = job.previous + item.path, file = vault.getFileByPath(path);
      await check();
      await rebuildPathCheck(vault,path);
      const stamp = JSON.stringify(file?.stat), text = file && await vault.read(file);
      requireRebuild(file && await digest(text) === item.hash && await digest(await vault.adapter.readBinary(path)) === item.hash);
      config.checkLocalPathWrite?.();
      requireRebuild(file.path === path && file === vault.getFileByPath(path) && JSON.stringify(file.stat) === stamp &&
        editorMatches(plugin.app,path,text));
      await vault.trash(file,false);
      requireRebuild(!await vault.adapter.stat(path));
    }
    if (protectedItems.length) return {kept:job.previous,protectedCount:protectedItems.length};
    for (const item of job.original.filter(row=>row.kind==='folder').sort((a,b)=>b.path.length-a.path.length)) {
      const path = job.previous + item.path;
      await check();
      const listing = await vault.adapter.list(path);
      requireRebuild(!listing.files.length && !listing.folders.length);
      config.checkLocalPathWrite?.();
      if (vault.adapter.getBasePath) {
        const scope = {source:config.inbox};
        const proof = await cleanupNativeInspect(plugin.app,scope,path);
        await cleanupNativeRemoveEmpty(plugin.app,scope,path,proof);
      } else {
        const folder = vault.getFolderByPath(path);
        requireRebuild(folder && !folder.children.length);
        await vault.trash(folder,false);
      }
    }
    return {};
  } catch { return {cleanupPending:job.previous}; }
}

// Rename events belong to the old physical tree. Skip them for the
// replacement target only, after its new profile is durably committed.
// Other connections and events arriving during save still run normally.
function retireRebuildRenames(plugin, batch) {
  if (!batch) return;
  plugin.retiredRenameTargets ??= new WeakMap();
  for (const event of batch.events) {
    const targets = plugin.retiredRenameTargets.get(event) ?? new Set();
    targets.add(batch.target);
    plugin.retiredRenameTargets.set(event,targets);
  }
}

async function runRebuild(plugin, client, options) {
  const {config} = client, {check} = options;
  requireRebuild(client.readOnly === true || config.downloadOnly === true);
  const job = plugin.data.folderRebuild ?? await beginRebuild(plugin,client,options);
  if (!job) return null;
  if (job.recoveryTicket) requireRebuild(client.readOnly === true && options.recoveryTicket === job.recoveryTicket);
  const local = () => {
    config.checkLocalPathWrite?.();
    requireRebuild(plugin.data.folderRebuild === job && !plugin.unloaded && rebuildModeMatches(plugin,config,job) && !plugin.persistenceHold);
  };
  await verifyRebuild(plugin,config,job,check);
  local();
  const old = plugin.data.profiles[job.target] ?? {};
  if (job.phase === 'downloading') {
    const projected = rebuildClient(plugin,client,job,job.destination,job.profile);
    projected.config.freshRootComplete = () => {job.rootReady=true;};
    // Only private staging reads share file stamps. Never reuse these at
    // completion, after a restart or during the exchange of working folders.
    const checked = new Map();
    const guard = async (full = false) => {
      await check(); local();
      await rebuildPathCheck(plugin.app.vault,job.destination);
      await freshOutputProof(plugin,job,digest,job.profile,full ? null : checked);
    };
    await guard();
    await writeFreshCopy(plugin,projected,job.profile,job,{check,guard,local,
      readIndex:()=>rebuildIndex(plugin,job),
      confirmed:()=>plugin.confirmedFreshData?.folderRebuild?.profile,
      complete:async verify=>{
        const staged = await rebuildManifest(plugin.app,job.destination,check);
        await guard(true); await verify(); requireRebuild(staged?.length);
        job.staged = staged; job.phase = 'ready';
        await plugin.persist();
      }});
  } else {
    const position = await rebuildPosition(plugin,config,job,check);
    await verifyRebuildRemote(plugin,client,job,position==='installed');
  }
  const position = () => rebuildPosition(plugin,config,job,check);
  let state = await position();
  if (state === 'original') {
    local();
    await rebuildMove(plugin,job,job.source,job.previous,job.original,local);
    state = await position();
  }
  if (state === 'between') {
    if (job.original === null && await prepareRebuildParents(plugin,config,job,check)) {
      requireRebuild(await position() === 'between');
    }
    local();
    await rebuildMove(plugin,job,job.destination,job.source,job.staged,local);
    state = await position();
  }
  requireRebuild(state === 'installed');
  const next = await verifyRebuildRemote(plugin,client,job,true);
  requireRebuild(await position() === 'installed');
  local();
  // Separate snapshot links are independent of working-folder jobs. Carry
  // only valid records forward; the complete original is in the reset backup.
  next.imports = structuredClone(Object.fromEntries(Object.entries(old.imports ?? {})
    .filter(([id,entry])=>freshImportRecord(id,entry))));
  const batch = {target:job.target,events:(plugin.renameEvents ?? []).filter(event =>
    freshOverlap(event.oldPath,job.source) || freshOverlap(event.newPath,job.source))};
  plugin.data.profiles[job.target] = next;
  if (job.retirePending || rebuildNameChanges(job).length) plugin.data.settings.autoPublish=false;
  markDownloadSuccess(plugin);
  delete plugin.data.folderRebuild;
  try { await plugin.persist(); }
  catch (error) {
    if (plugin.persistenceHold?.before?.folderRebuild?.ticket === job.ticket &&
        freshEqual(plugin.persistenceHold.after?.profiles?.[job.target],next))
      plugin.persistenceHold.rebuildRenames = batch;
    throw error;
  }
  retireRebuildRenames(plugin,batch);
  return {count:job.remote.pages.length,...await retireRebuildFolder(plugin,config,job,old,check)};
}

async function restoreRebuild(plugin, check) {
  const job = plugin.data.folderRebuild;
  const config = {...validatedConfig(plugin.data.settings),connectionId:plugin.data.activeConnectionId};
  await verifyRebuild(plugin,config,job,check);
  requireRebuild(['ready','downloading'].includes(job.phase));
  const manifest = path => rebuildManifest(plugin.app,path,check);
  if (job.original === null) {
    // No rollback move: leave staged, installed and independently created
    // files where they are. Stopping must not remove a newly occupied path.
    requireRebuild(!await plugin.app.vault.adapter.stat(job.previous));
  } else if (await plugin.app.vault.adapter.stat(job.previous)) {
    requireRebuild(job.phase === 'ready');
    if (await plugin.app.vault.adapter.stat(job.source)) {
      requireRebuild(await rebuildPosition(plugin,config,job,check) === 'installed');
      await rebuildMove(plugin,job,job.source,job.destination,job.staged,check);
    }
    // A partial download may have changed. Restoration never needs to
    // modify it when the working path is vacant and the original is intact.
    const index = rebuildIndex(plugin,job);
    requireRebuild(freshEqual(await manifest(job.previous),job.original) && !await manifest(job.source));
    await verifyRebuild(plugin,config,job,check);
    requireRebuild(index === rebuildIndex(plugin,job));
    await rebuildMove(plugin,job,job.previous,job.source,job.original,check);
    requireRebuild(freshEqual(await manifest(job.source),job.original));
  } else {
    // Before the first rename, abort without touching either tree, even
    // when a local edit invalidated the approved manifest.
    // If the working tree was moved externally before the first exchange,
    // stopping is safe. Neither path is touched, and a restart takes a new
    // manifest. Do not assume an installed copy is an absent original.
    if (!plugin.app.vault.getFolderByPath(job.source)) {
      requireRebuild(!await plugin.app.vault.adapter.stat(job.source) &&
        (job.phase === 'downloading' || freshEqual(await manifest(job.destination),job.staged)));
      await verifyRebuild(plugin,config,job,check);
      requireRebuild(!await plugin.app.vault.adapter.stat(job.previous));
    }
  }
  await check();
  // Keep receipts for generated stage files only. A working folder or a
  // previous copy is never a cleanup candidate, even when backup is off.
  if (plugin.app.vault.getFolderByPath(job.destination)) {
    const files=Object.entries(job.profile.pages).flatMap(([key,entry])=>{
      const path=key.slice(5), hash=entry.workingImport?.sourceHash??entry.sourceHash;
      return key.startsWith('file:'+job.destination+'/') && hash &&
        job.remote.pages.some(([id,destination])=>id===entry.id && path===destination) ? [{path,hash}] : [];
    });
    const receipt={connectionId:job.connectionId,target:job.target,ticket:job.ticket,files};
    plugin.data.stoppedDownloads=[...(plugin.data.stoppedDownloads??[]),receipt].slice(-50);
  }
  delete plugin.data.folderRebuild;
  await plugin.persist();
  return job.destination;
}
