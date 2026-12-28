// The only native write in this feature is a nonrecursive OS rmdir. Ordinary
// content and recovery records continue to use Obsidian's Vault/Adapter APIs.
function cleanupRelativePath(value) {
  if (typeof value !== "string" || !value || value !== value.trim() || /[\\\u0000-\u001f:]/.test(value) || value.startsWith("/") || value.endsWith("/")) throw new Error("Unsafe folder path");
  if (value.split("/").some(part => !part || part.startsWith(".") || /[. ]$/.test(part) || workingComponent(part) !== part)) throw new Error("Unsafe folder path");
  return value;
}
function cleanupIdentity(stat, note = false) {
  if (!stat || (note ? !stat.isFile() || Number(stat.nlink)!==1 : !stat.isDirectory()) || stat.isSymbolicLink() || !(typeof stat.dev === "bigint" ? stat.dev >= 0n : Number.isSafeInteger(stat.dev) && stat.dev >= 0) || !(typeof stat.ino === "bigint" ? stat.ino > 0n : Number.isSafeInteger(stat.ino) && stat.ino > 0)) throw new Error("Folder identity cannot be verified");
  return { dev: String(stat.dev), ino: String(stat.ino) };
}
function cleanupSameIdentity(a, b) { return a?.dev === b?.dev && a?.ino === b?.ino; }
async function cleanupNativeInspect(app, config, path, expected, note = false, reviewedParents) {
  if (Platform.isDesktopApp !== true || !(app.vault.adapter instanceof FileSystemAdapter)) throw new Error("Empty-folder cleanup requires a desktop filesystem vault");
  const source = cleanupRelativePath(config.source), relative = cleanupRelativePath(path);
  if (relative === source || !relative.startsWith(source + "/")) throw new Error("Folder is outside the connection folder");
  const fs = require("node:fs/promises"), nodePath = require("node:path"), adapter = app.vault.adapter;
  const inputBase = adapter.getBasePath();
  if (typeof inputBase !== "string" || !nodePath.isAbsolute(inputBase)) throw new Error("Vault root cannot be verified");
  // /var -> /private/var is an OS root alias on macOS. Resolve the admitted
  // vault base once; symlinks at the vault root or below it remain forbidden.
  const inputStat = await fs.lstat(inputBase, { bigint: true });
  if (inputStat.isSymbolicLink()) throw new Error("Linked vault root is not supported");
  const base = await fs.realpath(inputBase), rootIdentity = cleanupIdentity(await fs.lstat(base, { bigint: true }));
  const absolute = nodePath.resolve(base, ...relative.split("/")), sourceAbsolute = nodePath.resolve(base, ...source.split("/"));
  const contained = (root, child) => { const part = nodePath.relative(root, child); return part && part !== ".." && !part.startsWith(".." + nodePath.sep) && !nodePath.isAbsolute(part); };
  if (!contained(base, absolute) || !contained(sourceAbsolute, absolute)) throw new Error("Folder is outside the connection folder");
  const identities = [{ path: "", ...rootIdentity }];
  let missing = false;
  const parts = relative.split("/");
  for (let index = 0; index < parts.length; index++) {
    const part = parts.slice(0, index + 1).join("/"), current = nodePath.resolve(base, ...parts.slice(0, index + 1));
    let stat;
    try { stat = await fs.lstat(current, { bigint: true }); }
    catch (error) {
      if (error.code !== "ENOENT" || index !== parts.length - 1 && !reviewedParents?.has(part)) throw error;
      missing = true; break;
    }
    if (stat.isSymbolicLink() || await fs.realpath(current) !== current) throw new Error("Linked folder paths are not supported");
    identities.push({ path: part, ...cleanupIdentity(stat, note && index===parts.length-1) });
  }
  if (expected) {
    const previous = expected.identities;
    if (!Array.isArray(previous) || identities.some((identity, index) => previous[index]?.path !== identity.path || !cleanupSameIdentity(identity, previous[index])) || (!missing && previous.length !== identities.length)) throw new Error("Folder identity changed; review again");
  }
  const adapterStat = await adapter.stat(relative);
  if (missing) {
    // ENOENT from rmdir can mean a file on Windows. Only two actual absence
    // observations admit releasing a record; a file is never absence.
    if (adapterStat !== null) throw new Error("Folder state differs between filesystem and vault");
    return { path: relative, identities, absent: true, entries: [] };
  }
  if (note) {
    if (adapterStat?.type!=='file') throw new SyncError(PC_NOTE_STALE);
    return {path:relative,identities,absent:false};
  }
  if (!adapterStat || adapterStat.type !== "folder") throw new Error("Folder state differs between filesystem and vault");
  const entries = await fs.readdir(absolute), listed = await adapter.list(relative);
  if (!listed || !Array.isArray(listed.files) || !Array.isArray(listed.folders)) throw new Error("Folder contents cannot be verified");
  if ([...listed.files, ...listed.folders].some(value => typeof value !== "string" || !value.startsWith(relative + "/") || !value.slice(relative.length + 1) || value.slice(relative.length + 1).includes("/"))) throw new Error("Folder contents cannot be verified");
  const nativeNames = [...entries].sort(), adapterNames = [...listed.files, ...listed.folders].map(value => value.slice(relative.length + 1)).sort();
  if (JSON.stringify(nativeNames) !== JSON.stringify(adapterNames)) throw new Error("Folder contents differ between filesystem and vault");
  const result = { path: relative, identities, absent: false, entries: nativeNames };
  Object.defineProperty(result, "absoluteBoundary", { value: absolute }); // transient, never serialized
  return result;
}
async function cleanupNativeRemoveEmpty(app, config, path, expected) {
  const current = await cleanupNativeInspect(app, config, path, expected);
  if (current.absent || current.entries.length) throw new Error("Folder is no longer empty; review again");
  const fs = require("node:fs/promises");
  // No options and no recursive fallback: a file arriving at this boundary
  // makes the OS reject the removal. Path-based checks are not an openat lock.
  await fs.rmdir(current.absoluteBoundary);
  const after = await cleanupNativeInspect(app, config, path, expected);
  if (!after.absent) throw new Error("Folder removal could not be confirmed");
  return after;
}

const CLEANUP_PENDING = "Finish the empty-folder cleanup review before syncing or changing this connection.";
const CLEANUP_STALE = "Folder state changed. Review empty folders again.";
function cleanupPending(data) { return Object.values(data?.profiles ?? {}).some(profile => Object.hasOwn(profile, "localFolderCleanup")); }
function cleanupValidateJournal(value, complete = false) {
  const keys = (v, allowed) => plainRecord(v) && Object.keys(v).every(key => allowed.includes(key));
  const fail = () => { throw new SyncError("Unknown empty-folder recovery record. Keep it and review connection recovery."); };
  if (!keys(value, ["schema", "ticket", "target", "connectionId", "settingsProof", "reviewProof", "phase", "rows", ...(complete ? ["completedAt"] : [])]) || value.schema !== 1 || !/^[a-f0-9-]{36}$/.test(value.ticket) || typeof value.target !== "string" || typeof value.connectionId !== "string" || typeof value.settingsProof !== "string" || !/^[a-f0-9]{64}$/.test(value.reviewProof) || !["prepared", "applying", "committing"].includes(value.phase) || !Array.isArray(value.rows) || !value.rows.length || complete && typeof value.completedAt !== "string") fail();
  const paths = new Set(), ids = new Set();
  for (const row of value.rows) {
    if (!keys(row, ["key", "path", "id", "originalMapping", "origin", "remoteProof", "userAttested", "state", "nativeProof"]) || row.key !== "dir:" + row.path || !/^\d+$/.test(row.id) || paths.has(row.path) || ids.has(row.id) || !plainRecord(row.originalMapping) || row.originalMapping.id !== row.id || !["confirmed-remote-removal", "user-attested-local-cleanup", "moved-folder"].includes(row.origin) || !/^[a-f0-9]{64}$/.test(row.remoteProof) || typeof row.userAttested !== "boolean" || row.origin === "user-attested-local-cleanup" && !row.userAttested || !["prepared", "removed", "released", "blocked"].includes(row.state) || complete && row.state !== "released") fail();
    try { cleanupRelativePath(row.path); } catch { fail(); }
    if (!keys(row.nativeProof, ["path", "identities", "absent", "entries"]) || row.nativeProof.path !== row.path || typeof row.nativeProof.absent !== "boolean" || !Array.isArray(row.nativeProof.entries) || row.nativeProof.entries.some(item => typeof item !== "string") || !Array.isArray(row.nativeProof.identities) || !row.nativeProof.identities.length || row.nativeProof.identities.some(identity => !keys(identity, ["path", "dev", "ino"]) || typeof identity.path !== "string" || !/^\d+$/.test(identity.dev) || !/^[1-9]\d*$/.test(identity.ino))) fail();
    try { freshUnknown({ pages: {}, folders: { [row.key]: row.originalMapping } }); } catch { fail(); }
    paths.add(row.path); ids.add(row.id);
  }
  return value;
}
function cleanupProfileReady(profile, allowPending = false) {
  if (profile.localFolderCleanup) { cleanupValidateJournal(profile.localFolderCleanup); if (!allowPending) throw new SyncError(CLEANUP_PENDING); }
  if (profile.lastLocalFolderCleanup) cleanupValidateJournal(profile.lastLocalFolderCleanup, true);
  if (profile.folderNameOperation || profile.localPathOperation || profile.reconnect || profile.linkRepair || profile.workingRootImport || profile.movedTo || profile.renameConflicts?.length || pendingFolderImports(profile)) throw new SyncError(LOCAL_PATH_PENDING);
  if ([...Object.values(profile.pages ?? {}), ...Object.values(profile.folders ?? {})].some(entry => mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove || entry.nameIntent)) throw new SyncError(LOCAL_PATH_PENDING);
  freshUnknown(profile);
}
function cleanupLocalOwner(client, profile, key, entry) {
  const path = cleanupRelativePath(key.slice(4)), config = client.config;
  if (!key.startsWith("dir:") || entry.remoteKind !== "folder" || !/^\d+$/.test(entry.id) || entry.id === config.folderId || path === config.source || !path.startsWith(config.source + "/")) throw new SyncError("Only linked folders inside this connection can be cleaned up.");
  pathOwner(client, profile, "folder", key, entry);
  const folded = syncPathFold(path);
  if (Object.keys(profile.folders ?? {}).some(other => other !== key && syncPathFold(other.slice(4)) === folded) || Object.keys(profile.retiredFolders ?? {}).some(other => syncPathFold(other.slice(4)) === folded)) throw new SyncError("This item has ambiguous ownership.");
  if (Object.keys(profile.pages ?? {}).some(other => other.startsWith("file:") && pathIn(syncPathFold(other.slice(5)), folded))) throw new SyncError("A linked document uses this folder. Keep it or resolve its document connection first.");
  const related = syncExclusionRules(config).some(rule => { const excluded = syncPathFold(config.source + "/" + rule.replace(/\/$/, "")); return pathIn(excluded, folded) || pathIn(folded, excluded); });
  if (related || isSyncExcluded(config, path + "/")) throw new SyncError("Excluded paths protect this folder.");
  return path;
}
async function cleanupCatalogProof(client) {
  await client.check?.(); await freshRootProof(client);
  const catalog = await client.catalog();
  if (!(catalog instanceof Map)) throw new SyncError(CLEANUP_STALE);
  const rows = [];
  for (const [id, item] of catalog) {
    if (!plainRecord(item) || !/^\d+$/.test(id) || String(item.id) !== id || !["folder", "page"].includes(item.type) || typeof item.title !== "string" || !/^\d+$/.test(String(item.parentId)) || item.status !== undefined && item.status !== "current") throw new SyncError(CLEANUP_STALE);
    rows.push([id, item.type, String(item.parentId), item.title, item.status ?? "current"]);
  }
  rows.sort((a, b) => a[0].localeCompare(b[0]));
  await freshRootProof(client); await client.check?.();
  return { catalog, hash: await digest(JSON.stringify(rows)) };
}
async function cleanupRemoteProof(client, id, catalogHash, catalog) {
  if (catalog.has(id)) throw new SyncError("This folder is still visible in Confluence.");
  let remote;
  try { remote = await client.get(API + "/folders/" + id); }
  catch (error) {
    if (!(error instanceof ApiError) || error.status !== 404) throw error;
    return { origin: "user-attested-local-cleanup", remoteProof: await digest(JSON.stringify(["unproven404", id, catalogHash])) };
  }
  if (!plainRecord(remote) || String(remote.id) !== id || remote.type !== "folder" || String(remote.spaceId) !== client.spaceId || !["current", "trashed", "deleted"].includes(remote.status)) throw new SyncError(CLEANUP_STALE);
  if (remote.status === "current") throw new SyncError("This folder is still current in Confluence. Review its location or permissions first.");
  return { origin: "confirmed-remote-removal", remoteProof: await digest(JSON.stringify([id, remote.status, String(remote.spaceId), catalogHash])) };
}
// A completed move no longer owns its old path. Admit only paths recorded
// by the same-ID recovery and its verified pre-move folder inventory.
function previousPCFolders(profile,source) {
  const paths=profile?.lastSyncRecovery?.previousPaths;
  return Array.isArray(paths)?paths.filter(row=>row?.kind==='folder' && row.from!==row.to &&
    visibleSourcePath(row.from,source) && visibleSourcePath(row.to,source) && typeof row.id==='string' &&
    profile.folders?.['dir:'+row.to]?.id===row.id && !profile.folders?.['dir:'+row.from]):[];
}

async function movedFolderEvidence(app,client,profile) {
  const receipt=profile.lastSyncRecovery, {config}=client;
  if (!receipt || receipt.target!==publicationTarget(config) ||
      receipt.backup?.path!==config.inbox+'/Mappings/sync-recovery-'+receipt.ticket+'.json') throw new SyncError(CLEANUP_STALE);
  const {plan,profile:prior,target}=await readSyncRecoveryBackup(app,client,receipt);
  if (target!==receipt.target || plan.target!==target || plan.settingsProof!==pathSettingsProof(config)) throw new SyncError(CLEANUP_STALE);
  const recorded=new Set(plan.manifest.filter(item=>item.kind==='folder').map(item=>config.source+item.path));
  const moves=uniqueSyncRows(plan.rows.filter(row=>row.mode==='same-id' && row.kind==='folder' && row.selectable));
  return {receipt,prior,recorded,moves,foldersById:syncMappingsById(profile.folders),names:new Map()};
}

function checkMovedFolderOwner(client,profile,row,evidence) {
  const {key,path,id}=row,{config}=client;
  const move=evidence.moves.get(key),old=evidence.prior.folders[key];
  if (profile.lastSyncRecovery!==evidence.receipt || !move || move.from!==path || move.id!==id || move.oldId!==id ||
      !evidence.recorded.has(path) || !freshEqual(old,row.originalMapping) || old?.remoteKind!=='folder' ||
      !previousPCFolders(profile,config.source).some(item=>item.from===path && item.to===move.to && item.id===id))
    throw new SyncError(CLEANUP_STALE);
  const destination='dir:'+move.to,entry=profile.folders[destination];
  if (!freshEqual(entry,move.nextEntry) || entry.remoteKind!=='folder') throw new SyncError(CLEANUP_STALE);
  pathOwner(client,profile,'folder',destination,entry);
  assertLocalPathOwnership(config,path,'folder');
  const folded=syncPathFold(cleanupRelativePath(path));
  if (path===config.source || !path.startsWith(config.source+'/') || id===config.folderId ||
      [profile.pages,profile.folders,profile.retiredFolders].some(group=>Object.keys(group??{}).some(k=>
        pathIn(syncPathFold(k.slice(k.indexOf(':')+1)),folded)))) throw new SyncError('This item has ambiguous ownership.');
  if (isSyncExcluded(config,path+'/') || syncExclusionRules(config).some(rule=>
    pathIn(syncPathFold(config.source+'/'+rule.replace(/\/$/,'')),folded))) throw new SyncError('Excluded paths protect this folder.');
  return move;
}

async function movedFolderProof(app,client,profile,row,evidence,catalog) {
  const move=checkMovedFolderOwner(client,profile,row,evidence);
  if (catalog.catalog.get(row.id)?.type!=='folder' || !app.vault.getFolderByPath(move.to) ||
      (await cleanupNativeInspect(app,client.config,move.to)).absent) throw new SyncError(CLEANUP_STALE);
  const oldNames=new Set([row.originalMapping.title,row.path.split('/').at(-1)].map(syncPathFold));
  for (const [id,item] of catalog.catalog) {
    if (id!==row.id && String(item.parentId)===String(row.originalMapping.parent) &&
        oldNames.has(syncPathFold(item.title))) throw new SyncError(CLEANUP_STALE);
  }
  const current=await syncRecoveryTarget(client,profile,catalog.catalog,row.id,
    {foldersById:evidence.foldersById,names:evidence.names,proofOnly:true});
  if (current.path!==move.to || current.kind!=='folder') throw new SyncError(CLEANUP_STALE);
  return {origin:'moved-folder',remoteProof:await digest(JSON.stringify([evidence.receipt.backup.hash,catalog.hash,current.proof]))};
}

async function reviewMovedFolders(app,client,profile,catalog,rows) {
  const moves=previousPCFolders(profile,client.config.source).filter(move=>app.vault.getFolderByPath(move.from));
  if (!moves.length) return;
  let evidence;
  try { evidence=await movedFolderEvidence(app,client,profile); }
  catch (error) { if (error.name==='AbortError') throw error; }
  const eligible=new Set();
  for (const move of moves.sort((a,b)=>b.from.length-a.from.length)) {
    const row={key:'dir:'+move.from,path:move.from,id:move.id,to:move.to,origin:'moved-folder',eligible:false};
    try {
      await client.check?.();client.config.checkLocalPathWrite?.();
      if (!evidence) throw new SyncError('The previous folder could not be verified. Keep it on this PC.');
      row.originalMapping=evidence.prior.folders[row.key];
      row.nativeProof=await cleanupNativeInspect(app,client.config,row.path);
      if (row.nativeProof.absent || row.nativeProof.entries.some(name=>!eligible.has(row.path+'/'+name)))
        throw new SyncError('This folder contains files or unlinked folders. Nothing will be removed.');
      Object.assign(row,await movedFolderProof(app,client,profile,row,evidence,catalog));
      row.eligible=true;
      eligible.add(row.path);
    } catch (error) { if (error.name==='AbortError') throw error; row.reason=error.message; }
    rows.push(row);
  }
}

async function prepareLocalFolderCleanup(app, client, profile, afterNotes) {
  cleanupProfileReady(profile);
  // Preview only. The writer always rebuilds with the real mappings and directory entries.
  const projected=afterNotes?.size ? {...profile,pages:Object.fromEntries(Object.entries(profile.pages)
    .filter(([key])=>!afterNotes.has(key.slice(5))))} : profile;
  const target = publicationTarget(client.config), settingsProof = pathSettingsProof(client.config), before = JSON.stringify(profile);
  reportReview(client, { phase: "catalog" });
  const first = await cleanupCatalogProof(client), second = await cleanupCatalogProof(client);
  if (first.hash !== second.hash) throw new SyncError(CLEANUP_STALE);
  const rows = [], entries = Object.entries(profile.folders ?? {}).sort(([a], [b]) => a.localeCompare(b));
  for (const [key, entry] of entries) {
    if (second.catalog.has(entry.id)) continue;
    const row = { key, path: key.slice(4), id: entry.id, originalMapping: structuredClone(entry) };
    try {
      await client.check?.(); client.config.checkLocalPathWrite?.();
      cleanupLocalOwner(client, projected, key, entry);
      Object.assign(row, await cleanupRemoteProof(client, entry.id, second.hash, second.catalog));
      row.nativeProof = await cleanupNativeInspect(app, client.config, row.path);
      const indexed = app.vault.getAbstractFileByPath(row.path);
      if (row.nativeProof.absent && indexed || !row.nativeProof.absent && !app.vault.getFolderByPath(row.path)) throw new SyncError("Wait for Obsidian's file list to update, then review again.");
      // Child directories can be admitted only by an explicit complete selection.
      if (afterNotes?.size) row.nativeProof.entries=row.nativeProof.entries.filter(name=>!afterNotes.has(row.path+'/'+name));
      const physical = row.nativeProof.entries;
      if (physical.some(name => !profile.folders?.["dir:" + row.path + "/" + name])) throw new SyncError("This folder contains files or unlinked folders. Nothing will be removed.");
      row.eligible = true;
    } catch (error) { if (error.name === "AbortError") throw error; row.reason = error.message; row.eligible = false; }
    rows.push(row); reportReview(client, { phase: "revalidation", done: rows.length, total: entries.length, current: row.path });
  }
  await client.check?.(); client.config.checkLocalPathWrite?.();
  await reviewMovedFolders(app,client,profile,second,rows);
  await client.check?.(); client.config.checkLocalPathWrite?.();
  if (before !== JSON.stringify(profile) || settingsProof !== pathSettingsProof(client.config)) throw new SyncError(CLEANUP_STALE);
  const review = { target, context: client.config.connectionContext ?? null, connectionId: client.config.connectionId, settingsProof, catalogHash: second.hash, rows };
  review.fingerprint = await digest(JSON.stringify(review));
  return review;
}
async function cleanupConfirmAbsent(app, config, path, expected, check) {
  for (let attempt = 0; attempt < 12; attempt++) {
    await check();
    if (!(await cleanupNativeInspect(app, config, path, expected)).absent) throw new SyncError(CLEANUP_STALE);
    if (!app.vault.getAbstractFileByPath(path)) return;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new SyncError("Wait for Obsidian's file list to update, then review again.");
}
async function applyLocalFolderCleanup(app, client, profile, save, review, selected, attestations = [], check = () => {}) {
  cleanupProfileReady(profile);
  if (!Array.isArray(selected) || !selected.length || new Set(selected).size !== selected.length || !Array.isArray(attestations)) throw new SyncError(CLEANUP_STALE);
  const fresh = await prepareLocalFolderCleanup(app, client, profile);
  if (fresh.fingerprint !== review.fingerprint) throw new SyncError(CLEANUP_STALE);
  return commitLocalFolderCleanup(app,client,profile,save,fresh,selected,attestations,check);
}
// Both callers have just verified a fresh, non-projected directory inventory.
// The journal and the per-directory checks below are shared by both flows.
async function commitLocalFolderCleanup(app,client,profile,save,fresh,selected,attestations,check,onReleased) {
  const rows = selected.map(key => { const row = fresh.rows.find(row => row.key === key); if (!row?.eligible || row.origin === "user-attested-local-cleanup" && !attestations.includes(key)) throw new SyncError("Confirm the unproven local cleanup before selecting this folder."); return row; });
  for (const row of rows) if (row.nativeProof.entries.some(name => !rows.some(child => child.path === row.path + "/" + name))) throw new SyncError("Select each linked child folder too, or keep the parent folder.");
  rows.sort((a, b) => b.path.split("/").length - a.path.split("/").length || a.path.localeCompare(b.path));
  await check(); await client.check?.(); client.config.checkLocalPathWrite?.();
  const journal = { schema: 1, ticket: crypto.randomUUID(), target: fresh.target, connectionId: fresh.connectionId, settingsProof: fresh.settingsProof, reviewProof: fresh.fingerprint, phase: "prepared", rows: rows.map(row => ({ key: row.key, path: row.path, id: row.id, originalMapping: row.originalMapping, origin: row.origin, remoteProof: row.remoteProof, userAttested: row.origin === "user-attested-local-cleanup", nativeProof: row.nativeProof, state: "prepared" })) };
  if(typeof client.config.prepareCleanupPersistence!=="function")throw new SyncError(FRESH_HOLD);
  client.config.prepareCleanupPersistence();
  cleanupValidateJournal(journal); profile.localFolderCleanup = journal;
  await save(); // Required freshPersist disk readback, before any filesystem removal.
  return executeLocalFolderCleanup(app, client, profile, save, journal, false, check, onReleased);
}
async function executeLocalFolderCleanup(app, client, profile, save, journal, resumed, check = () => {}, onReleased) {
  cleanupValidateJournal(journal); cleanupProfileReady(profile, true);
  if(typeof client.config.prepareCleanupPersistence!=="function")throw new SyncError(FRESH_HOLD);
  client.config.prepareCleanupPersistence();
  const guard = async () => {
    await check(); await client.check?.(); client.config.checkLocalPathWrite?.();
    if (profile.localFolderCleanup !== journal || journal.target !== publicationTarget(client.config) || journal.connectionId !== client.config.connectionId || journal.settingsProof !== pathSettingsProof(client.config)) throw new SyncError(CLEANUP_STALE);
  };
  await guard();
  const one = await cleanupCatalogProof(client), two = await cleanupCatalogProof(client);
  if (one.hash !== two.hash) throw new SyncError(CLEANUP_STALE);
  const evidence=journal.rows.some(row=>row.origin==='moved-folder' && row.state!=='released') ?
    await movedFolderEvidence(app,client,profile) : null;
  let completed = journal.rows.filter(row => row.state === "released").length;
  // A completed child may have disappeared along with its reviewed parent
  // just before the final journal write. Never relax checks for a new removal.
  const reviewedParents=resumed ? new Set(journal.rows.map(row=>row.path)) : null;
  for (const row of journal.rows) {
    if (row.state === "released") {
      if (resumed && (!(await cleanupNativeInspect(app,client.config,row.path,row.nativeProof,false,reviewedParents)).absent ||
          app.vault.getAbstractFileByPath(row.path))) throw new SyncError("This folder is present after an interruption. Keep it and start a new empty-folder review.");
      continue;
    }
    await guard(); await freshRootProof(client);
    const moved=row.origin==='moved-folder';
    if (!moved) {
      const entry = profile.folders[row.key];
      if (!freshEqual(entry, row.originalMapping)) throw new SyncError(CLEANUP_STALE);
      cleanupLocalOwner(client, profile, row.key, entry);
    }
    const remote = moved ? await movedFolderProof(app,client,profile,row,evidence,two) :
      await cleanupRemoteProof(client, row.id, two.hash, two.catalog);
    if (remote.origin !== row.origin || remote.remoteProof !== row.remoteProof) throw new SyncError(CLEANUP_STALE);
    const physical = await cleanupNativeInspect(app, client.config, row.path, row.nativeProof);
    if (!physical.absent) {
      if (resumed || row.state !== "prepared") throw new SyncError("This folder is present after an interruption. Keep it and start a new empty-folder review.");
      if (physical.entries.length) throw new SyncError("This folder contains files or unlinked folders. Nothing will be removed.");
      journal.phase = "applying"; await save(); await guard();
      if (moved) checkMovedFolderOwner(client,profile,row,evidence);
      await cleanupNativeRemoveEmpty(app, client.config, row.path, row.nativeProof);
    }
    await guard();
    await cleanupConfirmAbsent(app, client.config, row.path, row.nativeProof, guard);
    row.state = "removed"; await save(); await guard();
    if (!moved) {
      if (!freshEqual(profile.folders[row.key], row.originalMapping)) throw new SyncError(CLEANUP_STALE);
      delete profile.folders[row.key];
    }
    row.state = "released"; await save();
    completed++; onReleased?.(completed); reportReview(client, { phase: "revalidation", done: completed, total: journal.rows.length, current: row.path });
  }
  await guard(); journal.phase = "committing"; await save();
  profile.lastLocalFolderCleanup = { ...structuredClone(journal), completedAt: new Date().toISOString() };
  delete profile.localFolderCleanup; await save();
  return completed;
}
async function resumeLocalFolderCleanup(app, client, profile, save, check = () => {}) {
  const journal = profile.localFolderCleanup;
  cleanupValidateJournal(journal);
  return executeLocalFolderCleanup(app, client, profile, save, journal, true, check);
}
async function endLocalFolderCleanup(app, client, profile, save, check = () => {}) {
  const journal = cleanupValidateJournal(profile.localFolderCleanup);
  if (journal.target !== publicationTarget(client.config) || journal.connectionId !== client.config.connectionId || journal.settingsProof !== pathSettingsProof(client.config)) throw new SyncError(CLEANUP_STALE);
  await check(); await client.check?.();
  // Abandon only rows whose physical state is known. Absent prepared rows may
  // have crossed rmdir before a lost response: reconcile through Resume first.
  for (const row of journal.rows.filter(row => row.state !== "released")) {
    if (!(await cleanupNativeInspect(app, client.config, row.path)).absent &&
        (row.origin==='moved-folder' || freshEqual(profile.folders[row.key], row.originalMapping))) continue;
    throw new SyncError("Resume to reconcile removed folders before ending this review.");
  }
  delete profile.localFolderCleanup; await save();
}
