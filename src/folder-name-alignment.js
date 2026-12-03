// Existing-ID title alignment. Physical title edits belong to the Confluence UI.
const FOLDER_NAMES_PENDING = 'Continue name changes before syncing or changing this connection.';
const FOLDER_NAMES_STALE = 'Folder names, paths or connection settings changed. Restore the approved names and paths, then verify again.';
const FOLDER_NAMES_BOOTSTRAP = 'Finish folder-structure publication and connection recovery first, then review names again.';
function nameBase(profile) { const base = structuredClone(profile); delete base.folderNameOperation; return base; }
function nameSame(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
function installNameProfile(profile,next,job) { const staged=structuredClone(next); replacePathRecord(job,staged.folderNameOperation); staged.folderNameOperation=job; for(const key of Object.keys(profile)) delete profile[key]; Object.assign(profile,staged); }
function nameExpected(job) {
  const base = JSON.parse(job.plan.beforeState);
  for (const row of job.rows) if (row.receipt) {
    const entry = base.folders[row.mappingKey];
    Object.assign(entry, { title: row.plannedTitle, parent: row.parent, localName: row.localName, nameProof: structuredClone(row.receipt.proof) });
  }
  return base;
}
function assertNameLocal(app, client, profile, job, expected = nameExpected(job)) {
  client.config.checkLocalPathWrite?.();
  if (profile.folderNameOperation !== job || !nameSame(nameBase(profile), expected) || job.target !== publicationTarget(client.config) ||
      job.settingsProof !== pathSettingsProof(client.config) || job.source !== client.config.source || !nameSame(job.plan.rows, job.rows.map(({state, intent, receipt, reason, ...row}) => row))) throw new SyncError(FOLDER_NAMES_STALE);
  if (!workingDestination(app.vault, client.config.source, true)) throw new SyncError(FOLDER_NAMES_STALE);
  assertLocalPathOwnership(client.config, client.config.source, 'folder');
  for (const row of job.rows) {
    const desired = folderNameValue(client,{id:row.id,parentId:row.parent,title:row.plannedTitle},row.localName);
    if (row.intent && !nameSame(row.intent,{before:row.propertyBefore,desired}) || row.receipt && !nameSame(row.receipt.proof,{id:row.propertyBefore.id,version:row.propertyBefore.version+1,value:desired})) throw new SyncError(FOLDER_NAMES_STALE);
    if (!visibleSourcePath(row.localPath, client.config.source) || !workingDestination(app.vault, row.localPath, true)) throw new SyncError(FOLDER_NAMES_STALE);
    pathOwner(client, profile, 'folder', row.mappingKey, profile.folders[row.mappingKey]);
    assertSyncIncluded(client.config, row.localPath + '/');
  }
}
// The queue awaits this hook before dispatch. Always run our synchronous guard
// AFTER an awaited host hook, with no further await before returning to the queue.
async function nameBoundary(app, client, profile, job, task, check = () => {}, finishing = false) {
  const original = client.check, immutable = JSON.stringify([job.ticket,job.plan,job.backup]);
  const boundary = () => { check(); if (JSON.stringify([job.ticket,job.plan,job.backup]) !== immutable) throw new SyncError(FOLDER_NAMES_STALE); assertNameLocal(app, client, profile, job); };
  client.check = async () => { await original?.call(client); boundary(); };
  try { await client.check(); const result = await task(boundary); if (!finishing) boundary(); return result; }
  finally { client.check = original; }
}
async function nameRoot(client) {
  const root = await client.get(API + '/folders/' + client.config.folderId);
  if (!root || String(root.id) !== client.config.folderId || root.status !== 'current' || String(root.spaceId) !== client.spaceId) throw new SyncError(FOLDER_NAMES_STALE);
  return { id: String(root.id), title: root.title, parent: String(root.parentId ?? ''), space: String(root.spaceId) };
}
async function nameAvailability(client, title, id, reserved = []) {
  const found = await client.contentTitles([title]); await client.check?.();
  return !reserved.some(name => syncPathFold(name) === syncPathFold(title)) && !found.some(item => String(item.id) !== id && syncPathFold(item.title) === syncPathFold(title));
}
async function reviewFolderNames(app, client, profile) {
  assertLocalPathWritersReady(profile); pathJobReady(profile);
  if (profile.authoritative || Object.values(profile.pages ?? {}).some(entry => mappingInterrupted(entry) || entry.renamedFrom || entry.structureMove) ||
      Object.values(profile.folders ?? {}).some(entry => mappingInterrupted(entry) || entry.nameIntent || entry.structureMove || entry.recoveredName)) throw new SyncError(FOLDER_NAMES_BOOTSTRAP);
  const settingsProof = pathSettingsProof(client.config), beforeState = JSON.stringify(nameBase(profile));
  const guard = async () => { await client.check?.(); client.config.checkLocalPathWrite?.(); if (pathSettingsProof(client.config) !== settingsProof || JSON.stringify(nameBase(profile)) !== beforeState) throw new SyncError(FOLDER_NAMES_STALE); };
  await guard();
  if (!workingDestination(app.vault, client.config.source, true)) throw new SyncError(FOLDER_NAMES_STALE);
  assertLocalPathOwnership(client.config, client.config.source, 'folder');
  const root = await nameRoot(client), catalog = await client.catalog(), trails = contentTrails(catalog, client.config.folderId);
  const rows = [], counts = new Map(), reserved = [];
  const walk = folder => { for (const child of folder.children ?? []) if (Array.isArray(child.children)) { if (!isSyncExcluded(client.config, child.path + '/')) { const fold = syncPathFold(folderLocalName(child.path)); counts.set(fold, (counts.get(fold) ?? 0) + 1); walk(child); } } else if (/\.md$/i.test(child.path) && !isSyncExcluded(client.config, child.path)) reserved.push(child.basename); };
  walk(app.vault.getFolderByPath(client.config.source));
  for (const [mappingKey, entry] of Object.entries(profile.folders ?? {}).sort(([a],[b]) => a < b ? -1 : a > b ? 1 : 0)) {
    const localPath = mappingKey.slice(4);
    if (!mappingKey.startsWith('dir:') || !visibleSourcePath(localPath, client.config.source) || isSyncExcluded(client.config, localPath + '/')) continue;
    const row = { key: 'folder:' + entry.id, mappingKey, id: entry.id, localPath, localName: folderLocalName(localPath), oldTitle: entry.title, plannedTitle: entry.title, selectable: false, defaultSelected: false };
    try {
      numericId(entry.id); pathOwner(client, profile, 'folder', mappingKey, entry);
      if (entry.remoteKind === 'page' || !workingDestination(app.vault, localPath, true)) throw new SyncError(FOLDER_NAMES_BOOTSTRAP);
      const trail = trails.get(entry.id); if (!trail?.length || trail.at(-1).type !== 'folder') throw new SyncError(FOLDER_NAMES_STALE);
      const names = [];
      for (const ancestor of trail) {
        const owners = Object.entries(profile.folders).filter(([, item]) => item.id === String(ancestor.id));
        if (ancestor.type !== 'folder' || owners.length !== 1) throw new SyncError(FOLDER_NAMES_BOOTSTRAP);
        const [key, own] = owners[0]; pathOwner(client, profile, 'folder', key, own);
        const remote = await client.get(API + '/folders/' + ancestor.id);
        confirmParent('folder', remote, own, own.parent, own.title, client.spaceId);
        if (ancestor.title !== remote.title || String(ancestor.parentId) !== String(remote.parentId)) throw new SyncError(FOLDER_NAMES_STALE);
        const name = await readFolderName(client, remote);
        if (!name.proof || own.recoveredName || !nameSame(name.proof, own.nameProof) || name.localName !== folderLocalName(key.slice(4))) throw new SyncError(FOLDER_NAMES_BOOTSTRAP);
        names.push({ id: String(ancestor.id), localName: name.localName, proof: name.proof });
      }
      if (client.config.source + '/' + names.map(name => name.localName).join('/') !== localPath) throw new SyncError(FOLDER_NAMES_STALE);
      assertRemoteSyncIncluded(client.config, entry.id, trail, profile, names);
      Object.assign(row, { parent: String(trail.at(-1).parentId), space: client.spaceId, propertyBefore: structuredClone(entry.nameProof), savedEntry: structuredClone(entry), ancestry: trail.map(item => ({ id: String(item.id), title: item.title, parent: String(item.parentId), type: item.type, localName: names.find(name => name.id === String(item.id)).localName, proof: names.find(name => name.id === String(item.id)).proof })) });
      const comparison = folderNameComparison(localPath, trail.at(-1), names.at(-1)); row.reason = comparison.reason;
      if (row.oldTitle !== row.localName && !comparison.expectedAlias) {
        let title = row.localName;
        const blockedTitle = async candidate => counts.get(syncPathFold(row.localName)) > 1 && candidate === row.localName || reserved.some(name => syncPathFold(name) === syncPathFold(candidate)) || [...catalog.values()].some(item => String(item.id) !== row.id && syncPathFold(item.title) === syncPathFold(candidate)) || !await nameAvailability(client, candidate, row.id);
        if (await blockedTitle(title)) {
          const bounded = (text, bytes) => { let out = ''; for (const char of text) { if (new TextEncoder().encode(out + char).byteLength > bytes) break; out += char; } return out; };
          title = bounded(row.localName,130) + ' — ' + bounded(parentPath(localPath).split('/').at(-1),60);
          if (await blockedTitle(title)) title += ' [' + (await digest(localPath.slice(client.config.source.length + 1))).slice(0,12) + ']';
          if (await blockedTitle(title)) throw new SyncError('A generated Confluence folder name is already used. Review its existing connection.');
        }
        // Query the final candidate even when short-circuited local collisions were found.
        if (!await nameAvailability(client,title,row.id,reserved)) throw new SyncError(FOLDER_NAMES_STALE);
        row.plannedTitle = title; row.selectable = title !== row.oldTitle; row.defaultSelected = row.selectable && comparison.reason === 'Old cumulative prefix'; reserved.push(title);
      }
    } catch (error) { if (error.name === 'AbortError') throw error; row.reason = localizedError(error, client.config.language); row.blocked = true; }
    await guard(); rows.push(row);
  }
  const review = { schema: 1, target: publicationTarget(client.config), source: client.config.source, settingsProof, beforeState, beforeHash: await digest(beforeState), root, rows };
  review.fingerprint = await digest(JSON.stringify(review)); await guard(); return review;
}
function namePlanRows(review, selected) {
  if (!(selected instanceof Set) || !selected.size || [...selected].some(key => !review.rows.some(row => row.key === key && row.selectable && !row.blocked))) throw new SyncError(FOLDER_NAMES_STALE);
  return review.rows.filter(row => selected.has(row.key)).map(row => { const copy = structuredClone(row); delete copy.reason; return copy; });
}
async function nameBackup(app, client, record, guard) {
  const path = client.config.inbox + '/Mappings/' + record.ticket + '.json', text = JSON.stringify(record,null,2) + '\n';
  if (vaultPath(path) !== path || pathIn(path, client.config.source)) throw new SyncError(FOLDER_NAMES_STALE);
  const final = destination => { guard(); client.config.checkLocalPathWrite?.(); assertLocalPathOwnership(client.config,destination,'folder'); };
  await makeVaultFolders(app.vault,parentPath(path),client.config.inbox,async()=>{await client.check?.();guard();},final);
  await client.check?.(); final(path);
  try { await app.vault.create(path,text); } catch (error) { const file = app.vault.getFileByPath(path); if (!file || await app.vault.read(file) !== text) throw error; }
  await client.check?.(); guard();
  const file = app.vault.getFileByPath(path); if (!file || await app.vault.read(file) !== text) throw new SyncError(FOLDER_NAMES_STALE);
  const hash = await digest(text); guard(); return {path,hash};
}
async function verifyNameJob(app, client, profile, job) {
  assertNameLocal(app,client,profile,job);
  if (job.schema !== 1 || job.kind !== 'folder-names' || !/^[a-f0-9-]{36}$/.test(job.ticket) || !['prepared','active','finishing'].includes(job.phase) ||
      job.backup?.path !== client.config.inbox + '/Mappings/' + job.ticket + '.json' || pathIn(job.backup.path, client.config.source)) throw new SyncError(FOLDER_NAMES_STALE);
  assertLocalPathOwnership(client.config,job.backup.path);
  const file = app.vault.getFileByPath(job.backup.path), text = file && await app.vault.read(file);
  if (!text || await digest(text) !== job.backup.hash) throw new SyncError('The mapping backup could not be verified. No local notes were changed.');
  let record; try { record = JSON.parse(text); } catch { throw new SyncError(FOLDER_NAMES_STALE); }
  if (record.schema !== 'confluence-folder-names/v1' || record.ticket !== job.ticket || record.target !== job.target || !nameSame(record.plan,job.plan) || JSON.stringify(record.profile) !== job.plan.beforeState) throw new SyncError(FOLDER_NAMES_STALE);
  if (!nameSame(await nameRoot(client),job.plan.root)) throw new SyncError(FOLDER_NAMES_STALE);
  assertNameLocal(app,client,profile,job); return record;
}
async function prepareFolderNames(plugin, client, profile, save, review, selected, check = () => {}) {
  if (!client.config.allowPublish || client.config.connectionMode === 'read-only') throw new SyncError(uploadPermissionReason(client.config));
  const fresh = await reviewFolderNames(plugin.app,client,profile);
  if (fresh.fingerprint !== review.fingerprint) throw new SyncError(FOLDER_NAMES_STALE);
  const rows = namePlanRows(fresh,selected), plan = { ...fresh, rows };
  const guard = () => { check(); client.config.checkLocalPathWrite?.(); if (profile.folderNameOperation || JSON.stringify(nameBase(profile)) !== fresh.beforeState || pathSettingsProof(client.config) !== fresh.settingsProof) throw new SyncError(FOLDER_NAMES_STALE); };
  guard(); const ticket = crypto.randomUUID();
  const backup = await nameBackup(plugin.app,client,{schema:'confluence-folder-names/v1',ticket,target:fresh.target,profile:nameBase(profile),plan},guard);
  const final = await reviewFolderNames(plugin.app,client,profile); if (final.fingerprint !== fresh.fingerprint) throw new SyncError(FOLDER_NAMES_STALE); guard();
  const job = { schema:1,ticket,kind:'folder-names',target:fresh.target,source:fresh.source,settingsProof:fresh.settingsProof,phase:'prepared',backup,plan,rows:rows.map(row=>({...structuredClone(row),state:'awaiting-ui'})) };
  profile.folderNameOperation = job; plugin.data.settings.autoCheck = plugin.data.settings.autoPublish = false;
  const active = plugin.data.connections?.[plugin.data.activeConnectionId]; if (active) active.settings = connectionSettings(plugin.data.settings);
  plugin.automatic?.clearTimers();
  const preparedState = JSON.stringify(job);
  await save(); // Unknown save retains this intent. No action is enabled until a fresh reopen/verification.
  check(); if (JSON.stringify(job) !== preparedState) throw new SyncError(FOLDER_NAMES_STALE); assertNameLocal(plugin.app,client,profile,job); return structuredClone(job);
}
async function observeNameRow(client, profile, job, row) {
  const catalog = await client.catalog(), trail = authorityTrail(catalog,row.id,client.config.folderId);
  if (trail.length !== row.ancestry.length) throw new SyncError(FOLDER_NAMES_STALE);
  for (let index = 0; index < trail.length; index++) {
    const item = trail[index], prior = row.ancestry[index], selected = job.rows.find(candidate=>candidate.id === String(item.id));
    const actual = await client.get(API + '/folders/' + prior.id);
    const allowed = selected?.receipt ? [selected.plannedTitle] : selected ? [selected.oldTitle,selected.plannedTitle] : [prior.title];
    if (item.type !== 'folder' || String(item.id) !== prior.id || String(item.parentId) !== prior.parent || !allowed.includes(item.title) ||
        !actual || actual.status !== 'current' || String(actual.id) !== prior.id || String(actual.parentId) !== prior.parent || actual.title !== item.title || String(actual.spaceId) !== client.spaceId) throw new SyncError(FOLDER_NAMES_STALE);
    if (index < trail.length - 1) {
      const proof = folderPropertyProof(await client.folderNameProperty(prior.id));
      const expected = selected?.receipt?.proof ?? prior.proof;
      if (!nameSame(proof,expected)) throw new SyncError(FOLDER_NAMES_STALE);
    }
  }
  assertRemoteSyncIncluded(client.config,row.id,trail,profile,row.ancestry.map(item=>({id:item.id,localName:item.localName})));
  if (!await nameAvailability(client,row.plannedTitle,row.id)) throw new SyncError('A generated Confluence folder name is already used. Review its existing connection.');
  const actual = trail.at(-1), proof = folderPropertyProof(await client.folderNameProperty(row.id));
  const desired = folderNameValue(client,{...actual,id:row.id,parentId:row.parent,title:row.plannedTitle},row.localName);
  const after = {id:row.propertyBefore.id,version:row.propertyBefore.version+1,value:desired};
  if (row.receipt) { if (actual.title !== row.plannedTitle || !nameSame(proof,row.receipt.proof) || !nameSame(proof,after)) throw new SyncError(FOLDER_NAMES_STALE); return {state:'reconciled',proof,desired}; }
  if (actual.title === row.oldTitle && nameSame(proof,row.propertyBefore)) return {state:row.intent ? 'unknown':'awaiting-ui',proof,desired};
  if (actual.title !== row.plannedTitle) throw new SyncError(FOLDER_NAMES_STALE);
  if (nameSame(proof,after) && row.intent && nameSame(row.intent,{before:row.propertyBefore,desired})) return {state:'observed',proof,desired};
  if (!nameSame(proof,row.propertyBefore)) throw new SyncError(FOLDER_NAMES_STALE);
  return {state:row.intent ? 'unknown':'ready-to-confirm',proof,desired};
}
async function checkFolderNames(app, client, profile, save, { reconcile = false, check = () => {} } = {}) {
  const job = profile.folderNameOperation; if (!job) throw new SyncError(FOLDER_NAMES_STALE);
  if (reconcile && (!client.config.allowPublish || client.config.connectionMode === 'read-only')) throw new SyncError(uploadPermissionReason(client.config));
  return nameBoundary(app,client,profile,job,async boundary=>{
    await verifyNameJob(app,client,profile,job);
    for (let index=0;index<job.rows.length;index++) {
      const row=job.rows[index]; reportReview(client,{phase:'folders',done:index,total:job.rows.length,current:row.oldTitle});
      try {
        await verifyNameJob(app,client,profile,job);
        let observed = await observeNameRow(client,profile,job,row); boundary();
        row.state=observed.state; delete row.reason;
        if (observed.state==='ready-to-confirm' && reconcile) {
          row.intent={before:structuredClone(row.propertyBefore),desired:structuredClone(observed.desired)}; row.state='write-intent';
          await save(); boundary();
          // Re-read after persistence/queue waits; never write from a stale UI observation.
          await verifyNameJob(app,client,profile,job); observed=await observeNameRow(client,profile,job,row); boundary();
          if (observed.state!=='unknown' || !nameSame(observed.proof,row.propertyBefore)) throw new SyncError(FOLDER_NAMES_STALE);
          row.state='unknown'; await save(); boundary();
          reportReview(client,{phase:'folders',done:index,total:job.rows.length,current:row.plannedTitle,detail:'Saving connection'});
          // Only an authoritative denial of THIS PUT proves it did not run.
          // Read/guard/save errors after a successful PUT remain uncertain.
          try { await client.writeFolderName(row.id,row.propertyBefore,row.intent.desired); }
          catch (error) {
            if (error instanceof ApiError && error.method === 'PUT' && [401,403].includes(error.status)) {
              boundary(); delete row.intent; row.state = 'blocked';
            }
            throw error;
          }
          boundary();
          await verifyNameJob(app,client,profile,job); boundary();
          observed=await observeNameRow(client,profile,job,row); boundary();
        }
        if (observed.state==='observed') {
          const next=structuredClone(profile), nextRow=next.folderNameOperation.rows[index];
          nextRow.state='reconciled'; nextRow.receipt={proof:structuredClone(observed.proof),observedAt:new Date().toISOString()}; delete nextRow.reason;
          Object.assign(next.folders[row.mappingKey],{title:row.plannedTitle,parent:row.parent,localName:row.localName,nameProof:structuredClone(observed.proof)});
          boundary(); const pending=structuredClone(profile); installNameProfile(profile,next,job);
          try { await save(); check(); client.config.checkLocalPathWrite?.(); if (!nameSame(profile,next)) throw new SyncError(FOLDER_NAMES_STALE); }
          catch(error) { installNameProfile(profile,pending,job); throw error; }
          // Installation preserves the profile; subsequent boundaries use the new durable journal object.
          continue;
        }
        await save(); boundary();
      } catch(error) {
        if (error.name==='AbortError') throw error;
        // Preserve uncertainty even if the thrown error followed a successful request/save.
        row.state=row.intent ? 'unknown':'blocked'; row.reason=localizedError(error,client.config.language);
        try { boundary(); await save(); } catch { /* Keep the guarded pending state in memory. */ }
        throw error;
      }
    }
    reportReview(client,{phase:'folders',done:job.rows.length,total:job.rows.length,current:''});
    return structuredClone(job);
  },check);
}
async function finishFolderNames(app,client,profile,save,{endRemaining=false,check=()=>{}}={}) {
  const job=profile.folderNameOperation;if(!job)throw new SyncError(FOLDER_NAMES_STALE);
  return nameBoundary(app,client,profile,job,async boundary=>{
    await verifyNameJob(app,client,profile,job);
    for(const row of job.rows){const observed=await observeNameRow(client,profile,job,row);boundary();if(row.receipt?observed.state!=='reconciled':!endRemaining||row.intent||observed.state!=='awaiting-ui')throw new SyncError('Verify every changed folder before ending. Uncertain changes must stay pending.');}
    job.phase='finishing';await save();boundary();
    await verifyNameJob(app,client,profile,job);
    for(const row of job.rows){const observed=await observeNameRow(client,profile,job,row);boundary();if(row.receipt?observed.state!=='reconciled':row.intent||observed.state!=='awaiting-ui')throw new SyncError(FOLDER_NAMES_STALE);}
    const next=structuredClone(profile),pending=structuredClone(profile);delete next.folderNameOperation;
    next.lastFolderNameOperation={ticket:job.ticket,backup:job.backup,result:endRemaining?'ended':'completed',completed:job.rows.filter(row=>row.receipt).length,total:job.rows.length,completedAt:new Date().toISOString()};
    boundary();replacePathRecord(profile,next);
    try{await save();check();client.config.checkLocalPathWrite?.();if(!nameSame(profile,next))throw new SyncError(FOLDER_NAMES_STALE);}catch(error){replacePathRecord(profile,pending);throw error;}
    return {count:next.lastFolderNameOperation.completed,backup:job.backup.path};
  // Finishing intentionally removes the job. Its final save is checked above.
  },check,true);
}
function folderNameUrl(config,id){const url=new URL(config.folderUrl);if(url.protocol!=='https:'||url.origin!==config.origin||url.username||url.password)throw new SyncError(FOLDER_NAMES_STALE);const match=url.pathname.match(/^\/wiki\/spaces\/([A-Za-z0-9_~!$&'()+,;=.%\-]+)\/folder\/\d+(?:\/.*)?$/);if(!match||/[%](?:2f|5c)/i.test(match[1]))throw new SyncError(FOLDER_NAMES_STALE);return url.origin+'/wiki/spaces/'+match[1]+'/folder/'+numericId(id);}
